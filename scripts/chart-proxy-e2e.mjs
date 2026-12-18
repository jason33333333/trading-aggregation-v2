import { appendFileSync } from 'node:fs';
// Independent, diagnostic-first E2E for chart-proxy fallbacks.
// Each symbol gets its own browser context and one strict 45-second wall-clock budget.
import { chromium } from 'playwright';

const BASE = 'https://trading-aggregation-v2.bruno19353883732.workers.dev';
const SYMBOLS = ['BINANCE:BTCUSDT', 'BINANCEF:BTCUSDT', 'BYBIT:BTCUSDT', 'BYBITF:BTCUSDT'];
const TIMEOUT_MS = 45000;
const REQUEST_TIMEOUT_MS = 15000;

function sample(value, limit = 500) {
  const text = String(value ?? '');
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}
function finitePositive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0;
}
function validateBinanceKlines(rows) {
  const errors = [];
  if (!Array.isArray(rows) || rows.length === 0) return ['kline response has no rows'];
  let previous = -Infinity;
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length < 12) {
      errors.push('kline row ' + index + ' does not have the Binance 12-field shape');
      continue;
    }
    const values = row.slice(0, 6).map(Number);
    const closeTime = Number(row[6]);
    if (!values.every(Number.isFinite) || !Number.isFinite(closeTime) ||
        values[0] <= previous || values[0] <= 0 || closeTime < values[0] ||
        values[1] <= 0 || values[2] < Math.max(values[1], values[4]) ||
        values[3] > Math.min(values[1], values[4]) || values[4] <= 0 || values[5] < 0) {
      errors.push('kline row ' + index + ' has invalid OHLCV or non-ascending timestamps');
    }
    previous = values[0];
  }
  return errors;
}
async function probeWithTransientRetry(context, name, url, maxAttempts = 3) {
  const attempts = [];
  let record;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    record = await probe(context, name, url);
    attempts.push({ attempt, status: record.status, error: record.error });
    const transient = [429, 502, 503, 504].includes(record.status) ||
      /HTTP_(?:429|502|503|504)|temporarily unavailable|fallbacks unavailable/i.test(record.error || "");
    if (!transient || attempt === maxAttempts) return { ...record, retryAttempts: attempts };
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  return { ...record, retryAttempts: attempts };
}

async function probe(context, name, url) {
  const record = {
    name, url, status: null, provider: null, sourceKind: null, cache: null,
    rows: null, lastPrice: null, error: null, bodySample: null, validationErrors: [],
  };
  try {
    const response = await context.request.get(url, { timeout: REQUEST_TIMEOUT_MS });
    record.status = response.status();
    const headers = response.headers() || {};
    record.provider = headers['x-market-data-fallback'] || null;
    record.sourceKind = headers['x-market-data-source-kind'] || null;
    record.cache = headers['x-market-data-cache'] || null;
    const body = await response.text();
    record.bodySample = sample(body);
    let parsed;
    try { parsed = JSON.parse(body); }
    catch { record.validationErrors.push('response body is not valid JSON'); }

    if (name === 'binancef-ticker') {
      const ticker = Array.isArray(parsed) ? parsed[0] : parsed;
      record.lastPrice = ticker?.lastPrice ?? ticker?.price ?? null;
      if (!finitePositive(record.lastPrice)) record.validationErrors.push('ticker lastPrice/price is not finite and positive');
      if (record.provider === 'Kraken') record.validationErrors.push('spot-only Kraken provider cannot serve a futures ticker');
      if (record.provider === 'Bitget' && record.sourceKind !== 'USDT-FUTURES-ticker') {
        record.validationErrors.push('Bitget futures ticker is missing USDT-FUTURES-ticker source marker');
      }
    } else if (name === 'binancef-klines' || name === 'binancef-klines-warmup') {
      record.rows = Array.isArray(parsed) ? parsed.length : 0;
      record.validationErrors.push(...validateBinanceKlines(parsed));
      if (record.provider && record.sourceKind !== 'USDT-FUTURES-candles') {
        record.validationErrors.push('perpetual candle fallback missing USDT-FUTURES-candles source marker');
      }
      if (record.provider === 'Kraken') record.validationErrors.push('spot-only Kraken provider cannot serve futures candles');
    } else if (name === 'spot-tickers') {
      const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      record.rows = rows.length;
      if (!rows.some((row) => finitePositive(row?.lastPrice ?? row?.price))) {
        record.validationErrors.push('spot ticker response has no finite positive price');
      }
    } else if (name === 'okx-candles') {
      const rows = parsed?.data;
      record.rows = Array.isArray(rows) ? rows.length : 0;
      if (!Array.isArray(rows) || rows.length === 0) record.validationErrors.push('OKX candles response has no rows');
    }
    if (parsed?.error) record.error = parsed.error;
  } catch (error) {
    record.error = error?.message || String(error);
  }
  return record;
}

