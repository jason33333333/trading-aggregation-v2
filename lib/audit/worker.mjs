export async function fetchTextWithTimeout(input, init = {}, timeoutMs = 10_000, label = "HTTP request") {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    const request = (async () => {
      const response = await fetch(input, { ...init, signal: controller.signal });
      const raw = await response.text();
      return { response, raw };
    })();
    return await Promise.race([request, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const SAFE_MODULE = /^[a-z][a-z0-9_-]{1,79}$/;
const SAFE_ACTION = /^[a-z][a-z0-9_-]{1,79}$/;

function safeAuditMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const metadata = {};
  for (const key of ["platforms_scanned", "platform_failures", "evidence_scanned", "evidence_failures"]) {
    const number = value[key];
    if (Number.isInteger(number) && number >= 0 && number <= 10000) metadata[key] = number;
  }
  for (const key of ["evidence_deferred", "run_history_available"]) {
    if (typeof value[key] === "boolean") metadata[key] = value[key];
  }
  if (Array.isArray(value.failure_codes)) {
    metadata.failure_codes = value.failure_codes
      .filter((code) => typeof code === "string" && /^[a-z0-9_]{1,60}$/.test(code))
      .slice(0, 12);
  }
  return metadata;
}

async function writeEvent(env, event) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const { response } = await fetchTextWithTimeout(new URL("/rest/v1/audit_events", env.SUPABASE_URL), {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(event),
    }, 5_000, "worker audit event write");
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
  const write = (status, durationMs = null, errorCode = null, metadata = {}) => writeEvent(env, {
    ...common,
    event_type: `task.${module}.${status}`,
    status,
    duration_ms: durationMs,
    error_code: errorCode,
    metadata: safeAuditMetadata(metadata),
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
    await write(status, Date.now() - startedAt, partial ? "PARTIAL_RESULT" : null, result?.auditSummary);
    return result;
  } catch (error) {
    await write("failure", Date.now() - startedAt, "WORKER_EXECUTION_FAILED");
    throw error;
  }
}
