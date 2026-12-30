"""Build disposable, local preview scopes and a fixed previous worker for comparison."""
from __future__ import annotations

import hashlib
import json
import re
import tempfile
import subprocess
from pathlib import Path
from time import monotonic

from kgg_patient_gpt_write_gate import ROOT, patient_runtime_files, stage_local_runtime, write_preview

BASE = "4f0851842bb7d120d9d7b71db854692e53da5a86"
# One ID is deliberately a prefix of the other to catch accidental prefix deletion.
SCOPES = ["pair-test", "pair-test-second"]


def main():
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if head != BASE:
        raise ValueError("Check the upgrade baseline against the active checkout before a new comparison")
    scratch = ROOT / "tmp" / "offen" / "preview-runtime"
    scratch.mkdir(parents=True, exist_ok=True)
    if scratch.resolve() != scratch:
        raise ValueError("unexpected scratch path")
    job = Path(tempfile.mkdtemp(prefix="case-", dir=scratch))
    stage_local_runtime(ROOT, BASE, job / "previous", monotonic() + 90)
    previous = (job / "previous" / "service-worker.js").read_text(encoding="utf-8")
    previous_version = re.search(r"const APP_VERSION = '(\d+)';", previous)[1]
    hashes = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in patient_runtime_files(ROOT)}
    signature = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()
    worker = (ROOT / "service-worker.js").read_text(encoding="utf-8")
    version = int(re.search(r"const APP_VERSION = '(\d+)';", worker)[1])
    if int(previous_version) >= version:
        raise ValueError("Expected an older installed worker")
    for name in SCOPES:
        info = write_preview(job, {
            "request_id": name, "base_sha": BASE, "risk_class": "ui",
            "title": "Local storage check", "summary": "Synthetic isolation test",
        }, signature, version, ROOT)
        if info["previewCacheName"] != f"kgg-patient-preview-{name}:v{version}":
            raise ValueError("cache namespace")
    print(json.dumps({"job": job.relative_to(ROOT).as_posix(), "previous": BASE, "from": previous_version,
                      "signature": signature, "version": version, "scopes": SCOPES}))


if __name__ == "__main__":
    main()
