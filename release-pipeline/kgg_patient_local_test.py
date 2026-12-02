#!/usr/bin/env python3
"""Run the fixed synthetic patient settings test through the local KGG write gate."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import shutil
import subprocess
from subprocess import Popen
import sys

import kgg_brain_relay_worker as relay
import kgg_patient_gpt_write_gate as gate


SCHEMA = "kgg.patient-local-test/v1"
PROFILE = "playwright-card-settings-accessible-name"
HARNESS = Path(__file__).with_name("kgg_patient_card_settings_accessibility_playwright.cjs")
PATIENT_FILE = "patient-card-settings.js"
PROFILES = {
    PROFILE: {
        "slug": "card-settings",
        "patient_file": PATIENT_FILE,
        "harness": HARNESS,
        "action_flag": "settingsSheetVisibleAfterTap",
    },
    "playwright-lang-switch-accessible-name": {
        "slug": "lang-switch",
        "patient_file": "collapse-cards.js",
        "harness": Path(__file__).with_name("kgg_patient_lang_switch_accessibility_playwright.cjs"),
        "action_flag": "languageToggledAfterTap",
    },
}
PHASES = ("red", "green", "replay")
PASS_EXITS = dict(zip(PHASES, (1, 0, 0)))
PHASE_PROOF = {f"{phase}/{name}" for phase in PHASES
               for name in ("browser.log", "result.json", "initial.png", "post-tap.png")}


def profile_spec(profile_name=PROFILE):
    spec = PROFILES.get(profile_name)
    if spec is None:
        gate.fail("unsupported patient test profile")
    return spec


def resolve_profile_from_payload(payload):
    required = payload.get("required_tests")
    if not isinstance(required, list) or len(required) != 1 or required[0] not in PROFILES:
        gate.fail("the fixed patient profiles cannot certify other patient changes")
    profile_name = required[0]
    spec = PROFILES[profile_name]
    if {op["path"] for op in payload["operations"]} != {spec["patient_file"]}:
        gate.fail("the fixed patient profiles cannot certify other patient changes")
    return profile_name, spec
FINAL_ACTION = {
    "route": "patient_pr_preview",
    "workflow": ".github/workflows/kgg-patient-pr-preview.yml",
    "trigger": "workflow_run",
    "fallback_operation": "submitKggVerifiedPatientPrPreview",
    "operation": "submitKggVerifiedPatientPrPreview",
    "apk_required": False,
    "requires": ["open_same_repo_kgg_no_release_pr",
                 "exact_pr_head_and_current_main",
                 "successful_current_required_gate",
                 "bounded_patient_preview_scope"],
}
THERAPIST_HTML_PREVIEW_ACTION = {
    "route": "therapist_html_pr_preview",
    "workflow": ".github/workflows/kgg-verified-pr-auto-preview.yml",
    "trigger": "workflow_run",
    "fallback_mode": "workflow_dispatch",
    "apk_required": False,
    "requires": ["open_same_repo_kgg_no_release_pr",
                 "editable_therapist_src_and_rebuilt_index",
                 "incremented_version_code",
                 "successful_current_admin_beta_validation"],
}
PATIENT_PREVIEW_SUPPORT_RE = re.compile(
    r"docs/kgg-patient-gpt-source(?:-index\.json|/chunk-[0-9]+\.md)"
    r"|release-pipeline/kgg_patient_[a-z0-9_]+_smoke\.js"
    r"|release-pipeline/kgg_dual_device_package\.js"
    r"|release-pipeline/kgg_pwa_contract_smoke\.py"
    r"|\.github/workflows/kgg-patient-ui-parity\.yml"
    r"|docs/kgg-custom-gpt-resource-manifest\.json"
    r"|docs/kgg-patient-custom-gpt-editor-snapshot\.json"
    r"|docs/kgg-patient-custom-gpt-knowledge-testing\.md"
    r"|kgg-plugin/references/architecture/source-hashes\.json"
    r"|kgg-plugin/references/source-map\.md"
)
PATIENT_PREVIEW_BLOCKED_FILES = frozenset({"patient-storage-scope.js", "update-recovery.html"})


def select_preview_route(
    target,
    changed_paths,
    *,
    has_no_release_label=False,
    ci_status="NOT_RUN",
    base_is_current_main=False,
):
    """Deterministically choose an existing isolated preview route or fail closed."""
    paths = [str(p).replace("\\", "/").strip() for p in (changed_paths or []) if str(p).strip()]
    if not paths:
        return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                "reason": "empty_changed_paths"}
    if any(p.startswith("android-wrapper/") for p in paths):
        return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": True,
                "reason": "android_wrapper_requires_separate_apk_gate"}
    if target == "patient":
        if len(paths) > 20:
            return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                    "reason": "patient_preview_exceeds_20_file_limit"}
        runtime_paths = [p for p in paths if not PATIENT_PREVIEW_SUPPORT_RE.fullmatch(p)]
        if not runtime_paths:
            return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                    "reason": "no_patient_runtime_changes_in_scope"}
        invalid = [p for p in runtime_paths
                   if "/" in p or not gate.allowed_patient_path(p) or p in PATIENT_PREVIEW_BLOCKED_FILES]
        if invalid or len(runtime_paths) > 4:
            return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                    "reason": "patient_preview_scope_rejected", "rejected_paths": invalid}
        action = dict(FINAL_ACTION)
    elif target == "therapist":
        has_src = any(p.startswith("kgg-update/src/") for p in paths)
        if not has_src:
            return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                    "reason": "therapist_preview_requires_editable_kgg_update_src"}
        if "kgg-update/index.html" not in paths or "kgg-update/version.json" not in paths:
            return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                    "reason": "therapist_preview_requires_rebuilt_index_and_version_json"}
        allowed_therapist = lambda p: (
            p.startswith("kgg-update/src/")
            or p in {"kgg-update/index.html", "kgg-update/version.json"}
        )
        invalid = [p for p in paths if not allowed_therapist(p)]
        if invalid:
            return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                    "reason": "therapist_preview_scope_rejected", "rejected_paths": invalid}
        action = dict(THERAPIST_HTML_PREVIEW_ACTION)
    else:
        return {"route": "NOT_ELIGIBLE", "preview_eligible": "BLOCKED", "apk_required": False,
                "reason": "unsupported_preview_target"}

    blockers = []
    if not has_no_release_label:
        blockers.append("missing_kgg_no_release_label")
    if not base_is_current_main:
        blockers.append("base_not_current_main")
    if ci_status == "PASS":
        eligible = "PASS" if not blockers else "BLOCKED"
    elif ci_status == "NOT_RUN":
        eligible = "NOT_RUN" if not blockers else "BLOCKED"
        blockers.append("required_ci_not_run")
    else:
        eligible = "BLOCKED"
        blockers.append(f"required_ci_{str(ci_status).lower()}")
    return {
        "route": action["route"],
        "workflow": action["workflow"],
        "trigger": action["trigger"],
        "apk_required": False,
        "preview_eligible": eligible,
        "blockers": blockers,
        "action": action,
    }
MAX_ATTEMPTS = 3
RUN_SECONDS = 110
TERMINAL = {"PASS", "FAIL", "BLOCKED", "TIMEOUT", "UNKNOWN"}


class TestStopped(gate.GateError):
    pass


def now():
    return datetime.now(timezone.utc)


def fingerprint(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def notice_content(directory, result):
    return (f"KGG {result['run_id']} {result['status']}\n"
            f"Base SHA {result['base_sha']}\n"
            f"Evidence SHA-256 {fingerprint(directory / 'result.json')}\n"
            "ENDE notice\n")


def run_dir(root, sha, attempt, profile=PROFILE):
    if not re.fullmatch(r"[0-9a-f]{40}", sha) or attempt not in range(1, MAX_ATTEMPTS + 1):
        gate.fail("exact base SHA and repair attempt 1–3 required")
    slug = profile_spec(profile)["slug"]
    path = root.resolve() / "tmp" / "kgg-patient-local-test" / sha / f"{slug}-{attempt}"
    if path.resolve() != path:
        gate.fail("local test path escaped its canonical directory")
    return path


def write_notice(directory, result):
    # PDC gptflow owns authorization, the verified destination, delivery and ACK.
    # The file is a wake-up signal. The receiver independently reads evidence.
    path = directory / "notice.md"
    pending = directory / "notice.pending"
    with pending.open("x", encoding="utf-8", newline="\n") as output:
        output.write(notice_content(directory, result))
        output.flush()
        os.fsync(output.fileno())
    os.replace(pending, path)


def build_diagnosis(record):
    status = record.get("status", "NOT_RUN")
    reason = str(record.get("reason") or "")
    attempt = record.get("attempt")
    attempts_remaining = (
        max(0, MAX_ATTEMPTS - attempt)
        if isinstance(attempt, int) and not isinstance(attempt, bool) and attempt > 0
        else MAX_ATTEMPTS
    )
    exits = record.get("exit_codes") if isinstance(record.get("exit_codes"), dict) else {}
    failed_phase = None
    for phase in PHASES:
        expected = PASS_EXITS[phase]
        if phase in exits and exits[phase] != expected:
            failed_phase = phase
            break
    if status == "PASS":
        return {
            "root_cause_class": "none",
            "failed_phase": None,
            "retry_allowed": False,
            "attempts_remaining": attempts_remaining,
            "next_safe_action": "ready_for_pr_review_and_protected_ci",
        }
    if status == "FAIL" and reason == "candidate_assertion_failed":
        return {
            "root_cause_class": "candidate_assertion_failed",
            "failed_phase": failed_phase or "green",
            "retry_allowed": attempts_remaining > 0,
            "attempts_remaining": attempts_remaining,
            "next_safe_action": (
                "prepare_distinct_minimal_patch_for_next_attempt"
                if attempts_remaining > 0 else "stop_max_retries_exceeded_classify_blocker"
            ),
        }
    if status in {"TIMEOUT", "UNKNOWN"}:
        return {
            "root_cause_class": reason or status.lower(),
            "failed_phase": failed_phase,
            "retry_allowed": False,
            "attempts_remaining": attempts_remaining,
            "next_safe_action": "reconcile_existing_receipt_and_process_without_relaunch",
        }
    if status == "BLOCKED":
        return {
            "root_cause_class": reason or "blocked",
            "failed_phase": failed_phase,
            "retry_allowed": False,
            "attempts_remaining": attempts_remaining,
            "next_safe_action": "resolve_dependency_or_authorization_blocker_first",
        }
    return {
        "root_cause_class": reason or status.lower(),
        "failed_phase": failed_phase,
        "retry_allowed": False,
        "attempts_remaining": attempts_remaining,
        "next_safe_action": "continue_or_start_authorized_preflight",
    }


def with_readiness(record, root):
    status = record["status"]
    focused = "NOT_RUN" if status == "PREFLIGHT" else status
    review = focused
    profile_name = record.get("profile") or PROFILE
    harness_path = PROFILES.get(profile_name, PROFILES[PROFILE])["harness"]
    if focused == "PASS":
        if gate.git_sha(root) != record["base_sha"] or fingerprint(harness_path) != record["harness_sha256"]:
            review = "BLOCKED"
            record = {**record, "review_blocker": "source_or_test_harness_changed"}
    return {**record, "diagnosis": build_diagnosis(record), "readiness": {
        "LOCAL_FOCUSED_PASS": focused,
        "PR_READY": review,
        # These stages are decided by the existing publisher and protected release gates.
        "PREVIEW_ELIGIBLE": "NOT_RUN",
        "RELEASE_READY": "NOT_RUN",
    }, "final_action": FINAL_ACTION}


def evidence(directory, root=gate.ROOT):
    if not directory.exists():
        return with_readiness({"status": "NOT_RUN"}, root)
    result_path = directory / "result.json"
    path = result_path if result_path.is_file() else directory / "request.json"
    try:
        if path.resolve() != path:
            gate.fail("unsafe test receipt")
        record = json.loads(path.read_text(encoding="utf-8"))
        if (record["schema"], record["run_id"], record["base_sha"]) != (
            SCHEMA, f"{directory.parent.name}-{directory.name}", directory.parent.name,
        ):
            gate.fail("stale test receipt")
        if path == result_path:
            if record["status"] not in TERMINAL or gate.local_byte_hashes(directory / "proof") != record["proof_sha256"]:
                gate.fail("test evidence mismatch")
            if record["status"] == "PASS":
                spec = profile_spec(record.get("profile"))
                if (record["exit_codes"] != PASS_EXITS
                        or not PHASE_PROOF.issubset(record["proof_sha256"])):
                    gate.fail("focused phase evidence is incomplete")
                candidate = gate.local_candidate_evidence(record["job_id"], root)
                authoring_receipt = gate.local_candidate_job(root, record["job_id"]) / "result.json"
                if (candidate["status"] != "COMPLETE" or candidate["base_sha"] != record["base_sha"]
                        or candidate["patch_sha256"] != record["patch_sha256"]
                        or set(candidate["changed"]) != {spec["patient_file"]}
                        or fingerprint(authoring_receipt) != record["authoring_receipt_sha256"]):
                    gate.fail("authoring evidence mismatch")
            notice = directory / "notice.md"
            record["notice_ready"] = (notice.resolve() == notice and notice.is_file()
                                      and notice.read_bytes() == notice_content(directory, record).encode("utf-8"))
        else:
            # A PID can be reused. Only a matching receipt proves completion.
            start = directory / "start.json"
            if start.is_file() and start.resolve() == start:
                worker = json.loads(start.read_text(encoding="utf-8"))
                if worker["run_id"] == record["run_id"]:
                    record["pid"] = worker["pid"]
            if now() >= datetime.fromisoformat(record["deadline"]):
                record.update(status="UNKNOWN", reason="deadline_without_terminal_receipt")
            record = {key: value for key, value in record.items() if key not in {"payload", "approval"}}
        return with_readiness(record, root)
    except (gate.GateError, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        return with_readiness({"status": "UNKNOWN", "reason": "test_receipt_unavailable_or_invalid"}, root)


def preflight(payload, schema, attempt, root=gate.ROOT):
    gate.reject_hidden_unicode_in_value(payload, "patient test payload")
    confirmation = gate.local_candidate_preflight(payload, root)
    if schema != SCHEMA:
        gate.fail("current test schema required")
    profile_name, spec = resolve_profile_from_payload(payload)
    directory = run_dir(root, confirmation["base_sha"], attempt, profile=profile_name)
    return with_readiness({
        "schema": SCHEMA, "profile": profile_name, "status": "PREFLIGHT", "confirmation": confirmation,
        "run_id": f"{directory.parent.name}-{directory.name}",
        "result_file": str(directory / "notice.md"),
        "test_plan": {"paths": [spec["patient_file"]], "phases": list(PHASES),
                      "harness_sha256": fingerprint(spec["harness"]), "evidence_file": str(directory / "result.json")},
        "preview_status": "NOT_RUN",
    }, root)


def start(payload, approval, schema, attempt, root=gate.ROOT):
    gate.reject_hidden_unicode_in_value(approval, "patient test approval")
    plan = preflight(payload, schema, attempt, root)
    profile_name = plan["profile"]
    confirmation = plan["confirmation"]
    if approval != {**confirmation, "approval_phrase": gate.PATIENT_APPROVAL_PHRASE}:
        gate.fail("exact authorized patch required")
    sha, job_id, patch = (confirmation[key] for key in ("base_sha", "request_id", "patch_sha256"))
    directory = run_dir(root, sha, attempt, profile=profile_name)
    operations = json.dumps(payload["operations"], sort_keys=True, separators=(",", ":"))
    approach_sha = gate.sha256_text(operations)
    harness_sha = plan["test_plan"]["harness_sha256"]

    if not directory.exists():
        for previous in range(1, attempt):
            result = evidence(run_dir(root, sha, previous, profile=profile_name), root)
            if (result["status"] != "FAIL" or result.get("reason") != "candidate_assertion_failed"
                    or result.get("harness_sha256") != harness_sha):
                gate.fail("repair requires the previous verified candidate assertion failure and unchanged test")
            if result.get("approach_sha256") == approach_sha:
                gate.fail("repair duplicates a previous patch")
        if gate.local_candidate_job(root, job_id).exists():
            gate.fail("test start requires a fresh authoring request ID for RED before patch")

    directory.parent.mkdir(parents=True, exist_ok=True)
    try:
        directory.mkdir()
    except FileExistsError:
        existing = evidence(directory, root)
        if existing.get("patch_sha256", patch) != patch:
            gate.fail("repair attempt is already reserved for a different patch")
        return existing

    started = now()
    record = {
        "schema": SCHEMA, "job_id": job_id, "run_id": plan["run_id"], "base_sha": sha,
        "patch_sha256": patch, "approach_sha256": approach_sha, "harness_sha256": harness_sha,
        "profile": profile_name, "attempt": attempt, "status": "RUNNING", "preview_status": "NOT_RUN",
        "started_at": started.isoformat(), "deadline": (started + timedelta(seconds=RUN_SECONDS)).isoformat(),
        "result_file": plan["result_file"], "test_plan": plan["test_plan"],
    }
    gate.write_local_receipt(directory / "request.json", {**record, "payload": payload, "approval": approval})
    try:
        worker_proc = Popen(
            [sys.executable, str(Path(__file__).resolve()), "worker",
             "--base-sha", sha, "--attempt", str(attempt), "--profile", profile_name],
            cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except OSError:
        (directory / "proof").mkdir()
        return with_readiness(finish(directory, record, "BLOCKED", "worker_start_unavailable", {}), root)
    return with_readiness({**record, "pid": worker_proc.pid}, root)


def browser_phase(directory, phase, source, record, exits, deadline):
    spec = profile_spec(record.get("profile", PROFILE))
    harness = spec["harness"]
    if fingerprint(harness) != record["harness_sha256"]:
        raise TestStopped("test_harness_changed")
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
            ["node", str(harness), str(source), str(destination)], cwd=destination, env=env,
            timeout=remaining, stdout=output, stderr=subprocess.STDOUT,
        )
    exits[phase] = completed.returncode
    result_path = destination / "result.json"
    if not result_path.is_file():
        raise TestStopped("browser_evidence_unavailable")
    result = json.loads(result_path.read_text(encoding="utf-8"))
    screenshots = {label: fingerprint(destination / name) for label, name in
                   (("initial", "initial.png"), ("postTap", "post-tap.png"))}
    if (result.get("servedSha256") != fingerprint(source / spec["patient_file"])
            or result.get("screenshotSha256") != screenshots
            or screenshots["initial"] == screenshots["postTap"]
            or result.get(spec["action_flag"]) is not True):
        raise TestStopped("browser_evidence_mismatch")
    if "tabletScreenshotSha256" in result:
        tablet_shots = {label: fingerprint(destination / name) for label, name in
                        (("initial", "tablet-initial.png"), ("postTap", "tablet-post-tap.png"))}
        if result["tabletScreenshotSha256"] != tablet_shots or tablet_shots["initial"] == tablet_shots["postTap"]:
            raise TestStopped("browser_evidence_mismatch")
    observed = completed.returncode, result.get("status"), result.get("matchedButtons")
    if observed == (1, "FAIL", 0):
        if phase != "red":
            raise TestStopped("candidate_assertion_failed")
    elif observed == (0, "PASS", 1):
        if phase == "red":
            raise TestStopped("baseline_did_not_reproduce")
    else:
        raise TestStopped("browser_outcome_inconsistent")


def finish(directory, record, status, reason, exits):
    result = {**record, "status": status, "reason": reason, "exit_codes": exits, "finished_at": now().isoformat(),
              "proof_sha256": gate.local_byte_hashes(directory / "proof")}
    gate.write_local_receipt(directory / "result.json", result)
    write_notice(directory, result)
    return result


def worker(directory, root=gate.ROOT):
    request = json.loads((directory / "request.json").read_text(encoding="utf-8"))
    # The exclusive receipt also prevents duplicate workers after a lost start response.
    with (directory / "worker.lock").open("x", encoding="utf-8"):
        pass
    payload, approval = request.pop("payload"), request.pop("approval")
    record = {**request, "pid": os.getpid()}
    gate.write_local_receipt(directory / "start.json", record)
    (directory / "proof").mkdir()
    exits = {}
    deadline = datetime.fromisoformat(record["deadline"])
    try:
        if gate.git_sha(root) != record["base_sha"] or gate.payload_hash(payload) != record["patch_sha256"]:
            raise TestStopped("stale_source_or_patch")
        if not shutil.which("node"):
            raise FileNotFoundError("node")

        def reproduce(source):
            browser_phase(directory, "red", source, record, exits, deadline)

        authored = gate.prepare_local_candidate(payload, approval, root, before_patch=reproduce)
        if authored["status"] != "COMPLETE":
            reason = authored.get("reason", "authoring_receipt_incomplete")
            status = authored["status"]
            if reason in {"browser_evidence_unavailable", "browser_evidence_mismatch", "browser_outcome_inconsistent"}:
                status = "UNKNOWN"
            if status == "COMPLETE":
                status = "UNKNOWN"
        elif exits.get("red") != 1:
            status, reason = "UNKNOWN", "missing_red_before_authoring"
        else:
            for phase in PHASES[1:]:
                browser_phase(directory, phase, root / authored["candidate"], record, exits, deadline)
            if gate.local_candidate_evidence(record["job_id"], root) != authored or gate.git_sha(root) != record["base_sha"]:
                raise TestStopped("source_or_candidate_changed_during_test")
            record["authoring_receipt_sha256"] = fingerprint(gate.local_candidate_job(root, record["job_id"]) / "result.json")
            status, reason = "PASS", "red_green_unchanged_replay"
    except subprocess.TimeoutExpired:
        status, reason = "TIMEOUT", "test_deadline"
    except (FileNotFoundError, PermissionError):
        status, reason = "BLOCKED", "test_dependency_or_permission"
    except TestStopped as exc:
        reason = str(exc)
        status = "FAIL" if reason == "candidate_assertion_failed" else "UNKNOWN"
    except (gate.GateError, OSError, subprocess.SubprocessError, ValueError, KeyError):
        status, reason = "UNKNOWN", "test_execution_unconfirmed"
    return finish(directory, record, status if status in TERMINAL else "UNKNOWN", reason, exits)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["preflight", "start", "status", "evidence", "worker"])
    parser.add_argument("--base-sha", required=True)
    parser.add_argument("--attempt", type=int, default=1)
    parser.add_argument("--profile", default=PROFILE)
    parser.add_argument("--schema")
    parser.add_argument("--payload-file", type=Path)
    parser.add_argument("--approval-file", type=Path)
    args = parser.parse_args()
    try:
        directory = run_dir(gate.ROOT, args.base_sha, args.attempt, profile=args.profile)
        if args.mode in {"preflight", "start"}:
            payload = gate.local_json_input(args.payload_file)
            if not isinstance(payload, dict) or payload.get("base_sha") != args.base_sha:
                gate.fail("test base SHA does not match payload")
            record = (preflight(payload, args.schema, args.attempt) if args.mode == "preflight"
                      else start(payload, gate.local_json_input(args.approval_file), args.schema, args.attempt))
        elif args.mode == "worker":
            worker(directory)
            record = evidence(directory)
        else:
            record = evidence(directory)
        status = record["status"]
        if args.mode != "evidence":
            record = {key: value for key, value in record.items() if key != "proof_sha256"}
        record["supervisor_state"] = relay.supervisor_state_for({
            "plan_ready": status != "NOT_RUN", "child_running": status == "RUNNING",
            "result_pending": status in {"PASS", "FAIL"}, "blocked": status in {"BLOCKED", "UNKNOWN", "TIMEOUT"},
        })
        print(json.dumps(record, sort_keys=True))
        return 0 if status in {"PREFLIGHT", "RUNNING", "PASS"} else 1
    except (gate.GateError, OSError, ValueError, subprocess.SubprocessError):
        print(json.dumps({"status": "BLOCKED", "reason": "test_start_or_input_rejected"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
