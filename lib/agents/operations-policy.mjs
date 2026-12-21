const SAFE_READ_ACTIONS = new Set([
  "read_health",
  "read_logs",
  "read_public_source",
  "read_queue",
  "create_internal_task",
  "draft_user_reply",
  "flag_for_human_review",
  "verify_regulatory_source"
]);

const HIGH_RISK_ACTIONS = new Set([
  "send_user_reply",
  "restrict_user_account",
  "publish_content",
  "publish_exposure",
  "change_regulatory_status",
  "publish_regulatory_result",
  "change_platform_verification",
  "delete_data",
  "change_permissions",
  "merge_code",
  "deploy_production",
  "run_database_migration",
  "restore_database",
  "restart_production_service"
]);

const SAFE_SPAM_SIGNALS = new Set([
  "known_blocked_domain",
  "duplicate_post_burst",
  "exact_duplicate_spam_payload"
]);

function boundedString(value, max = 120) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function decision(outcome, reason, extra = {}) {
  return { outcome, reason, ...extra };
}

/**
 * Central default-deny policy for all autonomous website agents.
 * This function is intentionally deterministic and has no network or DB access.
 */
export function evaluateAgentOperation(operation = {}, now = Date.now()) {
  const action = boundedString(operation.action, 80).toLowerCase();
  const actor = boundedString(operation.agent, 80) || "unknown_agent";
  const targetType = boundedString(operation.targetType, 60) || "unknown";
  const targetId = boundedString(operation.targetId, 120);
  const context = operation.context && typeof operation.context === "object" && !Array.isArray(operation.context)
    ? operation.context
    : {};

  if (!/^[a-z][a-z0-9_]{1,79}$/.test(action)) {
    return decision("deny", "invalid_or_missing_action");
  }

  if (SAFE_READ_ACTIONS.has(action)) {
    return decision("allow", "preapproved_low_risk_action", {
      requiresAudit: true,
      actor,
      targetType,
      targetId
    });
  }

  if (action === "quarantine_obvious_spam") {
    const confidence = Number(context.confidence);
    const signals = Array.isArray(context.signals) ? context.signals : [];
    const hasDeterministicSignal = signals.some(signal => SAFE_SPAM_SIGNALS.has(signal));
    if (context.reversible === true && context.permanentDelete !== true
      && Number.isFinite(confidence) && confidence >= 0.995 && hasDeterministicSignal) {
      return decision("allow", "reversible_quarantine_with_deterministic_spam_evidence", {
        requiresAudit: true,
        requiresAppealPath: true,
        actor,
        targetType,
        targetId
      });
    }
    return decision("require_approval", "spam_evidence_or_reversibility_threshold_not_met", {
      requiresAudit: true,
      actor,
      targetType,
      targetId
    });
  }

  if (action === "retry_idempotent_job") {
    const attempts = Number(context.attemptCount);
    const lastAttemptAt = Date.parse(context.lastAttemptAt || "");
    const cooldownMs = Math.max(60_000, Math.min(24 * 60 * 60 * 1000, Number(context.cooldownMs) || 15 * 60 * 1000));
    const cooldownElapsed = !Number.isFinite(lastAttemptAt) || now - lastAttemptAt >= cooldownMs;
    if (context.idempotent === true && context.retryable === true
      && Number.isInteger(attempts) && attempts >= 0 && attempts < 2 && cooldownElapsed) {
      return decision("allow", "bounded_idempotent_retry", {
        requiresAudit: true,
        maxAttempts: 2,
        actor,
        targetType,
        targetId
      });
    }
    return decision("require_approval", "retry_is_not_proven_safe_or_retry_budget_exhausted", {
      requiresAudit: true,
      actor,
      targetType,
      targetId
    });
  }

  if (HIGH_RISK_ACTIONS.has(action)) {
    return decision("require_approval", "human_approval_required_for_high_impact_action", {
      requiresAudit: true,
      actor,
      targetType,
      targetId
    });
  }

  return decision("deny", "unknown_action_defaults_to_deny", {
    requiresAudit: true,
    actor,
    targetType,
    targetId
  });
}

/**
 * Build a small audit envelope. Never include message bodies, credentials,
 * evidence text, or other user-submitted content in this metadata.
 */
export function buildAgentAuditEnvelope(operation = {}, policy = {}, now = new Date()) {
  return {
    event_type: "agent.operation." + boundedString(policy.outcome, 24),
    actor_type: "agent",
    actor_id: null,
    module: boundedString(operation.agent, 80) || "unknown_agent",
    action: boundedString(operation.action, 80) || "unknown_action",
    target_type: boundedString(operation.targetType, 60) || "unknown",
    target_id: boundedString(operation.targetId, 120) || null,
    status: ({ allow: "started", require_approval: "partial", deny: "failure", success: "success", failure: "failure" })[boundedString(policy.outcome, 24)] || "failure",
    environment: "production",
    correlation_id: boundedString(operation.correlationId, 80) || null,
    metadata: {
      policy_reason: boundedString(policy.reason, 120),
      policy_version: "1",
      requires_approval: policy.outcome === "require_approval"
    },
    occurred_at: now.toISOString()
  };
}
