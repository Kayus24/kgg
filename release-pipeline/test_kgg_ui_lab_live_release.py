#!/usr/bin/env python3
"""Tests for the owner-confirmed live release widget of the KGG UI-Lab."""

from __future__ import annotations

from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import unittest

MCP = Path(__file__).resolve().parents[1] / "kgg-plugin" / "mcp"


def _load(name: str, file: str):
    spec = importlib.util.spec_from_file_location(name, MCP / file)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


live = _load("kgg_live_release_test", "live_release.py")
server = _load("kgg_live_release_server_test", "server.py")

HEAD = "a" * 40
BASE = "b" * 40
CODE = "C" * 43


def github_state() -> dict[str, object]:
    return {
        "pr": {"state": "open", "draft": False, "merged": False, "title": "Patient v99 live",
               "base": {"ref": "pages-live", "sha": BASE, "repo": {"full_name": "Kayus24/kgg"}},
               "head": {"ref": "pages-release/patient-v99", "sha": HEAD, "repo": {"full_name": "Kayus24/kgg"}}},
        "runs": {"workflow_runs": [{"id": 77, "run_attempt": 1, "name": "KGG Required Gate", "head_sha": HEAD, "pull_requests": [{"number": 413}]}]},
        "jobs": {"jobs": [{"name": "pages-gate", "status": "completed", "conclusion": "success"},
                          {"name": "pages-patient-approval", "status": "waiting", "conclusion": None}]},
        "pending": [{"environment": {"id": 5, "name": "patient-live"}, "current_user_can_approve": True}],
    }


class Fake:
    def __init__(self) -> None:
        self.state = github_state()
        self.posts: list[tuple[str, dict]] = []
        self.now = 1000.0
        self.status = 200

    def get(self, route: str):
        if route == "repos/Kayus24/kgg/pulls/413":
            return deepcopy(self.state["pr"])
        if route.startswith("repos/Kayus24/kgg/actions/runs?"):
            assert "status=waiting" in route
            return deepcopy(self.state["runs"])
        if route == "repos/Kayus24/kgg/actions/runs/77/attempts/1/jobs?per_page=100":
            return deepcopy(self.state["jobs"])
        if route == "repos/Kayus24/kgg/actions/runs/77/pending_deployments":
            return deepcopy(self.state["pending"])
        raise AssertionError(route)

    def post(self, route: str, body):
        self.posts.append((route, dict(body)))
        return self.status

    def release(self):
        return live.LiveRelease(get=self.get, post=self.post, clock=lambda: self.now, token=lambda: CODE)


