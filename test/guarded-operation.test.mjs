import test from "node:test";
import assert from "node:assert/strict";
import { runGuardedAgentOperation } from "../lib/agents/guarded-operation.mjs";

test("execution fails closed when the initial audit write fails", async () => {
  let executed = false;
  const result = await runGuardedAgentOperation({
    operation: { action: "read_health" },
    handlers: { read_health: async () => { executed = true; } },
    writeAudit: async () => { throw new Error("database unavailable"); }
  });
  assert.equal(result.outcome, "blocked");
  assert.equal(result.reason, "audit_write_failed");
  assert.equal(executed, false);
});

test("high-impact operation is queued for approval and never executed", async () => {
  let executed = false;
  let queued = false;
  const result = await runGuardedAgentOperation({
    operation: { action: "publish_exposure", targetType: "forum_post", targetId: "post-1" },
    handlers: { publish_exposure: async () => { executed = true; } },
    writeAudit: async () => {},
    enqueueApproval: async payload => { queued = true; return { id: "approval-1", action: payload.operation.action }; }
  });
  assert.equal(result.outcome, "approval_required");
  assert.equal(queued, true);
  assert.equal(executed, false);
});

test("approved low-risk action executes only after audit decision", async () => {
  const sequence = [];
  const result = await runGuardedAgentOperation({
    operation: { action: "read_health", agent: "operations_agent" },
    handlers: { read_health: async () => { sequence.push("handler"); return { healthy: true }; } },
    writeAudit: async event => { sequence.push(event.event_type); }
  });
  assert.equal(result.outcome, "success");
  assert.deepEqual(sequence, ["agent.operation.policy_decision", "handler", "agent.operation.success"]);
});

test("unknown action is denied and no handler is invoked", async () => {
  let executed = false;
  const result = await runGuardedAgentOperation({
    operation: { action: "unknown_action" },
    handlers: { unknown_action: async () => { executed = true; } },
    writeAudit: async () => {}
  });
  assert.equal(result.outcome, "denied");
  assert.equal(executed, false);
});

test("completed operation reports an audit warning when the final confirmation cannot be stored", async () => {
  let writes = 0;
  let executed = false;
  const result = await runGuardedAgentOperation({
    operation: { action: "read_health" },
    handlers: { read_health: async () => { executed = true; return { healthy: true }; } },
    writeAudit: async () => {
      writes += 1;
      if (writes === 2) throw new Error("audit database unavailable");
    }
  });
  assert.equal(executed, true);
  assert.equal(result.outcome, "success_audit_warning");
  assert.equal(result.reason, "operation_completed_but_confirmation_audit_failed");
});
