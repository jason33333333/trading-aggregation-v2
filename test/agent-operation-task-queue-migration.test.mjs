import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261221030000_agent_operation_task_queue.sql", import.meta.url),
  "utf8"
);
const handlerRegistryMigration = await readFile(
  new URL("../supabase/migrations/20261221060000_agent_operation_action_handler_registry.sql", import.meta.url),
  "utf8"
);

test("agent task queue stores durable idempotency, lease, approval and bounded retry state", () => {
  for (const token of [
    "idempotency_key text NOT NULL UNIQUE",
    "FOR UPDATE SKIP LOCKED",
    "lease_owner",
    "lease_until",
    "attempt_count",
    "max_attempts",
    "awaiting_approval",
    "approved_by uuid REFERENCES auth.users(id)",
    "completed_at timestamptz"
  ]) assert.ok(migration.includes(token), "missing queue invariant: " + token);
});

test("agent task payload is not readable by anon/authenticated or staff summaries", () => {
  assert.match(migration, /REVOKE ALL ON TABLE public\.agent_operation_tasks FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(migration, /GRANT SELECT ON TABLE public\.agent_operation_tasks TO service_role/);
  assert.doesNotMatch(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.agent_operation_tasks TO service_role/);
  const view = migration.match(/CREATE OR REPLACE VIEW public\.agent_operation_task_summaries[\s\S]*?WHERE public\.is_staff\(\);/)?.[0] || "";
  assert.ok(view, "staff-only summary view must exist");
  assert.doesNotMatch(view, /\b(payload|result_summary)\b/i, "raw payload and free-form result summary must not appear in staff summary view");
});

test("enqueue policy is default-deny and high-impact actions require human approval", () => {
  assert.match(migration, /Unknown agent action is denied by default/);
  assert.match(migration, /human_approval_required_for_high_impact_action/);
  assert.match(migration, /v_confidence >= 0\.995/);
  assert.match(migration, /known_blocked_domain/);
  assert.match(migration, /duplicate_post_burst/);
  assert.match(migration, /exact_duplicate_spam_payload/);
  assert.match(migration, /v_context->>'idempotent' = 'true'/);
  assert.match(migration, /v_context->>'retryable' = 'true'/);
  assert.match(migration, /v_cooldown_elapsed boolean := false/);
  assert.match(migration, /v_attempts integer := 2/);
  assert.match(migration, /nullif\(v_context->>'attemptCount',''\) IS NULL THEN[\s\S]*?v_attempts := 2/);
  assert.match(migration, /nullif\(v_context->>'lastAttemptAt',''\) IS NOT NULL THEN/);
  assert.match(migration, /greatest\(60000,least\(86400000,v_cooldown_ms\)\)/);
});

test("worker RPCs are service-role only and completion requires the active lease owner", () => {
  for (const fn of [
    "private.enqueue_agent_operation_task",
    "private.claim_agent_operation_tasks",
    "private.complete_agent_operation_task",
    "private.fail_agent_operation_task"
  ]) assert.ok(migration.includes("auth.role() IS DISTINCT FROM 'service_role'"), "service-role check missing for " + fn);
  assert.match(migration, /lease_owner=btrim\(coalesce\(p_worker_id,''\)\)/);
  assert.match(migration, /lease_until > now\(\)/);
  assert.match(migration, /lease_expired_retry_exhausted/);
  assert.match(migration, /next_attempt_at=now\(\) \+ interval '60 seconds'/);
  assert.match(migration, /status = 'cancelled' AND \([\s\S]*approved_at IS NULL AND approved_by IS NULL[\s\S]*approved_at IS NOT NULL AND approved_by IS NOT NULL/);
});

test("audit events record task lifecycle metadata without serializing task payload", () => {
  for (const event of [
    "agent.operation_task.enqueued",
    "agent.operation_task.claimed",
    "agent.operation_task.completed",
    "agent.operation_task.failure",
    "agent.operation_task.approved",
    "agent.operation_task.cancelled"
  ]) assert.ok(migration.includes(event), "missing lifecycle audit event: " + event);
  assert.doesNotMatch(migration, /jsonb_build_object\([^;]*payload/i);
});

 
test("approval-required tasks cannot enter pending or approved state without a recorded admin approval", () => {
  assert.ok(migration.includes("status = 'pending' AND requires_approval = false"));
  assert.ok(migration.includes("status = 'awaiting_approval' AND requires_approval = true"));
  assert.ok(migration.includes("status = 'approved' AND requires_approval = true"));
  assert.ok(migration.includes("approved_at IS NOT NULL AND approved_by IS NOT NULL"));
  assert.ok(migration.includes("approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT"));
});

test("approval-gated tasks cannot be automatically retried", () => {
  assert.ok(migration.includes("IF v_requires_approval THEN"));
  assert.ok(migration.includes("v_retryable := false;"));
  assert.ok(migration.includes("v_max_attempts := 1;"));
  assert.ok(migration.includes("current_setting('app.environment', true)"));
});

test("unimplemented actions remain queued until an explicit server-side handler is enabled", () => {
  assert.match(handlerRegistryMigration, /CREATE TABLE IF NOT EXISTS private\\.agent_operation_action_handlers/);
  assert.match(handlerRegistryMigration, /REVOKE ALL ON TABLE private\\.agent_operation_action_handlers FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(handlerRegistryMigration, /WHERE handler\\.action = public\\.agent_operation_tasks\\.action/);
  assert.match(handlerRegistryMigration, /handler\\.enabled = true/);
  assert.match(handlerRegistryMigration, /handler\\.requires_approval = false OR public\\.agent_operation_tasks\\.requires_approval = true/);
  assert.match(handlerRegistryMigration, /'read_health', '1', true, false/);
  assert.match(handlerRegistryMigration, /'read_queue', '1', true, false/);
  assert.doesNotMatch(handlerRegistryMigration, /'publish_content'.*true/);
});
