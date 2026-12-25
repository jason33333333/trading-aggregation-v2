import { appendFile } from "node:fs/promises";

const baseUrl = (process.env.SITE_BASE_URL || "https://trading-aggregation-v2.bruno19353883732.workers.dev").replace(/\/$/, "");
const paths = ["/", "/platforms", "/news", "/academy", "/forum", "/login"];
const timeoutMs = 15000;
let failures = 0;
const failureDetails = [];
const transientRetries = [];

function describeHttpFailure(response, reason, body = "") {
  const resourceLimit = response.status === 503 && /Worker exceeded resource limits/i.test(String(body || ""));
  const failureClass = resourceLimit ? "CLOUDFLARE_WORKER_RESOURCE_LIMIT" : "HTTP_OR_APPLICATION_FAILURE";
  const contentType = response.headers.get("content-type") || "(missing content-type)";
  const location = response.headers.get("location") || "(none)";
  const cfRay = response.headers.get("cf-ray") || "(none)";
  const server = response.headers.get("server") || "(none)";
  const retryAfter = response.headers.get("retry-after") || "(none)";
  const excerpt = String(body || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
  return `failure_class=${failureClass}; ${reason}; HTTP ${response.status}; content-type=${contentType}; location=${location}; cf-ray=${cfRay}; server=${server}; retry-after=${retryAfter}${excerpt ? `; error_body=${excerpt}` : ""}`;
}

function escapeWorkflowCommand(value) {
  return String(value || "").replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function recordFailure(path, details) {
  failures += 1;
  const safe = escapeWorkflowCommand(details || "unknown failure").slice(0, 500);
  failureDetails.push({ path, details: safe });
  console.error(`::error title=Public smoke check failed::${path} — ${safe}`);
}

for (const path of paths) {
  const url = baseUrl + path;
  let lastError = "";
  let passed = false;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const requestStartedAt = performance.now();
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "TradingAggregation-Public-SmokeCheck/1.0" }
      });
      const body = await response.text();
      const durationMs = Math.round(performance.now() - requestStartedAt);
      if (!response.ok) {
        lastError = describeHttpFailure(response, "non-success response", body);
      } else if (body.length < 100) {
        lastError = describeHttpFailure(response, `response body unexpectedly small (${body.length} bytes)`, body);
      } else if (path === "/platforms" && body.includes("平台数据库暂时无法读取")) {
        // HTTP 200 is not sufficient: the directory must not silently render its
        // database-failure fallback as a successful smoke check.
        lastError = describeHttpFailure(response, "directory rendered database-unavailable fallback", body);
      } else {
        console.log(`PASS ${path} -> HTTP ${response.status}; ${body.length} bytes; duration_ms=${durationMs}`);
        passed = true;
        break;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  if (!passed) {
    recordFailure(path, lastError);
  }
}

