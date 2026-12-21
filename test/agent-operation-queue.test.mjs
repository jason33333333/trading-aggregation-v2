import test from "node:test";
import assert from "node:assert/strict";
import {
  handleQueueTask,
  processClaimedTask,
  runQueueCycle
} from "../workers/agent-operation-queue/index.mjs";

const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-only-secret",
  AGENT_QUEUE_WORKER_ID: "test-worker"
};

function response(body = "", status = 200, headers = {}) {
  return new Response(body, { status, headers });
}

test("health action returns a bounded summary and does not make network requests", async () => {
  const result = await handleQueueTask({ id: "task-1", action: "read_health" }, env, async () => {
    throw new Error("unexpected network request");
  });
  assert.equal(result.completed, true);
  assert.match(result.summary, /agent-operation-queue/);
  assert.doesNotMatch(result.summary, /test-only-secret/);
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

test("read_logs returns only an allowlisted, bounded audit projection", async () => {
  let requested;
  const fetchImpl = async (url, init) => {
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
  assert.equal(requested.url.searchParams.get("limit"), "7");
  assert.equal(requested.url.searchParams.get("module"), "eq.agent_operation_queue");
  assert.equal(requested.url.searchParams.get("order"), "occurred_at.desc");
  assert.equal(requested.url.searchParams.get("select"),
    "occurred_at,event_type,module,action,status,error_code,target_type,duration_ms");
  assert.doesNotMatch(requested.url.toString(), /metadata|error_summary|target_id|actor_id/);
  assert.doesNotMatch(result.summary, /must not be returned|private error text|sensitive-target|sensitive-actor/);
  assert.match(result.summary, /agent\.operation\.success/);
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
    calls.push({ url: String(url), body: init.body && JSON.parse(init.body) });
    return response("true");
  };
  const result = await processClaimedTask({ id: "task-4", action: "read_health" }, env, "test-worker", fetchImpl);
  assert.equal(result.status, "completed");
  assert.match(calls[0].url, /complete_agent_operation_task$/);
  assert.equal(calls[0].body.p_task_id, "task-4");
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


test("read_public_source returns only active verified source metadata", async () => {
  let requested;
  const fetchImpl = async (url, init) => {
    requested = { url: new URL(url), init };
    return response(JSON.stringify([{
      source_key: "FCA_NEWS", name: "FCA News", name_en: "Financial Conduct Authority — News",
      source_type: "regulator", country_code: "GB", website_url: "https://www.fca.org.uk/news",
      feed_url: "https://www.fca.org.uk/news/rss.xml", verification_status: "verified", status: "active",
      last_checked_at: "2026-12-21T07:00:00Z", last_success_at: "2026-12-21T07:00:00Z",
      verification_evidence_url: "https://www.fca.org.uk/what-we-publish",
      allowed_hosts: ["fca.org.uk"], access_notes: "internal", last_validation_error: "private"
    }]));
  };
  const result = await handleQueueTask({
    id: "task-public-source-1", action: "read_public_source",
    payload: { limit: 5, source_type: "regulator", country_code: "GB" }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.equal(requested.url.pathname, "/rest/v1/information_sources");
  assert.equal(requested.url.searchParams.get("status"), "eq.active");
  assert.equal(requested.url.searchParams.get("verification_status"), "eq.verified");
  assert.equal(requested.url.searchParams.get("source_type"), "eq.regulator");
  assert.equal(requested.url.searchParams.get("country_code"), "eq.GB");
  assert.doesNotMatch(requested.url.searchParams.get("select"), /allowed_hosts|access_notes|last_validation_error/);
  assert.match(result.summary, /FCA_NEWS/);
  assert.doesNotMatch(result.summary, /internal|private|allowed_hosts/);
});

test("read_public_source rejects unsafe filters and extra fields before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not fetch"); };
  for (const payload of [
    { limit: 1000 }, { source_key: "FCA_NEWS,select=*" },
    { source_type: "regulator&select=*" }, { country_code: "GB,US" }, { url: "https://attacker.invalid" }
  ]) {
    await assert.rejects(
      handleQueueTask({ id: "task-public-source-2", action: "read_public_source", payload }, env, fetchImpl),
      /read_public_source/
    );
  }
  assert.equal(calls, 0);
});


test("read_public_source handles an empty verified-source result without inventing records", async () => {
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("limit"), "1");
    return response("[]");
  };
  const result = await handleQueueTask({
    id: "task-public-source-empty", action: "read_public_source", payload: { limit: 1 }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(result.summary, /"count":0/);
  assert.match(result.summary, /"sources":\[\]/);
});


test("flag_for_human_review records a bounded flag through the audited RPC", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ flag_id: "flag-001", status: "pending", deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "task-flag-001", action: "flag_for_human_review", agent_key: "forum_agent",
    target_type: "post", target_id: "post-123",
    payload: {
      idempotency_key: "forum:post:post-123:review1",
      reason_code: "evidence_check", reason: "Evidence link requires manual verification.",
      evidence_urls: ["https://www.fca.org.uk/register"]
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(request.url, /rpc\/create_agent_moderation_flag$/);
  assert.equal(request.body.p_agent_key, "forum_agent");
  assert.equal(request.body.p_target_type, "post");
  assert.equal(request.body.p_target_id, "post-123");
  assert.equal(request.body.p_reason_code, "evidence_check");
  assert.deepEqual(request.body.p_evidence_urls, ["https://www.fca.org.uk/register"]);
  assert.match(result.summary, /flag-001/);
  assert.doesNotMatch(result.summary, /Evidence link|fca.org.uk/);
});

test("flag_for_human_review rejects invalid targets, reasons and non-HTTPS evidence before RPC", async () => {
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
      id: "task-flag-invalid", action: "flag_for_human_review", agent_key: "forum_agent",
      target_type: item.target_type, target_id: item.target_id, payload: item.payload
    }, env, fetchImpl), /flag_for_human_review/);
  }
  assert.equal(calls, 0);
});

