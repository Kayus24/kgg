"""Owner-confirmed live release through a ChatGPT widget (opt-in, PC host only).

Flow:
1. ``prepare`` (read-only) checks one open, ready ``pages-release/*`` PR against
   ``pages-live`` whose KGG Required Gate run waits on the ``patient-live``
   environment after a green ``pages-gate`` job. It issues a random one-time
   code bound to PR number, head SHA, base SHA, run ID and environment ID.
   The code is returned only in the tool result ``_meta`` which ChatGPT hands
   to the widget and not to the model.
2. ``confirm`` is called by the widget button with that code. The code is
   consumed on first use (also on failure), expires after ten minutes, and the
   PR and run are re-read before the single approval POST. Everything after the
   approval stays with the existing gate and ``kgg-pages-publish-approved.yml``.

The host enables this only with ``KGG_LIVE_RELEASE_WIDGET=1`` next to
``KGG_GITHUB_READS=1``. A model-supplied phrase, actor label or payload never
enables or approves anything.
"""

from __future__ import annotations

import hmac
import json
import re
import secrets
import shutil
import subprocess
import time
from typing import Any, Callable, Mapping

REPO = "Kayus24/kgg"
ENVIRONMENT = "patient-live"
GATE_WORKFLOW = "KGG Required Gate"
CODE_TTL_SECONDS = 600
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{32,64}$")
WIDGET_URI = "ui://kgg/live-release-v1.html"
WIDGET_MIME = "text/html+skybridge"


class LiveReleaseError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _require(condition: bool, code: str) -> None:
    if not condition:
        raise LiveReleaseError(code)


