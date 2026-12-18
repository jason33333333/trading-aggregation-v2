import test from "node:test";
import assert from "node:assert/strict";
import { fetchTextWithTimeout } from "../lib/audit/worker.mjs";

test("fetchTextWithTimeout returns the response and consumed body", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"ok":true}', { status: 200 });
  try {
    const result = await fetchTextWithTimeout("https://example.test/data", {}, 100, "test request");
    assert.equal(result.response.status, 200);
    assert.equal(result.raw, '{"ok":true}');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchTextWithTimeout aborts and rejects a stalled request at its hard deadline", async () => {
  const originalFetch = globalThis.fetch;
  let aborted = false;
  globalThis.fetch = (_input, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => {
      aborted = true;
      reject(new Error("aborted"));
    }, { once: true });
  });
  try {
    await assert.rejects(fetchTextWithTimeout("https://example.test/stall", {}, 15, "stalled test request"));
    assert.equal(aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
