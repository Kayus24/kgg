#!/usr/bin/env python3
"""Verify the 35 outstanding KGG controls against local comparison evidence."""
import hashlib
import json
import re
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic
from collections import defaultdict
from pathlib import Path

from kgg_secret_scan import SECRET_PATTERNS
from kgg_patient_evidence import TOOLS, snapshot
from kgg_patient_gpt_write_gate import patient_runtime_files, stage_local_runtime
from kgg_patient_pair_preview import BASE, SCOPES

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tmp/offen"
PAIR = OUT / "patient-compare/verified"
PIPELINE = "candidate9"
INVENTORY = ROOT / "docs/quality/patient-react-feature-inventory-20261013.json"
CASES = {
    "imageScope": ("pwa", ["PAT-STOR-002"]),
    "install": ("start", ["PAT-INSTALL-001"]),
    "interaction": ("input", ["PAT-INT-001"]),
    "labels": ("language", ["PAT-LANG-001"]),
    "language": ("language", ["PAT-LANG-002"]),
    "large": ("input", ["PAT-UNIT-005"]),
    "late": ("pwa", ["PAT-UPD-002"]),
    "literal": ("input", ["PAT-SEC-001"]),
    "media": ("media", ["PAT-MEDIA-001", "PAT-MEDIA-002", "PAT-MEDIA-003", "PAT-MEDIA-004", "PAT-MEDIA-005", "PAT-MEDIA-007", "PAT-MEDIA-010"]),
    "qr": ("language", ["PAT-QR-003"]),
    "scoped": ("pwa", ["PAT-PWA-004", "PAT-STOR-002", "PAT-UPD-003"]),
    "smallScreen": ("start", ["PAT-IOS-001"]),
    "standalone": ("start", ["PAT-INSTALL-002"]),
    "updateFailure": ("pwa", ["PAT-UPD-002"]),
    "upgrade": ("pwa", ["PAT-PWA-003", "PAT-UPD-002"]),
    "values": ("input", ["PAT-EXTRA-001", "PAT-PREV-005", "PAT-PREV-006", "PAT-PREV-008", "PAT-UI-007", "PAT-UNIT-004", "PAT-UNIT-005"]),
    "widthCheck": ("input", ["PAT-UNIT-006"]),
}
ENGINES = ("chromium", "webkit")
MODES = ("legacy", "react-grid")


def require(ok, label):
    if not ok:
        raise ValueError(label)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def check_run(source, name, count=None):
    use = OUT / PIPELINE
    found = [e for e in read(use / "results.json") if e["name"] == name]
    require(len(found) == 1, "Missing or duplicate check " + name)
    entry = found[0]
    log = use / (name + ".log")
    require(entry.get("source") == source and entry["command"] == dict(TOOLS)[name], "Unbound run " + name)
    require(entry["exit"] == 0 and sha(log) == entry["logSHA256"], str(log))
    if count:
        s = log.read_text(encoding="utf-8", errors="replace")
        require(s.rstrip().endswith("KGG test battery OK") and
                len(re.findall(r"^-- ", s, re.M)) == count, str(log))
    return entry


def preview_inputs():
    hashes = {p.relative_to(ROOT).as_posix(): sha(p) for p in patient_runtime_files(ROOT)}
    require("patient-storage-scope.js" in hashes, "Missing preview storage helper")
    return hashes, hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()


def previous_inputs():
    """Compare the original worker and every file loaded from its Git archive."""
    with TemporaryDirectory(dir=OUT, prefix="report-baseline-") as target:
        folder = Path(target)
        stage_local_runtime(ROOT, BASE, folder, monotonic() + 90)
        return {p.relative_to(folder).as_posix(): sha(p) for p in folder.rglob("*") if p.is_file()}


