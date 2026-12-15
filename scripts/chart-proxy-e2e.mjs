// Independent, diagnostic-first E2E for chart-proxy fallbacks.
import { chromium } from 'playwright';

const BASE = 'https://trading-aggregation-v2.bruno19353883732.workers.dev';
const SYMBOLS = ['BINANCE:BTCUSDT', 'BINANCEF:BTCUSDT', 'BYBIT:BTCUSDT', 'BYBITF:BTCUSDT'];
const NAV_TIMEOUT_MS = 15000;
const DATA_TIMEOUT_MS = 30000;
const REQUEST_TIMEOUT_MS = 25000;

function sample(text, limit = 500) {
  const s = String(text || '');
  return s.length > limit ? s.slice(0, limit) + '…' : s;
}
function finitePositive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}
async function probe(context, name, url) {
  const rec = { name, url, status: null, provider: null, sourceKind: null, rows: null, lastPrice: null, error: null, bodySample: null, validationErrors: [] };
  try {
    const res = await context.request.get(url, { timeout: REQUEST_TIMEOUT_MS });
    rec.status = res.status();
    const h = res.headers() || {};
    rec.provider = h['x-market-data-fallback'] || null;
    rec.sourceKind = h['x-market-data-source-kind'] || null;
    const body = await res.text();
    rec.bodySample = sample(body);
    let parsed;
    try { parsed = JSON.parse(body); }
    catch { rec.validationErrors.push('response is not valid JSON'); }
    if (name === 'binancef-ticker') {
      const ticker = Array.isArray(parsed) ? parsed[0] : parsed;
      rec.lastPrice = ticker?.lastPrice ?? ticker?.price ?? null;
      if (!finitePositive(rec.lastPrice)) rec.validationErrors.push('ticker lastPrice/price is not a finite positive number');
    } else if (name.endsWith('-klines') || name === 'okx-candles') {
      const bybitProbe = name === 'bybit-spot-klines' || name === 'bybitf-klines';
      const okxProbe = name === 'okx-candles';
      const rows = bybitProbe ? parsed?.result?.list : okxProbe ? parsed?.data : parsed;
      if (!Array.isArray(rows) || rows.length === 0) rec.validationErrors.push('native kline response has no rows');
      else {
        rec.rows = rows.length;
        let previous = bybitProbe || okxProbe ? Infinity : -Infinity;
        for (const [i, row] of rows.entries()) {
          if (!Array.isArray(row) || row.length < 6) { rec.validationErrors.push('kline row ' + i + ' has fewer than 6 fields'); continue; }
          const nums = row.slice(0, 6).map(Number);
          const orderBad = bybitProbe || okxProbe ? nums[0] >= previous : nums[0] <= previous;
          if (!nums.every(Number.isFinite) || orderBad || nums[1] <= 0 ||
              nums[2] < Math.max(nums[1], nums[4]) || nums[3] > Math.min(nums[1], nums[4]) || nums[4] <= 0 || nums[5] < 0) {
            rec.validationErrors.push('kline row ' + i + ' has invalid OHLCV or timestamp ordering');
          }
          previous = nums[0];
        }
      }
      const futuresProbe = name === 'binancef-klines' || name === 'bybitf-klines';
      if (rec.provider && futuresProbe && rec.sourceKind !== 'USDT-FUTURES-candles') rec.validationErrors.push('perpetual fallback missing USDT-FUTURES-candles source marker');
      if (rec.provider && !futuresProbe && rec.sourceKind !== 'SPOT-candles') rec.validationErrors.push('spot fallback missing SPOT-candles source marker');
    } else if (name === 'spot-tickers') {
      const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      rec.rows = rows.length;
      if (!rows.length || !rows.some((row) => finitePositive(row?.lastPrice ?? row?.price))) {
        rec.validationErrors.push('spot ticker response has no finite positive last price');
      }
    } else if (name === 'okx-candles') {
      rec.rows = Array.isArray(parsed) ? parsed.length : 0;
      if (!Array.isArray(parsed) || !parsed.length) rec.validationErrors.push('OKX candle response has no rows');
    }
    if (parsed?.error) rec.error = parsed.error;
  } catch (e) {
    rec.error = e && e.message ? e.message : String(e);
  }
  return rec;
}

