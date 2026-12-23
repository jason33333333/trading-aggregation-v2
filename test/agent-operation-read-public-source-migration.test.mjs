import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261223143000_agent_operation_read_public_source_handler.sql", import.meta.url),
  "utf8"
);

test("read_public_source is enabled only as a bounded read-only registered handler", () => {
  assert.match(migration, /INSERT INTO private\.agent_operation_action_handlers/);
  assert.match(migration, /'read_public_source', '1', true, false/);
  assert.match(migration, /ON CONFLICT \(action\) DO UPDATE/);
  assert.match(migration, /updated_at = now\(\)/);
  assert.doesNotMatch(migration, /GRANT|REVOKE|CREATE POLICY|ALTER TABLE/i);
  assert.doesNotMatch(migration, /service_role|authenticated|anon/i);
});
