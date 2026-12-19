"""Offline fail-closed regression tests for kgg_pages_publish_approved."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import kgg_pages_publish_approved as pub

HEAD = "a" * 40
BASE = "b" * 40
MERGE = "c" * 40
RUN_ID = 48567343275
PR_NUM = 403


def _fixture_api(
    *,
    channel: str = "patient",
    pr_draft: bool = False,
    pr_merged: bool = False,
    live_sha: str = BASE,
    approver_id: int = pub.OWNER_ID,
    approver_login: str = pub.OWNER_LOGIN,
    approval_state: str = "approved",
    approval_env: str = pub.APPROVAL_ENVIRONMENT,
    lock_branch: bool = False,
    pages_build_status: str = "built",
):
    approval_job = "pages-patient-approval" if channel == "patient" else "pages-therapist-approval"
    state = {"merged": pr_merged}

    def api_get(path: str):
        if path == f"repos/{pub.REPO}/pulls/{PR_NUM}":
            if state["merged"]:
                return {
                    "number": PR_NUM,
                    "state": "closed",
                    "draft": False,
                    "merged": True,
                    "merge_commit_sha": MERGE,
                    "head": {"sha": HEAD, "ref": f"pages-release/{channel}-1-1", "repo": {"full_name": pub.REPO}},
                    "base": {"sha": BASE, "ref": "pages-live", "repo": {"full_name": pub.REPO}},
                }
            return {
                "number": PR_NUM,
                "state": "open",
                "draft": pr_draft,
                "merged": False,
                "head": {"sha": HEAD, "ref": f"pages-release/{channel}-1-1", "repo": {"full_name": pub.REPO}},
                "base": {"sha": BASE, "ref": "pages-live", "repo": {"full_name": pub.REPO}},
            }
        if path == f"repos/{pub.REPO}/git/ref/heads/pages-live":
            return {"object": {"sha": live_sha}}
        if path == f"repos/{pub.REPO}/actions/runs/{RUN_ID}":
            return {
                "id": RUN_ID,
                "path": pub.REQUIRED_GATE_WORKFLOW,
                "event": "pull_request",
                "status": "completed",
                "conclusion": "success",
                "head_sha": HEAD,
                "head_branch": f"pages-release/{channel}-1-1",
                "run_attempt": 1,
                "pull_requests": [
                    {
                        "number": PR_NUM,
                        "head": {"sha": HEAD},
                        "base": {"ref": "pages-live", "sha": BASE},
                    }
                ],
            }
        if path == f"repos/{pub.REPO}/actions/runs/{RUN_ID}/attempts/1/jobs?per_page=100":
            return {
                "total_count": 3,
                "jobs": [
                    {"name": "pages-gate", "status": "completed", "conclusion": "success"},
                    {"name": approval_job, "status": "completed", "conclusion": "success"},
                    {"name": "required-gate", "status": "completed", "conclusion": "success"},
                ],
            }
        if path == f"repos/{pub.REPO}/actions/runs/{RUN_ID}/approvals":
            return [
                {
                    "state": approval_state,
                    "user": {"id": approver_id, "login": approver_login},
                    "environments": [{"name": approval_env}],
                }
            ]
        if path == f"repos/{pub.REPO}/branches/pages-live/protection":
            return {"lock_branch": {"enabled": lock_branch}}
        if path == f"repos/{pub.REPO}/pages/builds?per_page=15":
            return [{"commit": MERGE, "status": pages_build_status, "updated_at": "2026-12-19T10:15:00Z"}]
        raise AssertionError(f"Unexpected API path: {path}")

    return api_get, state


class ApprovedPagesPublishTests(unittest.TestCase):
    def test_workflow_run_skips_ordinary_main_pr(self):
        def api_get(path: str):
            return {
                "id": 999,
                "path": pub.REQUIRED_GATE_WORKFLOW,
                "event": "pull_request",
                "status": "completed",
                "conclusion": "success",
                "head_branch": "feature/regular-main-pr",
                "head_sha": HEAD,
                "pull_requests": [{"number": 406, "head": {"sha": HEAD}, "base": {"ref": "main", "sha": BASE}}],
            }

        res = pub.resolve_workflow_run_target(999, api_get=api_get)
        self.assertEqual(res["status"], "SKIPPED_NOT_PAGES_RELEASE")

    def test_workflow_run_resolves_pages_release_pr(self):
        api_get, _ = _fixture_api()
        res = pub.resolve_workflow_run_target(RUN_ID, api_get=api_get)
        self.assertEqual(
            res,
            {
                "status": "READY",
                "pr_number": PR_NUM,
                "expected_head_sha": HEAD,
                "expected_base_sha": BASE,
                "verified_run_id": RUN_ID,
            },
        )

    def test_publish_merges_and_confirms_pages_build_for_patient_and_admin(self):
        for channel in ("patient", "admin"):
            with self.subTest(channel=channel):
                api_get, state = _fixture_api(channel=channel)
                merged_calls = []

                def merge_pr(num, sha):
                    merged_calls.append((num, sha))
                    state["merged"] = True

                res = pub.publish_approved(
                    PR_NUM,
                    HEAD,
                    BASE,
                    RUN_ID,
                    api_get=api_get,
                    verify_local=lambda n, h, b: {"status": "PASS", "channel": channel, "head": h},
                    merge_pr=merge_pr,
                    wait_pages=lambda sha: pub.wait_for_pages_build(
                        sha, api_get=api_get, sleep=lambda _: None, timeout_seconds=10.0
                    ),
                )
                self.assertEqual(merged_calls, [(PR_NUM, HEAD)])
                self.assertEqual(res["status"], "LIVE_PUBLISHED_AND_VERIFIED")
                self.assertEqual(res["channel"], channel)
                self.assertEqual(res["merge_sha"], MERGE)
                self.assertEqual(res["approved_by"], pub.OWNER_LOGIN)
                self.assertEqual(res["pages_build"]["status"], "built")

    def test_rejects_missing_or_wrong_owner_approval(self):
        for kwargs in (
            {"approver_id": 123456, "approver_login": "someone-else"},
            {"approval_state": "rejected"},
            {"approval_env": "other-env"},
        ):
            with self.subTest(kwargs=kwargs):
                api_get, _ = _fixture_api(**kwargs)
                with self.assertRaisesRegex(pub.PublishError, "MISSING_OWNER_ENVIRONMENT_APPROVAL"):
                    pub.publish_approved(
                        PR_NUM,
                        HEAD,
                        BASE,
                        RUN_ID,
                        api_get=api_get,
                        verify_local=lambda n, h, b: {"status": "PASS", "channel": "patient"},
                        merge_pr=lambda *_: self.fail("Must not merge without owner approval"),
                    )

    def test_rejects_locked_branch_with_clear_error(self):
        api_get, _ = _fixture_api(lock_branch=True)
        with self.assertRaisesRegex(pub.PublishError, "PAGES_LIVE_BRANCH_LOCKED"):
            pub.publish_approved(
                PR_NUM,
                HEAD,
                BASE,
                RUN_ID,
                api_get=api_get,
                verify_local=lambda n, h, b: {"status": "PASS", "channel": "patient"},
                merge_pr=lambda *_: self.fail("Must not attempt merge while locked"),
            )

    def test_rejects_draft_or_drifted_base_and_handles_already_merged(self):
        api_draft, _ = _fixture_api(pr_draft=True)
        with self.assertRaisesRegex(pub.PublishError, "PR not open/ready"):
            pub.publish_approved(PR_NUM, HEAD, BASE, RUN_ID, api_get=api_draft)

        api_drift, _ = _fixture_api(live_sha="d" * 40)
        with self.assertRaisesRegex(pub.PublishError, "Live pages-live base changed"):
            pub.publish_approved(PR_NUM, HEAD, BASE, RUN_ID, api_get=api_drift)

        api_done, _ = _fixture_api(pr_merged=True)
        res = pub.publish_approved(
            PR_NUM,
            HEAD,
            BASE,
            RUN_ID,
            api_get=api_done,
            merge_pr=lambda *_: self.fail("Already merged PR must not merge again"),
        )
        self.assertEqual(res["status"], "ALREADY_MERGED")

    def test_workflow_file_contract_is_fail_closed_and_no_admin_bypass(self):
        wf = (HERE.parent / ".github/workflows/kgg-pages-publish-approved.yml").read_text(encoding="utf-8")
        self.assertIn('workflows: ["KGG Required Gate"]', wf)
        self.assertIn("startsWith(github.event.workflow_run.head_branch, 'pages-release/')", wf)
        self.assertIn("KGG_PATIENT_AUTOMATION_TOKEN", wf)
        self.assertIn('test "$GITHUB_REF" = refs/heads/main', wf)
        self.assertNotIn("--admin", wf)
        script = (HERE / "kgg_pages_publish_approved.py").read_text(encoding="utf-8")
        self.assertNotIn("--admin", script)


if __name__ == "__main__":
    unittest.main()