test("create_internal_task permits the bounded read_public_source child handler", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ task_id: "child-source-1", status: "pending", deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "parent-source-task", action: "create_internal_task", agent_key: "research_agent",
    payload: {
      idempotency_key: "research:publicsource:001",
      action: "read_public_source",
      payload: { limit: 10, source_type: "regulator", country_code: "GB" }
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.equal(request.body.p_action, "read_public_source");
  assert.deepEqual(request.body.p_payload, { limit: 10, source_type: "regulator", country_code: "GB" });
});

test("draft_user_reply stores a bounded forum reply draft for human review", async () => {
  let request;
  const fetchImpl = async (url, init) => {
    request = { url: String(url), body: JSON.parse(init.body) };
    return response(JSON.stringify({ draft_id: "draft-001", status: "pending_review", deduplicated: false }));
  };
  const result = await handleQueueTask({
    id: "task-draft-001", action: "draft_user_reply", agent_key: "forum_agent",
    target_type: "forum_post", target_id: "123e4567-e89b-42d3-a456-426614174000",
    payload: {
      idempotency_key: "forum:reply:post-001",
      recipient_user_id: "123e4567-e89b-42d3-a456-426614174001",
      language: "zh", subject: "关于您提交的问题",
      body: "感谢您提交问题。我们已记录相关信息，工作人员会进一步核实并回复。",
      context_summary: "用户询问平台牌照信息。",
      source_urls: ["https://www.fca.org.uk/register"]
    }
  }, env, fetchImpl);
  assert.equal(result.completed, true);
  assert.match(request.url, /rpc\/create_agent_reply_draft$/);
  assert.equal(request.body.p_target_type, "forum_post");
  assert.equal(request.body.p_language, "zh");
  assert.equal(request.body.p_recipient_user_id, "123e4567-e89b-42d3-a456-426614174001");
  assert.match(result.summary, /draft-001/);
  assert.doesNotMatch(result.summary, /感谢您|fca.org.uk/);
});

test("draft_user_reply rejects unsupported targets, recipients and unsafe source URLs before RPC", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not call RPC"); };
  const base = {
    idempotency_key: "forum:reply:post-001",
    recipient_user_id: "123e4567-e89b-42d3-a456-426614174001",
    language: "en", subject: "A response to your post",
    body: "Thank you for the report. Our team will review the information and follow up.",
    source_urls: ["https://example.com/source"]
  };
  const invalid = [
    { target_type: "support_ticket", target_id: "123e4567-e89b-42d3-a456-426614174000", payload: base },
    { target_type: "forum_post", target_id: "not-a-uuid", payload: base },
    { target_type: "forum_post", target_id: "123e4567-e89b-42d3-a456-426614174000", payload: { ...base, recipient_user_id: "bad" } },
    { target_type: "forum_post", target_id: "123e4567-e89b-42d3-a456-426614174000", payload: { ...base, source_urls: ["http://example.com"] } },
    { target_type: "forum_post", target_id: "123e4567-e89b-42d3-a456-426614174000", payload: { ...base, extra: "not allowed" } }
  ];
  for (const item of invalid) {
    await assert.rejects(handleQueueTask({
      id: "task-draft-invalid", action: "draft_user_reply", agent_key: "forum_agent",
      target_type: item.target_type, target_id: item.target_id, payload: item.payload
    }, env, fetchImpl), /draft_user_reply/);
  }
  assert.equal(calls, 0);
});

