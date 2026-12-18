import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Wickline favicon is routed through the Worker asset binding", async () => {
  const [configText, route] = await Promise.all([
    readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
    readFile(new URL("../app/wickline/[...path]/route.ts", import.meta.url), "utf8")
  ]);
  const config = JSON.parse(configText);
  assert.ok(
    config.assets?.run_worker_first?.includes("/wickline/favicon.svg"),
    "the favicon path must explicitly use run_worker_first"
  );
  assert.match(route, /assets\.fetch\(assetRequest\)/);
  assert.match(route, /new URL\("\/wickline\/"/);
});