// Verify every published market-profile detail page, not just the directory shell.
const marketProfileSlugs = [
  "coinbase", "kraken", "exness", "ig", "oanda", "pepperstone", "cmc-markets",
  "plus500", "xtb", "amp-futures", "charles-schwab", "ninjatrader",
  "etoro", "futu", "interactive-brokers", "robinhood", "saxo-bank"
];
const detailMarkers = ["价格与费用记录", "Pricing records", "执行质量与滑点", "Execution quality & slippage", "待工作人员审核", "Pending staff review", "Founding / history"];
const marketProfileBatchSize = 2;
for (let offset = 0; offset < marketProfileSlugs.length; offset += marketProfileBatchSize) {
  const batch = marketProfileSlugs.slice(offset, offset + marketProfileBatchSize);
  const results = await Promise.all(batch.map(async (slug) => {
    const path = `/platforms/${slug}`;
    let lastError = "";
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await fetch(baseUrl + path, {
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
          headers: { "User-Agent": "TradingAggregation-Public-SmokeCheck/1.0" }
        });
        const body = await response.text();
        if (!response.ok) lastError = describeHttpFailure(response, "non-success response", body);
        else if (body.length < 100) lastError = describeHttpFailure(response, `response body unexpectedly small (${body.length} bytes)`);
        else {
          // React escapes ampersands in raw HTML; compare visible text, not encoded source.
          const normalizedBody = body.replace(/&amp;/g, "&").replace(/&#38;|&#x26;/gi, "&");
          const missing = detailMarkers.filter((marker) => !normalizedBody.includes(marker));
          if (missing.length) lastError = describeHttpFailure(response, `missing detail markers: ${missing.join(", ")}`);
          else {
            console.log(`PASS ${path} -> HTTP ${response.status}; fee, execution and review-state markers present`);
            return { slug, passed: true };
          }
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    recordFailure(path, lastError);
    return { slug, passed: false };
  }));
}

// Wickline static assets must remain reachable and structurally valid on the deployed Worker.
const wicklineChecks = [
  {
    path: "/wickline/index.html",
    validate: (body) => /<title>Wickline<\/title>/i.test(body) && /\bid=["\']symbol-btn["\']/.test(body) && /\bid=["\']charts["\']/.test(body) && /src=["\']js\/app\.js["\']/.test(body) ? "" : "missing Wickline application shell markers (title, symbol control, chart root, or app module)"
  },
  {
    path: "/wickline/data/us-stocks.json",
    validate: (body) => {
      try {
        const value = JSON.parse(body);
        const count = Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : 0;
        return count > 0 ? "" : "JSON payload is empty or not a collection";
      } catch {
        return "response is not valid JSON";
      }
    }
  },
  {
    path: "/wickline/data/us-etfs.json",
    validate: (body) => {
      try {
        const value = JSON.parse(body);
        const count = Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : 0;
        return count > 0 ? "" : "JSON payload is empty or not a collection";
      } catch {
        return "response is not valid JSON";
      }
    }
  },
  {
    path: "/wickline/favicon.svg",
    validate: (body, response) => {
      const contentType = response.headers.get("content-type") || "";
      return /image\/svg\+xml/i.test(contentType) && /<svg[\s>]/i.test(body)
        ? ""
        : `expected SVG content-type and an SVG document; received ${contentType || "(missing content-type)"}`;
    }
  }
];

for (const check of wicklineChecks) {
  const url = baseUrl + check.path;
  let lastError = "";
  let passed = false;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "TradingAggregation-Public-SmokeCheck/1.0" }
      });
      const body = await response.text();
      if (!response.ok) lastError = describeHttpFailure(response, "non-success response", body);
      else { const reason = check.validate(body, response); lastError = reason ? describeHttpFailure(response, reason) : ""; }
      if (!lastError) {
        console.log(`PASS ${check.path} -> HTTP ${response.status}; Wickline asset validated`);
        passed = true;
        break;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (!passed) {
    recordFailure(check.path, lastError);
  }
}

// Administrative workspaces must reject anonymous access. Check every staff-only route.
// Keep the security assertion strict: every route must still return a 3xx redirect to /login.
const protectedPaths = [
  "/admin",
  "/admin/news",
  "/admin/news/editorial",
  "/admin/reports",
  "/admin/news-comments",
  "/admin/forum-comments",
  "/admin/operations",
  "/admin/batch-workspace",
  "/admin/copilot",
  "/admin/agent-review",
  "/admin/agent-replies",
  "/admin/platforms",
  "/admin/platform-classification",
  "/admin/platform-coverage",
  "/admin/platform-monitoring",
  "/admin/platform-regulatory",
  "/admin/platform-regulatory-candidates",
  "/admin/platform-research-runs",
  "/admin/platform-reviews",
  "/admin/platform-domains"
];
for (const path of protectedPaths) {
  const url = baseUrl + path;
  let lastError = "";
  let passed = false;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let retryable = false;
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "TradingAggregation-Public-SmokeCheck/1.0" }
      });
      const location = response.headers.get("location") || "";
      let redirectPath = "";
      try { redirectPath = location ? new URL(location, url).pathname : ""; } catch {}
      if ([301, 302, 303, 307, 308].includes(response.status) && redirectPath === "/login") {
        console.log(`PASS ${path} -> HTTP ${response.status}; anonymous access redirected to login`);
        passed = true;
        break;
      }

      const errorBody = response.status >= 500 ? await response.text() : "";
      lastError = describeHttpFailure(response, "expected 3xx redirect to /login", errorBody);
      if (response.status < 500) await response.body?.cancel();
      // Retry transient server/edge failures only. A 2xx or an incorrect redirect
      // is a security assertion failure and must never be hidden by a later response.
      retryable = response.status >= 500 && response.status <= 599;
    } catch (error) {
      lastError = `request error: ${error instanceof Error ? error.message : String(error)}`;
      retryable = true;
    }

    if (attempt < 2 && retryable) {
      transientRetries.push({ path, attempt, details: lastError });
      console.warn(`::warning title=Public smoke check retry::${path} attempt ${attempt}/2 failed: ${escapeWorkflowCommand(lastError)}`);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    } else {
      break;
    }
  }

  if (!passed) recordFailure(path, lastError);
}

const totalChecks = paths.length + marketProfileSlugs.length + wicklineChecks.length + protectedPaths.length;
const passedChecks = totalChecks - failures;
console.log(`Public smoke check finished: ${passedChecks}/${totalChecks} checks passed.`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const summary = [
    "## Public site smoke check",
    "",
    `- Result: **${passedChecks}/${totalChecks} checks passed**`,
    `- Failed checks: **${failures}**`,
    `- Protected-route retry observations: **${transientRetries.length}**`,
    "",
    failureDetails.length
      ? "| Failed path | Final diagnostic |\n|---|---|\n" + failureDetails.map(item => `| ${item.path} | ${item.details.replace(/\|/g, "\\|")} |`).join("\n")
      : "All checks passed; no final failures.",
    "",
    transientRetries.length
      ? "### Protected-route transient failures recovered by retry\n" + transientRetries.map(item => `- ${item.path} (attempt ${item.attempt}/2): ${item.details}`).join("\n")
      : ""
  ].filter(Boolean).join("\n");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}
if (failures > 0) process.exitCode = 1;