#!/usr/bin/env python3
"""Contract tests for the installed-plugin stdio MCP server."""

from __future__ import annotations

import hashlib
import importlib.util
from pathlib import Path
import unittest


SERVER_PATH = Path(__file__).resolve().parents[1] / "kgg-plugin" / "mcp" / "server.py"
SPEC = importlib.util.spec_from_file_location("kgg_plugin_mcp_server", SERVER_PATH)
assert SPEC and SPEC.loader
server = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(server)


from test_kgg_ui_lab_live_release import LiveReleaseTests  # noqa: F401  (runs with this module in the battery)


SHA = "4" * 40


def session() -> dict[str, object]:
    return {
        "schema": server.SESSION_SCHEMA,
        "session_id": "server-session-001",
        "status": "created",
        "active_actor": "codex",
        "request_id": "server-request-001",
        "lease": {"owner": "codex", "issued_at": "2026-01-01T00:00:00Z", "expires_at": "2030-01-01T00:00:00Z"},
        "runner": {"runner_id": "server-runner-001", "version": "1.0.0", "browser_revision": "synthetic", "capabilities": ["browser", "quick_flows", "capture", "width_sweep"]},
        "app": {"name": "admin", "url": "https://preview.example.test/admin", "main_sha": SHA, "preview_sha": "b" * 40},
        "device_profile": "tab-s9",
        "viewport": {"width": 1280, "height": 800, "device_scale_factor": 1},
        "quick_flow": {"name": "pilot-180-reproduce", "version": "1.0.0"},
        "timeout": {"timeout_ms": 120000, "cleanup_on_cancel": True},
        "artifacts": [],
    }


def request() -> dict[str, object]:
    return {
        "schema": server.REQUEST_SCHEMA,
        "request_id": "server-request-001",
        "session_id": "server-session-001",
        "actor": "codex",
        "operation": "run_quick_flow",
        "main_sha": SHA,
        "payload_sha256": hashlib.sha256(b"synthetic-flow").hexdigest(),
    }


