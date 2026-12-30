import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261230033000_platform_crawler_run_history_select.sql", import.meta.url),
  "utf8"
);

test("platform crawler can read run rows returned by its own insert", () => {
  assert.match(migration, /\\bbegin;/i);
  assert.match(migration, /grant select on public\\.platform_evidence_monitor_runs to service_role;/i);
  assert.match(migration, /commit;\\s*$/i);
  assert.doesNotMatch(migration, /grant .* to anon|grant .* to authenticated|grant .*delete|disable row level security/i);
});
