import test from "node:test";
import assert from "node:assert/strict";
import {
  handleQueueTask,
  processClaimedTask,
  runQueueCycle,
  enqueueDailyAuditTask,
  boundTaskResultSummary
} from "../workers/agent-operation-queue/index.mjs";

const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-only-secret",
  AGENT_QUEUE_WORKER_ID: "test-worker",
  AI: { run: async () => ({ response: "{}" }) }
};

function response(body = "", status = 200, headers = {}) {
  return new Response(body, { status, headers });
}

function withHealthBindings(fetchImpl) {
  const serviceFetch = request => fetchImpl(request.url, {
    method: request.method,
    redirect: request.redirect,
    signal: request.signal
  });
  return {
    ...env,
    SITE: { fetch: serviceFetch },
    PLATFORM_RESEARCH: { fetch: serviceFetch }
  };
}

test("health action probes only the fixed production endpoints and reports each result", async () => {
  const requested = [];
  const fetchImpl = async (url, init) => {
    requested.push({ url: String(url), init });
    if (String(url).endsWith("/health")) {
      const research = String(url).includes("platform-profile-research");
      return response(JSON.stringify(research
        ? { ok: true, aiEnabled: true, databaseConfigured: true }
        : { ok: true, worker: "agent-operation-queue", databaseConfigured: true, aiEnabled: true }));
    }
    return response("<html>ok</html>");
  };
  const result = await handleQueueTask({ id: "task-1", action: "read_health" }, withHealthBindings(fetchImpl), fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.healthy, true);
  assert.equal(summary.checks.length, 7);
  assert.equal(requested.length, 6);
  assert.ok(requested.every(item => item.init.method === "GET"));
  assert.ok(requested.every(item => item.init.redirect === "follow"));
  assert.ok(summary.checks.every(item => item.ok === true));
  assert.doesNotMatch(result.summary, /test-only-secret/);
  assert.ok(requested.every(item => !item.url.includes("example.supabase.co")));
});


test("health action fails closed when a required Service Binding is missing", async () => {
  let calls = 0;
  const result = await handleQueueTask(
    { id: "task-health-missing-binding", action: "read_health" },
    env,
    async () => { calls++; throw new Error("global fetch must not be used for same-account Workers"); }
  );
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.healthy, false);
  assert.equal(calls, 0);
  assert.ok(summary.checks.filter(check => check.name !== "agent_queue_worker")
    .every(check => check.error_code === "health_probe_service_binding_missing"));
  assert.ok(summary.checks.find(check => check.name === "agent_queue_worker").ok);
});

test("health action reports unhealthy endpoints and enqueues bounded read-only diagnostics", async () => {
  const requested = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    requested.push({ url: target, init });
    if (target.includes("platform-profile-research")) {
      return response(JSON.stringify({ ok: true, aiEnabled: false, databaseConfigured: true }));
    }
    if (target.endsWith("/news")) throw new Error("private upstream response text");
    if (target.endsWith("/health")) {
      return response(JSON.stringify({ ok: true, worker: "agent-operation-queue", databaseConfigured: true, aiEnabled: true }));
    }
    if (target.endsWith("/rpc/enqueue_agent_operation_task")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_action, "read_logs");
      assert.equal(body.p_risk_level, "low");
      assert.deepEqual(body.p_payload, { limit: 50, since_minutes: 60, module: "" });
      assert.equal(body.p_idempotency_key, "health-diagnostic:task-health-2");
      return response(JSON.stringify({
        task_id: "diagnostic-task-1",
        status: "pending",
        requires_approval: false,
        deduplicated: false
      }));
    }
    return response("<html>not available</html>", 503);
  };
  const result = await handleQueueTask({
    id: "task-health-2",
    action: "read_health",
    agent_key: "quality_audit"
  }, withHealthBindings(fetchImpl), fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.healthy, false);
  assert.ok(summary.checks.some(item => item.name === "site_news" && item.ok === false && item.error_code === "health_probe_failed"));
  assert.ok(summary.checks.some(item => item.name === "platform_research_worker" && item.ok === false));
  assert.equal(summary.diagnostic_task_id, "diagnostic-task-1");
  assert.equal(summary.diagnostic_task_status, "pending");
  assert.ok(requested.some(item => item.url.endsWith("/rpc/enqueue_agent_operation_task")));
  assert.doesNotMatch(result.summary, /private upstream response text|not available|test-only-secret/);
});

test("unknown or unimplemented actions fail closed without executing payload", async () => {
  let calls = 0;
  const result = await handleQueueTask({
    id: "task-2",
    action: "publish_content",
    payload: { body: "must never be published" }
  }, env, async () => { calls++; throw new Error("must not fetch"); });
  assert.equal(result.completed, false);
  assert.equal(result.errorCode, "unsupported_action_handler");
  assert.equal(calls, 0);
  assert.doesNotMatch(result.summary, /must never be published/);
});

test("read_queue only requests task IDs/counts and returns no task payload", async () => {
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls++;
    assert.equal(init.method, "HEAD");
    assert.match(String(url), /select=id/);
    assert.doesNotMatch(String(url), /payload/);
    return response("", 200, { "content-range": "0-0/7" });
  };
  const result = await handleQueueTask({ id: "task-3", action: "read_queue" }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.equal(calls, 7);
  assert.match(result.summary, /"pending":7/);
});

