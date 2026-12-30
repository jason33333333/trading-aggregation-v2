import test from "node:test";
import assert from "node:assert/strict";
import { fetchTextWithTimeout, runWithWorkerAudit } from "../lib/audit/worker.mjs";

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

test("runWithWorkerAudit persists bounded diagnostic metadata without raw error details", async () => {
  const originalFetch = globalThis.fetch;
  const events = [];
  globalThis.fetch = async (_input, init) => {
    events.push(JSON.parse(init.body));
    return new Response(null, { status: 201 });
  };
  try {
    await runWithWorkerAudit(
      { SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-key" },
      { module: "platform_download_crawler", workerName: "crawler", action: "scheduled" },
      async () => ({
        status: "partial",
        auditSummary: {
          platforms_scanned: 17,
          platform_failures: 2,
          evidence_scanned: 0,
          evidence_failures: 0,
          evidence_deferred: true,
          run_history_available: false,
          failure_codes: ["platform_scan_failures", "evidence_monitoring_deferred", "BAD CODE"],
          raw_error: "secret or provider response must not be persisted"
        }
      })
    );
    assert.equal(events.length, 2);
    assert.deepEqual(events[0].metadata, {});
    assert.equal(events[1].status, "partial");
    assert.deepEqual(events[1].metadata, {
      platforms_scanned: 17,
      platform_failures: 2,
      evidence_scanned: 0,
      evidence_failures: 0,
      evidence_deferred: true,
      run_history_available: false,
      failure_codes: ["platform_scan_failures", "evidence_monitoring_deferred"]
    });
    assert.equal(JSON.stringify(events).includes("secret or provider response"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
