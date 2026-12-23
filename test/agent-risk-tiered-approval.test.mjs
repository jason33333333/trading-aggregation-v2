import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261223110000_agent_risk_tiered_approval.sql", import.meta.url),
  "utf8"
);

test("neutral routine content can be auto-approved only with complete explicit classification", () => {
  for (const token of [
    "ELSIF v_action = 'publish_content'",
    "neutral_educational",
    "neutral_market_update",
    "neutral_platform_facts",
    "classification_version' = 'v1'",
    "negative_claim_detected' = 'false'",
    "platform_specific_allegation' = 'false'",
    "regulatory_or_legal_claim' = 'false'",
    "ranking_or_verification_change' = 'false'",
    "privacy_sensitive' = 'false'",
    "user_complaint_or_dispute' = 'false'",
    "jsonb_array_length(v_risk_flags) = 0",
    "auto_approved_neutral_content_no_risk_flags"
  ]) assert.ok(migration.includes(token), "missing neutral-content gate: " + token);
});

test("negative platform claims and related risk signals require administrator approval", () => {
  for (const token of [
    "human_review_negative_or_adverse_content_signal",
    "human_review_platform_negative_claim_or_complaint",
    "human_review_regulatory_legal_or_ranking_change",
    "publish_exposure",
    "change_regulatory_status",
    "publish_regulatory_result",
    "change_platform_verification",
    "v_has_negative_text",
    "资金冻结",
    "欺诈",
    "lawsuit",
    "sanction"
  ]) assert.ok(migration.includes(token), "missing human-review rule: " + token);
});

test("unknown actions remain default-deny and high risk always overrides neutral auto-approval", () => {
  assert.match(migration, /Unknown agent action is denied by default/);
  assert.match(migration, /IF v_risk = 'high' AND NOT v_requires_approval THEN/);
  assert.match(migration, /high_risk_requires_human_approval/);
  assert.match(migration, /IF v_requires_approval THEN[\s\S]*?v_retryable := false;[\s\S]*?v_max_attempts := 1;/);
});

test("migration does not enable or add execution handlers", () => {
  assert.doesNotMatch(migration, /INSERT INTO private\.agent_operation_action_handlers/i);
  assert.doesNotMatch(migration, /UPDATE private\.agent_operation_action_handlers/i);
  assert.match(migration, /Service role is required to enqueue agent tasks/);
  assert.match(migration, /ON CONFLICT \(idempotency_key\) DO NOTHING/);
});
