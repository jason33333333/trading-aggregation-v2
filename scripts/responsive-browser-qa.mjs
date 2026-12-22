import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baseUrl = (process.env.SITE_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const outputDir = process.env.RESPONSIVE_QA_DIR || "artifacts/responsive-qa";
const routes = [
  { path: "/", heading: "看清交易世界" },
  { path: "/platforms", heading: "全球交易平台排名与搜索" },
  { path: "/platform-sources", heading: "全球金融监管官方查询入口" },
  { path: "/news", heading: "金融监管与市场资讯" },
  { path: "/academy", heading: "交易知识学院" },
  { path: "/forum", heading: "交易者论坛" },
];
const viewports = [
  { name: "1440", width: 1440, height: 1000 },
  { name: "1024", width: 1024, height: 900 },
  { name: "768", width: 768, height: 900 },
  { name: "390", width: 390, height: 844 },
];

await mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const failures = [];
const results = [];
try {
  for (const viewport of viewports) {
    for (const route of routes) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1 });
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      let response;
      try {
        response = await page.goto(baseUrl + route.path, { waitUntil: "domcontentloaded", timeout: 45000 });
        if (!response?.ok()) throw new Error("Route returned HTTP " + (response?.status() ?? "no response"));
        await page.locator("h1").first().waitFor({ state: "visible", timeout: 15000 });
        await page.waitForTimeout(300);
        const heading = (await page.locator("h1").first().innerText()).trim();
        if (!heading.includes(route.heading)) throw new Error("Unexpected page heading: " + heading);
        const file = path.join(outputDir, route.path === "/" ? "home" : route.path.slice(1).replaceAll("/", "-"), viewport.name + ".png");
        await mkdir(path.dirname(file), { recursive: true });
        await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
        const layout = await page.evaluate(() => ({
          viewportWidth: window.innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          bodyWidth: document.body.scrollWidth,
          horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        }));
        if (layout.horizontalOverflow) throw new Error("Horizontal overflow: " + JSON.stringify(layout));
        if (viewport.width <= 760) {
          const toggle = page.locator(".mobile-menu-toggle");
          await toggle.waitFor({ state: "visible", timeout: 5000 });
          await toggle.click();
          if (await toggle.getAttribute("aria-expanded") !== "true") throw new Error("Mobile navigation did not open");
          await page.locator(".primary-nav.is-open").waitFor({ state: "visible", timeout: 3000 });
        }
        if (pageErrors.length) throw new Error("Uncaught browser page errors: " + pageErrors.join(" | "));
        results.push({ route: route.path, viewport: viewport.name, status: response?.status(), heading, layout, screenshot: file });
      } catch (error) {
        failures.push({ route: route.path, viewport: viewport.name, status: response?.status() ?? null, error: String(error?.stack || error), pageErrors });
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify({ passed: results.length, failed: failures.length, results, failures }, null, 2));
if (failures.length) process.exitCode = 1;
