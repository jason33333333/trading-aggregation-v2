import test from "node:test";
import assert from "node:assert/strict";
import { allowedHost, classify, extractLinks, isPublicHttpsUrl } from "../workers/platform-download-crawler/index.mjs";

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