test("read_logs returns an allowlisted bounded sample with exact completeness metadata", async () => {
  let requested;
  let countRequested;
  const fetchImpl = async (url, init = {}) => {
    if (init.method === "HEAD") {
      countRequested = { url: new URL(url), init };
      return response("", 200, { "content-range": "0-0/12" });
    }
    requested = { url: new URL(url), init };
    return response(JSON.stringify([{
      occurred_at: "2026-12-21T08:00:00.000Z",
      event_type: "agent.operation.success",
      module: "agent_operation_queue",
      action: "read_queue",
      status: "success",
      error_code: null,
      target_type: "agent_operation_task",
      duration_ms: 12,
      metadata: { private: "must not be returned" },
      error_summary: "private error text",
      target_id: "sensitive-target",
      actor_id: "sensitive-actor"
    }]));
  };
  const result = await handleQueueTask({
    id: "task-logs-1",
    action: "read_logs",
    payload: { limit: 7, since_minutes: 30, module: "agent_operation_queue" }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.equal(requested.init.method || "GET", "GET");
  assert.equal(countRequested.init.method, "HEAD");
  assert.equal(countRequested.url.searchParams.get("limit"), "7");
  assert.equal(countRequested.init.headers.Prefer, "count=exact");
  assert.equal(requested.url.searchParams.get("limit"), "7");
  assert.equal(requested.url.searchParams.get("module"), "eq.agent_operation_queue");
  assert.equal(requested.url.searchParams.get("order"), "occurred_at.desc");
  assert.equal(requested.url.searchParams.get("select"),
    "event_id,occurred_at,event_type,module,action,status,error_code,target_type,duration_ms");
  assert.doesNotMatch(requested.url.toString(), /metadata|error_summary|target_id|actor_id/);
  assert.doesNotMatch(result.summary, /must not be returned|private error text|sensitive-target|sensitive-actor/);
  const summary = JSON.parse(result.summary);
  assert.equal(summary.total_count, 12);
  assert.equal(summary.count, 1);
  assert.equal(summary.requested_limit, 7);
  assert.equal(summary.sample_truncated, true);
  assert.equal(summary.sample_completeness, "truncated");
  assert.deepEqual(summary.modules_observed, ["agent_operation_queue"]);
  assert.equal(summary.module_coverage_count, 1);
  assert.deepEqual(summary.module_freshness, [{
    module: "agent_operation_queue",
    event_count: 1,
    newest_event_at: "2026-12-21T08:00:00.000Z",
    oldest_event_at: "2026-12-21T08:00:00.000Z",
    newest_event_age_seconds: summary.module_freshness[0].newest_event_age_seconds
  }]);
  assert.equal(summary.newest_event_at, "2026-12-21T08:00:00.000Z");
  assert.equal(summary.oldest_event_at, "2026-12-21T08:00:00.000Z");
  assert.match(result.summary, /agent\.operation\.success/);
});

test("analyze_operations prioritizes failure and partial events before recent success events", async () => {
  const requests = [];
  let modelInput = "";
  const failureRows = [
    { occurred_at: "2026-12-29T04:00:00.000Z", event_type: "worker.failed", module: "worker_a", action: "scheduled", status: "failed", error_code: "upstream_503", target_type: "cloudflare_worker", duration_ms: 1200 },
    { occurred_at: "2026-12-29T04:01:00.000Z", event_type: "worker.partial", module: "worker_b", action: "scheduled", status: "partial", error_code: "PARTIAL_RESULT", target_type: "cloudflare_worker", duration_ms: 900 },
    { occurred_at: "2026-12-29T04:02:00.000Z", event_type: "worker.error", module: "worker_c", action: "scheduled", status: "failure", error_code: null, target_type: "cloudflare_worker", duration_ms: 1500 }
  ];
  const recentRows = [
    { occurred_at: "2026-12-29T04:03:00.000Z", event_type: "worker.success", module: "worker_a", action: "scheduled", status: "success", error_code: null, target_type: "cloudflare_worker", duration_ms: 100 },
    failureRows[1],
    { occurred_at: "2026-12-29T04:04:00.000Z", event_type: "worker.started", module: "worker_d", action: "scheduled", status: "started", error_code: null, target_type: "cloudflare_worker", duration_ms: 20 }
  ];
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(url);
    requests.push({ target, method: init.method || "GET" });
    const prioritized = target.searchParams.has("or");
    if (init.method === "HEAD") {
      return response("", 200, { "content-range": prioritized ? "0-0/5" : "0-0/12" });
    }
    return response(JSON.stringify(prioritized ? failureRows : recentRows));
  };
  const aiEnv = {
    ...env,
    AI: { run: async (_model, options) => {
      modelInput = options.messages.find(message => message.role === "user").content;
      return { response: JSON.stringify({
        overall_status: "watch",
        summary: "样本中发现异常事件，需要继续核查。",
        findings: [],
        next_steps: []
      }) };
    } }
  };
  const result = await handleQueueTask({
    id: "task-ai-failure-priority",
    action: "analyze_operations",
    payload: { limit: 4, since_minutes: 60, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  const input = JSON.parse(modelInput.slice(modelInput.indexOf("{")));
  assert.equal(result.completed, true);
  assert.equal(summary.analysis_engine, "cloudflare_ai");
  assert.equal(summary.priority_sample_count, 3);
  assert.equal(summary.priority_total_count, 5);
  assert.equal(summary.priority_sample_truncated, true);
  assert.equal(summary.sample_truncated, true);
  assert.equal(input.sample_metadata.priority_sample_count, 3);
  assert.equal(input.sample_metadata.priority_total_count, 5);
  assert.equal(input.sample_metadata.priority_sample_truncated, true);
  assert.deepEqual(input.events.map(event => event.status), ["failed", "partial", "failure", "success"]);
  assert.ok(requests.some(item => item.method === "GET" && item.target.searchParams.has("or")));
  assert.ok(requests.some(item => item.method === "HEAD" && item.target.searchParams.has("or")));
  assert.match(summary.summary, /异常事件样本仍有截断/);
  // Empty model arrays must not erase deterministic, evidence-backed findings.
  assert.equal(summary.findings.length, 1);
  assert.equal(summary.findings[0].severity, "medium");
  assert.equal(summary.findings[0].evidence_event_refs.length, 3);
  assert.ok(summary.findings[0].evidence_event_refs.every(reference =>
    input.events.some(event => event.event_ref === reference.event_ref
      && event.status === reference.status
      && event.event_type === reference.event_type)
  ));
  assert.equal(summary.next_steps.length, 3);
  assert.equal(summary.next_step_evidence_refs.length, 3);
  assert.ok(summary.next_step_evidence_refs.every(item => item.evidence_event_refs.length > 0));
});

test("read_logs rejects unbounded, malformed, and extra payload fields before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not fetch"); };
  for (const payload of [
    { limit: 500 },
    { since_minutes: 1441 },
    { module: "agent_operation_queue&select=*" },
    { limit: 10, raw: true }
  ]) {
    await assert.rejects(
      handleQueueTask({ id: "task-logs-2", action: "read_logs", payload }, env, fetchImpl),
      /read_logs/
    );
  }
  assert.equal(calls, 0);
});

test("create_internal_task enqueues only a bounded low-risk child action", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body), headers: init.headers };
    return response(JSON.stringify({
      task_id: "child-task-1",
      status: "pending",
      requires_approval: false,
      deduplicated: false
    }));
  };
  const result = await handleQueueTask({
    id: "parent-task-1",
    action: "create_internal_task",
    agent_key: "research_agent",
    payload: {
      idempotency_key: "research:readlogs:0001",
      action: "read_logs",
      target_type: "audit_scope",
      target_id: "agent_operation_queue",
      payload: { limit: 10, since_minutes: 60, module: "agent_operation_queue" }
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(request.url, /rpc\/enqueue_agent_operation_task$/);
  assert.equal(request.body.p_idempotency_key, "research:readlogs:0001");
  assert.equal(request.body.p_agent_key, "research_agent");
  assert.equal(request.body.p_action, "read_logs");
  assert.equal(request.body.p_risk_level, "low");
  assert.equal(request.body.p_target_id, "agent_operation_queue");
  assert.equal(request.body.p_payload.limit, 10);
  assert.doesNotMatch(result.summary, /research:readlogs|agent_operation_queue/);
  assert.match(result.summary, /child-task-1/);
});

test("create_internal_task rejects recursive, high-risk, malformed and oversized child tasks before enqueue", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not enqueue"); };
  const invalidPayloads = [
    { idempotency_key: "child:recursive:01", action: "create_internal_task" },
    { idempotency_key: "child:publish:0001", action: "publish_content" },
    { idempotency_key: "bad key", action: "read_health" },
    { idempotency_key: "child:extra:0001", action: "read_queue", unexpected: true },
    { idempotency_key: "child:badlogs:001", action: "read_logs", payload: { limit: 999 } },
    { idempotency_key: "child:oversize:01", action: "read_health", payload: { note: "x".repeat(9000) } }
  ];
  for (const payload of invalidPayloads) {
    await assert.rejects(
      handleQueueTask({
        id: "parent-task-2",
        action: "create_internal_task",
        agent_key: "research_agent",
        payload
      }, env, fetchImpl),
      /create_internal_task|read_logs/
    );
  }
  assert.equal(calls, 0);
});

