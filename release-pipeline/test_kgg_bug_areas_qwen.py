import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kgg_bug_areas_qwen as q  # noqa: E402
import kgg_bug_knowledge as kb  # noqa: E402


def record(**extra):
    base = {"id": "r1", "title": "Karte rutscht", "symptom": "Im Handy wackelt alles", "cause": "", "areas": ["qr-patient", "pdf"]}
    base.update(extra)
    return base


class SuggestionTests(unittest.TestCase):
    def test_matching_hash_adds_suggestion_and_keeps_keyword_areas(self):
        rec = record()
        kb.apply_suggestions([rec], {"enabled": True, "records": {"r1": {"hash": kb.record_text_hash(rec), "areas": ["phone-layout"]}}})
        self.assertEqual(rec["areas_suggested"], ["phone-layout"])
        self.assertEqual(rec["areas"], ["qr-patient", "pdf"])
        self.assertEqual(kb.effective_areas(rec), ["phone-layout"])

    def test_changed_text_falls_back_to_keyword_areas(self):
        rec = record()
        kb.apply_suggestions([rec], {"enabled": True, "records": {"r1": {"hash": "stale", "areas": ["phone-layout"]}}})
        self.assertNotIn("areas_suggested", rec)
        self.assertEqual(kb.effective_areas(rec), ["qr-patient", "pdf"])

    def test_switch_off_falls_back(self):
        rec = record()
        kb.apply_suggestions([rec], {"enabled": False, "records": {"r1": {"hash": kb.record_text_hash(rec), "areas": ["phone-layout"]}}})
        self.assertNotIn("areas_suggested", rec)

    def test_unknown_areas_are_ignored(self):
        rec = record()
        kb.apply_suggestions([rec], {"enabled": True, "records": {"r1": {"hash": kb.record_text_hash(rec), "areas": ["made-up"]}}})
        self.assertNotIn("areas_suggested", rec)

    def test_parse_areas(self):
        self.assertEqual(q.parse_areas('x {"bereiche": ["pdf", "nope", "debug", "sync", "modal"]}'), ["pdf", "debug", "sync"])
        self.assertEqual(q.parse_areas("kaputt"), [])
        self.assertEqual(q.parse_areas('{"bereiche": null}'), [])
        self.assertEqual(q.parse_areas('{"bereiche": [["pdf"]]}'), [])
        self.assertEqual(q.parse_areas('["pdf"]'), [])

    def test_slow_or_failing_model_call_returns_empty(self):
        self.assertEqual(q.ask_with_timeout(lambda p: __import__("time").sleep(2) or "x", "p", 0.1), "")
        self.assertEqual(q.ask_with_timeout(lambda p: 1 / 0, "p", 1), "")

    def test_update_asks_only_new_or_changed_records(self):
        recs = [record(), record(id="r2", title="Neu")]
        original = q.raw_records
        q.raw_records = lambda: recs
        asked = []
        try:
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "s.json"
                path.write_text(json.dumps({"enabled": True, "records": {
                    "r1": {"hash": kb.record_text_hash(recs[0]), "areas": ["phone-layout"]},
                    "gone": {"hash": "x", "areas": ["pdf"]},
                }}), encoding="utf-8")
                stats = q.update(path, lambda p: asked.append(p) or '{"bereiche": ["debug"]}', "m", "2026-12-21")
                data = json.loads(path.read_text(encoding="utf-8"))
        finally:
            q.raw_records = original
        self.assertEqual(len(asked), 1)
        self.assertEqual(stats["kept"], 1)
        self.assertEqual(stats["removed"], 1)
        self.assertEqual(data["records"]["r2"]["areas"], ["debug"])
        self.assertNotIn("gone", data["records"])

    def test_update_respects_budget(self):
        original = q.raw_records
        q.raw_records = lambda: [record()]
        try:
            with tempfile.TemporaryDirectory() as tmp:
                stats = q.update(Path(tmp) / "s.json", lambda p: self.fail("asked"), "m", "d", budget=-1)
        finally:
            q.raw_records = original
        self.assertEqual(stats["skipped_budget"], 1)

    def test_repo_suggestion_file_matches_generated_index(self):
        data = kb.load_suggestions()
        index = json.loads(kb.INDEX_PATH.read_text(encoding="utf-8"))
        suggested = [r for r in index["records"] if "areas_suggested" in r]
        if data.get("enabled"):
            self.assertTrue(suggested)
        for rec in suggested:
            self.assertTrue(set(rec["areas_suggested"]) <= set(q.AREA_HINTS))


if __name__ == "__main__":
    unittest.main()
