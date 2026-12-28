import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261228150700_agent_operation_result_summary_capacity.sql", import.meta.url),
  "utf8"
);

test("agent task completion preserves structured summaries up to 32,000 characters", () => {
  assert.match(migration, /result_summary=left\\(coalesce\\(p_result_summary,''\\),32000\\)/);
  assert.doesNotMatch(migration, /result_summary=left\\(coalesce\\(p_result_summary,''\\),1000\\)/);
});

test("summary capacity migration preserves service-role-only lease-protected completion", () => {
  assert.match(migration, /SECURITY DEFINER/i);
  assert.match(migration, /SET search_path TO 'pg_catalog', 'public', 'auth', 'private'/i);
  assert.match(migration, /auth\\.role\\(\\) IS DISTINCT FROM 'service_role'/i);
  assert.match(migration, /lease_owner=btrim\\(coalesce\\(p_worker_id,''\\)\\)/);
  assert.match(migration, /lease_until > now\\(\\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION private\\.complete_agent_operation_task\\(uuid,text,text\\) FROM public, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION private\\.complete_agent_operation_task\\(uuid,text,text\\) TO service_role/i);
  assert.match(migration, /agent\\.operation_task\\.completed/i);
});