def check_previous(loaded, baseline):
    previous = {}
    jobs = set()
    for name, digest in loaded.items():
        if not name.startswith("tmp/"):
            continue
        match = re.fullmatch(r"tmp/offen/preview-runtime/(case-[a-zA-Z0-9_-]+)/previous/(.+)", name)
        require(match and baseline.get(match[2]) == digest, "Wrong baseline file " + name)
        jobs.add(match[1])
        previous[match[2]] = digest
    require(len(jobs) == 1 and {"index.html", "service-worker.js"} <= previous.keys(),
            "Invalid upgrade sources")
    return previous


def check_previews(loaded, signature, base):
    """Match the two generated scopes to the exact runtime used by write_preview()."""
    prefix = "tmp/offen/preview-runtime/"
    generated = [n for n in loaded if n.startswith(prefix)]
    jobs = {n.split("/")[3] for n in generated}
    require(len(jobs) == 1 and re.fullmatch(r"case-[a-zA-Z0-9_-]+", next(iter(jobs))), "Preview job")
    job = ROOT / prefix / next(iter(jobs)) / "previews"
    require(job.resolve() == job, "Invalid runtime path")
    require(all(any(n.startswith(job.relative_to(ROOT).as_posix() + "/" + s + "/")
                    for s in SCOPES) for n in loaded if n.startswith("tmp/")), "Wrong preview path")
    metadata = {}
    for scope in SCOPES:
        folder = job / scope
        required = {f"{folder.relative_to(ROOT).as_posix()}/{name}"
                    for name in ("index.html", "patient-storage-scope.js", "service-worker.js")}
        require(required <= set(generated), "Missing preview input " + scope)
        path = folder / "meta.json"
        require(path.resolve() == path, "Invalid metadata path")
        record = read(path)
        require(record["kind"] == "kgg_patient_gpt_preview" and record["requestId"] == scope and
                record["baseSha"] == base and record["patchHash"] == signature and
                record["previewStorageNamespace"] == "preview:" + scope + ":" and
                record["previewMediaDatabase"] == "preview:" + scope + ":kgg_patient_media_v1",
                "Stale preview or wrong scope " + scope)
        metadata[path.relative_to(ROOT).as_posix()] = sha(path)
    return metadata


def text_files(sources):
    new = subprocess.check_output(
        ["git", "ls-files", "--others", "--exclude-standard", "-z"], cwd=ROOT
    ).decode("utf-8").split("\0")
    for name in sorted(set(sources) | set(new)):
        if not name or Path(name).name == "WORKING.lock":
            continue
        file = (ROOT / name).resolve()
        require(file.is_relative_to(ROOT) and file.is_file(), name)
        if file.suffix.lower() in {".png", ".ico"}:
            continue
        text = file.read_text(encoding="utf-8-sig")
        for kind, pattern in SECRET_PATTERNS:
            require(not re.search(pattern, text, re.ASCII), kind + " in " + name)
        yield name


