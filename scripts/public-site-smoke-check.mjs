const baseUrl = (process.env.SITE_BASE_URL || "https://trading-aggregation-v2.bruno19353883732.workers.dev").replace(/\/$/, "");
const paths = ["/", "/platforms", "/news", "/academy", "/forum", "/login"];
const timeoutMs = 15000;
let failures = 0;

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
        lastError = `HTTP ${response.status}`;
      } else if (body.length < 100) {
        lastError = `response body unexpectedly small (${body.length} bytes)`;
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
    failures += 1;
    console.error(`FAIL ${path}: ${lastError}`);
  }
}

// Verify every published market-profile detail page, not just the directory shell.
const marketProfileSlugs = [
  "coinbase", "kraken", "exness", "ig", "oanda", "pepperstone", "cmc-markets",
  "plus500", "xtb", "amp-futures", "charles-schwab", "ninjatrader",
  "etoro", "futu", "interactive-brokers", "robinhood", "saxo-bank"
];
const detailMarkers = ["价格与费用记录", "Pricing records", "执行质量与滑点", "Execution quality & slippage", "待工作人员审核", "Pending staff review", "Founding / history"];
for (let offset = 0; offset < marketProfileSlugs.length; offset += 4) {
  const batch = marketProfileSlugs.slice(offset, offset + 4);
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
        if (!response.ok) lastError = `HTTP ${response.status}`;
        else if (body.length < 100) lastError = `response body unexpectedly small (${body.length} bytes)`;
        else {
          // React escapes ampersands in raw HTML; compare visible text, not encoded source.
          const normalizedBody = body.replace(/&amp;/g, "&").replace(/&#38;|&#x26;/gi, "&");
          const missing = detailMarkers.filter((marker) => !normalizedBody.includes(marker));
          if (missing.length) lastError = `missing detail markers: ${missing.join(", ")}`;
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
    console.error(`FAIL ${path}: ${lastError}`);
    return { slug, passed: false };
  }));
  failures += results.filter((result) => !result.passed).length;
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
      if (!response.ok) lastError = `HTTP ${response.status}`;
      else lastError = check.validate(body, response);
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
    failures += 1;
    console.error(`FAIL ${check.path}: ${lastError}`);
  }
}

// Administrative workspaces must reject anonymous access. Check every staff-only route.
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
  "/admin/agent-review",\n  "/admin/agent-replies",
  "/admin/platforms",
  "/admin/platform-classification",
  "/admin/platform-coverage",
  "/admin/platform-monitoring",
  "/admin/platform-regulatory",
  "/admin/platform-regulatory-candidates",
  "/admin/platform-research-runs",
  "/admin/platform-reviews"
];
for (const path of protectedPaths) {
  const url = baseUrl + path;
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
    } else {
      failures += 1;
      console.error(`FAIL ${path}: expected a redirect to /login, received HTTP ${response.status} with location ${location || "(none)"}`);
    }
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const totalChecks = paths.length + marketProfileSlugs.length + wicklineChecks.length + protectedPaths.length;
console.log(`Public smoke check finished: ${totalChecks - failures}/${totalChecks} checks passed.`);
if (failures > 0) process.exitCode = 1;