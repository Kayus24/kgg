#!/usr/bin/env python3
"""Run a bounded synthetic Therapist HTML UI test through the modular kgg_gpt_write_gate."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from subprocess import Popen
from zipfile import ZipFile

import kgg_brain_relay_worker as relay
import kgg_gpt_write_gate as therapist_gate
import kgg_patient_gpt_write_gate as local_io
import kgg_patient_local_test as shared_loop
from kgg_git_environment import sanitized_git_environment


SCHEMA = "kgg.therapist-local-test/v1"
PROFILE = "playwright-therapist-bank-toggle-accessible-name"
HARNESS = Path(__file__).with_name("kgg_therapist_bank_toggle_accessibility_playwright.cjs")
PHASES = ("red", "green", "replay")
PASS_EXITS = dict(zip(PHASES, (1, 0, 0)))
PHASE_PROOF = {
    f"{phase}/{name}"
    for phase in PHASES
    for name in ("browser.log", "result.json", "initial.png", "post-tap.png")
}
MAX_ATTEMPTS = 3
RUN_SECONDS = 150
TERMINAL = {"PASS", "FAIL", "BLOCKED", "TIMEOUT", "UNKNOWN"}


class TherapistTestStopped(therapist_gate.GateError):
    pass


def now():
    return datetime.now(timezone.utc)


def fingerprint(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def git_sha(root: Path = therapist_gate.ROOT) -> str:
    return local_io.git_sha(root)


def run_dir(root: Path, sha: str, attempt: int) -> Path:
    if not re.fullmatch(r"[0-9a-f]{40}", sha) or attempt not in range(1, MAX_ATTEMPTS + 1):
        therapist_gate.fail("exact base SHA and repair attempt 1–3 required")
    path = root.resolve() / "tmp" / "kgg-therapist-local-test" / sha / f"bank-toggle-{attempt}"
    if path.resolve() != path:
        therapist_gate.fail("therapist local test path escaped its canonical directory")
    return path


def notice_content(directory: Path, result: dict) -> str:
    return (
        f"KGG {result['run_id']} {result['status']}\n"
        f"Base SHA {result['base_sha']}\n"
        f"Evidence SHA-256 {fingerprint(directory / 'result.json')}\n"
        "ENDE notice\n"
    )


def write_notice(directory: Path, result: dict) -> None:
    path = directory / "notice.md"
    pending = directory / "notice.pending"
    with pending.open("x", encoding="utf-8", newline="\n") as output:
        output.write(notice_content(directory, result))
        output.flush()
        os.fsync(output.fileno())
    os.replace(pending, path)


def with_readiness(record: dict, root: Path) -> dict:
    status = record["status"]
    focused = "NOT_RUN" if status == "PREFLIGHT" else status
    review = focused
    if focused == "PASS":
        if git_sha(root) != record["base_sha"] or fingerprint(HARNESS) != record["harness_sha256"]:
            review = "BLOCKED"
            record = {**record, "review_blocker": "source_or_test_harness_changed"}
    changed = record.get("changed") or ["kgg-update/src/patches/v000-synthetic.html", "kgg-update/index.html", "kgg-update/version.json"]
    preview_route = shared_loop.select_preview_route("therapist", changed, ci_status="NOT_RUN")
    return {
        **record,
        "diagnosis": shared_loop.build_diagnosis(record),
        "readiness": {
            "LOCAL_FOCUSED_PASS": focused,
            "PR_READY": review,
            "PREVIEW_ELIGIBLE": "NOT_RUN",
            "RELEASE_READY": "NOT_RUN",
        },
        "final_action": shared_loop.THERAPIST_HTML_PREVIEW_ACTION,
        "preview_route": preview_route,
    }


def preflight(payload: dict, schema: str, attempt: int, base_sha: str, root: Path = therapist_gate.ROOT) -> dict:
    if schema != SCHEMA:
        therapist_gate.fail("current therapist test schema required")
    if not isinstance(payload, dict):
        therapist_gate.fail("therapist payload must be a JSON object")
    if payload.get("target", "therapist") != "therapist":
        therapist_gate.fail("therapist local test requires target=therapist")
    gate_payload_raw = json.dumps(
        {k: v for k, v in payload.items() if k not in {"base_sha", "target"}},
        ensure_ascii=False,
    )
    validated = therapist_gate.validate_payload(gate_payload_raw)
    if PROFILE not in validated["required_tests"]:
        therapist_gate.fail("therapist payload must declare the fixed focused profile")
    current_sha = git_sha(root)
    if not re.fullmatch(r"[0-9a-f]{40}", str(base_sha or "")) or base_sha != current_sha:
        therapist_gate.fail("therapist local candidate requires the exact current worktree HEAD")
    digest = therapist_gate.patch_hash(validated)
    directory = run_dir(root, current_sha, attempt)
    confirmation = {
        "schema": SCHEMA,
        "target": "therapist",
        "test_data": "synthetic",
        "base_sha": current_sha,
        "request_id": validated["request_id"],
        "patch_sha256": digest,
        "approval_phrase": "",
    }
    return with_readiness({
        "schema": SCHEMA,
        "profile": PROFILE,
        "status": "PREFLIGHT",
        "confirmation": confirmation,
        "run_id": f"{directory.parent.name}-{directory.name}",
        "result_file": str(directory / "notice.md"),
        "test_plan": {
            "paths": ["kgg-update/src/", "kgg-update/index.html", "kgg-update/version.json"],
            "phases": list(PHASES),
            "harness_sha256": fingerprint(HARNESS),
            "evidence_file": str(directory / "result.json"),
            "apk_required": False,
        },
        "preview_status": "NOT_RUN",
    }, root)


def stage_therapist_baseline(root: Path, sha: str, destination: Path, deadline: datetime) -> dict:
    remaining = (deadline - now()).total_seconds()
    if remaining <= 0:
        raise subprocess.TimeoutExpired("therapist baseline", RUN_SECONDS)
    data = subprocess.check_output(
        ["git", "archive", "--format=zip", sha, "--", "kgg-update/index.html", "kgg-update/version.json"],
        cwd=root,
        timeout=remaining,
        env=sanitized_git_environment(),
    )
    with ZipFile(io.BytesIO(data)) as archive:
        for name in archive.namelist():
            if name.endswith("/"):
                continue
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.read(name))
    return json.loads((destination / "kgg-update" / "version.json").read_text(encoding="utf-8"))


def build_isolated_therapist_candidate(validated: dict, baseline: Path, candidate: Path, root: Path) -> tuple[list[str], dict]:
    """Use kgg_gpt_write_gate.plan_modular_patch in memory and write ONLY into the isolated candidate dir."""
    repo_root = therapist_gate.ROOT.resolve()
    if root.resolve() != repo_root:
        raise TherapistTestStopped("therapist_builder_root_mismatch")
    dirty = subprocess.check_output(
        ["git", "status", "--porcelain", "--", "kgg-update/"],
        cwd=repo_root,
        text=True,
        env=sanitized_git_environment(),
    ).strip()
    if dirty:
        raise TherapistTestStopped("therapist_source_dirty_in_worktree")
    planned, report = therapist_gate.plan_modular_patch(validated)
    shutil.copytree(baseline, candidate)
    changed: list[str] = []
    for planned_path, content in planned.items():
        rel = planned_path.resolve().relative_to(repo_root).as_posix()
        target = candidate / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        changed.append(rel)
    version_meta = json.loads((candidate / "kgg-update" / "version.json").read_text(encoding="utf-8"))
    index_sha = fingerprint(candidate / "kgg-update" / "index.html")
    if version_meta.get("sha256") != index_sha:
        raise TherapistTestStopped("therapist_version_sha_mismatch")
    return sorted(changed), {**report, "versionCode": version_meta["versionCode"], "indexSha256": index_sha}


def browser_phase(directory: Path, phase: str, source: Path, record: dict, exits: dict, deadline: datetime) -> None:
    if fingerprint(HARNESS) != record["harness_sha256"]:
        raise TherapistTestStopped("test_harness_changed")
    remaining = (deadline - now()).total_seconds()
    if remaining <= 0:
        raise subprocess.TimeoutExpired(phase, RUN_SECONDS)
    destination = directory / "proof" / phase
    destination.mkdir()
    env = os.environ.copy()
    env.pop("NODE_OPTIONS", None)
    env.pop("NODE_PATH", None)
    with (destination / "browser.log").open("xb") as output:
        completed = subprocess.run(
            ["node", str(HARNESS), str(source), str(destination)],
            cwd=destination,
            env=env,
            timeout=remaining,
            stdout=output,
            stderr=subprocess.STDOUT,
        )
    exits[phase] = completed.returncode
    result_path = destination / "result.json"
    if not result_path.is_file():
        raise TherapistTestStopped("browser_evidence_unavailable")
    result = json.loads(result_path.read_text(encoding="utf-8"))
    mobile_shots = {
        label: fingerprint(destination / name)
        for label, name in (("initial", "initial.png"), ("postTap", "post-tap.png"))
    }
    tablet_shots = {
        label: fingerprint(destination / name)
        for label, name in (("initial", "tablet-initial.png"), ("postTap", "tablet-post-tap.png"))
    }
    if (
        result.get("servedSha256") != fingerprint(source / "kgg-update" / "index.html")
        or result.get("screenshotSha256") != mobile_shots
        or mobile_shots["initial"] == mobile_shots["postTap"]
        or result.get("tabletScreenshotSha256") != tablet_shots
        or tablet_shots["initial"] == tablet_shots["postTap"]
        or result.get("bankToggledAfterClick") is not True
    ):
        raise TherapistTestStopped("browser_evidence_mismatch")
    observed = completed.returncode, result.get("status"), result.get("matchedButtons")
    if observed == (1, "FAIL", 0):
        if phase != "red":
            raise TherapistTestStopped("candidate_assertion_failed")
    elif observed == (0, "PASS", 1):
        if phase == "red":
            raise TherapistTestStopped("baseline_did_not_reproduce")
    else:
        raise TherapistTestStopped("browser_outcome_inconsistent")


def finish(directory: Path, record: dict, status: str, reason: str, exits: dict) -> dict:
    result = {
        **record,
        "status": status,
        "reason": reason,
        "exit_codes": exits,
        "finished_at": now().isoformat(),
        "proof_sha256": local_io.local_byte_hashes(directory / "proof"),
    }
    local_io.write_local_receipt(directory / "result.json", result)
    write_notice(directory, result)
    return result


def evidence(directory: Path, root: Path = therapist_gate.ROOT) -> dict:
    if not directory.exists():
        return with_readiness({"status": "NOT_RUN"}, root)
    result_path = directory / "result.json"
    path = result_path if result_path.is_file() else directory / "request.json"
    try:
        if path.resolve() != path:
            therapist_gate.fail("unsafe therapist test receipt")
        record = json.loads(path.read_text(encoding="utf-8"))
        if (record["schema"], record["run_id"], record["base_sha"]) != (
            SCHEMA, f"{directory.parent.name}-{directory.name}", directory.parent.name,
        ):
            therapist_gate.fail("stale therapist test receipt")
        if path == result_path:
            if record["status"] not in TERMINAL or local_io.local_byte_hashes(directory / "proof") != record["proof_sha256"]:
                therapist_gate.fail("therapist test evidence mismatch")
            if record["status"] == "PASS":
                if (
                    record["profile"] != PROFILE
                    or record["exit_codes"] != PASS_EXITS
                    or not PHASE_PROOF.issubset(record["proof_sha256"])
                    or record.get("version_code_after", 0) <= record.get("version_code_before", 0)
                ):
                    therapist_gate.fail("therapist phase or version evidence is incomplete")
            notice = directory / "notice.md"
            record["notice_ready"] = (
                notice.resolve() == notice
                and notice.is_file()
                and notice.read_bytes() == notice_content(directory, record).encode("utf-8")
            )
        else:
            start_path = directory / "start.json"
            if start_path.is_file() and start_path.resolve() == start_path:
                worker_rec = json.loads(start_path.read_text(encoding="utf-8"))
                if worker_rec["run_id"] == record["run_id"]:
                    record["pid"] = worker_rec["pid"]
            if now() >= datetime.fromisoformat(record["deadline"]):
                record.update(status="UNKNOWN", reason="deadline_without_terminal_receipt")
            record = {key: value for key, value in record.items() if key not in {"payload", "approval"}}
        return with_readiness(record, root)
    except (therapist_gate.GateError, local_io.GateError, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        return with_readiness({"status": "UNKNOWN", "reason": "test_receipt_unavailable_or_invalid"}, root)


def start(payload: dict, approval: dict, schema: str, attempt: int, base_sha: str, root: Path = therapist_gate.ROOT) -> dict:
    if therapist_gate.contains_hidden_unicode_smuggling(json.dumps(approval, ensure_ascii=False)):
        therapist_gate.fail("therapist confirmation contains hidden Unicode smuggling characters")
    plan = preflight(payload, schema, attempt, base_sha, root)
    confirmation = plan["confirmation"]
    if approval != {**confirmation, "approval_phrase": therapist_gate.MAIN_APPROVAL_PHRASE}:
        therapist_gate.fail("exact authorized therapist patch required")
    sha, job_id, patch = (confirmation[key] for key in ("base_sha", "request_id", "patch_sha256"))
    directory = run_dir(root, sha, attempt)
    approach_sha = hashlib.sha256(str(payload.get("patch_content") or "").encode("utf-8")).hexdigest()
    harness_sha = plan["test_plan"]["harness_sha256"]

    if not directory.exists():
        for previous in range(1, attempt):
            prev = evidence(run_dir(root, sha, previous), root)
            if (
                prev["status"] != "FAIL"
                or prev.get("reason") != "candidate_assertion_failed"
                or prev.get("harness_sha256") != harness_sha
            ):
                therapist_gate.fail("repair requires the previous verified candidate assertion failure and unchanged test")
            if prev.get("approach_sha256") == approach_sha:
                therapist_gate.fail("repair duplicates a previous patch")

    directory.parent.mkdir(parents=True, exist_ok=True)
    try:
        directory.mkdir()
    except FileExistsError:
        existing = evidence(directory, root)
        if existing.get("patch_sha256", patch) != patch:
            therapist_gate.fail("repair attempt is already reserved for a different patch")
        return existing

    started = now()
    record = {
        "schema": SCHEMA,
        "job_id": job_id,
        "run_id": plan["run_id"],
        "base_sha": sha,
        "patch_sha256": patch,
        "approach_sha256": approach_sha,
        "harness_sha256": harness_sha,
        "profile": PROFILE,
        "attempt": attempt,
        "status": "RUNNING",
        "preview_status": "NOT_RUN",
        "started_at": started.isoformat(),
        "deadline": (started + timedelta(seconds=RUN_SECONDS)).isoformat(),
        "result_file": plan["result_file"],
        "test_plan": plan["test_plan"],
    }
    local_io.write_local_receipt(directory / "request.json", {**record, "payload": payload, "approval": approval})
    try:
        worker_proc = Popen(
            [sys.executable, str(Path(__file__).resolve()), "worker", "--base-sha", sha, "--attempt", str(attempt)],
            cwd=root,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except OSError:
        (directory / "proof").mkdir()
        return with_readiness(finish(directory, record, "BLOCKED", "worker_start_unavailable", {}), root)
    return with_readiness({**record, "pid": worker_proc.pid}, root)


def worker(directory: Path, root: Path = therapist_gate.ROOT) -> dict:
    request = json.loads((directory / "request.json").read_text(encoding="utf-8"))
    with (directory / "worker.lock").open("x", encoding="utf-8"):
        pass
    payload, approval = request.pop("payload"), request.pop("approval")
    record = {**request, "pid": os.getpid()}
    local_io.write_local_receipt(directory / "start.json", record)
    (directory / "proof").mkdir()
    exits: dict[str, int] = {}
    deadline = datetime.fromisoformat(record["deadline"])
    try:
        validated = therapist_gate.validate_payload(
            json.dumps({k: v for k, v in payload.items() if k not in {"base_sha", "target"}}, ensure_ascii=False)
        )
        if git_sha(root) != record["base_sha"] or therapist_gate.patch_hash(validated) != record["patch_sha256"]:
            raise TherapistTestStopped("stale_source_or_patch")
        if not shutil.which("node"):
            raise FileNotFoundError("node")
        baseline = directory / "baseline"
        candidate = directory / "candidate"
        base_ver = stage_therapist_baseline(root, record["base_sha"], baseline, deadline)
        record["version_code_before"] = int(base_ver["versionCode"])
        browser_phase(directory, "red", baseline, record, exits, deadline)
        changed, report = build_isolated_therapist_candidate(validated, baseline, candidate, root)
        record["changed"] = changed
        record["version_code_after"] = int(report["versionCode"])
        record["patch_id"] = str(report["patchId"])
        record["candidate_index_sha256"] = str(report["indexSha256"])
        if record["version_code_after"] <= record["version_code_before"]:
            raise TherapistTestStopped("therapist_version_not_incremented")
        for phase in PHASES[1:]:
            browser_phase(directory, phase, candidate, record, exits, deadline)
        if git_sha(root) != record["base_sha"] or fingerprint(candidate / "kgg-update" / "index.html") != record["candidate_index_sha256"]:
            raise TherapistTestStopped("source_or_candidate_changed_during_test")
        status, reason = "PASS", "red_green_unchanged_replay"
    except subprocess.TimeoutExpired:
        status, reason = "TIMEOUT", "test_deadline"
    except (FileNotFoundError, PermissionError):
        status, reason = "BLOCKED", "test_dependency_or_permission"
    except TherapistTestStopped as exc:
        reason = str(exc)
        status = "FAIL" if reason == "candidate_assertion_failed" else "UNKNOWN"
    except (therapist_gate.GateError, local_io.GateError, OSError, subprocess.SubprocessError, ValueError, KeyError):
        status, reason = "UNKNOWN", "test_execution_unconfirmed"
    return finish(directory, record, status if status in TERMINAL else "UNKNOWN", reason, exits)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["preflight", "start", "status", "evidence", "worker"])
    parser.add_argument("--base-sha", required=True)
    parser.add_argument("--attempt", type=int, default=1)
    parser.add_argument("--schema")
    parser.add_argument("--payload-file", type=Path)
    parser.add_argument("--approval-file", type=Path)
    args = parser.parse_args()
    try:
        directory = run_dir(therapist_gate.ROOT, args.base_sha, args.attempt)
        if args.mode in {"preflight", "start"}:
            payload = local_io.local_json_input(args.payload_file)
            record = (
                preflight(payload, args.schema, args.attempt, args.base_sha)
                if args.mode == "preflight"
                else start(payload, local_io.local_json_input(args.approval_file), args.schema, args.attempt, args.base_sha)
            )
        elif args.mode == "worker":
            worker(directory)
            record = evidence(directory)
        else:
            record = evidence(directory)
        status = record["status"]
        if args.mode != "evidence":
            record = {key: value for key, value in record.items() if key != "proof_sha256"}
        record["supervisor_state"] = relay.supervisor_state_for({
            "plan_ready": status != "NOT_RUN",
            "child_running": status == "RUNNING",
            "result_pending": status in {"PASS", "FAIL"},
            "blocked": status in {"BLOCKED", "UNKNOWN", "TIMEOUT"},
        })
        print(json.dumps(record, sort_keys=True))
        return 0 if status in {"PREFLIGHT", "RUNNING", "PASS"} else 1
    except (therapist_gate.GateError, local_io.GateError, OSError, ValueError, subprocess.SubprocessError):
        print(json.dumps({"status": "BLOCKED", "reason": "test_start_or_input_rejected"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
