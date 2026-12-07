import test from "node:test";
import assert from "node:assert/strict";
import worker from "../../workers/news-collector/index.mjs";

function installSupabaseMock({ runs }) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/information_sources")) {
      return Response.json([{
        source_key: "SEC_PRESS_RELEASES",
        source_type: "regulator",
        feed_url: "https://www.sec.gov/news/pressreleases.rss",
        allowed_hosts: ["www.sec.gov"],
        verification_status: "verified",
        status: "active",
        source_trust_score: 95,
        last_checked_at: new Date().toISOString(),
        last_success_at: new Date().toISOString(),
      }]);
    }
    if (url.pathname.endsWith("/ingestion_runs")) return Response.json(runs);
    throw new Error("Unexpected Supabase request: " + url.pathname);
  };
  return () => { globalThis.fetch = originalFetch; };
}

const env = {
  NEWS_INGESTION_ENABLED: "true",
  NEWS_AUTO_PUBLISH_ENABLED: "true",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-only-secret",
  NEWS_USER_AGENT: "TradingAggregationResearchBot (+ops@example.com)",
};

test("health is degraded when no ingestion run has been recorded", async (t) => {
  const restore = installSupabaseMock({ runs: [] });
  t.after(restore);
  const response = await worker.fetch(new Request("https://collector.example/health"), env);
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.status, "degraded");
  assert.equal(body.checks.latestRunPresent, false);
  assert.equal(body.checks.latestRunFresh, false);
  assert.equal(body.checks.latestRunSucceeded, false);
});

test("health is ready only with a recent successful ingestion run", async (t) => {
  const restore = installSupabaseMock({
    runs: [{
      status: "succeeded",
      started_at: new Date(Date.now() - 60_000).toISOString(),
      finished_at: new Date().toISOString(),
      fetched_count: 5,
      inserted_count: 2,
      duplicate_count: 3,
      skipped_count: 0,
      error_summary: "",
    }],
  });
  t.after(restore);
  const response = await worker.fetch(new Request("https://collector.example/health"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "ready");
  assert.equal(body.checks.latestRunPresent, true);
  assert.equal(body.checks.latestRunFresh, true);
  assert.equal(body.checks.latestRunSucceeded, true);
});
