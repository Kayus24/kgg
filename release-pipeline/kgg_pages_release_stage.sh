#!/usr/bin/env bash
# Stage a release PR only. The live branch is never a push destination.
set -euo pipefail
test "${GITHUB_REPOSITORY:?}" = "Kayus24/kgg"
operation="${1:?operation}"
channel="${2:?channel}"
source_sha="${3:-}"
live_sha="${4:-}"
release_id="${5:-}"
tool_sha="$(git rev-parse HEAD)"
git fetch --no-tags origin main:refs/remotes/origin/main pages-live:refs/remotes/origin/pages-live
test "$(git rev-parse origin/main)" = "$tool_sha"
# Old therapist dispatchers send immutable release_id/channel only.
# Bind legacy requests to the actual live state, never to unscoped main.
if [[ -z "$source_sha" && -z "$live_sha" && "$channel" != patient ]]; then
  live_sha="$(git rev-parse origin/pages-live)"
  if [[ "$operation" == promote ]]; then
    source_sha="$live_sha"
  elif [[ "$operation" == rollback ]]; then
    builds="$RUNNER_TEMP/kgg-successful-pages-builds.txt"
    gh api "repos/$GITHUB_REPOSITORY/pages/builds?per_page=100" --jq '.[] | select(.status == "built") | .commit' > "$builds"
    source_sha="$(python release-pipeline/kgg_pages_release.py resolve-rollback --live-sha "$live_sha" --channel "$channel" --release-id "$release_id" --builds "$builds")"
  fi
fi
[[ "$source_sha" =~ ^[0-9a-f]{40}$ && "$live_sha" =~ ^[0-9a-f]{40}$ ]] || {
  echo 'Provide exact source_sha and live_sha; no release was staged.' >&2; exit 1;
}
test "$(git rev-parse origin/pages-live)" = "$live_sha"
gh api "repos/$GITHUB_REPOSITORY/pages" --jq '.source.branch + ":" + .source.path + ":" + .build_type' | grep -Fx 'pages-live:/:legacy'
branch="pages-release/${channel}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
candidate="$RUNNER_TEMP/kgg-pages-candidate"
test ! -e "$candidate"
git worktree add -b "$branch" "$candidate" "$live_sha"
python release-pipeline/kgg_pages_release.py stage --operation "$operation" --channel "$channel" \
  --source-sha "$source_sha" --live-sha "$live_sha" --tool-sha "$tool_sha" \
  --release-id "$release_id" --destination "$candidate"
# Exercise the exact candidate, not an unscoped main checkout.
if [[ "$channel" == patient ]]; then
  version="$(python - "$candidate/service-worker.js" <<'PY'
import re,sys
from pathlib import Path
print(re.search(r"const APP_VERSION = '([0-9]+)';",Path(sys.argv[1]).read_text()).group(1))
PY
)"
  node release-pipeline/kgg_patient_live_version_smoke.js "$version" 'https://kayus24.github.io/kgg/' "$candidate" --local-only
fi
git -C "$candidate" config user.name 'github-actions[bot]'
git -C "$candidate" config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git -C "$candidate" add -A
git -C "$candidate" diff --cached --check
(cd "$candidate" && python release-pipeline/kgg_secret_scan.py)
git -C "$candidate" commit -m "Stage $channel Pages release"
head="$(git -C "$candidate" rev-parse HEAD)"
git fetch --no-tags origin main:refs/remotes/origin/main pages-live:refs/remotes/origin/pages-live
python release-pipeline/kgg_pages_release.py verify --head "$head" --base "$live_sha"
# Ordinary new candidate branch only. No force, no auto-merge, no live publication.
git -C "$candidate" push origin "HEAD:refs/heads/$branch"
url="$(gh pr create --draft --repo "$GITHUB_REPOSITORY" --base pages-live --head "$branch" \
  --title "[pages-release] $operation $channel" \
  --body "Pinned source: $source_sha. Pinned live base: $live_sha. Candidate: $head. Require successful required-gate (including explicit owner approval in environment patient-live). Once approved and required-gate is green, kgg-pages-publish-approved automatically merges through branch protection and verifies the live Pages build.")"
printf 'Staged release PR: %s\nStatus: STAGED_NOT_PUBLISHED\n' "$url" >> "$GITHUB_STEP_SUMMARY"
