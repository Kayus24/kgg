// Host-only binding. The session, preview and viewports are provisioned locally.
// The MCP client supplies the existing private PDC tools, never a shell from chat.
function checkBinding(session, actor, attempt, worker) {
  if (typeof session !== "string" || !/^kgg-[a-z0-9-]{1,58}$/.test(session)
      || !["codex", "custom_gpt", "max", "system"].includes(actor)
      || !Number.isSafeInteger(attempt) || attempt < 1
      || typeof worker !== "string" || worker.split(/[\\/]/).includes("..")
      || !/^[A-Za-z]:[\\/][A-Za-z0-9_ .\\/-]+[\\/]pdc_sweep\.py$/.test(worker)) {
    throw Error("invalid_host_binding");
  }
}

const controls = ["get_session_status", "get_test_evidence", "stop"];

export async function pdcSweep({ pdc, local, session, actor, operation, attempt = 1, worker }) {
  checkBinding(session, actor, attempt, worker);
  const host = await pdc("host_status", {});
  if (host.host_name !== "DESKTOP-69P6967" || host.files_and_terminal_ready !== true)
    throw Error("host_unavailable");
  if (controls.includes(operation))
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
  if (receipt?.request_id !== request_id || receipt.tool_name !== "dc_start_process"
      || !["PENDING", "RUNNING", "COMPLETED"].includes(receipt.status)
      || !/^pdc1:[a-f0-9]{32}:[a-f0-9]{32}$/.test(receipt.call_id))
    throw Error("dispatch_unknown");
  return { ...plan, request_id, call_id: receipt.call_id };
}

async function runLocal(exe, argv) {
  const {execFile} = await import("node:child_process");
  return new Promise((resolve, reject) => {
    execFile(exe, argv, {shell: false, windowsHide: true, timeout: 3000, maxBuffer: 262144},
      (error, stdout) => error ? reject(Error("local_unconfirmed")) : resolve(stdout));
  });
}

// Construct once in the trusted host. Expose only the returned function.
export function bindPdcSweep({client, worker, actor, session, jobId, runFile = runLocal}) {
  if (typeof client?.callTool !== "function" || typeof jobId !== "string" || !/^[a-f0-9]{64}$/.test(jobId))
    throw Error("invalid_host_binding");
  async function pdc(name, args) {
    let timer;
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("deadline")), 5000);
      });
      // The SDK enforces its own timeout. Bound non-SDK transports as well.
      // Timing out a submission is never evidence that its worker was cancelled.
      const reply = await Promise.race([
        client.callTool({name, arguments: args}, undefined, {timeout: 5000}), deadline
      ]);
      if (reply.isError) throw Error();
      return reply.structuredContent ?? JSON.parse(reply.content[0].text);
    } catch {
      throw Error(name === "call_submit" ? "dispatch_unknown" : "host_unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  async function local(op, sid, owner, n) {
    const argv = ["-B", worker, op, sid, owner, String(n), jobId];
    const result = JSON.parse(await runFile("python", argv));
    if (result?.job_id !== jobId || result.attempt !== n ||
        (op === "stop" ? result.status !== "stop_requested" : result.session_id !== session))
      throw Error("binding_mismatch");
    return result;
  }
  return async input => {
    if (!input || Object.keys(input).length !== 2 || !Object.hasOwn(input, "operation")
        || !Object.hasOwn(input, "attempt") || !Number.isSafeInteger(input.attempt))
      throw Error("invalid_request");
    const {operation, attempt} = input;
    if (controls.includes(operation)) {
      // The local CLI checks COMPUTERNAME and the pinned plan before accessing the job.
      checkBinding(session, actor, attempt, worker);
      return local(operation, session, actor, attempt);
    }
    return pdcSweep({pdc, local, worker, actor, session, operation, attempt});
  };
}

// Use the trusted host's McpServer and Zod. Never auto-register in a live catalog.
// One bound synthetic plan per isolated server. No CLI, actor or path from MCP.
export function registerPdcSweep(server, z, binding) {
  const invoke = bindPdcSweep(binding);
  checkBinding(binding.session, binding.actor, 1, binding.worker);
  return server.registerTool("control_width_sweep", {
    description: "Control the one pre-approved synthetic capture job. Start at attempt 1. " +
      "Read status and evidence with the current attempt. Stop requests are asynchronous. " +
      "Resume only after confirmed shutdown, with the next attempt. Never retry an uncertain dispatch.",
    inputSchema: z.object({
      operation: z.enum(["run_width_sweep", ...controls, "resume"]),
      attempt: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
    }).strict(),
    annotations: {readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true}
  }, async input => {
    try {
      const result = await invoke(input);
      return {content: [{type: "text", text: JSON.stringify(result)}], structuredContent: result};
    } catch (error) {
      // Only fixed codes leave the host. A lost submit is not a failed job.
      const codes = ["dispatch_unknown", "host_unavailable", "binding_mismatch",
        "invalid_request", "invalid_operation", "local_unconfirmed"];
      const code = codes.includes(error?.message) ? error.message : "control_unconfirmed";
      return {isError: true, content: [{type: "text", text: code}]};
    }
  });
}
