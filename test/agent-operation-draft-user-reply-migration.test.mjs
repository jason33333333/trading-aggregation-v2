import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(
  new URL("../supabase/migrations/20261223170000_agent_operation_draft_user_reply.sql", import.meta.url),
  "utf8"
);

test("draft_user_reply is a staff-reviewed draft-only capability", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.agent_reply_drafts/);
  assert.match(migration, /'draft_user_reply','1',true,false/);
  assert.match(migration, /public\.is_admin\(\)/);
  assert.match(migration, /'agent\.reply_draft\.created'/);
  assert.match(migration, /'agent\.reply_draft\.reviewed'/);
  assert.match(migration, /'delivery','not_sent'/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.create_agent_reply_draft[\s\S]* TO service_role/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.resolve_agent_reply_draft[\s\S]* TO authenticated/);
  assert.doesNotMatch(migration, /send_user_reply|send_email|publish_comment|INSERT INTO public\.forum_comments/i);
});
