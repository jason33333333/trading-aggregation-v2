const SAFE_MODULE = /^[a-z][a-z0-9_-]{1,79}$/;
const SAFE_ACTION = /^[a-z][a-z0-9_-]{1,79}$/;

async function writeEvent(env, event) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const response = await fetch(new URL("/rest/v1/audit_events", env.SUPABASE_URL), {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      console.warn("[worker-audit] event write failed", JSON.stringify({ status: response.status, eventType: event.event_type }));
      return false;
    }
    return true;
  } catch {
    console.warn("[worker-audit] event write unavailable", JSON.stringify({ eventType: event.event_type }));
    return false;
  }
}

export async function runWithWorkerAudit(env, { module, workerName, action = "scheduled" }, work) {
  if (!SAFE_MODULE.test(module) || !SAFE_ACTION.test(action)) throw new Error("Invalid worker audit module/action.");
  const correlationId = crypto.randomUUID();
  const startedAt = Date.now();
  const common = {
    actor_type: "system",
    module,
    action,
    target_type: "cloudflare_worker",
    target_id: workerName,
    correlation_id: correlationId,
    environment: "production",
    metadata: {},
  };
  const write = (status, durationMs = null, errorCode = null) => writeEvent(env, {
    ...common,
    event_type: `task.${module}.${status}`,
    status,
    duration_ms: durationMs,
    error_code: errorCode,
  });

  await write("started");
  const phaseStarted = new Map();
  const progress = async (phase, phaseStatus = "started") => {
    if (!/^[a-z][a-z0-9_-]{1,59}$/.test(phase)
      || !["started", "success", "partial", "failure"].includes(phaseStatus)) return false;
    if (phaseStatus === "started") phaseStarted.set(phase, Date.now());
    const durationMs = phaseStarted.has(phase) && phaseStatus !== "started"
      ? Math.max(0, Date.now() - phaseStarted.get(phase)) : null;
    const recorded = await writeEvent(env, {
      ...common,
      event_type: `task.${module}.phase_${phaseStatus}`,
      action: `phase_${phase}`,
      status: phaseStatus,
      duration_ms: durationMs,
      error_code: null,
      metadata: {},
    });
    if (phaseStatus !== "started") phaseStarted.delete(phase);
    return recorded;
  };
  try {
    const result = await work({ progress, correlationId });
    const partial = result?.status === "partial"
      || result?.skipped === true
      || Number(result?.failed || 0) > 0
      || Number(result?.errors || 0) > 0
      || Number(result?.failed_pages || 0) > 0
      || Number(result?.regulator_sources_failed || 0) > 0
      || Boolean(result?.evidenceMonitoring?.deferred && result.evidenceMonitoring.reason !== "not_run");
    const status = partial ? "partial" : "success";
    await write(status, Date.now() - startedAt, partial ? "PARTIAL_RESULT" : null);
    return result;
  } catch (error) {
    await write("failure", Date.now() - startedAt, "WORKER_EXECUTION_FAILED");
    throw error;
  }
}