const report = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  timeoutMsPerSymbol: TIMEOUT_MS,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
  symbols: [],
  endpointProbes: [],
};
const failures = [];
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  for (const symbol of SYMBOLS) {
    const deadline = Date.now() + TIMEOUT_MS;
    const remaining = () => Math.max(1, deadline - Date.now());
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const proxyCalls = [];
    const assetRetries = [];
    const pageErrors = [];
    const requestFailures = [];
    const consoleErrors = [];
    const resourceFailures = [];

    page.on('response', (response) => {
      if (response.url().includes('/api/chart-proxy/')) {
        const headers = response.headers() || {};
        proxyCalls.push({
          url: response.url(),
          status: response.status(),
          provider: headers['x-market-data-fallback'] || null,
          sourceKind: headers['x-market-data-source-kind'] || null,
          diagnostics: headers['x-market-data-diagnostics'] || null,
        });
      }
    });
    page.on('response', (response) => {
      if (response.status() >= 400) resourceFailures.push({ url: response.url(), status: response.status(), contentType: response.headers()['content-type'] || null });
    });
    page.on('pageerror', (error) => pageErrors.push({ message: String(error?.message || error), stack: String(error?.stack || '') }));
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/chart-proxy/')) {
        requestFailures.push({ url: request.url(), error: request.failure()?.errorText || 'request failed' });
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await page.setExtraHTTPHeaders({ 'Accept': 'text/html', 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' });
    await page.addInitScript(() => { window.__TA_E2E__ = true; });
    // Cloudflare may briefly expose a stale asset manifest at one edge after deployment.
    // Retry 404s for Wickline static assets within this symbol's existing 45-second budget.
    // A persistent 404 remains visible to the strict health check below.
    await page.route('**/wickline/**', async (route) => {
      const request = route.request();
      const attempts = [];
      let response;
      for (let attempt = 1; attempt <= 8; attempt++) {
        const budget = deadline - Date.now();
        if (budget <= 1) {
          await route.abort('timedout');
          return;
        }
        try {
          response = await route.fetch({ timeout: Math.max(1, Math.min(10000, budget)) });
        } catch {
          await route.abort('timedout');
          return;
        }
        if (response.status() !== 404) break;
        attempts.push({ attempt, status: 404, ray: response.headers()['cf-ray'] || null });
        const waitMs = Math.min(5000, Math.max(0, deadline - Date.now() - 1));
        if (attempt < 8 && waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
        else break;
      }
      if (attempts.length) assetRetries.push({ url: request.url(), attempts });
      if (response) await route.fulfill({ response });
      else await route.abort('timedout');
    });

    const entry = {
      symbol,
      timeoutMs: TIMEOUT_MS,
      navStatus: null,
      navError: null,
      timedOut: false,
      view: null,
      proxyCalls,
      requestFailures,
      consoleErrors,
      resourceFailures,
      assetRetries,
      navigationAttempts: [],
      pageErrors,
    };
    const hash = '#s=' + encodeURIComponent(symbol) + '&tf=15m';
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const budget = remaining();
        if (budget <= 0) throw new Error('navigation budget exhausted');
        try {
                    const attemptUrl = BASE + '/wickline?__ta_chart_e2e=' + Date.now() + '-' + attempt + hash;
          const response = await page.goto(attemptUrl, {
            waitUntil: 'domcontentloaded',
            timeout: Math.max(1, Math.floor(budget / (3 - attempt))),
          });
          entry.navStatus = response ? response.status() : null;
          entry.navigationAttempts.push({ attempt, status: entry.navStatus });
          if (entry.navStatus === 200) break;
        } catch (error) {
          entry.navigationAttempts.push({ attempt, error: error?.message || String(error) });
          if (attempt === 2) throw error;
        }
      }
      if (entry.navStatus !== 200) entry.navError = 'chart entry did not return HTTP 200 after two bounded requests';
    } catch (error) {
      entry.navError = error?.message || String(error);
      if (/timeout/i.test(entry.navError) || Date.now() >= deadline) entry.timedOut = true;
    }

    if (!entry.navError) {
      try {
        await page.waitForFunction((expected) => {
          const view = window.__wickline?.views?.()[0];
          return !!view && view.state.symbol === expected && view.bars?.length >= 2;
        }, symbol, { timeout: remaining() });
      } catch (error) {
        entry.timedOut = Date.now() >= deadline || /timeout/i.test(error?.message || '');
        entry.waitError = error?.message || String(error);
      }
      try {
        entry.view = await page.evaluate(() => {
          const view = window.__wickline?.views?.()[0];
          if (!view) return null;
          const loading = view.el?.querySelector('.overlay.loading');
          return {
            symbol: view.state.symbol,
            bars: view.bars?.length || 0,
            missingVolumeBars: view.bars?.filter((bar) => !Number.isFinite(bar.volume)).length || 0,
            invalidTimeBars: view.bars?.filter((bar) => !Number.isFinite(bar.time)).length || 0,
            canvasCount: view.chartEl?.querySelectorAll('canvas').length || 0,
            error: view.el?.querySelector('.overlay.error')?.innerText?.trim() || null,
            loading: !!(loading && !loading.hidden),
          };
        });
      } catch (error) {
        entry.view = { evaluateError: error?.message || String(error) };
      }
    }

    if (symbol === "BYBITF:BTCUSDT") {
      const futuresCandleCalls = proxyCalls.filter((call) =>
        /\/api\/chart-proxy\/(?:bybit\/v5\/market\/kline|okx\/api\/v5\/market\/candles|binancef\/fapi\/v1\/klines)/.test(call.url)
      );
      entry.futuresCandleCalls = futuresCandleCalls;
      const successfulFuturesCall = futuresCandleCalls.find((call) => call.status === 200);
      if (!successfulFuturesCall) failures.push("symbol:BYBITF:missing successful futures-candle proxy response");
      if (futuresCandleCalls.some((call) => call.status === 200 && call.provider && call.sourceKind !== "USDT-FUTURES-candles")) {
        failures.push("symbol:BYBITF:futures fallback returned a non-futures source marker");
      }
    }

    report.symbols.push(entry);
    const view = entry.view || {};
    const healthy = entry.navStatus === 200 && !entry.navError && !entry.timedOut &&
      view.bars >= 2 && view.canvasCount >= 1 && !view.error && !view.loading &&
      view.invalidTimeBars === 0 && pageErrors.length === 0 && requestFailures.length === 0 &&
      !resourceFailures.some((failure) => failure.status === 404 && new URL(failure.url).pathname.startsWith('/wickline/'));
    if (!healthy) failures.push('symbol:' + symbol);
    await context.close();
  }

  const probeContext = await browser.newContext();
  const probes = [
    ['binancef-ticker', BASE + '/api/chart-proxy/binancef/fapi/v1/ticker/24hr?symbol=BTCUSDT'],
    ['binancef-klines-warmup', BASE + '/api/chart-proxy/binancef/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=1000'],
    ['binancef-klines', BASE + '/api/chart-proxy/binancef/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=3'],
    ['spot-tickers', BASE + '/api/chart-proxy/binance/api/v3/ticker/24hr?type=MINI&symbols=%5B%22BTCUSDT%22%5D'],
    ['okx-candles', BASE + '/api/chart-proxy/okx/api/v5/market/candles?instId=BTC-USDT&bar=15m&limit=3'],
  ];
  for (const [name, url] of probes) {
    // Futures providers can briefly rate-limit a larger warmup request. Retry only
    // transient 429/502/503/504 responses; final HTTP/data validation remains strict.
    const record = name === 'binancef-klines-warmup'
      ? await probeWithTransientRetry(probeContext, name, url)
      : await probe(probeContext, name, url);
    report.endpointProbes.push(record);
    if (record.status !== 200 || record.validationErrors.length || record.error) failures.push('probe:' + name);
  }
  await probeContext.close();
} finally {
  await browser.close();
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n### Chart-proxy E2E report\n```json\n' + JSON.stringify({ ...report, failures }, null, 2) + '\n```\n');
console.log(JSON.stringify(report, null, 2));
if (failures.length) {
  const summary = 'E2E FAILURES: ' + failures.join(', ');
  // Surface a concise failure list in the GitHub check-run annotations API;
  // keep the complete per-symbol diagnostics in the step summary and raw log.
  console.log('::error title=Chart-proxy E2E failed::' + summary);
  console.error(summary);
  process.exit(1);
}
console.log('E2E PASSED: all isolated symbols and endpoint probes healthy.');