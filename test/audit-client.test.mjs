import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const client = await readFile(new URL("../lib/audit/client.ts", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/audit-events/route.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261217090000_central_audit_events.sql", import.meta.url), "utf8");
test("auth audit client sends only the minimal event contract", () => {
  assert.match(client, /eventType: "auth\.login" \| "auth\.logout"/);
  assert.match(client, /credentials: "same-origin"/);
  assert.doesNotMatch(client, /email|password|token|cookie/i);
});
test("audit API binds actor identity to authenticated Supabase user", () => {
  assert.match(route, /db\.auth\.getUser\(\)/);
  assert.match(route, /actor_id: user\.id/);
  assert.doesNotMatch(route, /body\.actor|body\.metadata|request\.headers/i);
});
test("audit queue denies anonymous access and restricts inserts to own actor", () => {
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.audit_events from anon, authenticated/i);
  assert.match(migration, /actor_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /grant select, update on public\.audit_events to service_role/i);
});
