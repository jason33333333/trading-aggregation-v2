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

console.log(`Public smoke check finished: ${paths.length - failures}/${paths.length} routes passed.`);
if (failures > 0) process.exitCode = 1;
