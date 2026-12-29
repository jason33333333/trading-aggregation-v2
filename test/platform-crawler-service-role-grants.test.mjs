import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261229130000_platform_crawler_service_role_permissions.sql", import.meta.url),
  "utf8"
);

test("platform crawler service-role migration grants only required table operations", () => {
  assert.match(migration, /\bbegin;/i);
  assert.match(migration, /grant select, insert, update on public\.platform_downloads to service_role;/i);
  assert.match(migration, /grant insert, update on public\.platform_evidence_monitor_runs to service_role;/i);
  assert.match(migration, /grant select, insert, update on public\.platform_evidence_monitoring to service_role;/i);
  assert.match(migration, /grant select, insert on public\.platform_evidence_change_events to service_role;/i);
  assert.match(migration, /commit;\s*$/i);
  assert.doesNotMatch(migration, /disable row level security|grant .* to anon|grant .* to authenticated|grant .*delete/i);
});
