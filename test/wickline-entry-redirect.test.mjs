import test from "node:test";
import assert from "node:assert/strict";
import { createWicklineEntryRedirect } from "../lib/wickline-entry-redirect.mjs";

test("Wickline entry redirect preserves caller query without adding a cache-buster", () => {
  const request = new Request("https://example.test/wickline?lang=zh-CN&__ta_smoke=run-1");
  const response = createWicklineEntryRedirect(request);
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  const location = new URL(response.headers.get("location"));
  assert.equal(location.pathname, "/wickline/entry.html");
  assert.equal(location.searchParams.get("lang"), "zh-CN");
  assert.equal(location.searchParams.get("__ta_smoke"), "run-1");
  assert.equal(location.searchParams.has("__ta_entry"), false);
});
