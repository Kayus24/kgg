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


if __name__ == "__main__":
    unittest.main()
