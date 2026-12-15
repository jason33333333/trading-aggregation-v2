import { chromium } from 'playwright';

const base = process.env.WICKLINE_BASE_URL || 'https://trading-aggregation-v2.bruno19353883732.workers.dev';
const url = `${base}/wickline/index.html?e2e#s=YAHOO%3AGC%3DF&tf=1h`;
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
const sameOriginFailures = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('response', (response) => {
  if (response.url().startsWith(base) && response.status() >= 400) {
    sameOriginFailures.push({ status: response.status(), url: response.url() });
  }
});
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => window.__wickline?.views?.().length > 0, null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const view = window.__wickline?.views?.()[0];
    return !!view && view.bars?.length > 0;
  }, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const view = window.__wickline.views()[0];
    const rect = view.chartEl.getBoundingClientRect();
    const canvases = [...view.chartEl.querySelectorAll('canvas')];
    return {
      symbol: view.state.symbol,
      timeframe: view.tf?.id,
      bars: view.bars.length,
      canvasCount: canvases.length,
      canvasPixels: canvases.map((c) => ({ width: c.width, height: c.height })),
      chartBox: { width: Math.round(rect.width), height: Math.round(rect.height) },
      chartError: view.el.querySelector('.overlay.error')?.innerText?.trim() || null,
      loading: !view.el.querySelector('.overlay.loading')?.hidden,
    };
  });
  if (result.bars < 2 || result.canvasCount < 1 ||
      result.chartBox.width < 300 || result.chartBox.height < 200 ||
      result.canvasPixels.every((c) => c.width < 300 || c.height < 200) ||
      result.chartError || result.loading || pageErrors.length || sameOriginFailures.length) {
    throw new Error(JSON.stringify({ result, pageErrors, sameOriginFailures }, null, 2));
  }
  console.log(JSON.stringify({ ok: true, result, pageErrors, sameOriginFailures }, null, 2));
} finally {
  await browser.close();
}