class KggUiLabMcpServerTests(unittest.TestCase):
    @staticmethod
    def _call(runtime: server.Runtime, call_id: int, name: str, arguments: dict[str, object]) -> dict[str, object]:
        response = server.handle(
            runtime,
            {
                "jsonrpc": "2.0",
                "id": call_id,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            },
        )
        assert response is not None
        return response["result"]

    def test_initialize_and_catalog_are_bounded(self) -> None:
        runtime = server.Runtime()
        initialized = server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        self.assertEqual(initialized["result"]["serverInfo"]["name"], "kgg-ui-lab")
        listed = server.handle(runtime, {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        self.assertEqual([item["name"] for item in listed["result"]["tools"]], list(server.TOOL_NAMES))
        annotations = {item["name"]: item["annotations"] for item in listed["result"]["tools"]}
        self.assertEqual(
            annotations,
            {
                "project_status_checkpoint": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "get_current_state": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True},
                "get_ticket_state": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True},
                "get_kgg_action_capabilities": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "run_kgg_action": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True},
                "dispatch_kgg_workflow": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "get_kgg_resource": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True},
                "start_ui_session": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False},
                "set_device_profile": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "run_quick_flow": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "capture_screenshot": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "record_screen": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "observe_visual_state": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "execute_visual_action": {"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": True},
                "compare_visual_reference": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "run_width_sweep": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "get_test_evidence": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "get_session_status": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "save_flow": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False},
                "list_flows": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "get_flow": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
                "run_flow": {"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": True},
                "create_new_version": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False},
                "deprecate_flow": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False},
                "prepare_live_release": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": False, "openWorldHint": True},
                "confirm_live_release": {"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": True},
            },
        )

    def test_descriptions_do_not_claim_read_only_for_state_or_browser_tools(self) -> None:
        catalog = {item["name"]: item for item in server.tool_catalog()}
        self.assertIn("in-memory", catalog["start_ui_session"]["description"])
        self.assertIn("opt-in real-browser", catalog["run_quick_flow"]["description"])
        self.assertIn("may change app state", catalog["execute_visual_action"]["description"])
        self.assertIn("PREVIEW_ONLY", catalog["run_width_sweep"]["description"])
        for name in ("start_ui_session", "set_device_profile", "run_quick_flow", "capture_screenshot", "record_screen", "observe_visual_state", "execute_visual_action", "compare_visual_reference"):
            self.assertFalse(catalog[name]["annotations"]["readOnlyHint"])

    def test_workflow_dispatch_is_explicit_and_default_closed(self) -> None:
        catalog = {item["name"]: item for item in server.tool_catalog()}
        self.assertIn("dispatch_kgg_workflow", tuple(catalog))
        self.assertFalse(catalog["dispatch_kgg_workflow"]["annotations"]["readOnlyHint"])
        self.assertTrue(catalog["run_kgg_action"]["annotations"]["readOnlyHint"])
        self.assertIn("host", catalog["dispatch_kgg_workflow"]["description"])
        result = self._call(server.Runtime(), 800, "dispatch_kgg_workflow", {
            "actor": "custom_gpt", "operation": "submitKggReadOnlyValidation", "payload": {},
        })
        self.assertTrue(result["isError"])
        self.assertIn("kgg_action_adapter_unavailable", str(result))

    def test_dispatch_response_does_not_promote_acceptance_to_workflow_pass(self) -> None:
        from unittest.mock import Mock
        actions = Mock()
        actions.dispatch.return_value = {"status": "dispatch_accepted", "http_status": 204, "reconciliation_required": True}
        runtime = server.Runtime(kgg_actions=actions)
        result = runtime.call("dispatch_kgg_workflow", {
            "actor": "codex", "operation": "submitKggReadOnlyValidation", "payload": {"ref": "main", "inputs": {}},
        })
        self.assertEqual(result["status"], "dispatch_accepted")
        self.assertTrue(result["reconciliation_required"])
        actions.run.assert_not_called()
        self.assertEqual(actions.dispatch.call_count, 1)

    def test_only_host_configuration_enables_a_workflow(self) -> None:
        from unittest.mock import patch
        with patch.dict(server.os.environ, {"KGG_GITHUB_READS": "1", "KGG_GITHUB_WORKFLOW_OPERATIONS": "submitKggReadOnlyValidation"}):
            runtime = server.Runtime()
        result = runtime.call("get_kgg_action_capabilities", {"actor": "custom_gpt"})
        capabilities = {item["operation"]: item for item in result["workflow_dispatch"]["actions"]}
        self.assertEqual(capabilities["submitKggReadOnlyValidation"]["status"], "AVAILABLE")
        self.assertEqual(capabilities["submitKggPreviewAuto"]["status"], "HOST_DISABLED")
        with self.assertRaisesRegex(server.ServerError, "external_gate_required"):
            runtime.call("dispatch_kgg_workflow", {"actor": "max", "operation": "submitKggMainGate", "payload": {}})
        with self.assertRaisesRegex(server.ServerError, "kgg_action_payload_invalid"):
            runtime.call("dispatch_kgg_workflow", {"actor": "max", "operation": "submitKggReadOnlyValidation", "payload": {}, "allowed_workflow_operations": ["submitKggPreviewAuto"]})

    def test_start_session_schema_exposes_bindable_fields(self) -> None:
        tool = next(item for item in server.tool_catalog() if item["name"] == "start_ui_session")
        session_schema = tool["inputSchema"]["properties"]["session"]
        self.assertEqual(session_schema["required"], [
            "schema", "session_id", "status", "active_actor", "request_id", "lease",
            "runner", "app", "device_profile", "viewport", "quick_flow", "timeout", "artifacts",
        ])
        self.assertEqual(session_schema["properties"]["schema"]["const"], server.SESSION_SCHEMA)
        self.assertEqual(session_schema["properties"]["app"]["properties"]["main_sha"]["pattern"], "^[0-9a-f]{40}$")
        self.assertIn("Raw URI string only", session_schema["properties"]["app"]["properties"]["url"]["description"])
        self.assertEqual(session_schema["properties"]["runner"]["properties"]["capabilities"]["uniqueItems"], True)

    def test_real_browser_errors_are_returned_as_tool_errors_without_losing_request_id(self) -> None:
        browser = server._load_real_browser_module()

        class FailingRuntime:
            def call(self, name, args, **_kwargs):
                raise browser.RealBrowserError("input_target_not_found")

        response = server.handle(
            FailingRuntime(),
            {"jsonrpc": "2.0", "id": 77, "method": "tools/call", "params": {"name": "get_current_state", "arguments": {"actor": "custom_gpt"}}},
        )
        self.assertEqual(response["id"], 77)
        self.assertTrue(response["result"]["isError"])
        self.assertIn("input_target_not_found", response["result"]["content"][0]["text"])

    def test_unexpected_tool_errors_stay_inside_the_mcp_response(self) -> None:
        class FailingRuntime:
            def call(self, name, args, **_kwargs):
                raise RuntimeError("boom")

        response = server.handle(
            FailingRuntime(),
            {"jsonrpc": "2.0", "id": 78, "method": "tools/call", "params": {"name": "get_current_state", "arguments": {"actor": "custom_gpt"}}},
        )
        self.assertEqual(response["id"], 78)
        self.assertTrue(response["result"]["isError"])
        self.assertIn("internal_error", response["result"]["content"][0]["text"])

    def test_tool_schemas_are_portable_and_not_double_wrapped(self) -> None:
        catalog = {item["name"]: item for item in server.tool_catalog()}

        record_schema = catalog["record_screen"]["inputSchema"]
        self.assertEqual(set(record_schema["properties"]), {"request", "duration_ms", "frame_interval_ms"})
        self.assertNotIn("properties", record_schema["properties"])

        run_schema = catalog["run_flow"]["inputSchema"]
        self.assertTrue({"request", "flow_id", "project", "scope", "version", "binding_fingerprint"}.issubset(run_schema["properties"]))
        self.assertNotIn("properties", run_schema["properties"])

        preview_schema = catalog["start_ui_session"]["inputSchema"]["properties"]["session"]["properties"]["app"]["properties"]["preview_sha"]
        branches = preview_schema["anyOf"]
        self.assertEqual({branch["type"] for branch in branches}, {"string", "null"})
        string_branch = next(branch for branch in branches if branch["type"] == "string")
        self.assertEqual(string_branch["pattern"], "^[0-9a-f]{40}$")

    def test_synthetic_flow_is_in_memory_and_replay_is_rejected(self) -> None:
        runtime = server.Runtime()
        started = server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "start_ui_session", "arguments": {"session": session()}}})
        self.assertFalse(started["result"].get("isError", False))
        result = server.handle(runtime, {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "run_quick_flow", "arguments": {"request": request()}}})
        self.assertFalse(result["result"].get("isError", False))
        self.assertEqual(result["result"]["structuredContent"]["result"]["status"], "PASS")
        self.assertEqual(len(result["result"]["structuredContent"]["result"]["steps"]), 4)
        replay = server.handle(runtime, {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "run_quick_flow", "arguments": {"request": request()}}})
        self.assertTrue(replay["result"]["isError"])
        self.assertIn("duplicate_request", replay["result"]["content"][0]["text"])
        self.assertEqual(len(runtime.sessions), 1)

    def test_actor_and_sensitive_input_fail_closed(self) -> None:
        runtime = server.Runtime()
        bad_actor = server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "get_current_state", "arguments": {"actor": "unknown"}}})
        self.assertTrue(bad_actor["result"]["isError"])
        self.assertIn("mcp_auth_denied", bad_actor["result"]["content"][0]["text"])
        sensitive = server.handle(runtime, {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "get_ticket_state", "arguments": {"actor": "codex", "ticket_id": "#180", "api_key": "synthetic"}}})
        self.assertTrue(sensitive["result"]["isError"])
        self.assertIn("sensitive_field", sensitive["result"]["content"][0]["text"])

    def test_missing_capability_stale_sha_and_unavailable_tool_fail_closed(self) -> None:
        runtime = server.Runtime()
        reduced = session()
        reduced["runner"] = dict(reduced["runner"], capabilities=["browser", "capture", "width_sweep"])
        started = self._call(runtime, 1, "start_ui_session", {"session": reduced})
        self.assertFalse(started.get("isError", False))
        missing = self._call(runtime, 2, "run_quick_flow", {"request": request()})
        self.assertTrue(missing["isError"])
        self.assertIn("capability_missing", missing["content"][0]["text"])

        runtime = server.Runtime()
        self._call(runtime, 3, "start_ui_session", {"session": session()})
        stale = dict(request(), main_sha="5" * 40)
        stale_result = self._call(runtime, 4, "run_quick_flow", {"request": stale})
        self.assertTrue(stale_result["isError"])
        self.assertIn("mcp_stale_main", stale_result["content"][0]["text"])

        unavailable = server.handle(
            runtime,
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "not_a_kgg_tool", "arguments": {}},
            },
        )
        self.assertIsNotNone(unavailable)
        self.assertTrue(unavailable["result"]["isError"])
        self.assertIn("tool_not_found", unavailable["result"]["content"][0]["text"])

    def test_expired_lease_and_invalid_timeout_fail_closed(self) -> None:
        runtime = server.Runtime()
        self._call(runtime, 1, "start_ui_session", {"session": session()})
        runtime.sessions["server-session-001"]["lease"]["expires_at"] = "2020-01-01T00:00:00Z"
        expired = self._call(
            runtime,
            2,
            "set_device_profile",
            {"session_id": "server-session-001", "actor": "codex", "profile": "tab-s9"},
        )
        self.assertTrue(expired["isError"])
        self.assertIn("lease_expired", expired["content"][0]["text"])

        invalid_timeout = session()
        invalid_timeout["session_id"] = "server-session-002"
        invalid_timeout["request_id"] = "server-request-002"
        invalid_timeout["timeout"] = {"timeout_ms": 999, "cleanup_on_cancel": True}
        timeout_result = self._call(runtime, 3, "start_ui_session", {"session": invalid_timeout})
        self.assertTrue(timeout_result["isError"])
        self.assertIn("timeout_invalid", timeout_result["content"][0]["text"])

    def test_scroll_y_validation_unicode_guard_and_chain_scroll_state_machine(self) -> None:
        from unittest.mock import patch
        real_browser = server._load_real_browser_module()

        # 1. real_browser._validate_session_response strict int/non-bool scroll_y checks
        base_action = {
            "expected": "scroll-card", "actual": "action completed", "status": "pass",
            "before_state": "patient-card-open", "after_state": "patient-card-open",
        }
        valid_resp = real_browser._validate_session_response({
            "status": "PASS", "error_class": "", "state": "patient-card-open",
            "artifacts": [], "controls": [],
            "action": {**base_action, "scroll_y_before": 0, "scroll_y_after": 420},
        })
        self.assertEqual(valid_resp["action"]["scroll_y_before"], 0)
        self.assertEqual(valid_resp["action"]["scroll_y_after"], 420)
        for bad_action in (
            {**base_action, "scroll_y_before": True, "scroll_y_after": 100},
            {**base_action, "scroll_y_before": 0, "scroll_y_after": False},
            {**base_action, "scroll_y_before": -1, "scroll_y_after": 50},
            {**base_action, "scroll_y_before": 0},
            {**base_action, "scroll_y_after": 50},
        ):
            with self.assertRaisesRegex(real_browser.RealBrowserError, "real_browser_action_invalid"):
                real_browser._validate_session_response({
                    "status": "PASS", "error_class": "", "state": "patient-card-open",
                    "artifacts": [], "controls": [], "action": bad_action,
                })

        # 2. _has_hidden_unicode_smuggling / _scan_safe
        server._scan_safe({"label": "Übungsdatenbank öffnen – Größe äöüÄÖÜß"})
        for bad in ("tag\U000e0041", "vs\U000e0100", "bidi\u202e", "zw\u200b", "bom\ufeff"):
            with self.assertRaisesRegex(server.ServerError, "untrusted_hidden_unicode"):
                server._scan_safe({"text": bad})

        # 3. chain_scroll state machine in server.Runtime (1st/2nd PASS, 3rd/unchanged FAIL, _close_visual reset)
        def make_obs(state: str, tag: bytes) -> dict:
            import base64, hashlib
            digest = hashlib.sha256(tag).hexdigest()
            b64 = base64.b64encode(tag).decode("ascii")
            return {
                "status": "PASS", "error_class": "", "state": state, "controls": [],
                "artifacts": [{"id": f"art-{digest[:8]}", "kind": "screenshot", "ref": f"memory://t/{digest[:8]}.png", "sha256": digest}],
                "images": [{"data_base64": b64, "mime_type": "image/png", "sha256": digest}],
            }

        class FakeBrowser:
            def __init__(self, obs_seq, act_seq):
                self._obs = list(obs_seq)
                self._acts = list(act_seq)
                self.closed = False
            def observe(self):
                return self._obs.pop(0)
            def act(self, decision):
                return self._acts.pop(0)
            def close(self):
                self.closed = True

        def start_visual_runtime(fake_browser):
            from types import SimpleNamespace
            rt = server.Runtime(browser_bootstrap=real_browser.BrowserBootstrap(enabled=True))
            sess = session()
            sess["app"] = dict(sess["app"], url="http://127.0.0.1:8765/index.html")
            sess["runner"] = dict(sess["runner"], capabilities=["browser", "capture", "visual_loop"])
            rt.start(sess)
            fake_mod = SimpleNamespace(
                PersistentRealBrowser=lambda **_: fake_browser,
                RealBrowserError=real_browser.RealBrowserError,
            )
            with patch.object(server, "_load_real_browser_module", return_value=fake_mod):
                obs0 = rt.observe_visual({**request(), "request_id": "req-obs-0001", "operation": "observe_visual_state"})["observation"]
            return rt, obs0

        # 3a. 2 scrolls PASS, 3rd scroll fails with visual_chain_transition_invalid and clears visual_chain_scrolls
        fb_limit = FakeBrowser(
            [make_obs("patient-plan", b"p0"), make_obs("patient-card-open", b"p1"),
             make_obs("patient-card-open", b"p2"), make_obs("patient-card-open", b"p3")],
            [{"status": "PASS", "action": {"expected": "expand-card", "actual": "ok", "status": "pass", "before_state": "patient-plan", "after_state": "patient-card-open"}},
             {"status": "PASS", "action": {**base_action, "scroll_y_before": 0, "scroll_y_after": 300}},
             {"status": "PASS", "action": {**base_action, "scroll_y_before": 300, "scroll_y_after": 600}}],
        )
        rt, o0 = start_visual_runtime(fb_limit)
        r1 = rt.execute_visual_action(
            {**request(), "request_id": "req-act-0001", "operation": "execute_visual_action"},
            {"operation": "click", "label": "expand-card", "expected_state_after": "patient-card-open", "observation_id": o0["id"]},
        )
        s1 = rt.execute_visual_action(
            {**request(), "request_id": "req-act-0002", "operation": "execute_visual_action"},
            {"operation": "scroll", "label": "scroll-card", "delta_y": 300, "expected_state_after": "patient-card-open", "observation_id": r1["next_observation"]["id"]},
        )
        self.assertEqual(s1["result"]["scroll_y_after"], 300)
        s2 = rt.execute_visual_action(
            {**request(), "request_id": "req-act-0003", "operation": "execute_visual_action"},
            {"operation": "scroll", "label": "scroll-card", "delta_y": 300, "expected_state_after": "patient-card-open", "observation_id": s1["next_observation"]["id"]},
        )
        self.assertEqual(s2["result"]["scroll_y_after"], 600)
        self.assertEqual(rt.sessions["server-session-001"]["visual_chain_scrolls"], 2)
        with self.assertRaisesRegex(server.ServerError, "visual_chain_transition_invalid"):
            rt.execute_visual_action(
                {**request(), "request_id": "req-act-0004", "operation": "execute_visual_action"},
                {"operation": "scroll", "label": "scroll-card", "delta_y": 300, "expected_state_after": "patient-card-open", "observation_id": s2["next_observation"]["id"]},
            )
        self.assertNotIn("visual_chain_scrolls", rt.sessions["server-session-001"])
        self.assertTrue(fb_limit.closed)

        # 3b. Unchanged scroll_y fails with visual_state_unchanged
        fb_same_y = FakeBrowser(
            [make_obs("patient-plan", b"a0"), make_obs("patient-card-open", b"a1"), make_obs("patient-card-open", b"a2")],
            [{"status": "PASS", "action": {"expected": "expand-card", "actual": "ok", "status": "pass", "before_state": "patient-plan", "after_state": "patient-card-open"}},
             {"status": "PASS", "action": {**base_action, "scroll_y_before": 100, "scroll_y_after": 100}}],
        )
        rt2, o0_2 = start_visual_runtime(fb_same_y)
        r1_2 = rt2.execute_visual_action(
            {**request(), "request_id": "req-act-0011", "operation": "execute_visual_action"},
            {"operation": "click", "label": "expand-card", "expected_state_after": "patient-card-open", "observation_id": o0_2["id"]},
        )
        with self.assertRaisesRegex(server.ServerError, "visual_state_unchanged"):
            rt2.execute_visual_action(
                {**request(), "request_id": "req-act-0012", "operation": "execute_visual_action"},
                {"operation": "scroll", "label": "scroll-card", "delta_y": 300, "expected_state_after": "patient-card-open", "observation_id": r1_2["next_observation"]["id"]},
            )
        self.assertTrue(fb_same_y.closed)

        # 3c. Unchanged PNG hash fails with visual_state_unchanged even when scroll_y changed
        fb_same_png = FakeBrowser(
            [make_obs("patient-plan", b"b0"), make_obs("patient-card-open", b"same"), make_obs("patient-card-open", b"same")],
            [{"status": "PASS", "action": {"expected": "expand-card", "actual": "ok", "status": "pass", "before_state": "patient-plan", "after_state": "patient-card-open"}},
             {"status": "PASS", "action": {**base_action, "scroll_y_before": 0, "scroll_y_after": 300}}],
        )
        rt3, o0_3 = start_visual_runtime(fb_same_png)
        r1_3 = rt3.execute_visual_action(
            {**request(), "request_id": "req-act-0021", "operation": "execute_visual_action"},
            {"operation": "click", "label": "expand-card", "expected_state_after": "patient-card-open", "observation_id": o0_3["id"]},
        )
        with self.assertRaisesRegex(server.ServerError, "visual_state_unchanged"):
            rt3.execute_visual_action(
                {**request(), "request_id": "req-act-0022", "operation": "execute_visual_action"},
                {"operation": "scroll", "label": "scroll-card", "delta_y": 300, "expected_state_after": "patient-card-open", "observation_id": r1_3["next_observation"]["id"]},
            )
        self.assertTrue(fb_same_png.closed)


if __name__ == "__main__":
    unittest.main()
