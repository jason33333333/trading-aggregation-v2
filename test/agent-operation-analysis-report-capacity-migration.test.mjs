import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261229100000_admin_agent_operation_analysis_report_capacity.sql", import.meta.url),
  "utf8"
);

test("admin AI report reader returns structured summaries up to 32,000 characters", () => {
  assert.ok(migration.includes("left(task.result_summary, 32000)"));
  assert.ok(!migration.includes("left(task.result_summary, 4000)"));
});

test("admin AI report reader retains admin-only access and safe search path", () => {
  assert.match(migration, /SECURITY DEFINER/i);
  assert.ok(migration.includes("SET search_path = pg_catalog, public"));
  assert.ok(migration.includes("IF NOT public.is_admin() THEN"));
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_admin_agent_operation_analysis_summaries\(integer\)\s+FROM PUBLIC, anon/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_admin_agent_operation_analysis_summaries\(integer\)\s+TO authenticated/i);
});
