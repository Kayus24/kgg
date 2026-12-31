"""Synthetic native patient card -> numpad visual-chain regression."""
import unittest
from test_kgg_real_browser_bridge import server, _runtime_available, local_fixture_server, _session, _visual_request


class NativeCardChainTests(unittest.TestCase):
    def _runtime(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        browser = server._load_real_browser_module()
        return server.Runtime(browser_bootstrap=browser.BrowserBootstrap(
            enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1]))

    @staticmethod
    def _request(sid, suffix, operation):
        return _visual_request(session_id=sid, request_id=sid + "-" + suffix, operation=operation)

    def _start(self, runtime, url, sid, viewport=None, flow_name="pilot-180-reproduce"):
        runtime.start(_session(url, session_id=sid, request_id=sid + "-start", flow_name=flow_name,
            capabilities=["browser", "capture", "visual_loop"],
            viewport=viewport or {"width": 390, "height": 844, "device_scale_factor": 1},
            device_profile="custom"))
        return runtime.observe_visual(self._request(sid, "observe", "observe_visual_state"))["observation"]

    def _act(self, runtime, sid, suffix, observed, label, expected, coordinates=None):
        decision = {"operation": "click", "label": label,
                    "expected_state_after": expected, "observation_id": observed["id"]}
        if coordinates is not None:
            decision["coordinates"] = coordinates
        return runtime.execute_visual_action(self._request(sid, suffix, "execute_visual_action"), decision)

    def _scroll(self, runtime, sid, suffix, observed, delta_y, expected="patient-card-open"):
        decision = {"operation": "scroll", "label": "scroll-card", "delta_y": delta_y,
                    "expected_state_after": expected, "observation_id": observed["id"]}
        return runtime.execute_visual_action(self._request(sid, suffix, "execute_visual_action"), decision)

    def test_patient_card_then_numpad_requires_two_verified_steps(self):
        runtime = self._runtime()
        sid = "kg2-card-chain-positive"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            before = self._start(runtime, url, sid)
            try:
                self.assertEqual(before["state"], "patient-plan")
                self.assertEqual(before["language"], "lang-de")
                first = self._act(runtime, sid, "card", before, "expand-card", "patient-card-open",
                                  coordinates={"x": 238, "y": 550})
                self.assertEqual(first["result"]["state_after"], "patient-card-open")
                next_observation = first["next_observation"]
                self.assertEqual(next_observation["state"], "patient-card-open")
                self.assertEqual(next_observation["language"], "lang-de")
                self.assertNotEqual(next_observation["id"], before["id"])
                self.assertIn(sid, runtime.visual_sessions)
                with self.assertRaisesRegex(server.ServerError, "visual_observation_stale"):
                    self._act(runtime, sid, "stale", before, "open-pad", "patient-numpad")
                second = self._act(runtime, sid, "pad", next_observation, "open-pad", "patient-numpad")
                self.assertEqual(second["result"]["state_after"], "patient-numpad")
                self.assertNotIn(sid, runtime.visual_sessions)
                self.assertNotEqual(first["result"]["artifacts"][0]["sha256"], first["result"]["artifacts"][1]["sha256"])
                self.assertNotEqual(second["result"]["artifacts"][0]["sha256"], second["result"]["artifacts"][1]["sha256"])
            finally:
                runtime._close_visual(sid)

    def test_noop_never_counts_as_verified_card_transition(self):
        runtime = self._runtime()
        sid = "kg2-card-chain-noop"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            before = self._start(runtime, url, sid)
            try:
                with self.assertRaisesRegex(server.ServerError, "visual_expected_state_not_reached"):
                    self._act(runtime, sid, "noop", before, "no-change", "patient-card-open")
                self.assertNotIn(sid, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid)

    def test_second_step_must_target_verified_numpad(self):
        runtime = self._runtime()
        sid = "kg2-card-chain-invalid"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            before = self._start(runtime, url, sid)
            try:
                first = self._act(runtime, sid, "card", before, "expand-card", "patient-card-open")
                with self.assertRaisesRegex(server.ServerError, "visual_chain_transition_invalid"):
                    self._act(runtime, sid, "wrong", first["next_observation"], "no-change", "patient-plan")
                self.assertNotIn(sid, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid)

    def test_mcp_response_exposes_bounded_next_observation(self):
        runtime = self._runtime()
        sid = "kg2-card-chain-mcp"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            before = self._start(runtime, url, sid)
            def mcp_act(suffix, observed, label, expected):
                return server.handle(runtime, {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                    "params": {"name": "execute_visual_action", "arguments": {
                        "request": self._request(sid, suffix, "execute_visual_action"),
                        "decision": {"operation": "click", "label": label,
                                     "expected_state_after": expected,
                                     "observation_id": observed["id"]}}}})
            try:
                first = mcp_act("card", before, "expand-card", "patient-card-open")
                self.assertFalse(first["result"].get("isError"), first)
                next_observation = first["result"]["structuredContent"]["next_observation"]
                self.assertEqual(first["result"]["structuredContent"]["session_status"], "awaiting_followup")
                second = mcp_act("pad", next_observation, "open-pad", "patient-numpad")
                self.assertFalse(second["result"].get("isError"), second)
                self.assertEqual(second["result"]["structuredContent"]["result"]["state_after"], "patient-numpad")
                self.assertNotIn("next_observation", second["result"]["structuredContent"])
            finally:
                runtime._close_visual(sid)

    def test_isolated_image_card_scroll_then_numpad_mobile_and_tablet(self):
        runtime = self._runtime()
        viewports = (
            ("mobile", {"width": 390, "height": 844, "device_scale_factor": 1}),
            ("tablet", {"width": 768, "height": 1024, "device_scale_factor": 1}),
        )
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            for name, vp in viewports:
                with self.subTest(viewport=name):
                    sid = f"kg2-scroll-chain-{name}"
                    before = self._start(runtime, url + "?scroll=isolated", sid, viewport=vp)
                    try:
                        self.assertEqual(before["state"], "patient-plan")
                        opened = self._act(runtime, sid, "card", before, "expand-card", "patient-card-open")
                        self.assertEqual(opened["session_status"], "awaiting_followup")
                        obs_open = opened["next_observation"]
                        scrolled = self._scroll(runtime, sid, "scroll1", obs_open, 900)
                        self.assertEqual(scrolled["session_status"], "awaiting_followup")
                        self.assertEqual(scrolled["result"]["verified_dimension"], "scroll")
                        self.assertGreater(scrolled["result"]["scroll_y_after"], scrolled["result"]["scroll_y_before"])
                        self.assertNotEqual(scrolled["result"]["artifacts"][0]["sha256"],
                                            scrolled["result"]["artifacts"][1]["sha256"])
                        obs_scrolled = scrolled["next_observation"]
                        self.assertNotEqual(obs_scrolled["id"], obs_open["id"])
                        with self.assertRaisesRegex(server.ServerError, "visual_observation_stale"):
                            self._act(runtime, sid, "stale-after-scroll", obs_open, "open-pad", "patient-numpad")
                        pad = self._act(runtime, sid, "pad", obs_scrolled, "open-pad", "patient-numpad")
                        self.assertEqual(pad["result"]["state_after"], "patient-numpad")
                        self.assertEqual(pad["session_status"], "completed")
                        self.assertNotIn("next_observation", pad)
                        self.assertNotIn(sid, runtime.visual_sessions)
                    finally:
                        runtime._close_visual(sid)

    def test_scroll_in_chain_fails_closed_on_zero_delta_noop_and_limit(self):
        runtime = self._runtime()
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            # 1. Zero delta_y rejected before acting
            sid1 = "kg2-scroll-zero-delta"
            before1 = self._start(runtime, url + "?scroll=isolated", sid1)
            try:
                opened1 = self._act(runtime, sid1, "card", before1, "expand-card", "patient-card-open")
                with self.assertRaisesRegex(server.ServerError, "visual_chain_transition_invalid"):
                    self._scroll(runtime, sid1, "zero", opened1["next_observation"], 0)
                self.assertNotIn(sid1, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid1)

            # 2. No-op scroll (already at top scrolling up) fails closed with visual_state_unchanged
            sid2 = "kg2-scroll-noop"
            before2 = self._start(runtime, url + "?scroll=isolated", sid2)
            try:
                opened2 = self._act(runtime, sid2, "card", before2, "expand-card", "patient-card-open")
                with self.assertRaisesRegex(server.ServerError, "visual_state_unchanged"):
                    self._scroll(runtime, sid2, "up-at-top", opened2["next_observation"], -300)
                self.assertNotIn(sid2, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid2)

            # 3. Exceeding MAX_VISUAL_CHAIN_SCROLLS (3rd scroll) fails closed
            sid3 = "kg2-scroll-limit"
            before3 = self._start(runtime, url + "?scroll=isolated", sid3)
            try:
                opened3 = self._act(runtime, sid3, "card", before3, "expand-card", "patient-card-open")
                s1 = self._scroll(runtime, sid3, "s1", opened3["next_observation"], 200)
                s2 = self._scroll(runtime, sid3, "s2", s1["next_observation"], 200)
                with self.assertRaisesRegex(server.ServerError, "visual_chain_transition_invalid"):
                    self._scroll(runtime, sid3, "s3", s2["next_observation"], 200)
                self.assertNotIn(sid3, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid3)

    def _open_pad(self, runtime, url, sid, restore, flow_name="patient-numpad-close", query=""):
        before = self._start(runtime, url + "?scroll=isolated&restore=" + restore + query, sid, flow_name=flow_name)
        opened = self._act(runtime, sid, "card", before, "expand-card", "patient-card-open")
        scrolled = self._scroll(runtime, sid, "scroll", opened["next_observation"], 900)
        return self._act(runtime, sid, "pad", scrolled["next_observation"], "open-pad", "patient-numpad")

    def test_numpad_close_profile_verifies_restored_scroll(self):
        runtime = self._runtime()
        sid = "kg2-numpad-close-ok"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            try:
                pad = self._open_pad(runtime, url, sid, "on")
                self.assertEqual(pad["session_status"], "awaiting_followup")
                closed = self._act(runtime, sid, "close", pad["next_observation"], "close-pad", "patient-card-open")
                result = closed["result"]
                self.assertEqual(result["state_after"], "patient-card-open")
                self.assertEqual(result["verified_dimension"], "scroll_restoration")
                self.assertGreater(result["scroll_y_before_pad"], 150)
                self.assertLessEqual(abs(result["scroll_y_after_close"] - result["scroll_y_before_pad"]), 2)
                self.assertEqual(closed["session_status"], "completed")
                self.assertNotIn(sid, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid)

    def test_numpad_close_accepts_a_partly_visible_pad_button(self):
        # Playwright scrolls the clipped button into view before clicking; the app anchors after that.
        runtime = self._runtime()
        sid = "kg2-numpad-close-clip"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            try:
                pad = self._open_pad(runtime, url, sid, "on", query="&clip=on")
                closed = self._act(runtime, sid, "close", pad["next_observation"], "close-pad", "patient-card-open")
                self.assertGreater(closed["result"]["scroll_y_before_pad"], 902)
                self.assertEqual(closed["session_status"], "completed")
            finally:
                runtime._close_visual(sid)

    def test_numpad_close_fails_when_scroll_is_not_restored(self):
        runtime = self._runtime()
        sid = "kg2-numpad-close-lost"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            try:
                pad = self._open_pad(runtime, url, sid, "off")
                with self.assertRaisesRegex(server.ServerError, "visual_scroll_not_restored"):
                    self._act(runtime, sid, "close", pad["next_observation"], "close-pad", "patient-card-open")
                self.assertNotIn(sid, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid)

    def test_numpad_close_needs_its_own_session_profile(self):
        runtime = self._runtime()
        sid = "kg2-numpad-close-other"
        with local_fixture_server("kgg_ui_lab_card_chain_fixture.html") as url:
            try:
                pad = self._open_pad(runtime, url, sid, "on", flow_name="pilot-180-reproduce")
                self.assertEqual(pad["session_status"], "completed")
                self.assertNotIn("next_observation", pad)
                self.assertNotIn(sid, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid)


if __name__ == "__main__":
    unittest.main()