test("claimed supported task completes through the lease-protected RPC", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, body: init.body && JSON.parse(init.body) });
    if (target.includes("trading-aggregation-v2.internal")
      || target.includes("trading-aggregation-platform-profile-research.internal")) {
      if (target.endsWith("/health")) {
        const research = target.includes("platform-profile-research");
        return response(JSON.stringify(research
          ? { ok: true, aiEnabled: true, databaseConfigured: true }
          : { ok: true, worker: "agent-operation-queue", databaseConfigured: true, aiEnabled: true }));
      }
      return response("<html>ok</html>");
    }
    return response("true");
  };
  const result = await processClaimedTask({ id: "task-4", action: "read_health" }, withHealthBindings(fetchImpl), "test-worker", fetchImpl);
  assert.equal(result.status, "completed");
  const completion = calls.find(call => call.url.endsWith("/complete_agent_operation_task"));
  assert.ok(completion);
  assert.equal(completion.body.p_task_id, "task-4");
});

test("unsupported claimed task is marked failed via the controlled failure RPC", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: init.body && JSON.parse(init.body) });
    return response('{"status":"failed"}');
  };
  const result = await processClaimedTask({ id: "task-5", action: "delete_data" }, env, "test-worker", fetchImpl);
  assert.equal(result.status, "failed");
  assert.match(calls[0].url, /fail_agent_operation_task$/);
  assert.equal(calls[0].body.p_error_code, "unsupported_action_handler");
  assert.equal(calls[0].body.p_retry_after_seconds, null);
});

test("internal task enqueue failures retain a safe diagnostic error code", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(url);
    calls.push({ path: target.pathname, body: init.body ? JSON.parse(init.body) : null });
    if (target.pathname.endsWith("/rpc/enqueue_agent_operation_task")) {
      return response('{"message":"private database response must not be stored"}', 503);
    }
    if (target.pathname.endsWith("/rpc/fail_agent_operation_task")) return response("true");
    throw new Error("Unexpected request: " + target.pathname);
  };

  const result = await processClaimedTask({
    id: "task-internal-enqueue-failure",
    action: "create_internal_task",
    agent_key: "quality_audit",
    payload: {
      idempotency_key: "audit:child:diagnostic:001",
      action: "analyze_operations",
      target_type: "audit_scope",
      target_id: "agent_operation_queue",
      payload: { limit: 50, since_minutes: 1440, module: "" }
    }
  }, env, "test-worker", fetchImpl);

  assert.equal(result.status, "failure_transition_requested");
  const failure = calls.find(call => call.path.endsWith("/rpc/fail_agent_operation_task"));
  assert.ok(failure);
  assert.equal(failure.body.p_error_code, "supabase_http_503");
  assert.equal(failure.body.p_retry_after_seconds, null);
  assert.doesNotMatch(JSON.stringify(failure.body), /private database response|audit:child|agent_operation_queue/);
});

test("invalid internal task payload records a stable diagnostic code", async () => {
  let failureBody;
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(url);
    if (target.pathname.endsWith("/rpc/fail_agent_operation_task")) {
      failureBody = JSON.parse(init.body);
      return response("true");
    }
    throw new Error("Unexpected request: " + target.pathname);
  };
  const result = await processClaimedTask({
    id: "task-internal-payload-invalid",
    action: "create_internal_task",
    agent_key: "quality_audit",
    payload: { action: "analyze_operations", idempotency_key: "bad key" }
  }, env, "test-worker", fetchImpl);

  assert.equal(result.status, "failure_transition_requested");
  assert.equal(failureBody.p_error_code, "internal_task_payload_invalid");
});

