"""Offline regression contracts for the isolated Pages release stage."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import kgg_pages_release as pages
import release_pipeline as release


class PagesReleaseTests(unittest.TestCase):
    def receipt(self, operation="stage_patient", channel="patient", rid=""):
        return dict(schema=1, operation=operation, channel=channel,
                    source_sha="a"*40, live_sha="b"*40, tool_sha="c"*40,
                    release_id=rid, prepared_at="2026-12-10T09:00:00Z")

    def test_receipt_rejects_cross_channel_and_unpinned_inputs(self):
        for updates in ({"channel": "admin"}, {"source_sha": "main"},
                        {"live_sha": "pages-live"}, {"operation": "publish"},
                        {"release_id": "r0440"}, {"tool_sha": "../main"}):
            with self.subTest(updates=updates), self.assertRaises((pages.PagesError, release.ReleaseError)):
                pages.validate_receipt(dict(self.receipt(), **updates))

    def test_patient_snapshot_uses_original_git_bytes_and_distinct_cache(self):
        modules = [n for n in pages.DIRECT_FIRST_LOAD_MODULES if n != "patient-storage-scope.js"]
        files = {name: b"// fixture\n" for name in modules}
        files["index.html"] = ("<!doctype html>" + "".join(
            f'<script src="./{name}{"?v=96" if name == "patient-version-label.js" else ""}"></script>'
            for name in modules)).encode()
        files["service-worker.js"] = b"const APP_VERSION = '96';\nconst CACHE_NAME = 'new';\nfunction injectModules(response){return response}\n"
        files["icon.svg"] = b"<svg/>"
        files["update-recovery.html"] = b"<!doctype html>"
        baseline = dict(files, **{"service-worker.js": files["service-worker.js"].replace(b"'new'", b"'old'")})
        def export(root, sha, dst, deadline):
            for name, data in files.items():
                target = dst / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data.replace(b"\n", b"\r\n"))
        def read(ref, name, optional=False, **kwargs):
            return (files if ref == "a"*40 else baseline).get(name)
        with patch.object(pages, "stage_local_runtime", side_effect=export), patch.object(pages, "blob", side_effect=read):
            planned = pages.patient_payload("a"*40, "b"*40)
            self.assertEqual(planned, files)
            baseline["service-worker.js"] = files["service-worker.js"]
            baseline["index.html"] = b"changed"
            with self.assertRaisesRegex(pages.PagesError, "cache identity"):
                pages.patient_payload("a"*40, "b"*40)

    def test_admin_build_and_rollback_preserve_colleague_and_apk(self):
        # Reuse the checked-in canonical release fixture and actual modular HTML.
        root = pages.ROOT
        before = json.loads((root / pages.CANONICAL).read_bytes())
        def read(ref, name, optional=False, **kwargs):
            path = root / name
            if path.is_file():
                # Git's canonical text encoding, not checkout CRLF.
                data = path.read_bytes()
                if path.suffix in {".html", ".json"}:
                    data = data.replace(b"\r\n", b"\n")
                return data
            if optional:
                return None
            raise AssertionError(name)
        with patch.object(pages, "blob", side_effect=read), patch.object(pages, "git", return_value=b""):
            rid = "r999999"
            plan = pages.therapist_payload(self.receipt("stage_admin", "admin", rid))
            after = json.loads(plan[pages.CANONICAL])
            self.assertEqual(after["channels"]["colleague"], before["channels"]["colleague"])
            self.assertEqual(after["channels"]["admin"]["releaseId"], rid)
            self.assertEqual(after["channels"]["admin"]["sha256"], hashlib.sha256(plan[pages.DIRECT[0]]).hexdigest())
            self.assertEqual(release.project_legacy_manifest(after), json.loads(plan[pages.LEGACY]))
            for key in before:
                if "apk" in key.lower() or "androidshell" in key.lower():
                    self.assertEqual(before[key], after[key])
            self.assertFalse(any(name.endswith(".apk") or name == "index.html" for name in plan))
            self.assertEqual(plan[pages.JOIN_PAGE], read("a"*40, pages.JOIN_PAGE))
            # Reuse a prepared Main release without changing immutable artifact bytes.
            prepared = dict(plan)
            def prepared_read(ref, name, optional=False, **kwargs):
                if ref == "a"*40 and name in prepared:
                    return prepared[name]
                return read(ref, name, optional, **kwargs)
            with patch.object(pages, "blob", side_effect=prepared_read), patch.object(
                    pages, "git", side_effect=lambda *args: b"existing" if args[1] == "a"*40 else b""):
                reused = pages.therapist_payload(self.receipt("stage_admin", "admin", rid))
                self.assertEqual(reused, plan)
            def promoted_read(ref, name, optional=False, **kwargs):
                if name in prepared:
                    return prepared[name]
                return read(ref, name, optional, **kwargs)
            with patch.object(pages, "blob", side_effect=promoted_read):
                stable = pages.therapist_payload(self.receipt("promote", "colleague", rid))
                stable_manifest = json.loads(stable[pages.CANONICAL])
                self.assertEqual(set(stable), {pages.CANONICAL, pages.LEGACY})
                self.assertEqual(stable_manifest["channels"]["admin"], after["channels"]["admin"])
                self.assertEqual(stable_manifest["channels"]["colleague"]["releaseId"], rid)
            rollback = pages.therapist_payload(self.receipt("rollback", "admin", before["channels"]["admin"]["releaseId"]))
            restored = json.loads(rollback[pages.CANONICAL])
            self.assertNotIn(pages.JOIN_PAGE, rollback)
            self.assertTrue(restored["channels"]["admin"]["rollback"])
            self.assertGreater(restored["channels"]["admin"]["rolloutCode"], before["channels"]["admin"]["rolloutCode"])
            self.assertEqual(restored["channels"]["colleague"], before["channels"]["colleague"])

    def test_android_stage_publishes_only_the_prepared_app_files(self):
        live = json.loads((pages.ROOT / pages.CANONICAL).read_bytes())
        source = json.loads(json.dumps(live))
        apks = {}
        for profile, label in (("admin", "ADMIN"), ("colleague", "KOLLEGEN")):
            path = f"therapist-app/releases/v999/android/KGG_ANDROID_{label}_v999.apk"
            apks[path] = profile.encode()
            for key in (f"{profile}AndroidApk", f"latest{profile.capitalize()}AndroidApk"):
                source[key + "Url"] = f"https://kayus24.github.io/kgg/{path}"
                source[key + "Sha256"] = hashlib.sha256(apks[path]).hexdigest()
            source["channels"][profile]["rolloutCode"] += 1
        source["latestAndroidShellVersion"] = "v999"
        def read(ref, name, optional=False, **kwargs):
            if name == pages.CANONICAL:
                return json.dumps(source if ref == "a"*40 else live).encode()
            return apks.get(name) if ref == "a"*40 else None
        r = self.receipt("stage_android", "colleague", "v999")
        with patch.object(pages, "blob", side_effect=read):
            plan = pages.payload(r)
            after = json.loads(plan[pages.CANONICAL])
            self.assertEqual(set(plan), {pages.CANONICAL, pages.LEGACY, *apks})
            self.assertEqual(after["channels"], live["channels"])
            self.assertEqual(after["latestAndroidShellVersion"], "v999")
            self.assertEqual(after["colleagueAndroidApkUrl"], source["colleagueAndroidApkUrl"])
            live["channels"]["admin"].update(rolloutCode=10**6, sha256="0"*64)
            with self.assertRaisesRegex(pages.PagesError, "newer than the one inside"):
                pages.payload(r)
            live["channels"]["admin"]["rolloutCode"] = 0
            apks[next(iter(apks))] = b"tampered"
            with self.assertRaisesRegex(pages.PagesError, "hash mismatch"):
                pages.payload(r)

    def test_verify_rejects_extra_files_tampering_and_wrong_parent(self):
        r = self.receipt()
        head, base = "d"*40, r["live_sha"]
        expected = {"index.html": b"approved", pages.RECEIPT: pages.json_bytes(r)}
        values = {**expected}
        parents = [base]
        changed = list(expected)
        def git(*args, **kwargs):
            if args[0] == "show":
                return " ".join(parents).encode()
            if args[0] == "diff":
                return b"\0".join(p.encode() for p in changed) + b"\0"
            raise AssertionError(args)
        with patch.object(pages, "verify_refs"), patch.object(pages, "plan", return_value=expected), patch.object(pages, "git", side_effect=git), patch.object(pages, "blob", side_effect=lambda ref, p, **kw: values[p]):
            self.assertEqual(pages.verify(head, base)["status"], "PASS")
            changed.append("android-wrapper/app.apk")
            with self.assertRaisesRegex(pages.PagesError, "promotion paths"):
                pages.verify(head, base)
            changed.pop()
            values["index.html"] = b"tampered"
            with self.assertRaisesRegex(pages.PagesError, "content mismatch"):
                pages.verify(head, base)
            values["index.html"] = b"approved"
            parents.append("e"*40)
            with self.assertRaisesRegex(pages.PagesError, "one commit"):
                pages.verify(head, base)

    def test_legacy_rollback_uses_only_historical_successful_build(self):
        r = self.receipt("rollback", "admin", "r0440")
        target = "e"*40
        manifest = json.dumps({"channels": {"admin": {"releaseId": "r0440"}}}).encode()
        with patch.object(pages, "ancestor", side_effect=lambda old, new: old == target), patch.object(pages, "blob", return_value=manifest):
            self.assertEqual(pages.resolve_rollback(r["live_sha"], "admin", "r0440",
                                                   ["main", r["live_sha"], "d"*40, target]), target)
            with self.assertRaises(pages.PagesError):
                pages.resolve_rollback(r["live_sha"], "admin", "r0440", ["d"*40])

    def test_human_approval_is_after_independent_verification_and_bound_to_all_pages_channels(self):
        gate = (pages.ROOT / pages.GATE).read_text()
        verify = gate.split("  pages-gate:", 1)[1].split("  pages-patient-approval:", 1)[0]
        patient_approval = gate.split("  pages-patient-approval:", 1)[1].split("  pages-therapist-approval:", 1)[0]
        therapist_approval = gate.split("  pages-therapist-approval:", 1)[1].split("  required-gate:", 1)[0]
        final = gate.split("  required-gate:", 1)[1]
        self.assertNotIn("environment:", verify)
        self.assertIn("steps.verify.outputs.channel", verify)
        for approval in (patient_approval, therapist_approval):
            self.assertIn("needs: pages-gate", approval)
            self.assertIn("needs.pages-gate.result == 'success'", approval)
            self.assertIn("!github.event.pull_request.draft", approval)
            self.assertIn("environment: patient-live", approval)
            self.assertIn("contents: read", approval)
            self.assertNotIn("contents: write", approval)
            self.assertIn('pr["head"]["sha"] == os.environ["HEAD_SHA"]', approval)
            self.assertIn('pr["base"]["sha"] == os.environ["BASE_SHA"]', approval)
            self.assertIn('kgg_pages_release.py verify --head "$HEAD_SHA" --base "$BASE_SHA"', approval)
        self.assertIn("needs.pages-gate.outputs.channel == 'patient'", patient_approval)
        self.assertIn("needs.pages-gate.outputs.channel == 'admin'", therapist_approval)
        self.assertIn("needs.pages-gate.outputs.channel == 'colleague'", therapist_approval)
        self.assertIn('[[ "$PATIENT_APPROVAL" == "success" ]]', final)
        self.assertIn('admin|colleague)', final)
        self.assertIn('[[ "$THERAPIST_APPROVAL" == "success" ]]', final)
        self.assertIn('pages-patient-approval', final)
        self.assertIn('pages-therapist-approval', final)
        self.assertIn('[[ "$CORE_RESULT" == "success" ]]', final)

    def test_workflows_stage_only_and_preserve_required_gate(self):
        stage = (pages.ROOT / "release-pipeline/kgg_pages_release_stage.sh").read_text()
        control = (pages.ROOT / ".github/workflows/release-control.yml").read_text()
        gate = (pages.ROOT / pages.GATE).read_text()
        self.assertIn('HEAD:refs/heads/$branch', stage)
        self.assertIn('--base pages-live', stage)
        self.assertIn('kgg_pages_release.py verify', stage)
        self.assertNotIn('gh pr merge', stage)
        self.assertNotIn('--admin', stage)
        self.assertNotIn('environment:', control)
        self.assertIn('group: kgg-release-prepare-${{ inputs.channel }}', control)
        self.assertIn('environment: patient-live', gate)
        self.assertIn('PAGES_RESULT', gate)
        self.assertIn('[[ "$CORE_RESULT" == "success" ]]', gate)
        self.assertIn("ref: main", gate)


if __name__ == "__main__":
    unittest.main()
