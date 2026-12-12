// Host-only binding. The session, preview and viewports are provisioned locally.
// The MCP client supplies the existing private PDC tools, never a shell from chat.
export async function pdcSweep({ pdc, local, session, actor, operation, attempt = 1, worker }) {
  if (!/^kgg-[a-z0-9-]{1,58}$/.test(session) || !["codex", "custom_gpt", "max", "system"].includes(actor)
      || !Number.isSafeInteger(attempt) || attempt < 1
      || !/^[A-Za-z]:[\\/][A-Za-z0-9_ .\\/-]+[\\/]pdc_sweep\.py$/.test(worker)) {
    throw Error("invalid_host_binding");
  }
  const host = await pdc("host_status", {});
  if (host.host_name !== "DESKTOP-69P6967" || host.files_and_terminal_ready !== true)
    throw Error("host_unavailable");
  if (["get_session_status", "get_test_evidence", "stop"].includes(operation))
    return local(operation, session, actor, attempt);
  if (operation !== (attempt === 1 ? "run_width_sweep" : "resume"))
    throw Error("invalid_operation");
  const plan = await local("prepare", session, actor, attempt);
  if (plan.session_id !== session || plan.attempt !== attempt || !/^[a-f0-9]{64}$/.test(plan.job_id))
    throw Error("binding_mismatch");
  const request_id = "kgg-" + plan.job_id.slice(0, 40) + "-" + attempt;
  const command = 'python -B "' + worker + '" work ' + [session, actor, attempt, plan.job_id].join(" ");
  const receipt = await pdc("call_submit", {
    request_id, tool_name: "dc_start_process", arguments: { command, timeout_ms: 500 }
  });
  if (!receipt.call_id) throw Error("dispatch_unknown");
  return { ...plan, request_id, call_id: receipt.call_id };
}
