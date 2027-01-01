#!/usr/bin/env python3
"""Stage and verify one channel against a pinned Pages snapshot. Never push or merge."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic
from unittest.mock import patch

import release_pipeline as release
from kgg_patient_gpt_write_gate import (stage_local_runtime, canonical_direct_first_load_modules,
                                        DIRECT_FIRST_LOAD_MODULES, GateError)

ROOT = Path(__file__).resolve().parents[1]
GATE = ".github/workflows/kgg-required-gate.yml"
RELEASE_PR = ".github/workflows/release-pr.yml"
RECEIPT = "pages-release.json"
CANONICAL = "therapist-app/android_update_manifest.json"
LEGACY = "therapist-app/kgg_update_manifest.json"
DIRECT = ("kgg-update/index.html", "kgg-update/version.json")
JOIN_PAGE = "beitritt/index.html"  # Behind the practice QR code; goes live with the admin release.
SHA = re.compile(r"[0-9a-f]{40}")
OPERATIONS = {
    "stage_patient": {"patient"},
    "stage_admin": {"admin"},
    "stage_android": {"colleague"},  # Both app files; the web channels stay as they are.
    "promote": {"colleague"},
    "rollback": {"patient", "admin", "colleague"},
}


class PagesError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise PagesError(message)


def git(*args, root=ROOT):
    return subprocess.check_output(["git", "-C", str(root), *args], timeout=90)


def blob(ref, path, *, optional=False, root=ROOT):
    # All caller paths are fixed or generated from validated release IDs.
    entry = git("ls-tree", "-z", ref, "--", path, root=root)
    if not entry and optional:
        return None
    require(entry.startswith(b"100644 blob ") and entry.count(b"\0") == 1,
            f"Missing or nonregular Git blob: {path}")
    require(entry.split(b"\t", 1)[1] == path.encode() + b"\0", "Unexpected tree path")
    return git("show", f"{ref}:{path}", root=root)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(data):
    return (json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode()


def ancestor(old, new):
    return subprocess.run(["git", "-C", str(ROOT), "merge-base", "--is-ancestor", old, new],
                          timeout=30, check=False).returncode == 0


def validate_receipt(r):
    require(set(r) == {"schema", "operation", "channel", "source_sha", "live_sha",
                       "tool_sha", "release_id", "prepared_at"}, "Unexpected release receipt")
    require(r["schema"] == 1 and r["channel"] in OPERATIONS.get(r["operation"], set()),
            "Invalid operation/channel")
    for key in ("source_sha", "live_sha", "tool_sha"):
        require(isinstance(r[key], str) and SHA.fullmatch(r[key]), f"Invalid {key}")
    require(isinstance(r["prepared_at"], str) and
            re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", r["prepared_at"]),
            "Invalid preparation timestamp")
    if r["channel"] == "patient":
        require(r["release_id"] == "", "Patient release is identified by its source SHA")
    elif r["operation"] == "stage_android":
        require(release.ANDROID_SHELL_PATTERN.fullmatch(r["release_id"]), "App version must match vNNN")
    else:
        release.validate_release_id(r["release_id"])
    return r


def verify_refs(r, *, check_tool=True):
    validate_receipt(r)
    main = git("rev-parse", "refs/remotes/origin/main").decode().strip()
    live = git("rev-parse", "refs/remotes/origin/pages-live").decode().strip()
    require(live == r["live_sha"], "Live base changed; prepare a new candidate")
    require(ancestor(r["tool_sha"], main), "Tool source is not on protected main")
    target = live if r["operation"] in {"rollback", "promote"} else main
    require(ancestor(r["source_sha"], target), "Source is outside the approved history")
    if r["operation"] == "rollback":
        require(r["source_sha"] != live, "Rollback requires an earlier live snapshot")
    if r["operation"] == "promote":
        require(r["source_sha"] == live, "Colleague promotion must use an existing live release")
    if check_tool:
        for path in (GATE, RELEASE_PR, "release-pipeline/kgg_pages_release.py",
                     "release-pipeline/release_pipeline.py",
                     "release-pipeline/kgg_patient_gpt_write_gate.py"):
            require(blob(r["tool_sha"], path) == blob(main, path), "Release tooling drift; restage")
    return main


def patient_payload(source, live, *, rollback=False):
    with tempfile.TemporaryDirectory() as tmp:
        dst = Path(tmp)
        stage_local_runtime(ROOT, source, dst, monotonic() + 90)
        for name in ("icon-maskable.svg", "ios-start.html"):
            data = blob(source, name, optional=True)
            if data is not None:
                (dst / name).write_bytes(data)
        html = (dst / "index.html").read_text(encoding="utf-8")
        worker = (dst / "service-worker.js").read_text(encoding="utf-8")
        canonical_direct_first_load_modules(html, worker, dst, expected_modules=tuple(
            name for name in DIRECT_FIRST_LOAD_MODULES if name != "patient-storage-scope.js"))
        payload = {p.relative_to(dst).as_posix(): blob(source, p.relative_to(dst).as_posix())
                   for p in dst.rglob("*") if p.is_file()}
    # A same-version asset fix must still invalidate the old service worker.
    changed = {p for p, data in payload.items() if blob(live, p, optional=True) != data}
    require(changed, "Patient runtime is already live")
    cache = lambda b: re.search(rb"const CACHE_NAME = '([^']+)';", b)
    before, after = cache(blob(live, "service-worker.js")), cache(payload["service-worker.js"])
    require(before and after and before.group(1) != after.group(1),
            "Patient runtime changed without a distinct cache identity")
    version = lambda b: re.search(rb"const APP_VERSION = '([0-9]+)';", b)
    old_version, new_version = version(blob(live, "service-worker.js")), version(payload["service-worker.js"])
    require(old_version and new_version and
            (rollback or int(new_version.group(1)) >= int(old_version.group(1))),
            "Patient downgrade requires explicit rollback")
    return payload


def therapist_payload(r):
    live, source, op, profile, rid = (r[k] for k in
        ("live_sha", "source_sha", "operation", "channel", "release_id"))
    before = json.loads(blob(live, CANONICAL))
    with tempfile.TemporaryDirectory() as tmp:
        dst = Path(tmp)
        manifest = dst / CANONICAL
        legacy = dst / LEGACY
        releases = dst / "therapist-app/releases/web"
        manifest.parent.mkdir(parents=True)
        manifest.write_bytes(blob(live, CANONICAL))
        legacy.write_bytes(blob(live, LEGACY))
        candidate = dst / DIRECT[0]
        candidate.parent.mkdir(parents=True)
        direct = {}
        new_artifacts = {}
        with patch.multiple(release, ROOT=dst, MANIFEST=manifest,
                            LEGACY_MANIFEST=legacy, RELEASES=releases,
                            LEGACY_ADMIN=dst / release.LEGACY_ADMIN.relative_to(ROOT),
                            LEGACY_COLLEAGUE=dst / release.LEGACY_COLLEAGUE.relative_to(ROOT),
                            utc_now=lambda: r["prepared_at"]):
            if op == "stage_admin":
                require(rid != "v389", "Legacy release ID cannot be reused")
                require(not git("ls-tree", live, "--", f"therapist-app/releases/web/{rid}"),
                        "Immutable live release ID already exists")
                direct = {p: blob(source, p) for p in DIRECT}
                join_page = blob(source, JOIN_PAGE, optional=True)
                if join_page is not None:
                    direct[JOIN_PAGE] = join_page
                version = json.loads(direct[DIRECT[1]])
                require(version["sha256"] == digest(direct[DIRECT[0]]),
                        "Source HTML/version hash mismatch")
                require(version["versionCode"] >= json.loads(blob(live, DIRECT[1]))["versionCode"],
                        "Admin downgrade requires explicit rollback")
                candidate.write_bytes(direct[DIRECT[0]])
                if git("ls-tree", source, "--", f"therapist-app/releases/web/{rid}"):
                    # Reuse prepared Main artifacts, never regenerate immutable bytes.
                    for name in ("release.json", "admin.html", "colleague.html"):
                        target = releases / rid / name
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes(blob(source, target.relative_to(dst).as_posix()))
                    metadata = release.load_release(rid)
                    require(metadata["releaseId"] == rid and metadata["versionName"] == version["versionName"],
                            "Prepared release identity mismatch")
                    source_admin = json.loads(blob(source, CANONICAL))["channels"]["admin"]
                    require(source_admin["releaseId"] == rid, "Prepared source does not select this admin release")
                    admin = (releases / rid / "admin.html").read_bytes()
                    colleague = (releases / rid / "colleague.html").read_bytes()
                    require(admin == direct[DIRECT[0]], "Prepared Admin is not the pinned source HTML")
                    release.validate_html(admin.decode(), "Admin candidate")
                    release.validate_release_version_identity(admin.decode(), version["versionName"])
                    require(release.derive_colleague(admin.decode()).encode() == colleague,
                            "Prepared colleague profile differs from canonical transform")
                    for name, data in (("admin", admin), ("colleague", colleague)):
                        entry = release.validate_manifest_channel(
                            dict(metadata["profiles"][name], rolloutCode=0), name)
                        require(entry["releaseId"] == rid and entry["sha256"] == digest(data) and
                                entry["url"] == f"{release.PAGES_BASE}/{rid}/{name}.html",
                                "Prepared artifact identity/hash mismatch")
                    current = release.ensure_schema_v2(release.load_json(manifest))
                    entry = dict(metadata["profiles"]["admin"])
                    entry.update(rolloutCode=release.next_rollout(current["channels"]["admin"]),
                                 previousReleaseId=current["channels"]["admin"]["releaseId"],
                                 releasedAt=r["prepared_at"])
                    current["channels"]["admin"] = entry
                    current["adminHtmlUrl"], current["adminSha256"] = entry["url"], entry["sha256"]
                    current["notes"] = f"Admin beta {rid}: {metadata['notes']}"
                    release.write_update_manifests(current)
                else:
                    spec = dst / "release.json"
                    spec.write_bytes(json_bytes({"releaseId": rid, "versionName": version["versionName"],
                                                  "notes": version["notes"]}))
                    release.prepare(candidate, spec)
                new_artifacts = {p.relative_to(dst).as_posix(): p.read_bytes()
                                 for p in (releases / rid).iterdir() if p.is_file()}
            else:
                if op == "rollback":
                    previous = json.loads(blob(source, CANONICAL))
                    require(previous["channels"][profile]["releaseId"] == rid,
                            "Rollback target does not match historical live channel")
                    if profile == "admin":
                        direct = {p: blob(source, p) for p in DIRECT}
                        require(json.loads(direct[DIRECT[1]])["sha256"] == digest(direct[DIRECT[0]]),
                                "Historical direct HTML hash mismatch")
                if rid == "v389":
                    paths = [release.LEGACY_ADMIN, release.LEGACY_COLLEAGUE]
                else:
                    paths = [releases / rid / n for n in ("release.json", "admin.html", "colleague.html")]
                for path in paths:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(blob(live, path.relative_to(dst).as_posix()))
                metadata = release.load_release(rid)
                for name in ("admin", "colleague"):
                    entry = metadata["profiles"][name]
                    path = entry["url"].removeprefix("https://kayus24.github.io/kgg/")
                    require(path.startswith("therapist-app/releases/") and
                            digest(blob(live, path)) == entry["sha256"],
                            "Immutable release profile hash mismatch")
                if op == "promote":
                    require(profile == "colleague", "Only the colleague channel can be promoted")
                    require(before["channels"]["colleague"]["releaseId"] != rid, "Release already active")
                    release.promote(rid)
                else:
                    release.rollback(profile, rid)
        after = json.loads(manifest.read_bytes())
        other = "colleague" if profile == "admin" else "admin"
        require(after["channels"][other] == before["channels"][other], "Other channel changed")
        require(after["channels"][profile]["rolloutCode"] > before["channels"][profile]["rolloutCode"],
                "Rollout counter must increase")
        for key in before:
            if is_apk_key(key):
                require(after[key] == before[key], "APK identity changed")
        require(release.project_legacy_manifest(after) == json.loads(legacy.read_bytes()),
                "Legacy manifest mismatch")
        if profile == "admin" and op == "stage_admin":
            entry = after["channels"]["admin"]
            require(entry["sha256"] == digest(direct[DIRECT[0]]), "Admin HTML differs from pinned source")
        return {CANONICAL: manifest.read_bytes(), LEGACY: legacy.read_bytes(), **direct, **new_artifacts}


def is_apk_key(key):
    return "apk" in key.lower() or "androidshell" in key.lower()


def android_payload(r):
    """Publish the app files that main prepared, without touching the web channels."""
    live, source, shell = r["live_sha"], r["source_sha"], r["release_id"]
    before, prepared = json.loads(blob(live, CANONICAL)), json.loads(blob(source, CANONICAL))
    number = lambda value: int(value.removeprefix("v"))
    require(prepared["latestAndroidShellVersion"] == shell, "Prepared source does not select this app version")
    require(number(shell) > number(before["latestAndroidShellVersion"]), "App version must increase")
    for profile in ("admin", "colleague"):
        old, new = before["channels"][profile], prepared["channels"][profile]
        # Otherwise the new app would replace its own page with the older live one.
        require(old["rolloutCode"] < new["rolloutCode"] or old["sha256"] == new["sha256"],
                f"Live {profile} page is newer than the one inside the app")
    after = {**{k: v for k, v in before.items() if not is_apk_key(k)},
             **{k: v for k, v in prepared.items() if is_apk_key(k)}}
    legacy = release.project_legacy_manifest(after)
    files = {CANONICAL: release.render_json_bytes(after), LEGACY: release.render_json_bytes(legacy)}
    for profile in ("admin", "colleague"):
        path = after[f"{profile}AndroidApkUrl"].removeprefix("https://kayus24.github.io/kgg/")
        require(path.startswith(f"therapist-app/releases/{shell}/android/") and ".." not in path, "Unexpected app file path")
        require(blob(live, path, optional=True) is None, "Immutable live app file already exists")
        files[path] = blob(source, path)
        require(digest(files[path]) == after[f"{profile}AndroidApkSha256"], "App file hash mismatch")
    return files


def payload(r):
    validate_receipt(r)
    if r["channel"] == "patient":
        return patient_payload(r["source_sha"], r["live_sha"], rollback=r["operation"] == "rollback")
    if r["operation"] == "stage_android":
        return android_payload(r)
    return therapist_payload(r)


def plan(r):
    files = payload(r)
    # Bootstrap the existing required gate onto the publication branch.
    # Only the exact protected-main workflow bytes are allowed.
    for path in (GATE, RELEASE_PR):
        files[path] = blob(r["tool_sha"], path)
    files[RECEIPT] = json_bytes(r)
    return {p: data for p, data in files.items() if blob(r["live_sha"], p, optional=True) != data}


def verify(head, base):
    require(SHA.fullmatch(head) and SHA.fullmatch(base), "Exact SHAs required")
    r = validate_receipt(json.loads(blob(head, RECEIPT)))
    require(r["live_sha"] == base, "Receipt does not bind to PR base")
    verify_refs(r)
    parents = git("show", "-s", "--format=%P", head).decode().split()
    require(parents == [base], "Promotion must be one commit directly on the live base")
    expected = plan(r)
    changed = {p.decode() for p in git("diff", "--no-renames", "--name-only", "-z", base, head).split(b"\0") if p}
    require(changed == set(expected), "Unexpected or missing promotion paths")
    for p, data in expected.items():
        require(blob(head, p) == data, f"Promotion content mismatch: {p}")
    return {"status": "PASS", "channel": r["channel"], "head": head, "files": sorted(changed)}


def stage(r, destination):
    verify_refs(r)
    destination = destination.resolve()
    require(git("rev-parse", "HEAD", root=destination).decode().strip() == r["live_sha"],
            "Destination is not at pinned live base")
    branch = git("branch", "--show-current", root=destination).decode().strip()
    require(branch.startswith("pages-release/"), "Destination must be an isolated release candidate branch")
    require(not git("status", "--porcelain", root=destination), "Destination is not clean")
    files = plan(r)
    for p, data in files.items():
        target = destination / p
        require(target.resolve() == target, "Unsafe destination path")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return {"status": "STAGED_NOT_PUBLISHED", "channel": r["channel"], "files": sorted(files)}


def resolve_rollback(live, channel, rid, builds):
    require(SHA.fullmatch(live) and channel in {"admin", "colleague"}, "Invalid rollback lookup")
    release.validate_release_id(rid)
    for sha in builds:
        if not SHA.fullmatch(sha) or sha == live or not ancestor(sha, live):
            continue
        data = blob(sha, CANONICAL, optional=True)
        if data and json.loads(data)["channels"][channel]["releaseId"] == rid:
            return sha
    raise PagesError("No matching successful historical Pages build; provide exact source_sha and live_sha")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    s = sub.add_parser("stage")
    for arg in ("operation", "channel", "source-sha", "live-sha", "tool-sha", "destination"):
        s.add_argument("--" + arg, required=True)
    s.add_argument("--release-id", default="")
    v = sub.add_parser("verify")
    v.add_argument("--head", required=True)
    v.add_argument("--base", required=True)
    lookup = sub.add_parser("resolve-rollback")
    for arg in ("live-sha", "channel", "release-id", "builds"):
        lookup.add_argument("--" + arg, required=True)
    args = parser.parse_args()
    if args.command == "resolve-rollback":
        print(resolve_rollback(args.live_sha, args.channel, args.release_id,
                               Path(args.builds).read_text().splitlines()))
    elif args.command == "verify":
        print(json.dumps(verify(args.head, args.base)))
    else:
        r = {"schema": 1, **{k: getattr(args, k) for k in
              ("operation", "channel", "source_sha", "live_sha", "tool_sha", "release_id")},
             "prepared_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        print(json.dumps(stage(r, Path(args.destination))))


if __name__ == "__main__":
    try:
        main()
    except (PagesError, GateError, release.ReleaseError, subprocess.SubprocessError, ValueError, OSError) as exc:
        raise SystemExit(f"Pages release blocked: {exc}")