def gh_get(route: str) -> Any:
    executable = shutil.which("gh")
    _require(bool(executable), "kgg_github_cli_unavailable")
    try:
        result = subprocess.run(
            [executable, "api", "--hostname", "github.com", "--method", "GET",
             "--header", "Accept: application/vnd.github+json", route],
            capture_output=True, timeout=30, check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise LiveReleaseError("live_release_read_failed") from exc
    _require(result.returncode == 0 and len(result.stdout) <= 2 * 1024 * 1024, "live_release_read_failed")
    try:
        return json.loads(result.stdout.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise LiveReleaseError("live_release_read_invalid") from exc


def gh_post(route: str, body: Mapping[str, Any]) -> int:
    executable = shutil.which("gh")
    _require(bool(executable), "kgg_github_cli_unavailable")
    try:
        result = subprocess.run(
            [executable, "api", "--hostname", "github.com", "--method", "POST",
             "--header", "Accept: application/vnd.github+json", "--include", "--input", "-", route],
            input=json.dumps(dict(body), separators=(",", ":")), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=30, check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise LiveReleaseError("live_release_approval_unknown") from exc
    matched = re.match(r"^HTTP/\S+\s+([0-9]{3})(?:\s|$)", result.stdout or "")
    return int(matched[1]) if matched else 0


class LiveRelease:
    def __init__(
        self,
        *,
        get: Callable[[str], Any] = gh_get,
        post: Callable[[str, Mapping[str, Any]], int] = gh_post,
        clock: Callable[[], float] = time.time,
        token: Callable[[], str] = lambda: secrets.token_urlsafe(32),
    ):
        self._get = get
        self._post = post
        self._clock = clock
        self._token = token
        self._pending: dict[str, dict[str, Any]] = {}

    # -- reads -----------------------------------------------------------
    def _bound_state(self, pr_number: int) -> dict[str, Any]:
        pr = self._get(f"repos/{REPO}/pulls/{pr_number}")
        _require(isinstance(pr, dict), "live_release_pr_invalid")
        _require(pr.get("state") == "open" and pr.get("draft") is False and pr.get("merged") is not True, "live_release_pr_not_ready")
        base, head = pr.get("base") or {}, pr.get("head") or {}
        _require(base.get("ref") == "pages-live" and (base.get("repo") or {}).get("full_name") == REPO, "live_release_base_invalid")
        _require(str(head.get("ref", "")).startswith("pages-release/") and (head.get("repo") or {}).get("full_name") == REPO, "live_release_head_invalid")
        head_sha, base_sha = head.get("sha"), base.get("sha")
        _require(isinstance(head_sha, str) and bool(SHA_RE.fullmatch(head_sha)), "live_release_sha_invalid")
        _require(isinstance(base_sha, str) and bool(SHA_RE.fullmatch(base_sha)), "live_release_sha_invalid")

        runs = self._get(f"repos/{REPO}/actions/runs?event=pull_request&status=waiting&head_sha={head_sha}&per_page=20")
        candidates = [
            run for run in (runs or {}).get("workflow_runs", [])
            if isinstance(run, dict) and run.get("name") == GATE_WORKFLOW and run.get("head_sha") == head_sha
            and any(isinstance(item, dict) and item.get("number") == pr_number for item in run.get("pull_requests") or [])
        ]
        _require(len(candidates) == 1, "live_release_gate_run_not_waiting")
        run = candidates[0]
        run_id, attempt = run.get("id"), run.get("run_attempt")
        _require(isinstance(run_id, int) and isinstance(attempt, int) and attempt >= 1, "live_release_gate_run_invalid")

        jobs_payload = self._get(f"repos/{REPO}/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100")
        jobs = {job.get("name"): job for job in (jobs_payload or {}).get("jobs", []) if isinstance(job, dict)}
        gate = jobs.get("pages-gate") or {}
        _require(gate.get("status") == "completed" and gate.get("conclusion") == "success", "live_release_pages_gate_not_green")
        failed = [name for name, job in jobs.items() if job.get("conclusion") in {"failure", "cancelled", "timed_out"}]
        _require(not failed, "live_release_gate_job_failed")

        pending = self._get(f"repos/{REPO}/actions/runs/{run_id}/pending_deployments")
        envs = [
            item for item in (pending if isinstance(pending, list) else [])
            if isinstance(item, dict) and (item.get("environment") or {}).get("name") == ENVIRONMENT
        ]
        _require(len(envs) == 1 and envs[0].get("current_user_can_approve") is True, "live_release_environment_not_pending")
        env_id = (envs[0].get("environment") or {}).get("id")
        _require(isinstance(env_id, int), "live_release_environment_invalid")
        return {
            "pr": pr_number,
            "title": str(pr.get("title", ""))[:200],
            "head_ref": head.get("ref"),
            "head_sha": head_sha,
            "base_sha": base_sha,
            "run_id": run_id,
            "run_attempt": attempt,
            "environment": ENVIRONMENT,
            "environment_id": env_id,
            "pr_url": f"https://github.com/{REPO}/pull/{pr_number}",
        }

    # -- tools -----------------------------------------------------------
    def prepare(self, pr_number: Any) -> dict[str, Any]:
        _require(isinstance(pr_number, int) and not isinstance(pr_number, bool) and 0 < pr_number < 1_000_000, "live_release_pr_invalid")
        state = self._bound_state(pr_number)
        # One live code per PR; a new prepare call voids older codes.
        self._pending = {code: item for code, item in self._pending.items() if item["state"]["pr"] != pr_number}
        code = self._token()
        _require(bool(CODE_RE.fullmatch(code)), "live_release_code_invalid")
        expires = self._clock() + CODE_TTL_SECONDS
        self._pending[code] = {"state": state, "expires": expires}
        public = {key: state[key] for key in ("pr", "title", "head_ref", "head_sha", "run_id", "environment", "pr_url")}
        return {
            "status": "AWAITING_OWNER_CLICK",
            "release": public,
            "expires_in_seconds": CODE_TTL_SECONDS,
            "note": "Nur Kayus kann im Widget bestaetigen. Das Modell erhaelt keinen Freigabecode.",
            "_meta": {"kgg/liveReleaseCode": code},
        }

    def confirm(self, code: Any) -> dict[str, Any]:
        _require(isinstance(code, str) and bool(CODE_RE.fullmatch(code)), "live_release_code_invalid")
        match = next((stored for stored in list(self._pending) if hmac.compare_digest(stored, code)), None)
        _require(match is not None, "live_release_code_unknown")
        entry = self._pending.pop(match)
        _require(self._clock() <= entry["expires"], "live_release_code_expired")
        bound = entry["state"]
        fresh = self._bound_state(bound["pr"])
        for key in ("head_sha", "base_sha", "run_id", "run_attempt", "environment_id"):
            _require(fresh[key] == bound[key], "live_release_state_changed")
        status = self._post(
            f"repos/{REPO}/actions/runs/{bound['run_id']}/pending_deployments",
            {
                "environment_ids": [bound["environment_id"]],
                "state": "approved",
                "comment": f"Freigabe per ChatGPT-Widget (Einmal-Code) fuer PR #{bound['pr']} @ {bound['head_sha'][:12]}",
            },
        )
        _require(status == 200, "live_release_approval_rejected" if 400 <= status < 500 else "live_release_approval_unknown")
        return {
            "status": "APPROVAL_SUBMITTED",
            "pr": bound["pr"],
            "head_sha": bound["head_sha"],
            "run_id": bound["run_id"],
            "note": "Freigabe erteilt. Live ist es erst, wenn Required Gate gruen ist, der PR automatisch gemergt und der Pages-Build fertig ist.",
        }


WIDGET_HTML = """<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<style>
body{font:15px/1.4 system-ui,sans-serif;margin:0;padding:14px;color:#1b1b1b}
.card{border:1px solid #d0d0d0;border-radius:12px;padding:14px}
h1{font-size:16px;margin:0 0 8px}
dl{margin:0 0 12px;display:grid;grid-template-columns:auto 1fr;gap:4px 10px}
dt{color:#666}dd{margin:0;word-break:break-all}
button{font:inherit;font-weight:600;padding:10px 16px;border-radius:8px;border:0;background:#0b6b3a;color:#fff;cursor:pointer}
button:disabled{background:#999;cursor:default}
#msg{margin-top:10px}
</style></head><body>
<div class="card">
<h1>Live veröffentlichen?</h1>
<dl><dt>PR</dt><dd id="pr">–</dd><dt>Titel</dt><dd id="title">–</dd><dt>Commit</dt><dd id="sha">–</dd><dt>Freigabe</dt><dd id="env">–</dd></dl>
<button id="go" disabled>Ja, jetzt veröffentlichen</button>
<div id="msg"></div>
</div>
<script>
(function(){
  var go=document.getElementById('go'), msg=document.getElementById('msg');
  function set(id,v){document.getElementById(id).textContent=v==null?'–':String(v);}
  function render(){
    var o=(window.openai||{});
    var out=o.toolOutput||{}; var r=out.release||{};
    var meta=o.toolResponseMetadata||{};
    set('pr', r.pr?('#'+r.pr):null); set('title', r.title); set('sha', r.head_sha?String(r.head_sha).slice(0,12):null); set('env', r.environment);
    var code=meta['kgg/liveReleaseCode'];
    go.disabled=!(code && r.pr && !go.dataset.used);
    if(!code && r.pr){msg.textContent='Kein Freigabecode angekommen. Bitte über GitHub freigeben.';}
    go.onclick=function(){
      if(go.dataset.used) return; go.dataset.used='1'; go.disabled=true; msg.textContent='Freigabe wird gesendet …';
      o.callTool('confirm_live_release',{code:code}).then(function(res){
        var sc=(res&&res.structuredContent)||{}, err='';
        if(sc.status==='APPROVAL_SUBMITTED'){msg.textContent='Freigegeben. Der Rest läuft automatisch.';return;}
        try{err=JSON.parse(res.content[0].text).error_class||'';}catch(e){}
        // Only a typed error raised before or by a rejected approval proves that nothing was approved.
        if(/^live_release_/.test(err)&&err!=='live_release_approval_unknown'){msg.textContent='Nicht freigegeben: '+err;}
        else{unknown();}
      },unknown);
      function unknown(){msg.textContent='Status UNKNOWN: Die Freigabe kann trotzdem angekommen sein. Bitte zuerst den Prüflauf auf GitHub ansehen, nicht erneut freigeben: '+(r.run_id?'https://github.com/Kayus24/kgg/actions/runs/'+r.run_id:(r.pr_url||''));}
    };
  }
  render();
  window.addEventListener('openai:set_globals', render);
})();
</script></body></html>
"""
