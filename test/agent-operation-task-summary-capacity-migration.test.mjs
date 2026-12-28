import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261228150700_agent_operation_result_summary_capacity.sql", import.meta.url),
  "utf8"
);

test("agent task completion preserves structured summaries up to 32,000 characters", () => {
  assert.ok(migration.includes("result_summary=left(coalesce(p_result_summary,''),32000)"));
  assert.ok(!migration.includes("result_summary=left(coalesce(p_result_summary,''),1000)"));
});

test("summary capacity migration preserves service-role-only lease-protected completion", () => {
  assert.match(migration, /SECURITY DEFINER/i);
  assert.ok(migration.toLowerCase().includes("set search_path to 'pg_catalog', 'public', 'auth', 'private'"));
  assert.ok(migration.toLowerCase().includes("auth.role() is distinct from 'service_role'"));
  assert.ok(migration.includes("lease_owner=btrim(coalesce(p_worker_id,''))"));
  assert.ok(migration.includes("lease_until > now()"));
  assert.match(migration, /REVOKE ALL ON FUNCTION private\.complete_agent_operation_task\(uuid,text,text\) FROM public, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION private\.complete_agent_operation_task\(uuid,text,text\) TO service_role/i);
  assert.ok(migration.includes("agent.operation_task.completed"));
});
