import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Wickline fallback serves pinned data and favicon when the Cloudflare asset binding misses", async () => {
  const [configText, route, workflow, generatedModule] = await Promise.all([
    readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
    readFile(new URL("../app/wickline/[...path]/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../.github/workflows/deploy-site.yml", import.meta.url), "utf8"),
    readFile(new URL("../lib/wickline-static-assets.ts", import.meta.url), "utf8"),
  ]);
  const config = JSON.parse(configText);
  assert.ok(
    config.assets?.run_worker_first?.includes("/wickline/*"),
    "all Wickline paths, including pinned fallback data and favicon assets, must pass through the Worker first"
  );
  assert.match(route, /assets\.fetch\(assetRequest\)/);
  assert.match(route, /wicklineStaticAssets\[routePath\]/);
  assert.match(route, /if \(!response\.ok && bundledAsset\)/);
  assert.match(route, /worker-bundled-static-asset-fallback/);

  for (const path of ["data/us-stocks.json", "data/us-etfs.json", "favicon.svg"]) {
    assert.ok(workflow.includes(path), `deploy workflow must generate a fallback for ${path}`);
    assert.ok(generatedModule.includes("wicklineStaticAssets"), "the typed fallback module must exist for CI builds");
  }
});
