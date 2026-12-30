"""Bind local KGG pipeline logs to the same working files on both sides of each run."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess as sp
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tmp/offen"
WRAPPER = ["cmd.exe", "/c", r"release-pipeline\run-kgg-tests.cmd"]
TOOLS = [
    ("hooks", ["python", "release-pipeline/kgg_hook_guard.py", "--check"]),
    ("diff", ["git", "diff", "--check"]),
    ("secrets", ["python", "release-pipeline/kgg_secret_scan.py"]),
    ("resources-check", ["python", "release-pipeline/kgg_patient_gpt_resources.py", "--check"]),
    ("resources-self-test", ["python", "release-pipeline/kgg_patient_gpt_resources.py", "--self-test"]),
    ("audit", ["python", "release-pipeline/kgg_custom_gpt_resource_audit.py", "--check"]),
    ("knowledge", ["python", "release-pipeline/kgg_custom_gpt_knowledge_pack.py", "--check"]),
    ("editor-sync", ["python", "-B", "-m", "unittest", "test_kgg_admin_editor_sync_action_surface",
                     "test_kgg_custom_gpt_capability_parity"]),
    ("candidate", ["python", "-B", "-m", "unittest", "test_kgg_action_binding", "test_kgg_workflow_dispatch",
                   "test_kgg_reference_provenance", "test_kgg_ui_lab_mcp_server", "test_kgg_ui_lab_mcp_adapter",
                   "test_kgg_plugin_candidate", "test_kgg_plugin_candidate_gate"]),
    ("build", ["python", "release-pipeline/build_therapist_source.py", "--check"]),
    ("critical", WRAPPER + ["--level", "critical"]),
    ("ui", WRAPPER + ["--suite", "ui-stability", "--level", "regression"]),
]


def snapshot():
    """Tracked checkout and new inputs to the pipeline. Exclude notes and separate local experiments."""
    def git(*args):
        return sp.check_output(["git", *args], cwd=ROOT).decode("utf-8")
    tracked = set(git("ls-files", "-z").split("\0")) - {""}
    extra = {p for p in git("ls-files", "--others", "--exclude-standard", "-z").split("\0")
             if p and p not in {"ARBEITSBLATT.md", "WORKING.lock"}
             and not p.startswith(("release-pipeline/kgg-praxis-v3/", "release-pipeline/kgg_patient_pair_"))
             and not p.endswith("_compare.cjs")}
    digest = hashlib.sha256()
    for name in sorted(tracked | extra):
        file = ROOT / name
        if not file.resolve().is_relative_to(ROOT) or file.is_symlink() or file.name == "WORKING.lock":
            raise ValueError(name)
        digest.update(name.encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(file.read_bytes()).digest())
    return {"base": git("rev-parse", "HEAD").strip(), "files": len(tracked | extra),
            "sha256": digest.hexdigest()}


def run(folder, names):
    if not folder.isalnum() or not set(names) <= dict(TOOLS).keys():
        raise ValueError("use a new run name and known checks")
    dest = OUT / folder
    dest.mkdir(parents=True, exist_ok=False)
    initial = snapshot()
    results = []
    for name, cmd in TOOLS:
        if names and name not in names:
            continue
        extra = {}
        if name in ("editor-sync", "candidate"):
            extra["PYTHONPATH"] = str(ROOT / "release-pipeline")
        if name in ("critical", "ui"):
            extra.update(KGG_SKIP_PLAYWRIGHT_INSTALL="1", npm_config_offline="true",
                         npm_config_cache=str(OUT / "npm-cache"), npm_config_audit="false", npm_config_fund="false")
        if name == "critical":
            extra["KGG_ALLOW_RELEASE_DRIFT"] = "1"
        log = dest / (name + ".log")
        print("START", name, flush=True)
        started = time.time()
        with log.open("xb") as stream:
            status = sp.call(cmd, cwd=ROOT, env={**os.environ, **extra}, stdout=stream, stderr=sp.STDOUT)
        if snapshot() != initial:
            raise RuntimeError("Source changed during " + name)
        results.append(dict(name=name, command=cmd, env=extra, exit=status, source=initial,
                            start=datetime.datetime.fromtimestamp(started, datetime.timezone.utc).isoformat(),
                            time=round(time.time() - started, 1),
                            logSHA256=hashlib.sha256(log.read_bytes()).hexdigest()))
        (dest / "results.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
        print(name, status, results[-1]["time"], flush=True)
    return int(any(row["exit"] for row in results))


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1], sys.argv[2:]))
