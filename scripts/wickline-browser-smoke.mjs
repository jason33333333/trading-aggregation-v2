import { chromium } from 'playwright';

const base = process.env.WICKLINE_BASE_URL || 'https://trading-aggregation-v2.bruno19353883732.workers.dev';
const url = `${base}/wickline/index.html#s=YAHOO%3AGC%3DF&tf=1h`;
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
    sameOriginFailures.push({ status: response.status(), url: response.url(), body: body.slice(0, 500) });
  }
});
try {
  await page.addInitScript(() => { window.__TA_E2E__ = true; });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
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
      bootstrap, pageErrors, consoleErrors, requestFailures, sameOriginFailures,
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
  const unexpectedFailures = sameOriginFailures.filter((failure) => !expectedProviderFailures.includes(failure));
  const unexpectedConsoleErrors = consoleErrors.filter((message) =>
    !(/status of 502/.test(message) && expectedProviderFailures.length > 0));
  if (result.bars < 2 || result.canvasCount < 1 ||
      result.chartBox.width < 300 || result.chartBox.height < 200 ||
      result.canvasPixels.every((canvas) => canvas.width < 300 || canvas.height < 200) ||
      result.chartError || result.loading || pageErrors.length ||
      unexpectedFailures.length || unexpectedConsoleErrors.length) {
    throw new Error(JSON.stringify({
      result, pageErrors, unexpectedConsoleErrors, consoleErrors, requestFailures,
      unexpectedFailures, expectedProviderFailures,
    }, null, 2));
  }
  console.log(JSON.stringify({
    ok: true, result, pageErrors, consoleErrors, requestFailures,
    expectedProviderFailures, unexpectedFailures,
  }, null, 2));
} finally {
  await browser.close();
}
