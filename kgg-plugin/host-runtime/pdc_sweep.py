"""Opt-in KGG host binding for a PDC-owned capture process. No scheduler.

A trusted local host provisions one synthetic request per directory. Only
the pinned job digest and attempt number cross the process boundary.
"""
import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from datetime import datetime

HERE = Path(__file__).resolve()
MCP = HERE.parents[1] / "mcp"
spec = importlib.util.spec_from_file_location("kgg_pdc_server", MCP / "server.py")
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

bridge = server._load_real_browser_module()
SERVER = MCP / "server.py"


class Cancelled(Exception):
    def __init__(self, confirmed):
        self.confirmed = confirmed


def descendants(pid):
    """Snapshot only identities for verification. The existing bridge owns cleanup."""
    import ctypes
    from ctypes import wintypes as w

    class Entry(ctypes.Structure):
        _fields_ = [("size", w.DWORD), ("usage", w.DWORD), ("pid", w.DWORD),
                    ("heap", ctypes.c_size_t), ("module", w.DWORD), ("threads", w.DWORD),
                    ("parent", w.DWORD), ("priority", w.LONG), ("flags", w.DWORD),
                    ("exe", w.WCHAR * 260)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateToolhelp32Snapshot.restype = w.HANDLE
    snapshot = w.HANDLE(kernel.CreateToolhelp32Snapshot(2, 0))
    if snapshot.value == w.HANDLE(-1).value:
        return None
    children = {}
    try:
        entry = Entry(size=ctypes.sizeof(Entry))
        ok = kernel.Process32FirstW(snapshot, ctypes.byref(entry))
        while ok:
            children.setdefault(entry.parent, []).append(entry.pid)
            ok = kernel.Process32NextW(snapshot, ctypes.byref(entry))
        if ctypes.get_last_error() != 18:  # ERROR_NO_MORE_FILES
            return None
    finally:
        kernel.CloseHandle(snapshot)
    found, pending = {pid}, [pid]
    while pending:
        for child in children.get(pending.pop(), ()):
            if child not in found:
                found.add(child)
                pending.append(child)
    return found - {pid}


def cleanup(proc):
    # Share a single deadline between termination, pipe drain and exit checks.
    # Leave headroom for the worker checkpoint and the dispatch shell.
    until = time.monotonic() + 2.5
    before = descendants(proc.pid) if os.name == "nt" else set()
    bridge._terminate_process_tree(proc)
    remaining = until - time.monotonic()
    if remaining <= 0:
        return False
    try:
        proc.communicate(timeout=remaining)
    except (OSError, subprocess.TimeoutExpired):
        return False
    if proc.poll() is None or before is None:
        return False
    # Windows can signal the root before descendants finish tearing down.
    # Observe the same identities for a bounded grace period, never kill twice.
    while True:
        after = descendants(proc.pid) if os.name == "nt" else set()
        if after is None:
            return False
        before.update(after)
        if all(exited(pid) for pid in before):
            return time.monotonic() <= until
        if time.monotonic() >= until:
            return False
        time.sleep(.025)


def exchange(proc, payload, marker, end):
    """One bounded stdio exchange. Only the first communicate writes the request."""
    while True:
        remaining = end - time.monotonic()
        if remaining <= 0 or marker.exists():
            if proc.poll() is not None:
                # A completed response wins a concurrent stop, provided the pipes drain.
                try:
                    return proc.communicate(timeout=.4)[0]
                except subprocess.TimeoutExpired:
                    raise Cancelled(False) from None
            confirmed = cleanup(proc)
            if remaining <= 0 and confirmed:
                raise TimeoutError("real_browser_timeout")
            raise Cancelled(confirmed)
        try:
            return proc.communicate(payload, timeout=min(.1, remaining))[0]
        except subprocess.TimeoutExpired:
            payload = None
        except BaseException:
            cleanup(proc)
            raise


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def exited(pid):
    """Only allow a successor after confirmed process exit. Never signal a Windows process."""
    require(type(pid) is int and pid > 0, "pid_invalid")
    if os.name == "nt":
        import ctypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        handle = kernel.OpenProcess(0x100000, False, pid)  # SYNCHRONIZE
        if not handle:
            return ctypes.get_last_error() == 87  # ERROR_INVALID_PARAMETER, no such PID
        try:
            return kernel.WaitForSingleObject(ctypes.c_void_p(handle), 0) == 0
        finally:
            kernel.CloseHandle(ctypes.c_void_p(handle))
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    except PermissionError:
        pass
    return False


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, allow_nan=False).encode()).hexdigest()


def fingerprint():
    files = [HERE, HERE.with_suffix(".mjs"), *sorted(MCP.glob("*.py")), *sorted(MCP.glob("*.js"))]
    return digest({p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files})


