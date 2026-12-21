import { runWithWorkerAudit } from "../../lib/audit/worker.mjs";

const DEFAULT_BATCH_SIZE = 5;
const DEFAULT_LEASE_SECONDS = 120;
const MAX_SUMMARY_LENGTH = 1000;
const SUPPORTED_ACTIONS = new Set(["read_health", "read_queue"]);

function safeErrorCode(value) {
  const code = String(value || "agent_task_failed").toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 80);
  return /^[a-z][a-z0-9_-]{1,79}$/.test(code) ? code : "agent_task_failed";
}

function supabaseUrl(env, path) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing Supabase service configuration");
  }
  const base = new URL(env.SUPABASE_URL);
  if (base.protocol !== "https:") throw new Error("Supabase URL must use HTTPS");
  return new URL("/rest/v1/" + path, base);
}

async function supabaseRequest(env, path, { method = "GET", body, prefer, fetchImpl = fetch, headers = {} } = {}) {
  const response = await fetchImpl(supabaseUrl(env, path), {
    method,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error("Supabase request failed with HTTP " + response.status);
  return raw ? JSON.parse(raw) : null;
}

async function rpc(env, name, args, fetchImpl) {
  return supabaseRequest(env, "rpc/" + name, {
    method: "POST",
    body: args,
    fetchImpl
  });
}

async function countByStatus(env, fetchImpl) {
  const statuses = ["pending", "approved", "awaiting_approval", "in_progress", "completed", "failed", "cancelled"];
  const counts = {};
  for (const status of statuses) {
    const response = await supabaseRequest(env,
      "agent_operation_tasks?select=id&status=eq." + encodeURIComponent(status) + "&limit=1",
      { method: "GET", fetchImpl, headers: { Prefer: "count=exact", Range: "0-0" } }
    );
    // The count is returned in Content-Range; this helper intentionally does not
    // request or expose task payloads or user-submitted content.
    void response;
    // A minimal HEAD request below is more reliable than interpreting an empty body.
    const url = supabaseUrl(env,
      "agent_operation_tasks?select=id&status=eq." + encodeURIComponent(status));
    const head = await fetchImpl(url, {
      method: "HEAD",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
        Prefer: "count=exact",
        Range: "0-0"
      }
    });
    if (!head.ok) throw new Error("Supabase queue count failed with HTTP " + head.status);
    const contentRange = head.headers.get("content-range") || "";
    const match = contentRange.match(/\/(\d+|\*)$/);
    counts[status] = match && match[1] !== "*" ? Number(match[1]) : null;
  }
  return counts;
}

export async function handleQueueTask(task, env, fetchImpl = fetch) {
  if (!task || typeof task.id !== "string" || typeof task.action !== "string") {
    throw new Error("Invalid claimed task envelope");
  }
  if (!SUPPORTED_ACTIONS.has(task.action)) {
    return {
      completed: false,
      errorCode: "unsupported_action_handler",
      summary: "No execution handler is registered for this action; task was not executed."
    };
  }

  if (task.action === "read_health") {
    return {
      completed: true,
      summary: JSON.stringify({
        worker: "agent-operation-queue",
        healthy: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
        checked_at: new Date().toISOString()
      })
    };
  }

  if (task.action === "read_queue") {
    const counts = await countByStatus(env, fetchImpl);
    return {
      completed: true,
      summary: JSON.stringify({ queue_status_counts: counts })
    };
  }

  return {
    completed: false,
    errorCode: "unsupported_action_handler",
    summary: "Action is not supported by this worker."
  };
}

export async function processClaimedTask(task, env, workerId, fetchImpl = fetch) {
  try {
    const result = await handleQueueTask(task, env, fetchImpl);
    if (result.completed) {
      await rpc(env, "complete_agent_operation_task", {
        p_task_id: task.id,
        p_worker_id: workerId,
        p_result_summary: String(result.summary || "").slice(0, MAX_SUMMARY_LENGTH)
      }, fetchImpl);
      return { task_id: task.id, status: "completed" };
    }
    await rpc(env, "fail_agent_operation_task", {
      p_task_id: task.id,
      p_worker_id: workerId,
      p_error_code: safeErrorCode(result.errorCode),
      p_retry_after_seconds: null
    }, fetchImpl);
    return { task_id: task.id, status: "failed", error_code: safeErrorCode(result.errorCode) };
  } catch (error) {
    const retryAfter = task.retryable === true && Number(task.attempt_count) < Number(task.max_attempts) ? 60 : null;
    try {
      await rpc(env, "fail_agent_operation_task", {
        p_task_id: task.id,
        p_worker_id: workerId,
        p_error_code: safeErrorCode(error?.code || "handler_execution_failed"),
        p_retry_after_seconds: retryAfter
      }, fetchImpl);
    } catch (failError) {
      // Leave the lease intact if the failure RPC itself is unavailable. The DB
      // lease-recovery path will reconcile it after expiry.
      console.error("queue task failure transition unavailable", String(failError?.message || failError).slice(0, 120));
    }
    return { task_id: task.id, status: "failure_transition_requested" };
  }
}

export async function runQueueCycle(env, {
  fetchImpl = fetch,
  workerId = env.AGENT_QUEUE_WORKER_ID || "agent-operation-queue-worker",
  batchSize = DEFAULT_BATCH_SIZE,
  leaseSeconds = DEFAULT_LEASE_SECONDS
} = {}) {
  if (!/^[a-zA-Z0-9_.:-]{1,120}$/.test(workerId)) throw new Error("Invalid queue worker ID");
  const claimed = await rpc(env, "claim_agent_operation_tasks", {
    p_worker_id: workerId,
    p_limit: Math.max(1, Math.min(20, Number(batchSize) || DEFAULT_BATCH_SIZE)),
    p_lease_seconds: Math.max(30, Math.min(600, Number(leaseSeconds) || DEFAULT_LEASE_SECONDS))
  }, fetchImpl);
  if (!Array.isArray(claimed)) throw new Error("Queue claim RPC returned an invalid response");
  const results = [];
  for (const task of claimed) {
    results.push(await processClaimedTask(task, env, workerId, fetchImpl));
  }
  return {
    claimed: claimed.length,
    completed: results.filter(item => item.status === "completed").length,
    failed: results.filter(item => item.status === "failed").length,
    failure_transition_requested: results.filter(item => item.status === "failure_transition_requested").length,
    results
  };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runWithWorkerAudit(env, {
        module: "agent_operation_queue",
        workerName: "trading-aggregation-agent-operation-queue",
        action: "scheduled"
      }, () => runQueueCycle(env))
        .then(result => console.log(JSON.stringify(result)))
        .catch(error => console.error("agent operation queue cycle failed", String(error?.message || error).slice(0, 200)))
    );
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({
        ok: true,
        worker: "agent-operation-queue",
        databaseConfigured: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
        supportedActions: [...SUPPORTED_ACTIONS]
      });
    }
    if (url.pathname === "/run" && request.method === "POST") {
      const supplied = request.headers.get("x-queue-trigger-secret")
        || (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!env.QUEUE_TRIGGER_SECRET || supplied !== env.QUEUE_TRIGGER_SECRET) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      try {
        const result = await runWithWorkerAudit(env, {
          module: "agent_operation_queue",
          workerName: "trading-aggregation-agent-operation-queue",
          action: "manual"
        }, () => runQueueCycle(env));
        return Response.json(result);
      } catch (error) {
        return Response.json({ error: "Queue cycle failed" }, { status: 500 });
      }
    }
    return new Response("Not found", { status: 404 });
  }
};
