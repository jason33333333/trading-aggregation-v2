import { appendFileSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.env.WICKLINE_BASE_URL || 'https://trading-aggregation-v2.bruno19353883732.workers.dev';
const entryPath = `${base}/wickline`;
const chartSymbol = process.env.WICKLINE_SYMBOL || 'YAHOO:GC=F';
const chartTimeframe = process.env.WICKLINE_TIMEFRAME || '1h';
const chartHash = '#s=' + encodeURIComponent(chartSymbol) + '&tf=' + encodeURIComponent(chartTimeframe);
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
const consoleErrors = [];
const requestFailures = [];
const sameOriginFailures = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 400));
});
page.on('requestfailed', (request) => requestFailures.push({
  url: request.url(), error: request.failure()?.errorText || 'unknown',
}));
page.on('response', async (response) => {
  if (response.url().startsWith(base) && response.status() >= 400) {
    const body = await response.text().catch(() => '');
    sameOriginFailures.push({ status: response.status(), url: response.url(), body: body.slice(0, 500), route: response.headers()['x-wickline-asset-route'] || null, ray: response.headers()['cf-ray'] || null });
  }
});
const navigationAttempts = [];
try {
  await page.setExtraHTTPHeaders({ 'Accept': 'text/html', 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' });
  await page.addInitScript(() => { window.__TA_E2E__ = true; });
  let navigationResponse = null;
  // Worker versions and their static-asset manifests propagate across Cloudflare
  // locations after deploy. Retry the clean production URL for the same 90-second
  // window used by the asset smoke test before treating a transient edge 404 as final.
  for (let attempt = 1; attempt <= 18; attempt++) {
    try {
      const attemptUrl = `${entryPath}?__ta_smoke=${Date.now()}-${attempt}${chartHash}`;
      navigationResponse = await page.goto(attemptUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      navigationAttempts.push({ attempt, status: navigationResponse?.status() ?? null });
      if (navigationResponse?.status() === 200) break;
    } catch (error) {
      navigationAttempts.push({ attempt, status: null, error: String(error?.message || error).slice(0, 300) });
    }
    if (attempt < 18) await page.waitForTimeout(5000);
  }
  if (navigationResponse?.status() !== 200) {
    throw new Error('Wickline entry navigation failed after clean-path retries: ' + JSON.stringify({
      navigationAttempts, pageErrors, consoleErrors, requestFailures, sameOriginFailures,
    }, null, 2));
  }
  if (navigationResponse?.status() !== 200) {
    throw new Error('Wickline entry remained unavailable after retries: ' + JSON.stringify(navigationAttempts));
  }
  await page.waitForTimeout(7000);
  const bootstrap = await page.evaluate(() => ({
    title: document.title,
    readyState: document.readyState,
    url: location.href,
    appScript: [...document.scripts].map((s) => s.src).filter(Boolean),
    bodyText: (document.body?.innerText || '').slice(0, 600),
    hasWickline: !!window.__wickline,
    viewCount: window.__wickline?.views?.().length ?? 0,
    chartCells: document.querySelectorAll('.cell').length,
    chartHosts: document.querySelectorAll('.chart-host').length,
  }));
  if (!bootstrap.hasWickline || bootstrap.viewCount < 1) {
    throw new Error('Wickline app did not bootstrap: ' + JSON.stringify({
      bootstrap, navigationAttempts, pageErrors, consoleErrors, requestFailures, sameOriginFailures,
    }, null, 2));
  }
  try {
    await page.waitForFunction(() => {
      const view = window.__wickline?.views?.()[0];
      return !!view && view.bars?.length > 0;
    }, null, { timeout: 60000 });
  } catch (error) {
    const runtime = await page.evaluate(() => {
      const view = window.__wickline?.views?.()[0];
      return view ? {
        symbol: view.state.symbol, timeframe: view.tf?.id, bars: view.bars?.length ?? 0,
        status: view.status, error: view.el.querySelector('.overlay.error')?.innerText?.trim() || null,
        loading: !view.el.querySelector('.overlay.loading')?.hidden,
      } : null;
    });
    throw new Error('Wickline chart did not load candles: ' + JSON.stringify({
      runtime, pageErrors, consoleErrors, requestFailures, sameOriginFailures,
    }, null, 2));
  }
  const result = await page.evaluate(() => {
    const view = window.__wickline.views()[0];
    const rect = view.chartEl.getBoundingClientRect();
    const canvases = [...view.chartEl.querySelectorAll('canvas')];
    return {
      symbol: view.state.symbol,
      timeframe: view.tf?.id,
      bars: view.bars.length,
      canvasCount: canvases.length,
      canvasPixels: canvases.map((canvas) => ({ width: canvas.width, height: canvas.height })),
      chartBox: { width: Math.round(rect.width), height: Math.round(rect.height) },
      chartError: view.el.querySelector('.overlay.error')?.innerText?.trim() || null,
      loading: !view.el.querySelector('.overlay.loading')?.hidden,
    };
  });
  const expectedProviderFailures = sameOriginFailures.filter((failure) =>
    failure.status === 502 && /\/api\/chart-proxy\/(?:binance|binancef)\//.test(failure.url));
  const transientEntry404Paths = new Set(['/wickline', '/wickline/index.html', '/wickline/entry.html']);
  const transientEntry404s = navigationAttempts.some((attempt) => attempt.status === 200)
    ? sameOriginFailures.filter((failure) => failure.status === 404 && transientEntry404Paths.has(new URL(failure.url).pathname))
    : [];
  const ignoredFailures = [...expectedProviderFailures, ...transientEntry404s];
  const unexpectedFailures = sameOriginFailures.filter((failure) => !ignoredFailures.includes(failure));
  const unexpectedConsoleErrors = consoleErrors.filter((message) =>
    !(/status of 502/.test(message) && expectedProviderFailures.length > 0));
  if (result.bars < 2 || result.canvasCount < 1 ||
      result.chartBox.width < 300 || result.chartBox.height < 200 ||
      result.canvasPixels.every((canvas) => canvas.width < 300 || canvas.height < 200) ||
      result.chartError || result.loading || pageErrors.length ||
      unexpectedFailures.length || unexpectedConsoleErrors.length) {
    throw new Error(JSON.stringify({
      result, navigationAttempts, pageErrors, unexpectedConsoleErrors, consoleErrors, requestFailures,
      unexpectedFailures, expectedProviderFailures,
    }, null, 2));
  }
  console.log(JSON.stringify({
    ok: true, result, navigationAttempts, pageErrors, consoleErrors, requestFailures,
    expectedProviderFailures, unexpectedFailures,
  }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n### Wickline Chromium smoke — PASS\n```json\n' + JSON.stringify({ ok: true, symbol: chartSymbol, timeframe: chartTimeframe, result, navigationAttempts, pageErrors, consoleErrors, requestFailures, sameOriginFailures, expectedProviderFailures, unexpectedFailures }, null, 2) + '\n```\n');
} catch (error) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n### Wickline Chromium smoke — FAIL\n```json\n' + JSON.stringify({ ok: false, symbol: chartSymbol, timeframe: chartTimeframe, error: String(error?.stack || error), navigationAttempts, pageErrors, consoleErrors, requestFailures, sameOriginFailures }, null, 2) + '\n```\n');
  throw error;
} finally {
  await browser.close();
}