test("queue cycle claims a bounded batch and completes each claimed task", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: init.body && JSON.parse(init.body) });
    if (String(url).endsWith("/claim_agent_operation_tasks")) {
      return response(JSON.stringify([{ id: "task-6", action: "read_health" }]));
    }
    return response("true");
  };
  const result = await runQueueCycle(env, { fetchImpl, batchSize: 2, leaseSeconds: 90 });
  assert.equal(result.claimed, 1);
  assert.equal(result.completed, 1);
  assert.equal(calls[0].body.p_limit, 2);
  assert.equal(calls[0].body.p_lease_seconds, 90);
});


test("read_public_source returns only bounded public metadata for active verified sources", async () => {
  let requested;
  const fetchImpl = async (url, init) => {
    requested = { url: new URL(url), init };
    return response(JSON.stringify([{
      regulator_name: "Example Financial Regulator",
      country_code: "GB",
      registry_url: "https://register.example.gov/firm-search",
      source_key: "INTERNAL_SOURCE_KEY",
      source_status: "active",
      official_domain_verified: true,
      last_scan_error: "private internal diagnostic",
      adapter_cursor: 12345
    }]));
  };
  const result = await handleQueueTask({
    id: "task-public-source-1",
    action: "read_public_source",
    payload: { country_code: "GB", limit: 2 }
  }, env, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(requested.init.method || "GET", "GET");
  assert.equal(requested.url.pathname, "/rest/v1/platform_regulatory_sources");
  assert.equal(requested.url.searchParams.get("source_status"), "eq.active");
  assert.equal(requested.url.searchParams.get("official_domain_verified"), "eq.true");
  assert.equal(requested.url.searchParams.get("country_code"), "eq.GB");
  assert.equal(requested.url.searchParams.get("limit"), "2");
  assert.equal(requested.url.searchParams.get("select"), "regulator_name,country_code,registry_url");
  assert.equal(requested.url.searchParams.get("order"), "country_code.asc,regulator_name.asc");
  assert.deepEqual(summary, {
    count: 1,
    sources: [{
      regulator: "Example Financial Regulator",
      country: "GB",
      url: "https://register.example.gov/firm-search"
    }]
  });
  assert.doesNotMatch(result.summary, /INTERNAL_SOURCE_KEY|private internal diagnostic|adapter_cursor|source_status/);
  assert.doesNotMatch(result.summary, /test-only-secret/);
});

test("read_public_source rejects arbitrary filters, invalid countries and unbounded limits before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not fetch"); };
  for (const payload of [
    { registry_url: "https://attacker.example/" },
    { country_code: "gb" },
    { country_code: "GB;select=*" },
    { limit: 3 },
    { limit: 0 }
  ]) {
    await assert.rejects(
      handleQueueTask({ id: "task-public-source-invalid", action: "read_public_source", payload }, env, fetchImpl),
      /read_public_source/
    );
  }
  assert.equal(calls, 0);
});

test("create_internal_task can delegate only a validated bounded public-source read", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({
      task_id: "child-public-source-1",
      status: "pending",
      requires_approval: false,
      deduplicated: false
    }));
  };
  const result = await handleQueueTask({
    id: "parent-public-source-1",
    action: "create_internal_task",
    agent_key: "quality_audit",
    payload: {
      idempotency_key: "audit:public-source:001",
      action: "read_public_source",
      target_type: "regulator_source_directory",
      payload: { country_code: "US", limit: 1 }
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(request.url, /rpc\/enqueue_agent_operation_task$/);
  assert.equal(request.body.p_action, "read_public_source");
  assert.equal(request.body.p_risk_level, "low");
  assert.deepEqual(request.body.p_payload, { country_code: "US", limit: 1 });
  assert.match(result.summary, /child-public-source-1/);
});


test("flag_for_human_review creates a bounded pending review flag through the audited RPC", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ flag_id: "00000000-0000-0000-0000-000000000123", status: "pending", deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "task-human-review-1", action: "flag_for_human_review", agent_key: "forum_agent",
    target_type: "post", target_id: "post-123",
    payload: {
      idempotency_key: "forum:post:post-123:review1",
      reason_code: "fraud_claim",
      reason: "Potential fraud allegation requires administrator review.",
      evidence_urls: ["https://www.example.gov/register"]
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(request.url, /rpc\/create_agent_moderation_flag$/);
  assert.equal(request.body.p_agent_key, "forum_agent");
  assert.equal(request.body.p_target_type, "post");
  assert.equal(request.body.p_target_id, "post-123");
  assert.equal(request.body.p_reason_code, "fraud_claim");
  assert.deepEqual(request.body.p_evidence_urls, ["https://www.example.gov/register"]);
  assert.match(result.summary, /00000000-0000-0000-0000-000000000123/);
  assert.doesNotMatch(result.summary, /Potential fraud|example.gov/);
});

test("flag_for_human_review rejects invalid targets, reasons, evidence and extra fields before RPC", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not call RPC"); };
  const base = {
    idempotency_key: "forum:flag:post-123",
    reason_code: "evidence_check",
    reason: "Please check this evidence.",
    evidence_urls: ["https://example.com/evidence"]
  };
  const invalid = [
    { target_type: "unknown", target_id: "post-123", payload: base },
    { target_type: "post", target_id: "post-123", payload: { ...base, reason_code: "execute_sql" } },
    { target_type: "post", target_id: "post-123", payload: { ...base, reason: "x" } },
    { target_type: "post", target_id: "post-123", payload: { ...base, evidence_urls: ["http://example.com"] } },
    { target_type: "post", target_id: "post-123", payload: { ...base, extra: true } },
    { target_type: "post", target_id: "post-123", payload: { ...base, evidence_urls: Array(11).fill("https://example.com") } }
  ];
  for (const item of invalid) {
    await assert.rejects(handleQueueTask({
      id: "task-human-review-invalid", action: "flag_for_human_review", agent_key: "forum_agent",
      target_type: item.target_type, target_id: item.target_id, payload: item.payload
    }, env, fetchImpl), /flag_for_human_review/);
  }
  assert.equal(calls, 0);
});


