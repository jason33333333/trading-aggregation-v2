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