class LiveReleaseTests(unittest.TestCase):
    def test_prepare_hides_code_from_structured_content(self) -> None:
        fake = Fake()
        runtime = server.Runtime(live_release=fake.release())
        response = server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                           "params": {"name": "prepare_live_release", "arguments": {"actor": "custom_gpt", "pr_number": 413}}})
        result = response["result"]
        self.assertEqual(result["_meta"], {"kgg/liveReleaseCode": CODE})
        visible = json.dumps(result["structuredContent"]) + json.dumps(result["content"])
        self.assertNotIn(CODE, visible)
        self.assertEqual(result["structuredContent"]["status"], "AWAITING_OWNER_CLICK")
        self.assertEqual(fake.posts, [])

    def test_confirm_approves_exactly_once(self) -> None:
        fake = Fake()
        release = fake.release()
        release.prepare(413)
        out = release.confirm(CODE)
        self.assertEqual(out["status"], "APPROVAL_SUBMITTED")
        self.assertEqual(fake.posts[0][0], "repos/Kayus24/kgg/actions/runs/77/pending_deployments")
        self.assertEqual(fake.posts[0][1]["environment_ids"], [5])
        self.assertEqual(fake.posts[0][1]["state"], "approved")
        with self.assertRaises(live.LiveReleaseError) as ctx:
            release.confirm(CODE)
        self.assertEqual(ctx.exception.code, "live_release_code_unknown")
        self.assertEqual(len(fake.posts), 1)

    def test_unknown_or_guessed_code_never_posts(self) -> None:
        fake = Fake()
        release = fake.release()
        release.prepare(413)
        with self.assertRaises(live.LiveReleaseError):
            release.confirm("D" * 43)
        self.assertEqual(fake.posts, [])

    def test_expired_code_fails(self) -> None:
        fake = Fake()
        release = fake.release()
        release.prepare(413)
        fake.now += live.CODE_TTL_SECONDS + 1
        with self.assertRaises(live.LiveReleaseError) as ctx:
            release.confirm(CODE)
        self.assertEqual(ctx.exception.code, "live_release_code_expired")
        self.assertEqual(fake.posts, [])

    def test_new_commit_after_prepare_fails_and_burns_code(self) -> None:
        fake = Fake()
        release = fake.release()
        release.prepare(413)
        new_head = "c" * 40
        fake.state["pr"]["head"]["sha"] = new_head
        fake.state["runs"]["workflow_runs"][0]["head_sha"] = new_head
        with self.assertRaises(live.LiveReleaseError):
            release.confirm(CODE)
        self.assertEqual(fake.posts, [])
        with self.assertRaises(live.LiveReleaseError) as ctx:
            release.confirm(CODE)
        self.assertEqual(ctx.exception.code, "live_release_code_unknown")

    def test_prepare_rejects_unsafe_states(self) -> None:
        cases = {
            "draft": lambda s: s["pr"].update(draft=True),
            "base": lambda s: s["pr"]["base"].update(ref="main"),
            "head": lambda s: s["pr"]["head"].update(ref="feature/x"),
            "fork": lambda s: s["pr"]["head"].update(repo={"full_name": "evil/kgg"}),
            "gate": lambda s: s["jobs"]["jobs"][0].update(conclusion="failure"),
            "norun": lambda s: s["runs"].update(workflow_runs=[]),
            "env": lambda s: s["pending"][0].update(current_user_can_approve=False),
            "otherenv": lambda s: s["pending"][0]["environment"].update(name="admin-live"),
        }
        for label, mutate in cases.items():
            with self.subTest(label):
                fake = Fake()
                mutate(fake.state)
                with self.assertRaises(live.LiveReleaseError):
                    fake.release().prepare(413)

    def test_disabled_by_default_and_tool_hidden_from_model(self) -> None:
        runtime = server.Runtime()
        response = server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                           "params": {"name": "confirm_live_release", "arguments": {"code": CODE}}})
        self.assertTrue(response["result"]["isError"])
        self.assertIn("live_release_disabled", response["result"]["content"][0]["text"])
        tools = {t["name"]: t for t in server.tool_catalog()}
        self.assertEqual(tools["confirm_live_release"]["_meta"]["openai/visibility"], "private")
        self.assertEqual(tools["prepare_live_release"]["_meta"]["openai/outputTemplate"], live.WIDGET_URI)

    def test_widget_never_claims_failure_when_the_outcome_is_unknown(self) -> None:
        node = shutil.which("node")
        if node is None:
            self.skipTest("node is not available")
        script = re.search(r"<script>(.*?)</script>", live.WIDGET_HTML, re.S).group(1)
        harness = """
const cases=JSON.parse(process.argv[1]),src=process.argv[2];
(async()=>{const out=[];for(const c of cases){const els={};
const document={getElementById:i=>els[i]||(els[i]={dataset:{},textContent:''})};
const window={addEventListener(){},openai:{toolOutput:{release:{pr:413,run_id:77}},toolResponseMetadata:{'kgg/liveReleaseCode':'x'},
callTool:()=>c==='reject'?Promise.reject(new Error('lost')):Promise.resolve(c)}};
new Function('window','document',src)(window,document);els.go.onclick();await new Promise(r=>setTimeout(r,0));out.push(els.msg.textContent);}
console.log(JSON.stringify(out));})();
"""
        def failed(code):
            return {"isError": True, "content": [{"type": "text", "text": json.dumps({"status": "FAIL", "error_class": code})}]}
        cases = ["reject", failed("live_release_approval_unknown"), failed("internal_error"), {},
                 failed("live_release_code_expired"), {"structuredContent": {"status": "APPROVAL_SUBMITTED"}}]
        done = subprocess.run([node, "-e", harness, json.dumps(cases), script], capture_output=True, text=True, encoding="utf-8", check=True)
        texts = json.loads(done.stdout)
        for text in texts[:4]:
            self.assertIn("UNKNOWN", text)
            self.assertIn("actions/runs/77", text)
        self.assertIn("Nicht freigegeben: live_release_code_expired", texts[4])
        self.assertIn("Freigegeben.", texts[5])

    def test_widget_resource_is_served(self) -> None:
        runtime = server.Runtime()
        listed = server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "resources/list"})
        self.assertEqual(listed["result"]["resources"][0]["uri"], live.WIDGET_URI)
        read = server.handle(runtime, {"jsonrpc": "2.0", "id": 2, "method": "resources/read", "params": {"uri": live.WIDGET_URI}})
        html = read["result"]["contents"][0]["text"]
        self.assertIn("confirm_live_release", html)
        self.assertIn("toolResponseMetadata", html)
        bad = server.handle(runtime, {"jsonrpc": "2.0", "id": 3, "method": "resources/read", "params": {"uri": "ui://other"}})
        self.assertIn("error", bad)


if __name__ == "__main__":
    unittest.main()
