import test from "node:test";
import assert from "node:assert/strict";
import worker, { allowedHost, classify, extractLinks, isPublicHttpsUrl, isEligibleDownloadPlatform, isEligibleEvidenceMonitoringItem } from "../workers/platform-download-crawler/index.mjs";

test("accepts official domain and its subdomains only", () => {
  assert.equal(allowedHost("downloads.example.com", "www.example.com"), true);
  assert.equal(allowedHost("example.co", "example.com"), false);
  assert.equal(allowedHost("evil-example.com", "example.com"), false);
});

test("classifies common device and app-store links", () => {
  assert.equal(classify("Download for Android", "https://example.com/app"), "android");
  assert.equal(classify("iPhone app", "https://apps.apple.com/app/id123"), "ios");
  assert.equal(classify("Windows desktop", "https://example.com/trader.exe"), "windows");
  assert.equal(classify("macOS client", "https://example.com/trader.dmg"), "macos");
  assert.equal(classify("Web Trader", "https://example.com/web"), "web");
});

test("extracts only HTTPS platform or official app-store links from official pages", () => {
  const html = `
    <a href="https://downloads.example.com/client.exe">Download for Windows</a>
    <a href="https://apps.apple.com/us/app/example/id123">iPhone App Store</a>
    <a href="http://example.com/android.apk">Android APK</a>
    <a href="https://fake-download.example.net/client.exe">Windows download mirror</a>
    <a href="https://example.com/legal">Legal terms</a>
  `;
  const links = extractLinks(html, "https://www.example.com/downloads", "www.example.com");
  assert.deepEqual(links.map(x => x.device), ["windows", "ios"]);
  assert.ok(links.every(x => x.url.startsWith("https://")));
  assert.ok(links.every(x => x.url.includes("example.com") || x.url.includes("apps.apple.com")));
});

test("evidence monitor accepts public HTTPS URLs only", () => {
  assert.equal(isPublicHttpsUrl("https://register.example.com/firm/123"), true);
  assert.equal(isPublicHttpsUrl("http://example.com"), false);
  assert.equal(isPublicHttpsUrl("https://localhost/admin"), false);
  assert.equal(isPublicHttpsUrl("https://127.0.0.1/private"), false);
  assert.equal(isPublicHttpsUrl("https://192.168.1.10/private"), false);
  assert.equal(isPublicHttpsUrl("https://172.20.0.5/private"), false);
  assert.equal(isPublicHttpsUrl("https://example.com@evil.test/path"), false);
});

test("normalizes evidence HTML while removing script noise", async () => {
  const { normalizeEvidenceText } = await import("../workers/platform-download-crawler/index.mjs");
  assert.equal(normalizeEvidenceText("<h1>License</h1><script>noise()</script><p>Firm&nbsp; No. 123</p>"), "License Firm No. 123");
});

test("evidence monitor rejects non-public IPv4 ranges and IPv6 literals", () => {
  for (const url of [
    "https://0.1.2.3/", "https://100.64.0.1/", "https://100.127.255.254/",
    "https://198.18.0.1/", "https://198.19.255.254/", "https://198.51.100.2/",
    "https://203.0.113.9/", "https://224.0.0.1/", "https://255.255.255.255/",
    "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[fe80::1]/"
  ]) assert.equal(isPublicHttpsUrl(url), false, url);
  assert.equal(isPublicHttpsUrl("https://8.8.8.8/"), true);
  assert.equal(isPublicHttpsUrl("https://1.1.1.1/"), true);
});

test("evidence monitor rejects unsafe URL schemes and credentials", () => {
  assert.equal(isPublicHttpsUrl("http://8.8.8.8/"), false);
  assert.equal(isPublicHttpsUrl("https://user:pass@example.com/"), false);
  assert.equal(isPublicHttpsUrl("https://printer.local/"), false);
});

test("summarizes changed text and bounds excerpts", async () => {
  const { summarizeTextChange } = await import("../workers/platform-download-crawler/index.mjs");
  const diff = summarizeTextChange("Firm status: Active. License number: 12345.", "Firm status: Suspended. License number: 12345.");
  assert.match(diff.previousExcerpt, /Active/);
  assert.match(diff.currentExcerpt, /Suspended/);
  assert.equal(diff.truncated, false);
  const long = summarizeTextChange("A".repeat(12000)+"OLD", "A".repeat(12000)+"NEW", 100);
  assert.ok(long.previousExcerpt.length <= 100);
  assert.ok(long.currentExcerpt.length <= 100);
  assert.equal(long.truncated, true);
});

test("download discovery includes published directory platforms with incomplete dossier verification", () => {
  assert.equal(isEligibleDownloadPlatform({ published: true, verification_status: "partially_verified", website_url: "https://broker.example/" }), true);
  assert.equal(isEligibleDownloadPlatform({ published: true, verification_status: "unverified", website_url: "https://broker.example/" }), true);
  assert.equal(isEligibleDownloadPlatform({ published: false, verification_status: "verified", website_url: "https://broker.example/" }), false);
  assert.equal(isEligibleDownloadPlatform({ published: true, verification_status: "verified", website_url: "http://broker.example/" }), false);
  assert.equal(isEligibleDownloadPlatform({ published: true, verification_status: "verified", website_url: null }), false);
});

test("evidence monitoring follows published directory status, not dossier completeness", () => {
  assert.equal(isEligibleEvidenceMonitoringItem({ verification_status: "verified", platform: { published: true, verification_status: "partially_verified" } }), true);
  assert.equal(isEligibleEvidenceMonitoringItem({ verification_status: "corroborated", platform: { published: true, verification_status: "unverified" } }), true);
  assert.equal(isEligibleEvidenceMonitoringItem({ verification_status: "unverified", platform: { published: true, verification_status: "verified" } }), false);
  assert.equal(isEligibleEvidenceMonitoringItem({ verification_status: "verified", platform: { published: false, verification_status: "verified" } }), false);
});

test("health endpoint reports not-ready until required Supabase secrets exist", async () => {
  const response = await worker.fetch(new Request("https://worker.test/health"), {});
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.configured, false);
  assert.equal(body.worker, "platform-download-link-crawler");
});

test("health endpoint reports ready when required Supabase secrets exist", async () => {
  const response = await worker.fetch(new Request("https://worker.test/health"), {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-secret"
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.configured, true);
});
