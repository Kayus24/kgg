#!/usr/bin/env python3
"""Fail-closed merge and Pages-build verifier for owner-approved pages-live PRs.

Runs only from protected main after KGG Required Gate (including pages-gate and
Kayus24's explicit GitHub Environment approval on patient-live) has succeeded.
Never bypasses branch protection (no admin override) and never unlocks
pages-live. Uses KGG_PATIENT_AUTOMATION_TOKEN for the merge so GitHub Pages
triggers the real live build automatically.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import kgg_pages_release as pages

REPO = "Kayus24/kgg"
OWNER_ID = 222951739
OWNER_LOGIN = "Kayus24"
APPROVAL_ENVIRONMENT = "patient-live"
REQUIRED_GATE_WORKFLOW = ".github/workflows/kgg-required-gate.yml"
SHA_RE = re.compile(r"^[0-9a-f]{40}$")


class PublishError(RuntimeError):
    pass


def require(condition: Any, message: str) -> None:
    if not condition:
        raise PublishError(message)


def _gh_env(token_env_order: tuple[str, ...]) -> dict[str, str]:
    env = dict(os.environ)
    for name in token_env_order:
        val = (env.get(name) or "").strip()
        if val:
            env["GH_TOKEN"] = val
            return env
    raise PublishError(f"Missing required GitHub token ({' or '.join(token_env_order)})")


def gh_api_json(path: str, *, token_env_order: tuple[str, ...] = ("GITHUB_ACTIONS_TOKEN", "GH_TOKEN")) -> Any:
    env = _gh_env(token_env_order)
    proc = subprocess.run(
        ["gh", "api", path],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        check=False,
        env=env,
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise PublishError(f"gh api {path} failed ({proc.returncode}): {detail[:300]}")
    try:
        return json.loads(proc.stdout)
    except ValueError as exc:
        raise PublishError(f"Invalid JSON from gh api {path}") from exc


def gh_merge_pr(pr_number: int, expected_head_sha: str) -> None:
    """Merge via ordinary branch protection using user automation PAT (no admin bypass)."""
    env = _gh_env(("GH_TOKEN",))
    proc = subprocess.run(
        [
            "gh",
            "pr",
            "merge",
            str(pr_number),
            "--repo",
            REPO,
            "--squash",
            "--match-head-commit",
            expected_head_sha,
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=90,
        check=False,
        env=env,
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        if "Branch is locked" in detail or "lock_branch" in detail:
            raise PublishError(
                "PAGES_LIVE_BRANCH_LOCKED: disable lock_branch once in GitHub branch protection for pages-live"
            )
        raise PublishError(f"gh pr merge #{pr_number} failed ({proc.returncode}): {detail[:400]}")


def verify_local_git_release(pr_number: int, head_sha: str, base_sha: str) -> dict[str, Any]:
    pages.git("fetch", "--no-tags", "origin", "main:refs/remotes/origin/main", "pages-live:refs/remotes/origin/pages-live")
    pages.git("fetch", "--no-tags", "origin", f"refs/pull/{pr_number}/head")
    fetched = pages.git("rev-parse", "FETCH_HEAD").decode().strip()
    require(fetched == head_sha, f"Fetched PR head {fetched} != expected {head_sha}")
    result = pages.verify(head_sha, base_sha)
    require(result.get("status") == "PASS", f"kgg_pages_release.verify did not pass: {result}")
    return result


def resolve_workflow_run_target(
    run_id: int,
    *,
    api_get: Callable[[str], Any] = gh_api_json,
) -> dict[str, Any]:
    require(isinstance(run_id, int) and run_id > 0, "Invalid workflow run_id")
    run = api_get(f"repos/{REPO}/actions/runs/{run_id}")
    require(isinstance(run, dict) and run.get("id") == run_id, "Workflow run lookup mismatch")
    if run.get("path") != REQUIRED_GATE_WORKFLOW or run.get("event") != "pull_request":
        return {"status": "SKIPPED_NOT_PAGES_RELEASE", "reason": "not_required_gate_pr"}
    head_branch = str(run.get("head_branch") or "")
    if not head_branch.startswith("pages-release/"):
        return {"status": "SKIPPED_NOT_PAGES_RELEASE", "reason": "head_branch_not_pages_release"}
    require(run.get("status") == "completed" and run.get("conclusion") == "success", "Required Gate run not green")
    head_sha = str(run.get("head_sha") or "")
    require(bool(SHA_RE.fullmatch(head_sha)), "Invalid workflow run head_sha")
    prs = [
        pr
        for pr in (run.get("pull_requests") or [])
        if isinstance(pr, dict) and pr.get("base", {}).get("ref") == "pages-live"
    ]
    if not prs:
        return {"status": "SKIPPED_NOT_PAGES_RELEASE", "reason": "no_pages_live_pr_bound"}
    require(len(prs) == 1, f"Ambiguous pages-live PR count on run {run_id}: {len(prs)}")
    pr = prs[0]
    pr_number = pr.get("number")
    base_sha = str(pr.get("base", {}).get("sha") or "")
    require(isinstance(pr_number, int) and pr_number > 0, "Invalid bound PR number")
    require(pr.get("head", {}).get("sha") == head_sha, "Bound PR head SHA mismatch")
    require(bool(SHA_RE.fullmatch(base_sha)), "Invalid bound base SHA")
    return {
        "status": "READY",
        "pr_number": pr_number,
        "expected_head_sha": head_sha,
        "expected_base_sha": base_sha,
        "verified_run_id": run_id,
    }


def _check_owner_approval(approvals: Any) -> dict[str, Any]:
    require(isinstance(approvals, list) and len(approvals) >= 1, "MISSING_OWNER_ENVIRONMENT_APPROVAL")
    matched = [
        entry
        for entry in approvals
        if isinstance(entry, dict)
        and entry.get("state") == "approved"
        and entry.get("user", {}).get("id") == OWNER_ID
        and entry.get("user", {}).get("login") == OWNER_LOGIN
        and any(
            isinstance(env, dict) and env.get("name") == APPROVAL_ENVIRONMENT
            for env in (entry.get("environments") or [])
        )
    ]
    require(len(matched) >= 1, "MISSING_OWNER_ENVIRONMENT_APPROVAL")
    return matched[0]


def _verify_run_and_jobs(
    pr_number: int,
    expected_head_sha: str,
    expected_base_sha: str,
    verified_run_id: int,
    channel: str,
    *,
    api_get: Callable[[str], Any],
) -> None:
    run = api_get(f"repos/{REPO}/actions/runs/{verified_run_id}")
    require(isinstance(run, dict) and run.get("id") == verified_run_id, "Verified run mismatch")
    require(run.get("path") == REQUIRED_GATE_WORKFLOW, "Verified run is not KGG Required Gate")
    require(run.get("event") == "pull_request", "Verified run event must be pull_request")
    require(run.get("status") == "completed" and run.get("conclusion") == "success", "Verified run not successful")
    require(run.get("head_sha") == expected_head_sha, "Verified run head SHA mismatch")
    bound = [
        item
        for item in (run.get("pull_requests") or [])
        if isinstance(item, dict)
        and item.get("number") == pr_number
        and item.get("head", {}).get("sha") == expected_head_sha
        and item.get("base", {}).get("ref") == "pages-live"
        and item.get("base", {}).get("sha") == expected_base_sha
    ]
    require(len(bound) == 1, "Verified run is not bound to exact pages-live PR")
    attempt = run.get("run_attempt")
    require(isinstance(attempt, int) and attempt >= 1, "Invalid run_attempt")
    jobs_payload = api_get(f"repos/{REPO}/actions/runs/{verified_run_id}/attempts/{attempt}/jobs?per_page=100")
    jobs = jobs_payload.get("jobs") if isinstance(jobs_payload, dict) else None
    require(isinstance(jobs, list) and len(jobs) == jobs_payload.get("total_count"), "Incomplete workflow job list")
    by_name = {j.get("name"): j for j in jobs if isinstance(j, dict)}
    expected_approval_job = "pages-patient-approval" if channel == "patient" else "pages-therapist-approval"
    for required_job in ("pages-gate", expected_approval_job, "required-gate"):
        job = by_name.get(required_job)
        require(
            isinstance(job, dict) and job.get("status") == "completed" and job.get("conclusion") == "success",
            f"Required job {required_job} is not green",
        )
    approvals = api_get(f"repos/{REPO}/actions/runs/{verified_run_id}/approvals")
    _check_owner_approval(approvals)


def wait_for_pages_build(
    merge_sha: str,
    *,
    api_get: Callable[[str], Any] = gh_api_json,
    sleep: Callable[[float], None] = time.sleep,
    monotonic: Callable[[], float] = time.monotonic,
    timeout_seconds: float = 180.0,
    poll_interval_seconds: float = 5.0,
) -> dict[str, Any]:
    require(bool(SHA_RE.fullmatch(merge_sha)), "Invalid merge commit SHA")
    deadline = monotonic() + timeout_seconds
    last_status = "not_seen"
    while True:
        builds = api_get(f"repos/{REPO}/pages/builds?per_page=15")
        require(isinstance(builds, list), "Invalid GitHub Pages builds response")
        for build in builds:
            if not isinstance(build, dict) or build.get("commit") != merge_sha:
                continue
            status = str(build.get("status") or "")
            last_status = status
            if status == "built":
                return {"status": "built", "commit": merge_sha, "updated_at": build.get("updated_at")}
            if status == "errored":
                err = (build.get("error") or {}).get("message") or "unknown error"
                raise PublishError(f"GitHub Pages build errored for {merge_sha}: {err}")
        if monotonic() >= deadline:
            raise PublishError(
                f"Timed out waiting for GitHub Pages build of {merge_sha} (last_status={last_status})"
            )
        sleep(poll_interval_seconds)


def publish_approved(
    pr_number: int,
    expected_head_sha: str,
    expected_base_sha: str,
    verified_run_id: int,
    *,
    dry_run: bool = False,
    api_get: Callable[[str], Any] = gh_api_json,
    verify_local: Callable[[int, str, str], dict[str, Any]] = verify_local_git_release,
    merge_pr: Callable[[int, str], None] = gh_merge_pr,
    wait_pages: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    require(isinstance(pr_number, int) and pr_number > 0, "Invalid PR number")
    require(bool(SHA_RE.fullmatch(expected_head_sha)), "Invalid expected_head_sha")
    require(bool(SHA_RE.fullmatch(expected_base_sha)), "Invalid expected_base_sha")
    require(isinstance(verified_run_id, int) and verified_run_id > 0, "Invalid verified_run_id")

    pr = api_get(f"repos/{REPO}/pulls/{pr_number}")
    require(isinstance(pr, dict) and pr.get("number") == pr_number, "PR lookup mismatch")
    if pr.get("merged") is True and pr.get("head", {}).get("sha") == expected_head_sha:
        return {
            "status": "ALREADY_MERGED",
            "pr": pr_number,
            "head_sha": expected_head_sha,
            "merge_sha": pr.get("merge_commit_sha"),
        }
    require(pr.get("state") == "open" and pr.get("draft") is False and pr.get("merged") is False, "PR not open/ready")
    head = pr.get("head") or {}
    base = pr.get("base") or {}
    require(head.get("repo", {}).get("full_name") == REPO, "Cross-repo head rejected")
    require(str(head.get("ref") or "").startswith("pages-release/"), "Head branch is not pages-release/*")
    require(head.get("sha") == expected_head_sha, "PR head SHA drift")
    require(base.get("repo", {}).get("full_name") == REPO and base.get("ref") == "pages-live", "Base is not pages-live")
    require(base.get("sha") == expected_base_sha, "PR base SHA drift")

    live_ref = api_get(f"repos/{REPO}/git/ref/heads/pages-live")
    require(live_ref.get("object", {}).get("sha") == expected_base_sha, "Live pages-live base changed")

    local_result = verify_local(pr_number, expected_head_sha, expected_base_sha)
    channel = str(local_result.get("channel") or "")
    require(channel in {"patient", "admin", "colleague"}, f"Unexpected verified channel: {channel}")

    _verify_run_and_jobs(
        pr_number,
        expected_head_sha,
        expected_base_sha,
        verified_run_id,
        channel,
        api_get=api_get,
    )

    try:
        protection = api_get(f"repos/{REPO}/branches/pages-live/protection")
        if isinstance(protection, dict) and (protection.get("lock_branch") or {}).get("enabled") is True:
            raise PublishError(
                "PAGES_LIVE_BRANCH_LOCKED: disable lock_branch once in GitHub branch protection for pages-live"
            )
    except PublishError as exc:
        if "PAGES_LIVE_BRANCH_LOCKED" in str(exc):
            raise
        # Protection read requires admin scope; merge step still enforces branch protection server-side.

    if dry_run:
        return {
            "status": "DRY_RUN_VERIFIED",
            "pr": pr_number,
            "channel": channel,
            "head_sha": expected_head_sha,
            "base_sha": expected_base_sha,
            "verified_run_id": verified_run_id,
            "approved_by": OWNER_LOGIN,
        }

    merge_pr(pr_number, expected_head_sha)
    merged_pr = api_get(f"repos/{REPO}/pulls/{pr_number}")
    require(merged_pr.get("merged") is True and merged_pr.get("state") == "closed", "PR did not enter MERGED state")
    merge_sha = str(merged_pr.get("merge_commit_sha") or "")
    require(bool(SHA_RE.fullmatch(merge_sha)), "Missing merge commit SHA after merge")

    pages_waiter = wait_pages or (lambda sha: wait_for_pages_build(sha, api_get=api_get))
    build = pages_waiter(merge_sha)
    return {
        "status": "LIVE_PUBLISHED_AND_VERIFIED",
        "pr": pr_number,
        "channel": channel,
        "head_sha": expected_head_sha,
        "base_sha": expected_base_sha,
        "merge_sha": merge_sha,
        "verified_run_id": verified_run_id,
        "approved_by": OWNER_LOGIN,
        "pages_build": build,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Merge and verify an owner-approved pages-live release PR.")
    parser.add_argument("--mode", choices=("workflow-run", "dispatch"), required=True)
    parser.add_argument("--run-id", type=int, default=0)
    parser.add_argument("--pr", type=int, default=0)
    parser.add_argument("--expected-head-sha", default="")
    parser.add_argument("--expected-base-sha", default="")
    parser.add_argument("--verified-run-id", type=int, default=0)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    if args.mode == "workflow-run":
        target = resolve_workflow_run_target(args.run_id)
        if target["status"] != "READY":
            print(json.dumps(target, ensure_ascii=False, sort_keys=True))
            return 0
        result = publish_approved(
            target["pr_number"],
            target["expected_head_sha"],
            target["expected_base_sha"],
            target["verified_run_id"],
            dry_run=args.dry_run,
        )
    else:
        result = publish_approved(
            args.pr,
            args.expected_head_sha,
            args.expected_base_sha,
            args.verified_run_id,
            dry_run=args.dry_run,
        )
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (PublishError, pages.PagesError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
