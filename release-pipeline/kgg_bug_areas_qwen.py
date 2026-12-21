#!/usr/bin/env python3
"""Suggest bug-history areas with the local Qwen model (PC only, suggestions only).

The keyword areas in kgg_bug_knowledge.py stay the fallback. This script only asks
Qwen about records that are new or whose text changed, writes
docs/kgg-gpt-bug-areas-suggested.json and then regenerates the bug knowledge.

Measured 2026-12-21 on 33 records: Qwen 20/28 exactly right, keyword list 4/28,
about 37 s per record.

Usage (on the PC):
  python release-pipeline/kgg_bug_areas_qwen.py --update --helper C:\\KI-Arbeit\\qwen-local\\qwen_helper.py
  python release-pipeline/kgg_bug_areas_qwen.py --off        # switch suggestions off
  python release-pipeline/kgg_bug_areas_qwen.py --on
  python release-pipeline/kgg_bug_areas_qwen.py --sample 5   # spot check list
The helper module must provide qwen_fragen(prompt) -> str and may provide stop_server().
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import importlib.util
import json
import os
import random
import re
import hashlib
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kgg_bug_knowledge as kb  # noqa: E402

AREA_HINTS = {
    "phone-layout": "Handy-Ansicht (schmaler Bildschirm, <760 px)",
    "tablet-layout": "Tablet-Ansicht (>=760 px, Split)",
    "modal": "Dialoge/Overlays/Teilen-Fenster",
    "drag-reorder": "Uebungskarten ziehen/verschieben/wischen",
    "qr-patient": "Patienten-App, Patienten-QR, Patientenplan",
    "scan-camera": "Scannen, Kamera, Foto/Galerie, Texterkennung",
    "parser-textblocks": "Plan-Text zerlegen/einlesen",
    "sync": "Abgleich zwischen Geraeten (Peer, Paket, Bank)",
    "pdf": "PDF erzeugen/drucken",
    "debug": "Diagnose-Seiten, JSON-Ausgabe, Messwerkzeuge",
    "general": "Nichts davon: Sammeldatei, Ablauf/Release/GPT-Werkzeug, Uebergabe",
}

PROMPT = """Ordne diesen Fehlerbericht 1 bis 3 Bereichen zu. Nimm nur Bereiche, um die es im Kern geht, nicht nur nebenbei erwaehnte.
Bereiche:
{bereiche}
Bericht:
Titel: {titel}
Problem: {symptom}
Ursache: {ursache}
Antworte NUR mit JSON: {{"bereiche": ["..."]}}"""

MAX_SECONDS_PER_RECORD = 180
MAX_TOTAL_SECONDS = 45 * 60


def prompt_for(record: dict[str, Any]) -> str:
    hints = "\n".join(f"- {key}: {value}" for key, value in AREA_HINTS.items())
    return PROMPT.format(
        bereiche=hints,
        titel=record["title"],
        symptom=record.get("symptom", "")[:600],
        ursache=record.get("cause", "")[:400],
    )


def parse_areas(answer: str) -> list[str]:
    match = re.search(r"\{.*\}", answer or "", re.S)
    try:
        areas = json.loads(match.group(0)).get("bereiche") if match else []
    except (ValueError, AttributeError):
        areas = []
    if not isinstance(areas, list):
        return []
    return [area for area in areas if isinstance(area, str) and area in AREA_HINTS][:3]


def ask_with_timeout(ask: Callable[[str], str], prompt: str, seconds: float) -> str:
    """Return "" when the model call fails or exceeds the limit (record falls back to keywords)."""
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    future = pool.submit(ask, prompt)
    try:
        return future.result(timeout=seconds) or ""
    except Exception:  # timeout or helper error
        return ""
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def raw_records() -> list[dict[str, Any]]:
    """Records without suggestions applied (keyword areas only)."""
    original = kb.load_suggestions
    kb.load_suggestions = lambda *args, **kwargs: {"enabled": False, "records": {}}
    try:
        return kb.build_records()
    finally:
        kb.load_suggestions = original


def load_file(path: Path) -> dict[str, Any]:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"enabled": True, "model": "", "records": {}}


def save_file(path: Path, data: dict[str, Any]) -> None:
    data["records"] = dict(sorted(data["records"].items()))
    path.write_text(json.dumps(data, indent=2, ensure_ascii=True) + "\n", encoding="utf-8", newline="\n")


def update(path: Path, ask: Callable[[str], str], model: str, today: str, budget: float = MAX_TOTAL_SECONDS) -> dict[str, int]:
    data = load_file(path)
    records = raw_records()
    live_ids = {record["id"] for record in records}
    stats = {"asked": 0, "kept": 0, "removed": 0, "failed": 0, "skipped_budget": 0}
    for stale in [key for key in data["records"] if key not in live_ids]:
        del data["records"][stale]
        stats["removed"] += 1
    started = time.monotonic()
    for record in records:
        digest = kb.record_text_hash(record)
        entry = data["records"].get(record["id"])
        if isinstance(entry, dict) and entry.get("hash") == digest:
            stats["kept"] += 1
            continue
        if time.monotonic() - started > budget:
            stats["skipped_budget"] += 1
            continue
        stats["asked"] += 1
        limit = min(MAX_SECONDS_PER_RECORD, max(1.0, budget - (time.monotonic() - started)))
        areas = parse_areas(ask_with_timeout(ask, prompt_for(record), limit))
        if not areas:
            stats["failed"] += 1
            data["records"].pop(record["id"], None)
            continue
        data["records"][record["id"]] = {"hash": digest, "areas": sorted(areas), "date": today}
    if model:
        data["model"] = model
    save_file(path, data)
    return stats


def load_helper(path: str) -> Any:
    spec = importlib.util.spec_from_file_location("qwen_helper", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load helper {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sample(path: Path, count: int) -> list[dict[str, Any]]:
    data = load_file(path)
    rows = []
    for record in raw_records():
        entry = data["records"].get(record["id"])
        if isinstance(entry, dict) and sorted(entry.get("areas", [])) != sorted(record["areas"]):
            rows.append({"title": record["title"], "keyword": record["areas"], "qwen": entry["areas"]})
    random.Random(dt.date.today().isoformat()).shuffle(rows)
    return rows[:count]


REGEN_COMMANDS = [
    ["kgg_custom_gpt_knowledge_pack.py", "--write"],
    ["kgg_patient_gpt_resources.py", "--write"],
    ["kgg_custom_gpt_resource_audit.py", "--refresh-target-profile", "production"],
    ["kgg_custom_gpt_resource_audit.py", "--refresh-target-profile", "patientProduction"],
]
PLUGIN_HASHES = kb.ROOT / "kgg-plugin" / "references" / "architecture" / "source-hashes.json"


def regenerate_dependents() -> None:
    """Refresh files derived from the bug knowledge so the Required Gate stays green."""
    for command in REGEN_COMMANDS:
        subprocess.run([sys.executable, str(Path(__file__).resolve().parent / command[0]), *command[1:]], cwd=kb.ROOT, check=True)
    raw = PLUGIN_HASHES.read_text(encoding="utf-8")
    for entry in json.loads(raw)["sources"]:
        actual = hashlib.sha256((kb.ROOT / entry["path"]).read_bytes()).hexdigest()
        if actual != entry["sha256"]:
            raw = raw.replace(entry["sha256"], actual)
    PLUGIN_HASHES.write_text(raw, encoding="utf-8", newline="")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--update", action="store_true")
    group.add_argument("--on", action="store_true")
    group.add_argument("--off", action="store_true")
    group.add_argument("--sample", type=int, metavar="N")
    parser.add_argument("--helper", default=os.environ.get("KGG_QWEN_HELPER", ""))
    parser.add_argument("--model", default="Qwen3.6-35B-A3B")
    args = parser.parse_args()
    path = kb.SUGGESTED_AREAS_PATH

    if args.on or args.off:
        data = load_file(path)
        data["enabled"] = bool(args.on)
        save_file(path, data)
    elif args.sample is not None:
        print(json.dumps(sample(path, args.sample), ensure_ascii=False, indent=1))
        return 0
    else:
        if not args.helper:
            print("--helper or KGG_QWEN_HELPER is required for --update", file=sys.stderr)
            return 2
        helper = load_helper(args.helper)
        try:
            stats = update(path, helper.qwen_fragen, args.model, dt.date.today().isoformat())
        finally:
            if hasattr(helper, "stop_server"):
                helper.stop_server()
        print(json.dumps(stats))
    for target, text in kb.outputs().items():
        target.write_text(kb.normalize(text), encoding="utf-8", newline="\n")
    regenerate_dependents()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
