"""Native state inference is bounded, visibility-based and KGG-only."""
import unittest
from test_kgg_real_browser_bridge import server, _runtime_available, local_fixture_server, _session, _visual_request


class NativeVisualStatesTests(unittest.TestCase):
    def test_native_modals_require_visible_post_click_state(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        with local_fixture_server("kgg_ui_lab_native_state_fixture.html") as url:
            for surface in ("patient", "therapist"):
                with self.subTest(surface=surface):
                    browser = module.PersistentRealBrowser(
                        url=url + "?surface=" + surface,
                        viewport={"width": 390, "height": 844, "device_scale_factor": 1},
                        run_id="issue376-native-state-" + surface, timeout_ms=5000,
                        bootstrap=module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1]),
                    )
                    try:
                        before = browser.observe()
                        self.assertEqual(before["state"], surface + "-plan")
                        browser.act({"operation": "click", "label": "open"})
                        after = browser.observe()
                        self.assertEqual(after["state"], "patient-numpad" if surface == "patient" else "therapist-editor")
                        self.assertNotEqual(before["artifacts"][0]["sha256"], after["artifacts"][0]["sha256"])
                    finally:
                        browser.close()

    def test_native_patient_language_action_and_fail_closed(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        bootstrap = module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1])
        cases = (("toggle", "lang-en", None), ("noop", "lang-en", "visual_expected_state_not_reached"),
                 ("toggle", "lang-de", "visual_expected_state_not_reached"), ("drift", "lang-en", "visual_expected_state_not_reached"))
        with local_fixture_server("kgg_ui_lab_native_state_fixture.html") as url:
            for i, (mode, expected, error) in enumerate(cases):
                with self.subTest(mode=mode, expected=expected):
                    runtime = server.Runtime(browser_bootstrap=bootstrap)
                    sid = f"native-language-{i}"
                    runtime.start(_session(
                        url + "?surface=patient&language=" + mode, session_id=sid,
                        request_id=sid + "-start", capabilities=["browser", "capture", "visual_loop"],
                        viewport={"width": 390, "height": 844, "device_scale_factor": 1},
                        device_profile="custom",
                    ))
                    try:
                        before = runtime.observe_visual(_visual_request(session_id=sid, request_id=sid+"-observe", operation="observe_visual_state"))["observation"]
                        self.assertEqual(before["state"], "patient-plan")
                        self.assertEqual(before.get("language"), "lang-de")
                        decision = {"operation":"click", "label":"language-toggle", "expected_state_after":expected, "observation_id":before["id"]}
                        request = _visual_request(session_id=sid, request_id=sid+"-act", operation="execute_visual_action")
                        if error:
                            with self.assertRaisesRegex(server.ServerError, error):
                                runtime.execute_visual_action(request, decision)
                            self.assertNotEqual(runtime.sessions[sid]["status"], "completed")
                        else:
                            result = runtime.execute_visual_action(request, decision)["result"]
                            self.assertEqual(result["status"], "PASS")
                            self.assertEqual(result["state_after"], "patient-plan")
                            self.assertEqual(result["language_after"], "lang-en")
                            self.assertEqual(result["language_before"], "lang-de")
                            self.assertNotEqual(result["artifacts"][0]["sha256"], result["artifacts"][1]["sha256"])
                    finally:
                        runtime._close_visual(sid)

    def test_generic_policy_does_not_infer_kgg_states(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        with local_fixture_server("kgg_ui_lab_native_state_fixture.html") as url:
            browser = module.PersistentRealBrowser(
                url=url, viewport={"width": 390, "height": 844, "device_scale_factor": 1},
                run_id="issue376-generic-state", timeout_ms=5000,
                bootstrap=module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1], policy=module.BrowserPolicy.generic()),
            )
            try:
                self.assertEqual(browser.observe()["state"], "unknown")
                browser.act({"operation": "click", "label": "Open"})
                self.assertEqual(browser.observe()["state"], "unknown")
            finally:
                browser.close()

    def test_dual_app_real_browser_capture_mobile_and_tablet(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        bootstrap = module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1])
        viewports = (
            ("mobile", {"width": 390, "height": 844, "device_scale_factor": 1}),
            ("tablet", {"width": 768, "height": 1024, "device_scale_factor": 1}),
        )
        with local_fixture_server("kgg_ui_lab_native_state_fixture.html") as url:
            for surface, expected_after in (("patient", "patient-numpad"), ("therapist", "therapist-editor")):
                for vp_name, vp in viewports:
                    with self.subTest(surface=surface, viewport=vp_name):
                        runtime = server.Runtime(browser_bootstrap=bootstrap)
                        sid = f"dual-{surface}-{vp_name}"
                        app_name = "admin" if surface == "therapist" else "patient"
                        session_doc = _session(
                            url + "?surface=" + surface, session_id=sid,
                            request_id=sid + "-start", capabilities=["browser", "capture", "visual_loop"],
                            viewport=vp, device_profile="custom",
                        )
                        session_doc["app"]["name"] = app_name
                        runtime.start(session_doc)
                        try:
                            obs = runtime.observe_visual(_visual_request(session_id=sid, request_id=sid + "-obs", operation="observe_visual_state"))["observation"]
                            self.assertEqual(obs["state"], surface + "-plan")
                            res = runtime.execute_visual_action(
                                _visual_request(session_id=sid, request_id=sid + "-act", operation="execute_visual_action"),
                                {"operation": "click", "label": "open", "expected_state_after": expected_after, "observation_id": obs["id"]},
                            )
                            self.assertEqual(res["result"]["status"], "PASS")
                            self.assertEqual(res["result"]["state_after"], expected_after)
                            self.assertNotEqual(res["result"]["artifacts"][0]["sha256"], res["result"]["artifacts"][1]["sha256"])
                        finally:
                            runtime._close_visual(sid)

    def test_scan_safe_blocks_unicode_smuggling_and_preserves_german_umlauts(self):
        # Legitimate German text and normal punctuation must pass.
        server._scan_safe({"label": "Übung anpassen – Größe/Änderung (äöüßÄÖÜ) 👍"})
        for name, payload in (
            ("unicode_tag", "Zulassen\U000e0041"),
            ("bidi_override", "approve\u202eignore"),
            ("zero_width", "ok\u200bhidden"),
            ("bom_zw", "text\ufeffsmuggled"),
            ("variation_selector_supp", "emoji\U000e0100"),
        ):
            with self.subTest(case=name), self.assertRaisesRegex(server.ServerError, "untrusted_hidden_unicode"):
                server._scan_safe({"text": payload})

    def test_therapist_mobile_bank_and_delayed_boot_secrets_modal(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        import http.server
        import threading
        html = (
            "<!doctype html><html><head><style>"
            "#planList{display:none}#bankContent{display:block;padding:24px}"
            "#editorModal{display:none}#editorModal.open{display:block}"
            "#adminSecretsModal{display:none;position:fixed;inset:0;background:#fff;z-index:99}"
            "#adminSecretsModal.open{display:block}"
            "</style></head><body>"
            "<div id='planList'></div>"
            "<div id='bankContent'><button id='editBtn' style='width:120px;height:48px'>Edit</button></div>"
            "<div id='editorModal'><div class='editorSheet' style='width:200px;height:120px'>Editor</div></div>"
            "<div id='adminSecretsModal'><button id='closeAdminSecrets'>Schliessen</button></div>"
            "<script>"
            "document.getElementById('editBtn').onclick=()=>document.getElementById('editorModal').classList.add('open');"
            "document.getElementById('closeAdminSecrets').onclick=()=>document.getElementById('adminSecretsModal').classList.remove('open');"
            "setTimeout(()=>document.getElementById('adminSecretsModal').classList.add('open'),150);"
            "</script></body></html>"
        ).encode("utf-8")

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(html)
            def log_message(self, *_args):
                pass

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            module = server._load_real_browser_module()
            bootstrap = module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1])
            runtime = server.Runtime(browser_bootstrap=bootstrap)
            sid = "therapist-boot-modal-mobile"
            session_doc = _session(
                f"http://127.0.0.1:{port}/admin.html", session_id=sid,
                request_id=sid + "-start", capabilities=["browser", "capture", "visual_loop"],
                viewport={"width": 390, "height": 844, "device_scale_factor": 1}, device_profile="custom",
            )
            session_doc["app"]["name"] = "admin"
            runtime.start(session_doc)
            try:
                obs = runtime.observe_visual(_visual_request(session_id=sid, request_id=sid + "-obs", operation="observe_visual_state"))["observation"]
                self.assertEqual(obs["state"], "therapist-plan")
                res = runtime.execute_visual_action(
                    _visual_request(session_id=sid, request_id=sid + "-act", operation="execute_visual_action"),
                    {"operation": "click", "label": "open-editor", "coordinates": {"x": 60, "y": 48}, "expected_state_after": "therapist-editor", "observation_id": obs["id"]},
                )
                self.assertEqual(res["result"]["status"], "PASS")
                self.assertEqual(res["result"]["state_after"], "therapist-editor")
                self.assertNotEqual(res["result"]["artifacts"][0]["sha256"], res["result"]["artifacts"][1]["sha256"])
            finally:
                runtime._close_visual(sid)
        finally:
            srv.shutdown()
            srv.server_close()


    def _therapist_transition(self, start, decision, *, viewport=None):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        bootstrap = module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1])
        runtime = server.Runtime(browser_bootstrap=bootstrap)
        sid = "therapist-surface-" + start + "-" + decision["label"].replace(" ", "-")
        with local_fixture_server("kgg_ui_lab_therapist_surface_fixture.html") as url:
            runtime.start(_session(
                url + "?start=" + start, session_id=sid, request_id=sid + "-start",
                capabilities=["browser", "capture", "visual_loop"],
                viewport=viewport or {"width": 1280, "height": 900, "device_scale_factor": 1}, device_profile="custom",
            ))
            try:
                obs = runtime.observe_visual(_visual_request(session_id=sid, request_id=sid + "-obs", operation="observe_visual_state"))["observation"]
                labels = {item["label"] for item in obs.get("controls", [])}
                result = runtime.execute_visual_action(
                    _visual_request(session_id=sid, request_id=sid + "-act", operation="execute_visual_action"),
                    dict(decision, observation_id=obs["id"]),
                )["result"]
                return obs, labels, result
            finally:
                runtime._close_visual(sid)

    def test_therapist_menu_cockpit_and_dialog_transitions_are_semantic(self):
        # Original #373 blocker: coordinate click on the visible menu button.
        cases = (
            ("plan", {"operation": "click", "label": "menu", "coordinates": {"x": 32, "y": 32}, "expected_state_after": "therapist-menu"}, "therapist-plan"),
            ("plan", {"operation": "click", "label": "menu-toggle", "expected_state_after": "therapist-menu"}, "therapist-plan"),
            ("menu", {"operation": "click", "label": "menu-close", "expected_state_after": "therapist-plan"}, "therapist-menu"),
            ("plan", {"operation": "click", "label": "cockpit-entry", "expected_state_after": "therapist-cockpit"}, "therapist-plan"),
            ("cockpit", {"operation": "click", "label": "cockpit-import-open", "expected_state_after": "therapist-dialog"}, "therapist-cockpit"),
            ("dialog", {"operation": "click", "label": "cockpit-import-cancel", "expected_state_after": "therapist-cockpit"}, "therapist-dialog"),
            ("cockpit", {"operation": "click", "label": "cockpit-close", "expected_state_after": "therapist-plan"}, "therapist-cockpit"),
        )
        for start, decision, before_state in cases:
            with self.subTest(start=start, label=decision["label"]):
                obs, labels, result = self._therapist_transition(start, decision)
                self.assertEqual(obs["state"], before_state)
                if "coordinates" not in decision:
                    self.assertIn(decision["label"], labels)
                self.assertEqual(result["status"], "PASS")
                self.assertEqual(result["state_before"], before_state)
                self.assertEqual(result["state_after"], decision["expected_state_after"])
                self.assertNotEqual(result["artifacts"][0]["sha256"], result["artifacts"][1]["sha256"])

    def test_therapist_unexecuted_or_wrong_transitions_still_fail(self):
        cases = (
            # Click on a control without effect: screenshot and state unchanged.
            ("plan", {"operation": "click", "label": "noop", "coordinates": {"x": 350, "y": 420}, "expected_state_after": "therapist-plan"}, "visual_state_unchanged"),
            # Claimed transition that did not happen.
            ("plan", {"operation": "click", "label": "noop", "coordinates": {"x": 350, "y": 420}, "expected_state_after": "therapist-menu"}, "visual_expected_state_not_reached"),
            # Real action, but wrong claimed target state.
            ("plan", {"operation": "click", "label": "menu-toggle", "expected_state_after": "therapist-cockpit"}, "visual_expected_state_not_reached"),
            # Controls that are not visible in the current state are not actionable.
            ("plan", {"operation": "click", "label": "cockpit-close", "expected_state_after": "therapist-plan"}, "action_target_not_visible"),
            ("plan", {"operation": "click", "label": "cockpit-unknown", "expected_state_after": "therapist-plan"}, "action_target_not_found"),
        )
        for start, decision, error in cases:
            with self.subTest(label=decision["label"], expected=decision["expected_state_after"]):
                # Host-side target errors surface as RealBrowserError, state checks as ServerError.
                with self.assertRaisesRegex(Exception, error):
                    self._therapist_transition(start, decision)

    def test_therapist_surface_ignores_hidden_dialogs_and_generic_policy(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        with local_fixture_server("kgg_ui_lab_therapist_surface_fixture.html") as url:
            for policy, expected, controls in ((None, "therapist-plan", ["cockpit-entry", "menu-toggle"]), (module.BrowserPolicy.generic(), "unknown", [])):
                with self.subTest(generic=policy is not None):
                    kwargs = {"policy": policy} if policy is not None else {}
                    browser = module.PersistentRealBrowser(
                        url=url, viewport={"width": 1280, "height": 900, "device_scale_factor": 1},
                        run_id="therapist-surface-hidden-" + ("generic" if policy else "kgg"), timeout_ms=5000,
                        bootstrap=module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1], **kwargs),
                    )
                    try:
                        observed = browser.observe()
                        self.assertEqual(observed["state"], expected)
                        self.assertEqual(sorted(item["label"] for item in observed.get("controls", [])), controls)
                    finally:
                        browser.close()

    def test_therapist_chain_reaches_cockpit_in_one_session_with_explicit_change(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        bootstrap = module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1])
        runtime = server.Runtime(browser_bootstrap=bootstrap)
        sid = "therapist-chain-cockpit"
        steps = (
            ({"operation": "click", "label": "add", "coordinates": {"x": 360, "y": 340}, "expected_state_after": "therapist-plan", "expected_change": {"dimension": "plan_items", "op": "increase"}}, "therapist-plan"),
            ({"operation": "click", "label": "cockpit-entry", "expected_state_after": "therapist-cockpit"}, "therapist-cockpit"),
            ({"operation": "click", "label": "cockpit-import-open", "expected_state_after": "therapist-dialog"}, "therapist-dialog"),
            ({"operation": "click", "label": "cockpit-import-cancel", "expected_state_after": "therapist-cockpit"}, "therapist-cockpit"),
            ({"operation": "click", "label": "cockpit-close", "expected_state_after": "therapist-plan"}, "therapist-plan"),
        )
        with local_fixture_server("kgg_ui_lab_therapist_surface_fixture.html") as url:
            runtime.start(_session(url, session_id=sid, request_id=sid + "-start", capabilities=["browser", "capture", "visual_loop"],
                                   viewport={"width": 1280, "height": 900, "device_scale_factor": 1}, device_profile="custom"))
            try:
                obs = runtime.observe_visual(_visual_request(session_id=sid, request_id=sid + "-obs", operation="observe_visual_state"))["observation"]
                self.assertEqual(obs["dimensions"], {"plan_items": 0, "expanded": [], "focus": None})
                for index, (decision, after) in enumerate(steps):
                    with self.subTest(step=decision["label"]):
                        response = runtime.execute_visual_action(
                            _visual_request(session_id=sid, request_id=f"{sid}-act-{index}", operation="execute_visual_action"),
                            dict(decision, observation_id=obs["id"]),
                        )
                        result = response["result"]
                        self.assertEqual(result["status"], "PASS")
                        self.assertEqual(result["state_after"], after)
                        self.assertNotEqual(result["artifacts"][0]["sha256"], result["artifacts"][1]["sha256"])
                        self.assertEqual(response["session_status"], "awaiting_followup")
                        obs = response["next_observation"]
                self.assertEqual(obs["dimensions"]["plan_items"], 1)
            finally:
                runtime._close_visual(sid)

    def test_therapist_explicit_change_fails_closed(self):
        noop = {"operation": "click", "label": "noop", "coordinates": {"x": 350, "y": 420}, "expected_state_after": "therapist-plan"}
        add = {"operation": "click", "label": "add", "coordinates": {"x": 360, "y": 340}, "expected_state_after": "therapist-plan"}
        cases = (
            ("plan", dict(noop, expected_change={"dimension": "plan_items", "op": "increase"}), "visual_state_unchanged"),
            ("plan", dict(add, expected_change={"dimension": "plan_items", "op": "decrease"}), "visual_state_unchanged"),
            ("plan", dict(add, expected_change={"dimension": "focus", "op": "changed"}), "visual_state_unchanged"),
            ("plan", dict(add, expected_state_after="therapist-menu", expected_change={"dimension": "plan_items", "op": "increase"}), "visual_decision_invalid"),
            ("plan", dict(add, expected_change={"dimension": "expanded", "op": "increase"}), "visual_decision_invalid"),
            ("plan", dict(add, expected_change={"dimension": "a11y_text", "op": "changed"}), "visual_decision_invalid"),
        )
        for start, decision, error in cases:
            with self.subTest(change=decision["expected_change"], expected=decision["expected_state_after"]):
                with self.assertRaisesRegex(Exception, error):
                    self._therapist_transition(start, decision)

    def test_therapist_chain_is_bounded_and_failure_records_diagnosis(self):
        provisioned = _runtime_available()
        if not provisioned:
            self.skipTest("pre-provisioned Playwright unavailable")
        module = server._load_real_browser_module()
        bootstrap = module.BrowserBootstrap(enabled=True, node_command=provisioned[0], playwright_module_path=provisioned[1])
        runtime = server.Runtime(browser_bootstrap=bootstrap)
        sid = "therapist-chain-bound"
        toggle = ({"operation": "click", "label": "menu-toggle", "expected_state_after": "therapist-menu"},
                  {"operation": "click", "label": "menu-close", "expected_state_after": "therapist-plan"})
        with local_fixture_server("kgg_ui_lab_therapist_surface_fixture.html") as url:
            runtime.start(_session(url, session_id=sid, request_id=sid + "-start", capabilities=["browser", "capture", "visual_loop"],
                                   viewport={"width": 1280, "height": 900, "device_scale_factor": 1}, device_profile="custom"))
            try:
                obs = runtime.observe_visual(_visual_request(session_id=sid, request_id=sid + "-obs", operation="observe_visual_state"))["observation"]
                statuses = []
                for index in range(server.MAX_VISUAL_CHAIN_STEPS):
                    response = runtime.execute_visual_action(
                        _visual_request(session_id=sid, request_id=f"{sid}-act-{index}", operation="execute_visual_action"),
                        dict(toggle[index % 2], observation_id=obs["id"]),
                    )
                    statuses.append(response["session_status"])
                    obs = response.get("next_observation")
                self.assertEqual(statuses[:-1], ["awaiting_followup"] * (server.MAX_VISUAL_CHAIN_STEPS - 1))
                self.assertEqual(statuses[-1], "completed")
                self.assertIsNone(obs)
                self.assertNotIn(sid, runtime.visual_sessions)
            finally:
                runtime._close_visual(sid)
            # A failed verification records one bounded diagnosis and does not retry.
            sid2 = "therapist-chain-diagnosis"
            runtime.start(_session(url, session_id=sid2, request_id=sid2 + "-start", capabilities=["browser", "capture", "visual_loop"],
                                   viewport={"width": 1280, "height": 900, "device_scale_factor": 1}, device_profile="custom"))
            try:
                obs = runtime.observe_visual(_visual_request(session_id=sid2, request_id=sid2 + "-obs", operation="observe_visual_state"))["observation"]
                with self.assertRaisesRegex(server.ServerError, "visual_expected_state_not_reached"):
                    runtime.execute_visual_action(
                        _visual_request(session_id=sid2, request_id=sid2 + "-act", operation="execute_visual_action"),
                        {"operation": "click", "label": "menu-toggle", "expected_state_after": "therapist-cockpit", "observation_id": obs["id"]},
                    )
                diagnosis = runtime.evidence[sid2][-1]["diagnosis"]
                self.assertEqual(diagnosis["actual_state"], "therapist-menu")
                self.assertEqual(diagnosis["state_before"], "therapist-plan")
                self.assertTrue(diagnosis["screenshot_changed"])
                self.assertIn("menu-close", diagnosis["controls_after"])
                self.assertNotIn("Synthetic", repr(diagnosis))
            finally:
                runtime._close_visual(sid2)

if __name__ == "__main__":
    unittest.main()