test("draft_user_reply persists a bounded staff-only draft and never sends or publishes it", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ draft_id: "00000000-0000-0000-0000-000000000456", status: "pending", deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "task-reply-draft-1", action: "draft_user_reply", agent_key: "forum_agent",
    target_type: "post", target_id: "post-123",
    payload: {
      idempotency_key: "forum:reply:post-123:001",
      draft_body: "感谢反馈。我们会核对相关材料，并在有可靠证据后更新。",
      language: "zh-CN"
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(request.url, /rpc\/create_agent_reply_draft$/);
  assert.equal(request.body.p_agent_key, "forum_agent");
  assert.equal(request.body.p_target_type, "post");
  assert.equal(request.body.p_target_id, "post-123");
  assert.equal(request.body.p_language, "zh-CN");
  assert.match(result.summary, /"delivery":"not_sent"/);
  assert.doesNotMatch(result.summary, /感谢反馈/);
  assert.equal(request.url.includes("send"), false);
});

test("draft_user_reply rejects invalid target, language, body, and extra fields before RPC", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not call RPC"); };
  const base = { idempotency_key: "forum:reply:comment-1", draft_body: "A carefully reviewed draft." };
  const invalid = [
    { target_type: "platform", target_id: "p-1", payload: base },
    { target_type: "comment", target_id: "comment-1", payload: { ...base, language: "xx" } },
    { target_type: "comment", target_id: "comment-1", payload: { ...base, draft_body: " " } },
    { target_type: "comment", target_id: "comment-1", payload: { ...base, draft_body: "x".repeat(6001) } },
    { target_type: "comment", target_id: "comment-1", payload: { ...base, send_now: true } }
  ];
  for (const item of invalid) {
    await assert.rejects(handleQueueTask({
      id: "task-reply-draft-invalid", action: "draft_user_reply", agent_key: "forum_agent",
      target_type: item.target_type, target_id: item.target_id, payload: item.payload
    }, env, fetchImpl), /draft_user_reply/);
  }
  assert.equal(calls, 0);
});

test("create_internal_task can delegate only a validated reply draft and cannot delegate sending", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ task_id: "child-reply-draft-1", status: "pending", requires_approval: false, deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "parent-reply-draft-1", action: "create_internal_task", agent_key: "forum_agent",
    payload: {
      idempotency_key: "forum:reply:child:001",
      action: "draft_user_reply",
      target_type: "comment",
      target_id: "comment-123",
      payload: { idempotency_key: "forum:reply:comment-123", draft_body: "We are reviewing the evidence.", language: "en" }
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.equal(request.body.p_action, "draft_user_reply");
  assert.equal(request.body.p_risk_level, "low");
  assert.equal(request.body.p_target_type, "comment");
  assert.equal(request.body.p_target_id, "comment-123");
  assert.match(result.summary, /child-reply-draft-1/);
});


test("create_internal_task delegates the daily audit to bounded AI operations analysis", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ task_id: "daily-readlogs-child", status: "pending", requires_approval: false, deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "daily-audit-parent",
    action: "create_internal_task",
    agent_key: "quality_audit",
    payload: {
      idempotency_key: "daily-maintenance-analysis:2026-12-25",
      action: "analyze_operations",
      target_type: "audit_scope",
      target_id: "agent_operation_queue",
      payload: { limit: 50, since_minutes: 1440, module: "" }
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.ok(request.url.endsWith("/rpc/enqueue_agent_operation_task"));
  assert.equal(request.body.p_agent_key, "quality_audit");
  assert.equal(request.body.p_action, "analyze_operations");
  assert.equal(request.body.p_risk_level, "low");
  assert.equal(request.body.p_target_type, "audit_scope");
  assert.equal(request.body.p_target_id, "agent_operation_queue");
  assert.deepEqual(request.body.p_payload, { limit: 50, since_minutes: 1440, module: "" });
  assert.match(result.summary, /daily-readlogs-child/);
  assert.doesNotMatch(JSON.stringify(request.body), /publish|delete|regulatory_status|platform_verification/i);
});

test("scheduled daily audit enqueues an idempotent AI operations analysis task", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({
      task_id: "daily-parent-task",
      status: "pending",
      requires_approval: false,
      deduplicated: false
    }));
  };
  const result = await enqueueDailyAuditTask(env, "2026-12-24", fetchImpl);
  assert.equal(result.task_id, "daily-parent-task");
  assert.equal(result.status, "pending");
  assert.equal(result.deduplicated, false);
  assert.ok(request.url.endsWith("/rpc/enqueue_agent_operation_task"));
  assert.equal(request.body.p_idempotency_key, "daily-maintenance-ai-analysis-v2-parent:2026-12-24");
  assert.equal(request.body.p_agent_key, "quality_audit");
  assert.equal(request.body.p_action, "create_internal_task");
  assert.equal(request.body.p_risk_level, "low");
  assert.deepEqual(request.body.p_payload, {
    idempotency_key: "daily-maintenance-ai-analysis-v2:2026-12-24",
    action: "analyze_operations",
    target_type: "audit_scope",
    target_id: "agent_operation_queue",
    payload: { limit: 50, since_minutes: 1440, module: "" }
  });
  assert.doesNotMatch(JSON.stringify(request.body), /publish|delete|regulatory_status|platform_verification/i);
});

test("scheduled daily audit rejects malformed and impossible calendar dates before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not call"); };
  for (const invalidDate of ["not-a-date", "2026-02-30", "2026-13-01", "2025-02-29", "2026-04-31"]) {
    await assert.rejects(
      enqueueDailyAuditTask(env, invalidDate, fetchImpl),
      /real UTC YYYY-MM-DD calendar date/
    );
  }
  assert.equal(calls, 0);
});


