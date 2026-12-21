import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAgentOperation, buildAgentAuditEnvelope } from "../lib/agents/operations-policy.mjs";

test("read-only and internal planning actions are allowed and audited", () => {
  for (const action of ["read_health", "read_logs", "read_public_source", "read_queue", "create_internal_task", "draft_user_reply", "flag_for_human_review", "verify_regulatory_source"]) {
    const result = evaluateAgentOperation({ action, agent: "operations_agent", targetType: "system" });
    assert.equal(result.outcome, "allow", action);
    assert.equal(result.requiresAudit, true, action);
  }
});

test("unknown actions default to deny", () => {
  assert.equal(evaluateAgentOperation({ action: "run_shell_command" }).outcome, "deny");
  assert.equal(evaluateAgentOperation({ action: "delete_everything" }).outcome, "deny");
  assert.equal(evaluateAgentOperation({}).outcome, "deny");
});

test("high-impact user, content, regulatory, deployment and database actions require approval", () => {
  for (const action of [
    "send_user_reply", "restrict_user_account", "publish_content", "publish_exposure",
    "change_regulatory_status", "publish_regulatory_result", "change_platform_verification",
    "delete_data", "change_permissions", "merge_code", "deploy_production",
    "run_database_migration", "restore_database", "restart_production_service"
  ]) {
    assert.equal(evaluateAgentOperation({ action }).outcome, "require_approval", action);
  }
});

test("spam can only be reversibly quarantined with a deterministic signal and a very high threshold", () => {
  const allowed = evaluateAgentOperation({
    action: "quarantine_obvious_spam",
    targetType: "forum_post",
    targetId: "post-1",
    context: { confidence: 0.999, signals: ["duplicate_post_burst"], reversible: true }
  });
  assert.equal(allowed.outcome, "allow");
  assert.equal(allowed.requiresAppealPath, true);

  for (const context of [
    { confidence: 0.99, signals: ["duplicate_post_burst"], reversible: true },
    { confidence: 0.999, signals: ["sentiment_is_negative"], reversible: true },
    { confidence: 0.999, signals: ["known_blocked_domain"], reversible: false },
    { confidence: 1, signals: ["known_blocked_domain"], reversible: true, permanentDelete: true }
  ]) {
    assert.equal(evaluateAgentOperation({ action: "quarantine_obvious_spam", context }).outcome, "require_approval");
  }
});

test("automatic retries are bounded, idempotent, retryable and respect cooldown", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  const safe = evaluateAgentOperation({
    action: "retry_idempotent_job",
    context: { idempotent: true, retryable: true, attemptCount: 1, lastAttemptAt: "2026-12-21T11:00:00Z", cooldownMs: 60000 }
  }, now);
  assert.equal(safe.outcome, "allow");
  assert.equal(safe.maxAttempts, 2);

  const unsafe = [
    { idempotent: false, retryable: true, attemptCount: 0 },
    { idempotent: true, retryable: false, attemptCount: 0 },
    { idempotent: true, retryable: true, attemptCount: 2 },
    { idempotent: true, retryable: true, attemptCount: 0, lastAttemptAt: "2026-12-21T11:59:30Z", cooldownMs: 60000 }
  ];
  for (const context of unsafe) {
    assert.equal(evaluateAgentOperation({ action: "retry_idempotent_job", context }, now).outcome, "require_approval");
  }
});

test("audit envelope records policy metadata without copying user content", () => {
  const operation = {
    action: "publish_exposure",
    agent: "moderation_agent",
    targetType: "forum_post",
    targetId: "post-9",
    correlationId: "corr-1",
    userMessage: "private user content must never be copied"
  };
  const policy = evaluateAgentOperation(operation);
  const event = buildAgentAuditEnvelope(operation, policy, new Date("2026-12-21T12:00:00Z"));
  assert.equal(event.event_type, "agent.operation.require_approval");
  assert.equal(event.metadata.requires_approval, true);
  assert.equal(event.status, "partial");
  assert.ok(["started", "success", "failure", "partial"].includes(event.status));
  assert.equal(JSON.stringify(event).includes("private user content"), false);
});