const report = { generatedAt: new Date().toISOString(), base: BASE, timeoutsMs: { navigation: NAV_TIMEOUT_MS, data: DATA_TIMEOUT_MS, request: REQUEST_TIMEOUT_MS }, symbols: [], endpointProbes: [] };
const failures = [];
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  for (const symbol of SYMBOLS) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const proxyCalls = [];
    const pageErrors = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/chart-proxy/')) {
        const h = r.headers() || {};
        proxyCalls.push({ url: r.url(), status: r.status(), provider: h['x-market-data-fallback'] || null, sourceKind: h['x-market-data-source-kind'] || null });
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e?.message || e)));
    await page.addInitScript(() => { window.__TA_E2E__ = true; });
    const entry = { symbol, navStatus: null, navError: null, navigationAttempts: [], timedOut: false, view: null, proxyCalls, pageErrors };
    const hash = '#s=' + encodeURIComponent(symbol) + '&tf=15m';
    try {
      // Two bounded attempts share the same 15-second navigation budget; a transient edge 404
      // is retried once, while a persistent 404 remains a hard failure.
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const resp = await page.goto(BASE + '/wickline/index.html?e2eAttempt=' + attempt + hash, {
            waitUntil: 'domcontentloaded',
            timeout: Math.floor(NAV_TIMEOUT_MS / 2),
          });
          entry.navStatus = resp ? resp.status() : null;
          entry.navigationAttempts.push({ attempt, status: entry.navStatus });
          if (entry.navStatus === 200) break;
        } catch (e) {
          entry.navigationAttempts.push({ attempt, error: e?.message || String(e) });
          if (attempt === 2) throw e;
        }
      }
      if (entry.navStatus !== 200) entry.navError = 'navigation did not return HTTP 200 after two bounded attempts';
    } catch (e) {
      entry.navError = e?.message || String(e);
    }
    if (!entry.navError) {
      try {
        await page.waitForFunction((expected) => {
          const v = window.__wickline?.views?.()[0];
          return !!v && v.state.symbol === expected && v.bars?.length >= 2;
        }, symbol, { timeout: DATA_TIMEOUT_MS });
      } catch {
        entry.timedOut = true;
      }
      try {
        entry.view = await page.evaluate(() => {
          const v = window.__wickline?.views?.()[0];
          if (!v) return null;
          const loading = v.el?.querySelector('.overlay.loading');
          return {
            symbol: v.state.symbol,
            bars: v.bars?.length || 0,
            canvasCount: v.chartEl?.querySelectorAll('canvas').length || 0,
            error: v.el?.querySelector('.overlay.error')?.innerText?.trim() || null,
            loading: !!(loading && !loading.hidden),
          };
        });
      } catch (e) {
        entry.view = { evaluateError: e?.message || String(e) };
      }
    }
    report.symbols.push(entry);
    const v = entry.view || {};
    const ok = entry.navStatus === 200 && !entry.navError && !entry.timedOut && v.bars >= 2 &&
      v.canvasCount >= 1 && !v.error && !v.loading && pageErrors.length === 0;
    if (!ok) failures.push('symbol:' + symbol);
    await context.close();
  }

  const ctx = await browser.newContext();
  const probes = [
    ['binancef-ticker', BASE + '/api/chart-proxy/binancef/fapi/v1/ticker/24hr?symbol=BTCUSDT'],
    ['binancef-klines', BASE + '/api/chart-proxy/binancef/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=3'],
    ['binance-spot-klines', BASE + '/api/chart-proxy/binance/api/v3/klines?symbol=BTCUSDT&interval=15m&limit=3'],
    ['bybit-spot-klines', BASE + '/api/chart-proxy/bybit/v5/market/kline?category=spot&symbol=BTCUSDT&interval=15&limit=3'],
    ['spot-tickers', BASE + '/api/chart-proxy/binance/api/v3/ticker/24hr?type=MINI&symbols=%5B%22BTCUSDT%22%5D'],
    ['okx-candles', BASE + '/api/chart-proxy/okx/api/v5/market/candles?instId=BTC-USDT&bar=15m&limit=3'],
  ];
  for (const [name, url] of probes) {
    const rec = await probe(ctx, name, url);
    report.endpointProbes.push(rec);
    if (rec.status !== 200 || rec.validationErrors.length || rec.error) failures.push('probe:' + name);
  }
  await ctx.close();
} finally {
  await browser.close();
}
console.log(JSON.stringify(report, null, 2));
if (failures.length) {
  console.error('E2E FAILURES: ' + failures.join(', '));
  process.exit(1);
}
console.log('E2E PASSED: all isolated symbols and endpoint probes healthy.');