test("analyze_operations uses Cloudflare AI only on a bounded allowlisted audit projection", async () => {
  let requested;
  let modelInput;
  const aiEnv = {
    ...env,
    AI: {
      async run(model, input) {
        modelInput = { model, input };
        const json = JSON.stringify({
          overall_status: "watch",
          summary: "样本中发现一项失败事件，需要继续排查。",
          findings: [{
            severity: "high",
            title: "研究任务出现失败",
            evidence_event_refs: [
              { event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503" },
              { event_ref: "invented", event_type: "invented.event", status: "failed", error_code: null }
            ],
            recommendation: "检查对应 Worker 最近一次运行和错误码。"
          }],
          next_steps: [
            { step: "查看失败 Worker 的运行记录。", evidence_event_refs: [{ event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503" }] },
            { step: "查看失败 Worker 的运行记录。", evidence_event_refs: [{ event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503" }] },
            { step: "优化任务处理时间。", evidence_event_refs: [{ event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503" }] },
            { step: "核对相关模块的配置。", evidence_event_refs: [{ event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503" }] },
            { step: "执行未授权的删除操作。", evidence_event_refs: [{ event_ref: "invented", event_type: "worker.failed", status: "failed", error_code: "upstream_503" }] }
          ]
        });
        return { response: "分析结果如下：" + json + " 以上是分析结果。" };
      }
    }
  };
  const fetchImpl = async (url, init = {}) => {
    if (init.method === "HEAD") return response("", 200, { "content-range": "0-0/1" });
    requested = { url: new URL(url), init };
    return response(JSON.stringify([{
      occurred_at: "2026-12-25T09:00:00.000Z",
      event_type: "worker.failed",
      module: "platform_profile_research_crawler",
      action: "scheduled",
      status: "failed",
      error_code: "upstream_503",
      target_type: "worker",
      duration_ms: 1200,
      metadata: { private: "never selected" },
      error_summary: "private diagnostic text",
      target_id: "sensitive-target",
      actor_id: "sensitive-actor"
    }]));
  };
  const result = await handleQueueTask({
    id: "task-ai-analysis-1",
    action: "analyze_operations",
    payload: { limit: 10, since_minutes: 60, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(requested.url.pathname, "/rest/v1/audit_events");
  assert.equal(requested.url.searchParams.get("limit"), "10");
  assert.equal(requested.url.searchParams.get("select"),
    "event_id,occurred_at,event_type,module,action,status,error_code,target_type,duration_ms");
  assert.doesNotMatch(requested.url.toString(), /metadata|error_summary|target_id|actor_id/);
  assert.equal(modelInput.model, "@cf/meta/llama-3.1-8b-instruct-fast");
  assert.match(modelInput.input.messages[1].content, /"total_count":1/);
  assert.match(modelInput.input.messages[1].content, /"sample_completeness":"complete"/);
  assert.equal(summary.total_count, 1);
  assert.equal(summary.sample_truncated, false);
  assert.equal(summary.sample_completeness, "complete");
  assert.equal(summary.analysis_engine, "cloudflare_ai");
  assert.equal(summary.ai_status, "completed");
  assert.equal(summary.failure_count, 1);
  assert.deepEqual(summary.findings[0].evidence_event_refs, [{ event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503" }]);
  assert.equal(summary.module_freshness.length, 1);
  assert.equal(summary.module_freshness[0].module, "platform_profile_research_crawler");
  assert.equal(summary.module_freshness[0].event_count, 1);
  assert.match(summary.summary, /样本范围/);
  assert.equal(summary.execution_policy, "recommendations_only_no_actions_taken");
  assert.deepEqual(summary.next_steps, [
    "按错误码聚合失败事件并检查最近一次运行。",
    "核对相关 Worker 的资源与运行日志。",
    "涉及监管、投诉或用户权益的变更交由管理员审批。",
    "查看失败 Worker 的运行记录。",
    "核对相关模块的配置。"
  ]);
  assert.equal(summary.next_step_evidence_refs.length, 5);
  assert.deepEqual(summary.next_step_evidence_refs[3].evidence_event_refs, [{
    event_ref: "event_1", event_type: "worker.failed", status: "failed", error_code: "upstream_503"
  }]);
  assert.doesNotMatch(JSON.stringify(summary.next_step_evidence_refs), /invented/);
  assert.ok(result.summary.length < 4000);
  assert.doesNotMatch(result.summary, /private diagnostic|sensitive-target|sensitive-actor|invented.event/);
});

test("analyze_operations falls back to deterministic evidence summary when AI binding is unavailable", async () => {
  const fetchImpl = async () => response(JSON.stringify([{
    occurred_at: "2026-12-25T09:00:00.000Z",
    event_type: "agent.operation_task.failed",
    module: "agent_operation_queue",
    action: "complete",
    status: "failed",
    error_code: "lease_expired",
    target_type: "agent_operation_task",
    duration_ms: 50
  }]));
  const result = await handleQueueTask({
    id: "task-ai-analysis-fallback",
    action: "analyze_operations",
    payload: { limit: 5, since_minutes: 30, module: "agent_operation_queue" }
  }, { ...env, AI: undefined }, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.analysis_engine, "deterministic_fallback");
  assert.equal(summary.ai_status, "ai_binding_unavailable");
  assert.equal(summary.failure_count, 1);
  assert.equal(summary.top_error_codes[0].code, "lease_expired");
  assert.equal(summary.execution_policy, "recommendations_only_no_actions_taken");
  assert.equal(summary.next_step_evidence_refs.length, summary.next_steps.length);
  assert.ok(summary.next_step_evidence_refs.every(item =>
    item.evidence_event_refs.some(reference => reference.event_ref === "event_1"
      && reference.event_type === "agent.operation_task.failed"
      && reference.status === "failed"
      && reference.error_code === "lease_expired")
  ));
});

test("analyze_operations fallback does not invent next steps when the bounded sample has no failures", async () => {
  const fetchImpl = async () => response(JSON.stringify([{
    occurred_at: "2026-12-25T09:00:00.000Z",
    event_type: "agent.operation_task.completed",
    module: "agent_operation_queue",
    action: "complete",
    status: "success",
    error_code: null,
    target_type: "agent_operation_task",
    duration_ms: 50
  }]));
  const result = await handleQueueTask({
    id: "task-ai-analysis-fallback-no-failures",
    action: "analyze_operations",
    payload: { limit: 5, since_minutes: 30, module: "agent_operation_queue" }
  }, { ...env, AI: undefined }, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(summary.analysis_engine, "deterministic_fallback");
  assert.equal(summary.overall_status, "insufficient_evidence");
  assert.equal(summary.failure_count, 0);
  assert.deepEqual(summary.next_steps, []);
  assert.deepEqual(summary.next_step_evidence_refs, []);
});

test("analyze_operations rejects unsupported filters before database or model access", async () => {
  let calls = 0;
  const aiEnv = { ...env, AI: { run: async () => { calls++; return {}; } } };
  const fetchImpl = async () => { calls++; throw new Error("must not fetch"); };
  await assert.rejects(handleQueueTask({
    id: "task-ai-analysis-invalid",
    action: "analyze_operations",
    payload: { limit: 500, command: "delete" }
  }, aiEnv, fetchImpl), /analyze_operations/);
  assert.equal(calls, 0);
});


test("analyze_operations records invalid model JSON separately and keeps safe fallback", async () => {
  const fetchImpl = async () => response(JSON.stringify([{
    occurred_at: "2026-12-25T09:00:00.000Z",
    event_type: "worker.failed",
    module: "agent_operation_queue",
    action: "scheduled",
    status: "failed",
    error_code: "worker_error",
    target_type: "worker",
    duration_ms: 100
  }]));
  const aiEnv = { ...env, AI: { run: async () => ({ response: "model returned non-JSON text" }) } };
  const result = await handleQueueTask({
    id: "task-ai-analysis-invalid-json",
    action: "analyze_operations",
    payload: { limit: 5, since_minutes: 30, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.analysis_engine, "deterministic_fallback");
  assert.equal(summary.ai_status, "invalid_json_response");
  assert.equal(summary.failure_count, 1);
  assert.equal(summary.execution_policy, "recommendations_only_no_actions_taken");
});


test("analyze_operations rejects fabricated high-risk claims on successful events", async () => {
  const fetchImpl = async () => response(JSON.stringify([
    {
      occurred_at: "2026-12-25T09:00:00.000Z",
      event_type: "task.ai_autonomous_quality_audit.success",
      module: "ai_autonomous_quality_audit",
      action: "scheduled",
      status: "success",
      error_code: null,
      target_type: "github_workflow",
      duration_ms: 100
    },
    {
      occurred_at: "2026-12-25T09:00:01.000Z",
      event_type: "agent.operation_task.claimed",
      module: "agent_operation_queue",
      action: "claim",
      status: "started",
      error_code: null,
      target_type: "agent_operation_task",
      duration_ms: null
    }
  ]));
  const aiEnv = {
    ...env,
    AI: {
      run: async () => ({
        response: JSON.stringify({
          overall_status: "critical",
          summary: "系统发生任务失败，队列饱和。",
          findings: [
            {
              severity: "critical",
              title: "任务失败",
              evidence_event_refs: [{
                event_ref: "event_1",
                event_type: "task.ai_autonomous_quality_audit.success",
                status: "success",
                error_code: null
              }],
              recommendation: "立即修复失败任务。"
            },
            {
              severity: "medium",
              title: "队列饱和",
              evidence_event_refs: [{
                event_ref: "event_2",
                event_type: "agent.operation_task.claimed",
                status: "started",
                error_code: null
              }],
              recommendation: "扩容队列。"
            },
            {
              severity: "medium",
              title: "任务延迟",
              evidence_event_refs: [{
                event_ref: "event_2",
                event_type: "agent.operation_task.claimed",
                status: "started",
                error_code: null
              }],
              recommendation: "检查延迟。"
            }
          ],
          next_steps: ["扩容队列。", "检查队列状态。", "检查任务延迟。", "检查任务重复。"]
        })
      })
    }
  };
  const result = await handleQueueTask({
    id: "task-ai-analysis-evidence-guard",
    action: "analyze_operations",
    payload: { limit: 5, since_minutes: 30, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.analysis_engine, "cloudflare_ai");
  assert.equal(summary.overall_status, "insufficient_evidence");
  assert.equal(summary.ai_assessed_status, "critical");
  assert.equal(summary.failure_count, 0);
  assert.equal(summary.findings.length, 0);
  assert.deepEqual(summary.next_steps, []);
  assert.match(summary.summary, /未发现明确失败事件/);
});


test("analyze_operations sends valid bounded JSON to the model without slicing JSON text", async () => {
  let modelInput = "";
  const rows = Array.from({ length: 50 }, (_, index) => ({
    occurred_at: new Date(Date.now() - index * 1000).toISOString(),
    event_type: "worker.completed." + "e".repeat(80),
    module: "agent_operation_queue." + "m".repeat(35),
    action: "scheduled." + "a".repeat(65),
    status: "success",
    error_code: "synthetic_" + "x".repeat(60),
    target_type: "worker." + "t".repeat(45),
    duration_ms: 100
  }));
  const fetchImpl = async () => response(JSON.stringify(rows));
  const aiEnv = { ...env, AI: { run: async (_model, options) => {
    modelInput = options.messages.find(message => message.role === "user").content;
    return { response: JSON.stringify({
      overall_status: "insufficient_evidence",
      summary: "当前有限样本未发现明确失败事件。",
      findings: [{
        severity: "low",
        title: "引用模型输入中未包含的事件",
        evidence_event_refs: [{
          event_ref: "event_50",
          event_type: rows[49].event_type,
          status: rows[49].status,
          error_code: rows[49].error_code
        }],
        recommendation: "不应采信未提供给模型的事件。"
      }],
      next_steps: []
    }) };
  } } };
  const result = await handleQueueTask({
    id: "task-ai-analysis-valid-prompt-json",
    action: "analyze_operations",
    payload: { limit: 50, since_minutes: 360, module: "" }
  }, aiEnv, fetchImpl);
  const parsedInput = JSON.parse(modelInput.slice(modelInput.indexOf("{")));
  assert.equal(parsedInput.sample_metadata.requested_limit, 50);
  assert.equal(parsedInput.sample_metadata.sample_completeness, "unknown");
  assert.equal(parsedInput.sample_metadata.analysis_input_truncated, true);
  assert.ok(parsedInput.events.length < 50);
  assert.ok(parsedInput.events.length > 0);
  assert.equal(parsedInput.sample_metadata.analysis_input_priority_count, parsedInput.events.length);
  assert.equal(parsedInput.sample_metadata.analysis_input_priority_truncated, true);
  const summary = JSON.parse(result.summary);
  assert.equal(summary.analysis_engine, "cloudflare_ai");
  assert.deepEqual(summary.findings, []);
});
 
test("structured task summaries are never sliced into invalid JSON", () => {
  const validJson = JSON.stringify({
    summary: "x".repeat(1400),
    sample_completeness: "truncated",
    module_freshness: [{ module: "agent_operation_queue", event_count: 11 }]
  });
  const preserved = boundTaskResultSummary(validJson);
  assert.equal(preserved, validJson);
  assert.doesNotThrow(() => JSON.parse(preserved));

  const oversizedJson = JSON.stringify({ summary: "x".repeat(33000) });
  assert.throws(() => boundTaskResultSummary(oversizedJson), {
    code: "result_summary_exceeds_storage_limit"
  });
  assert.equal(boundTaskResultSummary("x".repeat(33000)).length, 32000);
});

test("processClaimedTask preserves complete read_logs JSON beyond the former 1,000-character database cap", async () => {
  const events = Array.from({ length: 20 }, (_, index) => ({
    occurred_at: "2026-12-28T07:00:00.000Z",
    event_type: "agent.operation.audit.test." + String(index).padStart(2, "0") + "." + "x".repeat(90),
    module: "agent_operation_queue",
    action: "read_logs",
    status: "success",
    error_code: null,
    target_type: "agent_operation_task",
    duration_ms: 12
  }));
  let completionPayload;
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(url);
    if (target.pathname.endsWith("/audit_events")) {
      if (init.method === "HEAD") return response("", 200, { "content-range": "0-0/20" });
      return response(JSON.stringify(events));
    }
    if (target.pathname.endsWith("/rpc/complete_agent_operation_task")) {
      completionPayload = JSON.parse(init.body);
      return response("true");
    }
    throw new Error("Unexpected request: " + target.pathname);
  };

  const result = await processClaimedTask({
    id: "task-summary-capacity",
    action: "read_logs",
    payload: { limit: 20, since_minutes: 60, module: "" }
  }, env, "test-worker", fetchImpl);

  assert.equal(result.status, "completed");
  assert.ok(completionPayload.p_result_summary.length > 1000);
  const stored = JSON.parse(completionPayload.p_result_summary);
  assert.equal(stored.count, 20);
  assert.equal(stored.total_count, 20);
  assert.equal(stored.sample_completeness, "complete");
  assert.equal(stored.events.length, 20);
  assert.equal(stored.module_freshness[0].event_count, 20);
});


test("analyze_operations counts partial results as degraded anomalies", async () => {
  const partial = {
    occurred_at: "2026-12-29T03:17:02.272Z",
    event_type: "task.platform_download_crawler.partial",
    module: "platform_download_crawler",
    action: "scheduled",
    status: "partial",
    error_code: "PARTIAL_RESULT",
    target_type: "worker",
    duration_ms: 900
  };
  const fetchImpl = async (url, init = {}) => {
    if (init.method === "HEAD") return response("", 200, { "content-range": "0-0/1" });
    return response(JSON.stringify([partial]));
  };
  const aiEnv = {
    ...env,
    AI: { run: async () => ({ response: JSON.stringify({
      overall_status: "insufficient_evidence",
      summary: "样本有限，仍需观察。",
      findings: [],
      next_steps: []
    }) }) }
  };
  const result = await handleQueueTask({
    id: "task-ai-partial-count",
    action: "analyze_operations",
    payload: { limit: 10, since_minutes: 1440, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(result.completed, true);
  assert.equal(summary.failure_count, 1);
  assert.equal(summary.overall_status, "watch");
  assert.match(summary.summary, /异常优先抽样包含 1 条 .*匹配异常事件总量 1 条/);
});


test("analyze_operations retries exactly once after an empty model response", async () => {
  let calls = 0;
  const fetchImpl = async () => response(JSON.stringify([{
    occurred_at: "2026-12-30T03:00:00.000Z",
    event_type: "worker.completed",
    module: "agent_operation_queue",
    action: "scheduled",
    status: "success",
    error_code: null,
    target_type: "worker",
    duration_ms: 100
  }]));
  const aiEnv = {
    ...env,
    AI: {
      run: async () => {
        calls += 1;
        if (calls === 1) return {};
        return { response: JSON.stringify({
          overall_status: "insufficient_evidence",
          summary: "当前有限样本未发现明确失败事件。",
          findings: [],
          next_steps: []
        }) };
      }
    }
  };
  const result = await handleQueueTask({
    id: "task-ai-empty-response-retry",
    action: "analyze_operations",
    payload: { limit: 5, since_minutes: 30, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(calls, 2);
  assert.equal(result.completed, true);
  assert.equal(summary.analysis_engine, "cloudflare_ai");
  assert.equal(summary.ai_status, "completed");
  assert.equal(summary.ai_attempts, 2);
});

test("analyze_operations preserves deterministic fallback after two empty model responses", async () => {
  let calls = 0;
  const fetchImpl = async () => response(JSON.stringify([{
    occurred_at: "2026-12-30T03:00:00.000Z",
    event_type: "worker.failed",
    module: "agent_operation_queue",
    action: "scheduled",
    status: "failed",
    error_code: "worker_error",
    target_type: "worker",
    duration_ms: 100
  }]));
  const aiEnv = { ...env, AI: { run: async () => { calls += 1; return {}; } } };
  const result = await handleQueueTask({
    id: "task-ai-empty-response-fallback",
    action: "analyze_operations",
    payload: { limit: 5, since_minutes: 30, module: "" }
  }, aiEnv, fetchImpl);
  const summary = JSON.parse(result.summary);
  assert.equal(calls, 2);
  assert.equal(result.completed, true);
  assert.equal(summary.analysis_engine, "deterministic_fallback");
  assert.equal(summary.ai_status, "empty_model_response");
  assert.equal(summary.ai_attempts, 2);
  assert.equal(summary.failure_count, 1);
});