test("verify_regulatory_source scans only the explicitly selected source and never claims licence verification", async () => {
  let scanned;
  const scanner = async (envArg, sourceKey) => {
    scanned = { env: envArg, sourceKey };
    return {
      source_key: sourceKey, scan_status: "success",
      candidates_received: 12, candidates_added: 3,
      public_unverified_profiles_added: 1,
      existing_platform_verification_changed: false,
      licence_verification_claimed: false
    };
  };
  const result = await handleQueueTask({
    id: "task-reg-source-1", action: "verify_regulatory_source",
    target_type: "regulatory_source", target_id: "GB_FCA_REGISTER", payload: {}
  }, env, async () => { throw new Error("no direct network fetch expected"); }, scanner);
  assert.equal(scanned.env, env);
  assert.equal(scanned.sourceKey, "GB_FCA_REGISTER");
  assert.equal(result.completed, true);
  assert.match(result.summary, /"scan_status":"success"/);
  assert.match(result.summary, /"existing_platform_verification_changed":false/);
  assert.match(result.summary, /"licence_verification_claimed":false/);
  assert.doesNotMatch(result.summary, /legal entity|candidate_name|registration_number/);
});

test("verify_regulatory_source rejects arbitrary URLs, payloads and invalid source keys before scanning", async () => {
  let calls = 0;
  const scanner = async () => { calls++; throw new Error("must not scan"); };
  for (const task of [
    { target_type: "regulatory_source", target_id: "GB_FCA_REGISTER", payload: { url: "https://attacker.invalid" } },
    { target_type: "platform", target_id: "GB_FCA_REGISTER", payload: {} },
    { target_type: "regulatory_source", target_id: "fca;select=*", payload: {} },
    { target_type: "regulatory_source", target_id: "GB_FCA_REGISTER;DROP", payload: {} }
  ]) {
    await assert.rejects(handleQueueTask({
      id: "task-reg-source-invalid", action: "verify_regulatory_source", ...task
    }, env, async () => { throw new Error("no direct network fetch expected"); }, scanner), /verify_regulatory_source/);
  }
  assert.equal(calls, 0);
});

test("retry_idempotent_job retries only an explicitly failed regulatory source after cooldown", async () => {
  let call;
  const scanner = async (envArg, sourceKey, progress, options) => {
    call = { env: envArg, sourceKey, options };
    return {
      source_key: sourceKey, scan_status: "success", candidates_added: 2,
      public_unverified_profiles_added: 0, existing_platform_verification_changed: false
    };
  };
  const lastAttemptAt = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const result = await handleQueueTask({
    id: "task-retry-reg-1", action: "retry_idempotent_job",
    target_type: "regulatory_source", target_id: "FR_REGAFI_REGISTER",
    payload: { context: {
      idempotent: true, retryable: true, attemptCount: 0,
      lastAttemptAt, cooldownMs: 15 * 60 * 1000
    } }
  }, env, async () => { throw new Error("scanner injection should be used"); }, scanner);
  assert.equal(call.env, env);
  assert.equal(call.sourceKey, "FR_REGAFI_REGISTER");
  assert.deepEqual(call.options, { requireFailed: true });
  assert.equal(result.completed, true);
  assert.match(result.summary, /"retry_status":"success"/);
  assert.match(result.summary, /"licence_verification_claimed":false/);
});

test("retry_idempotent_job rejects unbounded or non-idempotent retry requests before scanning", async () => {
  let calls = 0;
  const scanner = async () => { calls++; throw new Error("must not scan"); };
  const base = {
    idempotent: true, retryable: true, attemptCount: 0,
    lastAttemptAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    cooldownMs: 15 * 60 * 1000
  };
  const invalid = [
    { context: { ...base, idempotent: false } },
    { context: { ...base, retryable: false } },
    { context: { ...base, attemptCount: 2 } },
    { context: { ...base, cooldownMs: 1000 } },
    { context: { ...base, extra: true } },
    { context: { ...base, lastAttemptAt: "not-a-date" } },
    { context: { ...base }, extra: true }
  ];
  for (const payload of invalid) {
    await assert.rejects(handleQueueTask({
      id: "task-retry-invalid", action: "retry_idempotent_job",
      target_type: "regulatory_source", target_id: "FR_REGAFI_REGISTER", payload
    }, env, async () => { throw new Error("must not fetch"); }, scanner), /retry_idempotent_job/);
  }
  await assert.rejects(handleQueueTask({
    id: "task-retry-cooldown", action: "retry_idempotent_job",
    target_type: "regulatory_source", target_id: "FR_REGAFI_REGISTER",
    payload: { context: { ...base, lastAttemptAt: new Date().toISOString() } }
  }, env, async () => { throw new Error("must not fetch"); }, scanner), /retry_idempotent_job/);
  assert.equal(calls, 0);
});
