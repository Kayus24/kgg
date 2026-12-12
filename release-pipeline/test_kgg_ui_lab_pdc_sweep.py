"""Checks for the opt-in PDC host. No gateway, network or production state."""
import importlib.util
import hashlib
import subprocess
import sys
import time
import threading
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from test_kgg_ui_lab_mcp_server import session

PATH = Path(__file__).resolve().parents[1] / "kgg-plugin/host-runtime/pdc_sweep.py"
spec = importlib.util.spec_from_file_location("pdc_sweep", PATH)
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


class SweepTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        s = session()
        s["app"]["url"] = "https://kayus24.github.io/kgg-patient-preview/test/"
        s["timeout"]["timeout_ms"] = 30000
        self.job = host.Job(self.root, s, [s["viewport"], dict(s["viewport"], width=900)])
        self.actor = "codex"

    def test_stop_resume(self):
        j = self.job
        seen = []
        def capture(job, view, target, *args):
            seen.append(view["width"])
            job.runtime.sessions[j.sid]["events"].append({"event": "width_sweep_completed"})
            if len(seen) == 1:
                self.assertEqual(j.read(self.actor)["status"], "running")
                j.stop(self.actor, 1)
            target.write_bytes(str(view).encode())
            sha = hashlib.sha256(target.read_bytes()).hexdigest()
            return {"status": "PASS", "viewport": view, "artifact": {"sha256": sha}}
        with patch.object(host, "capture", capture):
            j.prepare(self.actor, 1)
            j.work(1)
            self.assertEqual(j.read(self.actor)["status"], "stopped")
            self.assertEqual(j.read(self.actor)["event_count"], 0)
            self.assertEqual(seen, [1280])
            self.assertRaises(ValueError, j.work, 1)
            self.assertRaises(ValueError, j.prepare, self.actor, 3)
            self.assertRaisesRegex(ValueError, "worker_active", j.prepare, self.actor, 2)
            with patch.object(host, "exited", return_value=True):
                j.prepare(self.actor, 2)
            self.assertRaises(ValueError, j.stop, self.actor, 1)
            j.work(2)
            self.assertEqual(seen, [1280, 900])
            self.assertEqual(j.read(self.actor)["event_count"], 1)
            self.assertEqual(len(j.read(self.actor, evidence=True)["evidence"]), 1)
            self.assertRaises(ValueError, j.prepare, self.actor, 3)
            (self.root / "capture-0.png").write_bytes(b"drift")
            self.assertRaises(ValueError, j.read, self.actor, True)

    def test_denied_and_drift(self):
        j = self.job
        j.prepare(self.actor, 1)
        self.assertRaises(ValueError, j.read, "max")
        self.assertRaises(ValueError, j.stop, "max", 1)
        self.assertRaises(ValueError, j.prepare, self.actor, 1)
        with patch.object(host, "fingerprint", return_value="0" * 64):
            self.assertRaises(ValueError, j.work, 1)

    def test_dead_worker_is_not_running_or_resumable(self):
        j = self.job
        j.prepare(self.actor, 1)
        data = j.check(self.actor)
        data.update(status="running", deadline_epoch=4102444800, pid=123)
        host.write(j.state, data)
        with patch.object(host, "exited", return_value=True):
            self.assertEqual(j.read(self.actor)["status"], "unknown")
            self.assertRaises(ValueError, j.prepare, self.actor, 2)

    def test_stop_before_capture(self):
        j = self.job
        j.prepare(self.actor, 1)
        j.stop(self.actor, 1)
        with patch.object(host, "capture") as capture:
            j.work(1)
            capture.assert_not_called()
        self.assertEqual(j.read(self.actor)["status"], "stopped")

    def test_hanging_capture_and_descendant_stop(self):
        j = self.job
        j.prepare(self.actor, 1)
        marker = self.root / "ready"
        script = self.root / "hang.py"
        script.write_text(
            "import os, subprocess, sys, time, pathlib\n"
            "sys.stdin.readline()\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(8)'])\n"
            f"pathlib.Path({str(marker)!r}).write_text(str(os.getpid()) + ' ' + str(child.pid))\n"
            "time.sleep(8)\n", encoding="utf-8")
        observed = []
        def stop_running():
            end = time.monotonic() + 4
            while time.monotonic() < end:
                if marker.exists() and marker.stat().st_size:
                    observed.append(j.read(self.actor)["status"])
                    j.stop(self.actor, 1)
                    observed.append(time.monotonic())
                    return
                time.sleep(.025)
        thread = threading.Thread(target=stop_running, daemon=True)
        with patch.object(host, "SERVER", script):
            thread.start()
            j.work(1)
            thread.join(4)
        self.assertEqual(observed[0], "running")
        self.assertLess(time.monotonic() - observed[1], 3)
        self.assertTrue(all(host.exited(int(p)) for p in marker.read_text().split()))
        status = j.read(self.actor)
        self.assertEqual((status["status"], status["completed"], status["event_count"]), ("stopped", 0, 0))
        self.assertTrue(0 < status["remaining_ms"] < 30000)
        self.assertFalse(any(self.root.glob("*.png")))

    @unittest.skipUnless(sys.platform == "win32", "Windows tree teardown")
    def test_child_exit_after_root_and_unknown_cleanup(self):
        proc = Mock()
        proc.poll.return_value = 1
        with patch.object(host.bridge, "_terminate_process_tree") as terminate, \
                patch.object(host, "descendants", side_effect=[{123}, {123}, set(), None]), \
                patch.object(host, "exited", side_effect=[False, True]):
            self.assertTrue(host.cleanup(proc))
            terminate.assert_called_once_with(proc)
            self.assertFalse(host.cleanup(proc))

    def test_cleanup_uncertain_never_resumes(self):
        j = self.job
        j.prepare(self.actor, 1)
        with patch.object(host, "capture", side_effect=host.Cancelled(False)):
            j.work(1)
        self.assertEqual(j.read(self.actor)["status"], "unknown")
        self.assertRaises(ValueError, j.prepare, self.actor, 2)

    def test_expired_lease_denies_resume(self):
        j = self.job
        j.prepare(self.actor, 1)
        j.stop(self.actor, 1)
        j.work(1)
        j.runtime.sessions[j.sid]["lease"]["expires_at"] = "2020-01-01T00:00:00Z"
        with patch.object(host, "exited", return_value=True):
            self.assertRaisesRegex(host.server.ServerError, "lease_expired", j.prepare, self.actor, 2)
        self.assertFalse((self.root / "attempt-2").exists())

    def test_timeout_without_stop_stays_timeout(self):
        proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(3)"],
                                **host.bridge._process_group_kwargs())
        self.assertRaises(TimeoutError, host.exchange, proc, None, self.root / "absent", time.monotonic() + .2)
        self.assertTrue(host.exited(proc.pid))

    def test_completion_wins_last_capture_race(self):
        j = self.job
        j.prepare(self.actor, 1)
        def finish(job, view, target, *args):
            target.write_bytes(b"done")
            if view == j.views[-1]:
                j.stop(self.actor, 1)
            return {"status": "PASS", "viewport": view, "artifact": {"sha256": hashlib.sha256(b"done").hexdigest()}}
        with patch.object(host, "capture", finish):
            j.work(1)
        self.assertEqual(j.read(self.actor)["status"], "completed")
        self.assertRaises(ValueError, j.prepare, self.actor, 2)

    def test_interruption_never_replays_unknown_step(self):
        j = self.job
        j.prepare(self.actor, 1)
        with patch.object(host, "capture", side_effect=RuntimeError):
            self.assertRaises(RuntimeError, j.work, 1)
        self.assertEqual(j.read(self.actor)["status"], "unknown")
        self.assertRaises(ValueError, j.prepare, self.actor, 2)
        self.assertRaises(ValueError, j.work, 1)