def write(path, value):
    value = {"data": value, "sha256": digest(value)}
    pending = path.with_suffix(".pending")
    with pending.open("x", encoding="utf-8") as f:
        json.dump(value, f, sort_keys=True, allow_nan=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(pending, path)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def capture(job, view, target, marker, end, index):
    # The unmodified KGG stdio server validates the session and executes exactly one viewport.
    session = dict(job.session, session_id=job.sid + "-" + str(index),
                   timeout={"timeout_ms": int((end - time.monotonic()) * 1000), "cleanup_on_cancel": True})
    require(session["timeout"]["timeout_ms"] >= 1000, "deadline")
    args = {"actor": job.actor, "session_id": session["session_id"], "viewports": [view]}
    requests = [("start_ui_session", {"session": session}), ("run_width_sweep", args)]
    payload = "".join(json.dumps({"jsonrpc": "2.0", "id": i, "method": "tools/call",
                                  "params": {"name": name, "arguments": params}}) + "\n"
                      for i, (name, params) in enumerate(requests))
    env = dict(os.environ, KGG_REAL_BROWSER="1")
    env.pop("KGG_BROWSER_NODE", None)
    env.pop("KGG_PLAYWRIGHT_NODE_PATH", None)
    if marker.exists():
        raise Cancelled(True)
    proc = subprocess.Popen([sys.executable, "-B", "-X", "utf8", str(SERVER)],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            text=True, encoding="utf-8", env=env, **bridge._process_group_kwargs())
    try:
        output = exchange(proc, payload, marker, end)
    except TimeoutError:
        return {"viewport": view, "status": "FAIL", "error_class": "real_browser_timeout"}
    require(proc.returncode == 0, "capture_process_failed")
    start, reply = [json.loads(line) for line in output.splitlines()]
    require(start["id"] == 0 and not start["result"].get("isError") and reply["id"] == 1, "session_unconfirmed")
    result = reply["result"]
    data = result.get("structuredContent", {})
    require(data.get("status") in ("PASS", "FAIL") and data["session_id"] == session["session_id"],
            "capture_unconfirmed")
    row, = data["results"]
    require(row["viewport"] == view, "viewport_drift")
    if row["status"] == "PASS":
        image, = [v for v in result["content"] if v["type"] == "image"]
        png = base64.b64decode(image["data"], validate=True)
        require(hashlib.sha256(png).hexdigest() == row["artifact"]["sha256"], "artifact_drift")
        pending = target.with_suffix(".png.pending")
        with pending.open("xb") as file:
            file.write(png)
            file.flush()
            os.fsync(file.fileno())
        os.link(pending, target)  # Atomic, fails if a previous attempt already committed this index.
        pending.unlink()
    return row


class Job:
    def __init__(self, root, session, viewports):
        self.root, self.session, self.views = root, session, viewports
        self.actor = session["active_actor"]
        self.sid = session["session_id"]
        self.build = fingerprint()
        self.key = digest([self.build, session, viewports])
        self.state = root / "checkpoint.json"
        self.runtime = server.Runtime()
        self.runtime.start(session)
        # Reuse the connector's validator with the capture host disabled.
        preview = server.Runtime()
        preview.start(session)
        require(preview.sweep(self.sid, self.actor, viewports)["status"] == "PREVIEW_ONLY", "preview_invalid")
        require({"browser", "capture", "width_sweep"} <= set(session["runner"]["capabilities"]), "capability_missing")
        require(session["timeout"]["cleanup_on_cancel"], "cleanup_required")

    def check(self, actor):
        require(actor == self.actor, "actor_mismatch")
        require(self.key == digest([fingerprint(), self.session, self.views]), "binding_drift")
        record = load(self.state)
        data = record["data"]
        require(record["sha256"] == digest(data) and data["key"] == self.key, "checkpoint_mismatch")
        total_bytes = 0
        for i, row in enumerate(data["rows"]):
            require(row["viewport"] == self.views[i], "viewport_drift")
            if row["status"] == "PASS":
                png = (self.root / f"capture-{i}.png").read_bytes()
                total_bytes += len(png)
                require(total_bytes <= 8 * 1024 * 1024, "width_sweep_artifacts_too_large")
                actual = hashlib.sha256(png).hexdigest()
                require(actual == row["artifact"]["sha256"], "artifact_drift")
        return data

    def prepare(self, actor, attempt):
        require(actor == self.actor and type(attempt) is int and attempt >= 1, "request_invalid")
        if attempt == 1:
            data = {"key": self.key, "rows": [], "remaining_ms": min(self.session["timeout"]["timeout_ms"], 30000)}
        else:
            data = self.check(actor)
            require(data["attempt"] == attempt - 1 and data["status"] == "stopped", "resume_denied")
            require(exited(data["pid"]), "worker_active")
            require(data["remaining_ms"] >= 1000, "deadline")
        self.runtime._session(self.sid, actor)
        try:
            (self.root / f"attempt-{attempt}").mkdir()
        except FileExistsError:
            raise ValueError("attempt_reserved") from None
        data.update(status="prepared", attempt=attempt, pid=None)
        write(self.state, data)
        return {"job_id": self.key, "session_id": self.sid, "attempt": attempt, "remaining_ms": data["remaining_ms"]}

    def stop(self, actor, attempt):
        data = self.check(actor)
        require(data["attempt"] == attempt and data["status"] in ("prepared", "running"), "stale_stop")
        (self.root / f"attempt-{attempt}" / "stop").touch()
        return {"job_id": self.key, "status": "stop_requested", "attempt": attempt}

    def work(self, attempt):
        data = self.check(self.actor)
        require(data["attempt"] == attempt and data["status"] == "prepared", "already_started")
        folder = self.root / f"attempt-{attempt}"
        try:
            (folder / "claimed").touch(exist_ok=False)
        except FileExistsError:
            raise ValueError("already_started") from None
        remaining = data["remaining_ms"]
        lease_end = datetime.fromisoformat(self.session["lease"]["expires_at"].replace("Z", "+00:00")).timestamp()
        end = time.monotonic() + min(remaining / 1000, lease_end - time.time())
        data.update(pid=os.getpid(), status="running", deadline_epoch=time.time() + end - time.monotonic())
        write(self.state, data)
        try:
            for index in range(len(data["rows"]), len(self.views)):
                if (folder / "stop").exists():
                    data["status"] = "stopped"
                    break
                budget = int((end - time.monotonic()) * 1000)
                require(budget >= 1000, "deadline")
                # One committed boundary per viewport. Never retry a lost capture.
                row = capture(self, self.views[index], self.root / f"capture-{index}.png",
                              folder / "stop", end, index)
                require(sum((self.root / f"capture-{i}.png").stat().st_size
                            for i in range(index + int(row["status"] == "PASS"))) <= 8 * 1024 * 1024,
                        "width_sweep_artifacts_too_large")
                data["rows"].append(row)
                data["remaining_ms"] = max(0, int((end - time.monotonic()) * 1000))
                if row["status"] != "PASS":
                    data["status"] = "failed"
                    break
                write(self.state, data)
            else:
                data["status"] = "completed"
        except Cancelled as exc:
            data["remaining_ms"] = max(0, int((end - time.monotonic()) * 1000))
            data["status"] = "stopped" if exc.confirmed and data["remaining_ms"] >= 1000 else "unknown"
        except Exception:
            data["status"] = "unknown"
            raise
        finally:
            write(self.state, data)

    def read(self, actor, evidence=False):
        data = self.check(actor)
        state, rows = data["status"], data["rows"]
        if state == "running" and (time.time() > data["deadline_epoch"] or exited(data["pid"])):
            state = "unknown"
        bound = self.runtime.sessions[self.sid]
        bound["status"] = state
        # Expose one logical sweep across all attempts.
        bound["events"] = []
        if state in ("completed", "failed"):
            bound["events"] = [{"event": "width_sweep_completed"}]
        if rows or state == "stopped":
            self.runtime.evidence[self.sid] = [{
                "schema": "kgg-ui-lab/width-sweep-evidence/v1", "run_id": self.sid + "-sweep-1",
                "session_id": self.sid, "main_sha": self.session["app"]["main_sha"],
                "status": {"completed": "PASS", "failed": "FAIL"}.get(state, "UNKNOWN"),
                "surface": "real_browser", "verification_scope": "capture_only", "visual_comparison": "NOT_RUN",
                "results": rows + [{"viewport": v, "status": "NOT_RUN"} for v in self.views[len(rows):]],
                "artifacts": [r["artifact"] for r in rows if "artifact" in r],
            }]
        name = "get_test_evidence" if evidence else "get_session_status"
        value = self.runtime.call(name, {"session_id": self.sid, "actor": actor})
        return dict(value, job_id=self.key, attempt=data["attempt"], pid=data["pid"],
                    completed=sum(r["status"] == "PASS" for r in rows), remaining_ms=data["remaining_ms"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("prepare", "work", "stop", "get_session_status", "get_test_evidence"))
    parser.add_argument("session_id")
    parser.add_argument("actor")
    parser.add_argument("attempt", type=int)
    parser.add_argument("key", nargs="?")
    args = parser.parse_args()
    require(os.environ.get("COMPUTERNAME", "").upper() == "DESKTOP-69P6967", "wrong_host")
    require(re.fullmatch(r"kgg-[a-z0-9-]{1,58}", args.session_id), "invalid_session")
    root = HERE.parents[2] / "output" / "ui-lab-pdc" / args.session_id
    plan = load(root / "request.json")
    require(plan["synthetic"] is True and plan["session"]["session_id"] == args.session_id, "wrong_request")
    require(plan["build"] == fingerprint(), "unapproved_build")
    app = plan["session"]["app"]
    require(app["preview_sha"] and app["url"].startswith(
        "https://kayus24.github.io/kgg-patient-preview/previews/pr-" + str(int(plan["pr"])) +
        "-" + app["preview_sha"] + "/"), "preview_binding_invalid")
    job = Job(root, plan["session"], plan["viewports"])
    require(args.actor == job.actor, "actor_mismatch")
    if args.key is not None or args.operation == "work":
        require(args.key == job.key, "job_mismatch")
    if args.operation == "prepare":
        result = job.prepare(args.actor, args.attempt)
    elif args.operation == "work":
        job.work(args.attempt)
        result = job.read(args.actor)
    elif args.operation == "stop":
        result = job.stop(args.actor, args.attempt)
    else:
        result = job.read(args.actor, args.operation == "get_test_evidence")
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    main()
