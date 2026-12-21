import { evaluateAgentOperation, buildAgentAuditEnvelope } from "./operations-policy.mjs";

/**
 * Execute an agent operation only after a durable policy decision is recorded.
 * The audit writer and approval queue are injected so this module can be used
 * by Workers, Next.js routes and scheduled jobs without hidden global access.
 */
export async function runGuardedAgentOperation({
  operation,
  handlers = {},
  writeAudit,
  enqueueApproval,
  now = Date.now()
} = {}) {
  if (typeof writeAudit !== "function") {
    return { outcome: "blocked", reason: "audit_writer_required" };
  }

  const policy = evaluateAgentOperation(operation, now);
  const auditEvent = buildAgentAuditEnvelope(operation, policy, new Date(now));

  try {
    await writeAudit({ ...auditEvent, event_type: "agent.operation.policy_decision" });
  } catch {
    return { outcome: "blocked", reason: "audit_write_failed", policy };
  }

  if (policy.outcome === "deny") {
    return { outcome: "denied", reason: policy.reason, policy };
  }

  if (policy.outcome === "require_approval") {
    if (typeof enqueueApproval !== "function") {
      return { outcome: "approval_required", reason: policy.reason, policy };
    }
    try {
      const approval = await enqueueApproval({
        operation: {
          action: operation?.action,
          agent: operation?.agent,
          targetType: operation?.targetType,
          targetId: operation?.targetId,
          correlationId: operation?.correlationId
        },
        reason: policy.reason
      });
      try {
        await writeAudit({
          ...buildAgentAuditEnvelope(operation, { outcome: "require_approval", reason: "approval_request_queued" }, new Date()),
          event_type: "agent.operation.approval_queued"
        });
        return { outcome: "approval_required", reason: policy.reason, approval, policy };
      } catch {
        return { outcome: "approval_queued_audit_warning", reason: "approval_created_but_confirmation_audit_failed", approval, policy };
      }
    } catch {
      return { outcome: "blocked", reason: "approval_queue_write_failed", policy };
    }
  }

  const handler = handlers[operation?.action];
  if (typeof handler !== "function") {
    return { outcome: "blocked", reason: "approved_action_handler_missing", policy };
  }

  try {
    const result = await handler(operation);
    try {
      await writeAudit({
        ...buildAgentAuditEnvelope(operation, { outcome: "success", reason: "handler_completed" }, new Date()),
        event_type: "agent.operation.success"
      });
      return { outcome: "success", result, policy };
    } catch {
      return { outcome: "success_audit_warning", reason: "operation_completed_but_confirmation_audit_failed", result, policy };
    }
  } catch (error) {
    try {
      await writeAudit({
        ...buildAgentAuditEnvelope(operation, { outcome: "failure", reason: "handler_failed" }, new Date()),
        event_type: "agent.operation.failure",
        error_code: "AGENT_HANDLER_FAILED"
      });
    } catch {
      // The initial policy decision was already durably recorded.
    }
    return {
      outcome: "failure",
      reason: "handler_failed",
      error: String(error?.message || error).slice(0, 240),
      policy
    };
  }
}
