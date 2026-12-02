import copy
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import kgg_gpt_write_gate as therapist_gate
import kgg_therapist_local_test as therapist_job
from kgg_git_environment import sanitized_git_environment


class TherapistLocalCandidateTest(unittest.TestCase):
    def setUp(self):
        workspace_tmp = therapist_gate.ROOT / "tmp"
        workspace_tmp.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=workspace_tmp)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.git("init", "-q")
        (self.root / "kgg-update").mkdir(parents=True)
        baseline_html = b"<!doctype html><html><body><button id='bankToggle'>Bank</button></body></html>\n"
        (self.root / "kgg-update" / "index.html").write_bytes(baseline_html)
        (self.root / "kgg-update" / "version.json").write_text(
            json.dumps({"versionCode": 137, "versionName": "1.0.137-fixture",
                        "sha256": therapist_job.fingerprint(self.root / "kgg-update" / "index.html")}),
            encoding="utf-8",
        )
        self.git("add", ".")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Therapist fixture")
        self.sha = therapist_job.git_sha(self.root)
        self.payload = {
            "target": "therapist",
            "request_id": "therapist-bank-toggle-377",
            "title": "Barrierefreier Name für Übungsdatenbank-Schalter",
            "summary": "Setzt aria-label auf den Übungsdatenbank-Schalter ohne Layout-Änderung.",
            "version_slug": "therapist-bank-toggle-a11y",
            "touched_areas": ["Therapeuten-UI"],
            "required_tests": [therapist_job.PROFILE],
            "patch_content": (
                "<script id=\"__KGG_PATCH_ID__\">\n"
                "(function(){'use strict';var b=document.getElementById('bankToggle');"
                "if(b)b.setAttribute('aria-label','Übungsdatenbank öffnen');})();\n"
                "</script>\n"
            ),
        }

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True, env=sanitized_git_environment())

    def test_preflight_rejects_legacy_operations_patient_target_and_unicode_smuggling(self):
        legacy = copy.deepcopy(self.payload)
        legacy["operations"] = [{"path": "kgg-update/index.html"}]
        with self.assertRaisesRegex(therapist_gate.GateError, "rejects operations"):
            therapist_job.preflight(legacy, therapist_job.SCHEMA, 1, self.sha, self.root)

        wrong_target = {**self.payload, "target": "patient"}
        with self.assertRaisesRegex(therapist_gate.GateError, "target=therapist"):
            therapist_job.preflight(wrong_target, therapist_job.SCHEMA, 1, self.sha, self.root)

        for name, bad in (
            ("unicode_tag", "Übung\U000e0041"),
            ("bidi_override", "Test\u202eignore"),
            ("zero_width", "Gut\u200b für Main"),
            ("variation_supp", "ok\U000e0100"),
        ):
            with self.subTest(case=name):
                smuggled = {**self.payload, "summary": f"Synthetischer Test {bad} mit Umlauten äöüß."}
                with self.assertRaisesRegex(therapist_gate.GateError, "hidden Unicode"):
                    therapist_job.preflight(smuggled, therapist_job.SCHEMA, 1, self.sha, self.root)

    def test_therapist_worker_enforces_version_bump_html_only_route_and_replay(self):
        plan = therapist_job.preflight(self.payload, therapist_job.SCHEMA, 1, self.sha, self.root)
        self.assertEqual(plan["preview_route"]["route"], "therapist_html_pr_preview")
        self.assertFalse(plan["preview_route"]["apk_required"])
        self.assertEqual(plan["readiness"]["PREVIEW_ELIGIBLE"], "NOT_RUN")

        approval = {**plan["confirmation"], "approval_phrase": therapist_gate.MAIN_APPROVAL_PHRASE}
        # Smuggled approval phrase fails closed even if visible text looks right.
        with self.assertRaisesRegex(therapist_gate.GateError, "hidden Unicode"):
            therapist_job.start(
                self.payload, {**approval, "approval_phrase": "Gut für Main\u200b"},
                therapist_job.SCHEMA, 1, self.sha, self.root,
            )

        with patch.object(therapist_job, "Popen") as launch:
            launch.return_value.pid = 77
            started = therapist_job.start(self.payload, approval, therapist_job.SCHEMA, 1, self.sha, self.root)
            self.assertEqual(started["status"], "RUNNING")
            launch.assert_called_once()

        directory = therapist_job.run_dir(self.root, self.sha, 1)
        patched_html = b"<!doctype html><html><body><button id='bankToggle' aria-label='ok'>Bank</button></body></html>\n"

        def fake_build(validated, baseline, candidate, root):
            (candidate / "kgg-update" / "src" / "patches").mkdir(parents=True, exist_ok=True)
            (candidate / "kgg-update" / "src" / "patches" / "v138-therapist-bank-toggle-a11y.html").write_text(
                validated["patch_content"], encoding="utf-8"
            )
            (candidate / "kgg-update" / "index.html").write_bytes(patched_html)
            idx_sha = therapist_job.fingerprint(candidate / "kgg-update" / "index.html")
            (candidate / "kgg-update" / "version.json").write_text(
                json.dumps({"versionCode": 138, "versionName": "1.0.138-therapist-bank-toggle-a11y", "sha256": idx_sha}),
                encoding="utf-8",
            )
            return (
                ["kgg-update/src/patches/v138-therapist-bank-toggle-a11y.html", "kgg-update/index.html", "kgg-update/version.json"],
                {"patchId": "kgg-v138-therapist-bank-toggle-a11y", "versionCode": 138, "indexSha256": idx_sha},
            )

        phase_hashes = {}

        def fake_phase(dir_path, phase, source, record, exits, deadline):
            phase_hashes[phase] = therapist_job.fingerprint(source / "kgg-update" / "index.html")
            exits[phase] = 1 if phase == "red" else 0
            dest = dir_path / "proof" / phase
            dest.mkdir()
            for name in ("browser.log", "result.json", "initial.png", "post-tap.png", "tablet-initial.png", "tablet-post-tap.png"):
                (dest / name).write_text(f"{phase}-{name}", encoding="utf-8")

        with patch.object(therapist_job, "build_isolated_therapist_candidate", side_effect=fake_build), \
                patch.object(therapist_job, "browser_phase", side_effect=fake_phase):
            res = therapist_job.worker(directory, self.root)

        self.assertEqual(res["status"], "PASS")
        self.assertEqual(res["exit_codes"], {"red": 1, "green": 0, "replay": 0})
        self.assertNotEqual(phase_hashes["red"], phase_hashes["green"])
        self.assertEqual(phase_hashes["green"], phase_hashes["replay"])
        ev = therapist_job.evidence(directory, self.root)
        self.assertEqual(ev["readiness"], {
            "LOCAL_FOCUSED_PASS": "PASS", "PR_READY": "PASS",
            "PREVIEW_ELIGIBLE": "NOT_RUN", "RELEASE_READY": "NOT_RUN",
        })
        self.assertEqual(ev["version_code_before"], 137)
        self.assertEqual(ev["version_code_after"], 138)
        self.assertTrue(ev["notice_ready"])


if __name__ == "__main__":
    unittest.main()
