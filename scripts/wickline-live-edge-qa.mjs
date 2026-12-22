import { createHash } from "node:crypto";
import { promises as dns } from "node:dns";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.SITE_BASE_URL || "https://trading-aggregation-v2.bruno19353883732.workers.dev");
const host = base.hostname;
const root = base.origin;
const failures = [];
const observations = [];
const nonce = Date.now().toString();
const expected = new Map([
  ["/wickline/data/us-stocks.json", "public/wickline/data/us-stocks.json"],
  ["/wickline/data/us-etfs.json", "public/wickline/data/us-etfs.json"],
]);
const required = [
  ["/wickline/index.html", "text/html"],
  ["/wickline/", "text/html"],
  ["/wickline/entry.html", "text/html"],
  ["/wickline/favicon.svg", "image/svg+xml"],
  ["/wickline/data/us-stocks.json", "application/json"],
  ["/wickline/data/us-etfs.json", "application/json"],
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const fail = (where, why) => failures.push({ where, why });
const fetchFresh = async (url, method = "GET") => fetch(url, {
  method,
  redirect: "follow",
  cache: "no-store",
  signal: AbortSignal.timeout(25000),
  headers: { "Cache-Control": "no-cache, no-store", Pragma: "no-cache", "User-Agent": "TradingAggregation-Wickline-LiveQA/1.0" },
});

for (const [route, mime] of required) {
  const url = new URL(route, root);
  url.searchParams.set("__ta_live_probe", nonce);
  try {
    const response = await fetchFresh(url);
    const body = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") || "";
    const ray = response.headers.get("cf-ray") || "(missing)";
    observations.push({ route, status: response.status, contentType, cfRay: ray, bytes: body.length, assetRoute: response.headers.get("x-wickline-asset-route"), fallback: response.headers.get("x-wickline-asset-fallback") });
    if (response.status !== 200) fail(route, "GET returned HTTP " + response.status);
    if (!contentType.toLowerCase().includes(mime)) fail(route, "wrong Content-Type: " + contentType);
    if (body.length === 0) fail(route, "empty response body");
    if (route.endsWith(".html") || route === "/wickline/") {
      const html = body.toString("utf8");
      if (!/<!doctype html|<html/i.test(html)) fail(route, "response is not HTML");
      if (html.includes("Wickline HTML bundle is unavailable")) fail(route, "Worker returned the known 503 error body");
    }
    if (route.endsWith(".svg") && !body.toString("utf8").includes("<svg")) fail(route, "SVG payload is invalid");
    if (route.endsWith(".json")) {
      try {
        const parsed = JSON.parse(body.toString("utf8"));
        const count = Array.isArray(parsed) ? parsed.length : Object.keys(parsed || {}).length;
        if (!count) fail(route, "JSON parsed but contains no records/keys");
      } catch (error) {
        fail(route, "invalid JSON: " + error.message);
      }
      const local = await readFile(expected.get(route));
      const actualHash = sha256(body);
      const expectedHash = sha256(local);
      if (actualHash !== expectedHash) fail(route, "SHA-256 mismatch; expected " + expectedHash + ", got " + actualHash);
      observations.at(-1).sha256 = actualHash;
    }
    const head = await fetchFresh(url, "HEAD");
    if (head.status !== 200) fail(route + " HEAD", "returned HTTP " + head.status);
    if ((head.headers.get("content-type") || "").toLowerCase() !== contentType.toLowerCase()) fail(route + " HEAD", "Content-Type differs from GET");
  } catch (error) {
    fail(route, error.message);
  }
}

try {
  const diagnosticUrl = new URL("/wickline/api/health?assets=1", root);
  diagnosticUrl.searchParams.set("__ta_live_probe", nonce);
  const response = await fetchFresh(diagnosticUrl);
  const diagnostic = await response.json();
  const bundle = diagnostic.workerBundleDiagnostics || {};
  observations.push({ route: "/wickline/api/health?assets=1", status: response.status, cfRay: response.headers.get("cf-ray"), workerBundleDiagnostics: bundle, assetDiagnostics: diagnostic.assetDiagnostics });
  if (response.status !== 200) fail("health diagnostics", "HTTP " + response.status);
  if (!(bundle.htmlBundleBytes > 0)) fail("health diagnostics", "htmlBundleBytes is empty");
  const lengths = bundle.fallbackAssetBase64Lengths || {};
  for (const asset of ["data/us-stocks.json", "data/us-etfs.json", "favicon.svg"]) {
    if (!(lengths[asset] > 100)) fail("health diagnostics", "missing/empty fallback payload: " + asset);
    if (!(bundle.fallbackAssetPaths || []).includes(asset)) fail("health diagnostics", "missing fallback path: " + asset);
  }
} catch (error) {
  fail("health diagnostics", error.message);
}

// Probe every public A record with curl --resolve. These are distinct DNS answers;
// Cloudflare anycast may still route them to the same physical POP.
try {
  const ips = [...new Set(await dns.resolve4(host))];
  observations.push({ dnsARecords: ips });
  const dir = await mkdtemp(path.join(os.tmpdir(), "wickline-edge-"));
  try {
    for (const ip of ips) {
      for (const route of ["/wickline/index.html", "/wickline/favicon.svg", "/wickline/data/us-stocks.json", "/wickline/data/us-etfs.json"]) {
        const headersFile = path.join(dir, "headers");
        const bodyFile = path.join(dir, "body");
        const url = new URL(route, root);
        url.searchParams.set("__ta_ip_probe", nonce);
        let status = "";
        try {
          status = execFileSync("curl", [
            "--silent", "--show-error", "--location", "--max-time", "25",
            "--resolve", host + ":443:" + ip,
            "-H", "Cache-Control: no-cache, no-store",
            "-D", headersFile, "-o", bodyFile, "-w", "%{http_code}", url.toString()
          ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
          const headers = await readFile(headersFile, "utf8");
          const body = await readFile(bodyFile);
          const ray = headers.match(/(?:^|\\r?\\n)cf-ray:\\s*([^\\r\\n]+)/i)?.[1] || "(missing)";
          observations.push({ ip, route, status: Number(status), cfRay: ray, bytes: body.length });
          if (status !== "200") fail(ip + " " + route, "HTTP " + status);
          if (route.endsWith(".json")) {
            try { JSON.parse(body.toString("utf8")); } catch { fail(ip + " " + route, "invalid JSON"); }
            const local = await readFile(expected.get(route));
            if (sha256(body) !== sha256(local)) fail(ip + " " + route, "SHA-256 mismatch");
          }
        } catch (error) {
          fail(ip + " " + route, error.message);
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
} catch (error) {
  fail("DNS/IP probes", error.message);
}

// Use real Chromium against production, checking same-origin Wickline requests and page errors.
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
try {
  for (const route of ["/wickline/index.html", "/charts"]) {
    const page = await browser.newPage();
    const pageErrors = [];
    const failedLocalRequests = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("requestfailed", request => {
      const url = request.url();
      if (url.startsWith(root + "/wickline/") || url.startsWith(root + "/charts")) failedLocalRequests.push({ url, error: request.failure()?.errorText });
    });
    try {
      const response = await page.goto(new URL(route + (route.includes("?") ? "&" : "?") + "__ta_browser_probe=" + nonce, root).toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
      if (!response?.ok()) fail("Chromium " + route, "HTTP " + (response?.status() ?? "no response"));
      await page.waitForTimeout(2500);
      const title = await page.title();
      observations.push({ chromiumRoute: route, status: response?.status(), title, pageErrors, failedLocalRequests });
      if (route === "/wickline/index.html" && !(await page.locator("body").innerText()).trim()) fail("Chromium " + route, "empty rendered body");
      if (pageErrors.length) fail("Chromium " + route, pageErrors.join(" | "));
      if (failedLocalRequests.length) fail("Chromium " + route, JSON.stringify(failedLocalRequests));
    } catch (error) {
      fail("Chromium " + route, error.message);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify({ origin: root, passed: failures.length === 0, failures, observations }, null, 2));
if (failures.length) process.exitCode = 1;
