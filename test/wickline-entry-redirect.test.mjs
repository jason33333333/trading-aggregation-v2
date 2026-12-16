import test from "node:test";
import assert from "node:assert/strict";
import { createWicklineEntryRedirect } from "../lib/wickline-entry-redirect.mjs";

test("Wickline entry redirect is a cache-busted 307 with writable headers", () => {
  const request = new Request("https://example.test/wickline?lang=zh-CN");
  const response = createWicklineEntryRedirect(request, 123456789);
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  const location = new URL(response.headers.get("location"));
  assert.equal(location.pathname, "/wickline/entry.html");
  assert.equal(location.searchParams.get("lang"), "zh-CN");
  assert.equal(location.searchParams.get("__ta_entry"), "123456789");
});
