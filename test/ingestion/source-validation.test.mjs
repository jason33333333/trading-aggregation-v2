import test from "node:test";
import assert from "node:assert/strict";
import { validatePendingSources } from "../../workers/news-collector/index.mjs";

const env = {
  NEWS_SOURCE_VALIDATION_ENABLED: "true",
  NEWS_INGESTION_ENABLED: "true",
  NEWS_AUTO_PUBLISH_ENABLED: "true",
  NEWS_USER_AGENT: "TradingAggregationResearchBot (+ops@example.com)",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-only-secret",
};

function makeSource(overrides = {}) {
  return {
    id: "source-1",
    source_key: "FEDERAL_RESERVE_PRESS",
    name: "Federal Reserve",
    source_type: "regulator",
    website_url: "https://www.federalreserve.gov/feeds/feeds.htm",
    feed_url: "https://www.federalreserve.gov/feeds/press_all.xml",
    allowed_hosts: ["www.federalreserve.gov"],
    verification_evidence_url: "https://www.federalreserve.gov/feeds/feeds.htm",
    validation_success_count: 0,
    last_validation_at: null,
    ...overrides,
  };
}

const rss = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Official feed</title><item>
<title>Federal Reserve announces financial stability update</title>
<link>https://www.federalreserve.gov/newsevents/pressreleases/example.htm</link>
<guid>fed-example-1</guid><pubDate>Tue, 08 Dec 2026 02:00:00 GMT</pubDate>
<description>Official central bank release.</description>
</item></channel></rss>`;

function installFetchMock(source, writes) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "example.supabase.co") {
      if (url.pathname.endsWith("/information_sources") && (!init.method || init.method === "GET")) {
        return Response.json([source]);
      }
      if (url.pathname.endsWith("/information_sources") && init.method === "PATCH") {
        writes.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected Supabase request: " + url.pathname + " " + init.method);
    }
    if (url.href === source.feed_url) {
      return new Response(rss, {
        status: 200,
        headers: { "content-type": "application/rss+xml; charset=utf-8" },
      });
    }
    throw new Error("Unexpected external request: " + url.href);
  };
  return () => { globalThis.fetch = originalFetch; };
}

test("first successful official feed validation records one success but does not activate", async (t) => {
  const writes = [];
  const source = makeSource();
  const restore = installFetchMock(source, writes);
  t.after(restore);
  const result = await validatePendingSources(env, new Date("2026-12-08T03:00:00Z"));
  assert.equal(result.checked, 1);
  assert.equal(result.activated, 0);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].validation_success_count, 1);
  assert.equal(writes[0].status, undefined);
  assert.equal(writes[0].verification_status, undefined);
});

test("second spaced successful official feed validation promotes source to active", async (t) => {
  const writes = [];
  const source = makeSource({
    validation_success_count: 1,
    last_validation_at: "2026-12-08T02:00:00Z",
  });
  const restore = installFetchMock(source, writes);
  t.after(restore);
  const result = await validatePendingSources(env, new Date("2026-12-08T03:00:00Z"));
  assert.equal(result.activated, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].validation_success_count, 2);
  assert.equal(writes[0].verification_status, "verified");
  assert.equal(writes[0].status, "active");
});

test("feed and official evidence must share the allowlisted HTTPS host", async (t) => {
  const writes = [];
  const source = makeSource({
    verification_evidence_url: "https://example.org/claimed-official-evidence",
  });
  const restore = installFetchMock(source, writes);
  t.after(restore);
  const result = await validatePendingSources(env, new Date("2026-12-08T03:00:00Z"));
  assert.equal(result.activated, 0);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].validation_success_count, 0);
  assert.match(writes[0].last_validation_error, /share the official host/);
});