def verify():
    features = read(INVENTORY)["features"]
    todo = {f["id"]: f["label"] for f in features
            if f["comparisonMapping"] == "NOT_MAPPED_IN_LEGACY_REACT_COMPARE"}
    require(len(features) == 111 and len(todo) == 35, "Inventory changed")
    sources, cases, versions, screenshots = {}, {}, {}, {}
    runtime_inputs, signature = preview_inputs()
    preview_records = {}
    previous = previous_inputs()
    checks = defaultdict(list)
    failures = set()
    for engine in ENGINES:
        for case in CASES:
            base = PAIR / engine / case
            path = base / "result.json"
            data = read(path)
            require(data["engine"] == engine and data["label"] == case and
                    data["syntheticOnly"] is True, str(path))
            require(versions.setdefault(engine, data["version"]) == data["version"], engine)
            require(data["localQR"] == {"version": "1.4.4",
                    "sha256": "18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780"}, str(path))
            part, expected_ids = CASES[case]
            required_scripts = {"release-pipeline/kgg_patient_pair_browser.cjs",
                                f"release-pipeline/kgg_patient_{part}_compare.cjs"}
            if part == "pwa":
                required_scripts.update({"release-pipeline/kgg_patient_pair_preview.py",
                                         "release-pipeline/kgg_patient_gpt_write_gate.py"})
            require(required_scripts <= data["sources"].keys(), "Missing script hashes " + str(path))
            require(set(data["modes"]) == set(MODES), str(path))
            require(not data.get("unavailable"), str(path))
            for mode in MODES:
                m = data["modes"][mode]
                require(not m["errors"] and not m["blocked"] and m["comparison"] and
                        m["comparison"] == data["modes"]["legacy"]["comparison"], str(path))
                if case == "upgrade":
                    observed = m["observations"]
                    expected = "loopback-disconnected" if engine == "webkit" else "browser-offline"
                    require(observed["offlineMethod"] == expected and
                            ("/kgg/" in observed["connectionsCut"] if engine == "webkit"
                             else observed["offline"]["online"] is False), str(path))
                if case == "imageScope":
                    media = "kgg_patient_media_v1"
                    primary = "preview:pair-test:"
                    secondary = "preview:pair-test-second:"
                    observed = m["observations"]
                    expected = {"reads": [media, secondary + media, primary + media],
                                "deletes": [primary + media], "remaining": ["scope-0", None, "scope-2"]}
                    require(m["comparison"]["PAT-STOR-002"] == expected and
                            observed["mediaReads"] == expected["reads"] and
                            observed["mediaDeletes"] == expected["deletes"] and
                            observed["remaining"] == expected["remaining"], str(path))
                if case == "scoped":
                    install = m["observations"]["installScopes"]
                    require(install == [
                        {"prefix": "preview:pair-test:", "plan": "scope-plan-1",
                         "robots": "noindex,nofollow,noarchive"},
                        {"prefix": "preview:pair-test-second:", "plan": "scope-plan-2",
                         "robots": "noindex,nofollow,noarchive"}] and
                        m["comparison"]["PAT-UPD-003"] == [True, False, True, True], str(path))
                if case in ("labels", "widthCheck"):
                    shot = base / (mode + ("-units-en0.png" if case == "labels" else "-value.png"))
                    require(shot.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"), str(shot))
                    screenshots[shot.relative_to(OUT).as_posix()] = sha(shot)
            ids = sorted(data["modes"]["legacy"]["comparison"])
            require(ids == expected_ids and set(ids) <= todo.keys(), str(path))
            if data["status"] == "FAIL":
                expected = {"labels": "compact labels en", "widthCheck": "long unit overlaps the number"}
                require(case in expected and data.get("error", "").startswith(expected[case]), str(path))
                failures.update(ids)
            else:
                require(data["status"] == "PASS" and not data.get("error"), str(path))
            key = engine + "/" + case
            cases[key] = {"status": data["status"], "ids": ids, "evidenceSHA256": sha(path),
                          "file": path.relative_to(OUT).as_posix(), "scripts": sorted(required_scripts)}
            if case in ("scoped", "imageScope"):
                records = check_previews(data["sources"], signature, BASE)
                cases[key]["previewMetadataSHA256"] = records
                preview_records.update(records)
            elif case == "upgrade":
                cases[key]["previousSHA256"] = check_previous(data["sources"], previous)
                cases[key]["offlineMethod"] = data["modes"]["legacy"]["observations"]["offlineMethod"]
            else:
                require(not any(n.startswith("tmp/") for n in data["sources"]),
                        "Unexpected generated source " + key)
            for feature in ids:
                checks[feature].append(key)
            require("index.html" in data["sources"], str(path))
            for name, digest in data["sources"].items():
                require(sources.setdefault(name, digest) == digest, name + " varied")
    require(len(checks) == 28 and len(cases) == 34, "Coverage changed")
    for name, digest in sources.items():
        file = (ROOT / name).resolve()
        require(file.is_relative_to(ROOT) and sha(file) == digest, "Changed source " + name)
    source = snapshot()
    require(source["base"] == BASE, "Wrong branch base")
    require(len(preview_records) == 8, "Missing independent previews")
    controls = {}
    files = list(text_files(sources))
    require("index.html" in files and "patient-exercise-mismatch-preview.js" in files, "Secret scan scope")
    controls["PAT-SEC-002"] = {"status": "PASS_LOCAL", "examinedTextFiles": len(files),
                               "tracked": check_run(source, "secrets")}
    controls["PAT-TEST-001"] = {"status": "PASS_LOCAL", "regression": check_run(source, "ui", 32)}
    critical = check_run(source, "critical", 51)
    require(critical["env"].get("KGG_ALLOW_RELEASE_DRIFT") == "1", "Unexpected release mode")
    controls["PAT-TEST-002"] = {"status": "PASS_LOCAL_NO_RELEASE", "critical": critical,
                                "hooks": check_run(source, "hooks"),
                                "diff": check_run(source, "diff")}
    controls["PAT-TEST-003"] = {"status": "PASS_LOCAL", "currentChecks": [
        check_run(source, item) for item in
        ("resources-check", "resources-self-test", "audit", "candidate", "editor-sync", "knowledge", "build")],
        "historyOnly": ["generator-resources/resources-write.log", "resource-target/refresh.log"],
        "verifiedLiveEditor": False}
    scripts = [ROOT / "release-pipeline" / ("kgg_patient_" + part + ".cjs") for part in
               ["pair_browser", "input_compare", "language_compare", "media_compare",
                "pwa_compare", "start_compare"]]
    code = [p.read_text(encoding="utf-8") for p in scripts]
    require(not any(re.search(r"\bforce\s*:\s*true\b", c) for c in code) and
            ".tap()" in code[0] and "await browser.newContext(" in code[0], "Interaction evidence")
    controls["PAT-TEST-004"] = {"status": "PASS_LOCAL", "scripts": {f.name: sha(f) for f in scripts},
                                "matchedToBrowserRuns": True, "syntheticInstallPrompt": True}
    controls["PAT-AUDIT-001"] = {"status": "PINNED_LOCAL_ONLY", "sha256": sources,
                                 "loopbackQRForWorker": True, "publicPreview": False,
                                 "previewSignature": signature, "runtimeSHA256": runtime_inputs}
    controls["PAT-AUDIT-002"] = {"status": "REPRODUCED_LOCALLY", "screenshots": screenshots,
                                 "failures": sorted(failures), "independentAgentRerun": False}
    require(checks.keys() | controls.keys() == todo.keys() and
            not checks.keys() & controls.keys(), "Inventory mismatch")
    rows = []
    for key, label in todo.items():
        status = "FAIL" if key in failures else "PASS_SCOPED"
        if key == "PAT-IOS-001":
            status = "PARTIAL_BROWSER_ONLY"
        rows.append({"id": key, "label": label, "status": controls.get(key, {}).get("status", status),
                     "evidence": checks.get(key, [])})
    require(source == snapshot() and preview_inputs()[1] == signature and
            all(sha(ROOT / name) == digest for name, digest in preview_records.items()),
            "Sources changed while validating")
    result = {"inventorySHA256": sha(INVENTORY), "branchBase": source["base"], "pipelineSource": source,
        "worktreeChanged": bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT)),
        "pipelineFolder": PIPELINE, "versions": versions, "reportScript": sha(Path(__file__)),
        "limits": ["Synthetic loopback profiles only. No real iPhone or Android.",
                   "Offline upgrade uses Chromium offline mode and disconnects the WebKit test server.",
                   "The working files differ from the branch base. The runner specifies the hashed inputs."],
        "cases": cases, "features": rows, "controls": controls, "failures": sorted(failures),
        "unfinished": ["PAT-IOS-001", *sorted(failures)],
        "eligibleForDefaultSwitch": False}
    (OUT / "patient-35.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Validated", len(cases), "browser runs and", len(controls), "separate controls.")
    print("Open browser findings", sorted(failures), "plus real iOS device. No release check.")
    return int(bool(failures))


if __name__ == "__main__":
    raise SystemExit(verify())
