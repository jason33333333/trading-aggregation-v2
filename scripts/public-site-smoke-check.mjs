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
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "TradingAggregation-Public-SmokeCheck/1.0" }
      });
      const body = await response.text();
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
      } else if (body.length < 100) {
        lastError = `response body unexpectedly small (${body.length} bytes)`;
      } else {
        console.log(`PASS ${path} -> HTTP ${response.status}; ${body.length} bytes`);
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

// The regulatory candidate queue is staff-only. Anonymous visitors must be
// redirected to login; never accept a public 200 response for the private queue.
{
  const path = "/admin/platform-regulatory-candidates";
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

const totalChecks = paths.length + 1; // Public routes plus the private admin-route access guard.
console.log(`Public smoke check finished: ${totalChecks - failures}/${totalChecks} checks passed.`);
if (failures > 0) process.exitCode = 1;
