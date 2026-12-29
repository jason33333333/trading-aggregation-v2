import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { processClaimedTask } from "../workers/agent-operation-queue/index.mjs";

const migration = await readFile(
  new URL("../supabase/migrations/20261229120000_agent_operation_internal_task_retry.sql", import.meta.url),
  "utf8"
);

test("only low-risk idempotent internal tasks get one bounded retry", () => {
  assert.match(migration, /NEW\.action = 'create_internal_task'/);
  assert.match(migration, /NEW\.risk_level = 'low'/);
  assert.match(migration, /NEW\.requires_approval = false/);
  assert.match(migration, /NEW\.payload->>'action' IN \([\s\S]*'read_health'[\s\S]*'read_queue'[\s\S]*'read_logs'[\s\S]*'analyze_operations'[\s\S]*'read_public_source'[\s\S]*'draft_user_reply'[\s\S]*\)/);
  assert.match(migration, /NEW\.payload->>'idempotency_key' ~ '\^\[A-Za-z0-9:_-\]\{8,180\}\$'/);
  assert.match(migration, /NEW\.retryable := true/);
  assert.match(migration, /NEW\.max_attempts := 2/);
  assert.match(migration, /BEFORE INSERT ON public\.agent_operation_tasks/);
  assert.match(migration, /REVOKE ALL ON FUNCTION private\.set_agent_operation_internal_task_retry_policy\(\) FROM PUBLIC, anon, authenticated, service_role/);
  assert.doesNotMatch(migration, /UPDATE public\.agent_operation_tasks/);
});

test("approval-gated and non-internal tasks are not made retryable by the policy", () => {
  assert.match(migration, /NEW\.risk_level = 'low'/);
  assert.match(migration, /NEW\.requires_approval = false/);
  assert.match(migration, /IF NEW\.action = 'create_internal_task'[\s\S]*?THEN[\s\S]*?NEW\.retryable := true/);
  assert.match(migration, /RETURN NEW/);
});

test("Worker records a bounded HTTP diagnostic and requests only its configured retry", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ target, body });
    if (target.endsWith("/rpc/enqueue_agent_operation_task")) {
      return new Response(JSON.stringify({ code: "42501", message: "handler is not enabled" }), { status: 400 });
    }
    if (target.endsWith("/rpc/fail_agent_operation_task")) {
      return new Response(JSON.stringify({ task_id: "parent-task", status: "pending", retry_scheduled: true }), { status: 200 });
    }
    throw new Error("Unexpected request");
  };

  const result = await processClaimedTask({
    id: "parent-task",
    action: "create_internal_task",
    agent_key: "quality_audit",
    retryable: true,
    attempt_count: 1,
    max_attempts: 2,
    payload: {
      idempotency_key: "audit:child:2026-12-29",
      action: "analyze_operations",
      payload: { limit: 50, since_minutes: 1440, module: "" }
    }
  }, {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-only-secret"
  }, "test-worker", fetchImpl);

  assert.equal(result.status, "failure_transition_requested");
  const failure = calls.find(call => call.target.endsWith("/rpc/fail_agent_operation_task"));
  assert.ok(failure);
  assert.equal(failure.body.p_error_code, "supabase_http_400");
  assert.equal(failure.body.p_retry_after_seconds, 60);
  assert.doesNotMatch(JSON.stringify(failure.body), /handler is not enabled|42501|test-only-secret/);
});
