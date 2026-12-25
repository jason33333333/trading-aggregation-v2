import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public smoke check runs after deployment and checks the deployed revision", async () => {
  const workflow = await readFile(new URL("../.github/workflows/public-site-smoke-check.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_run:\s*\n\s+workflows:\s*\["Deploy main site to Cloudflare Workers"\]/);
  assert.match(workflow, /ref:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\|\|\s*github\.sha\s*\}\}/);
  assert.ok(workflow.includes('cron: "5,35 * * * *"'), "smoke schedule must remain staggered");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /scripts\/public-site-smoke-check\.mjs/);
  assert.match(workflow, /group:\s*public-site-smoke-check\s*\n/);
  assert.match(workflow, /cancel-in-progress:\s*false/);

  const collectorWorkflow = await readFile(new URL("../.github/workflows/collector-runtime-audit.yml", import.meta.url), "utf8");
  assert.ok(collectorWorkflow.includes('cron: "52 */3 * * *"'), "collector audit schedule must remain staggered");

  const smokeScript = await readFile(new URL("../scripts/public-site-smoke-check.mjs", import.meta.url), "utf8");
  assert.match(smokeScript, /marketProfileSlugs\s*=\s*\[/);
  assert.match(smokeScript, /duration_ms=/);
  assert.match(smokeScript, /CLOUDFLARE_WORKER_RESOURCE_LIMIT/);
  assert.match(smokeScript, /marketProfileBatchSize = 2/);
  assert.match(smokeScript, /offset \+= marketProfileBatchSize/);
  assert.match(smokeScript, /response\.status === 503 && \/Worker exceeded resource limits\/i\.test/);
  assert.match(smokeScript, /if \(failures > 0\) process\.exitCode = 1/);
  for (const slug of ["coinbase", "kraken", "exness", "ig", "oanda", "pepperstone", "cmc-markets", "plus500", "xtb", "amp-futures", "charles-schwab", "ninjatrader", "etoro", "futu", "interactive-brokers", "robinhood", "saxo-bank"]) {
    assert.ok(smokeScript.includes(`"${slug}"`), `missing market profile smoke check for ${slug}`);
  }
  assert.match(smokeScript, /价格与费用记录/);
  assert.match(smokeScript, /执行质量与滑点/);
  assert.match(smokeScript, /待工作人员审核/);
  assert.match(smokeScript, /Pricing records/);
  assert.match(smokeScript, /Execution quality & slippage/);
  assert.match(smokeScript, /Pending staff review/);
  assert.match(smokeScript, /Founding \/ history/);
  assert.match(smokeScript, /normalizedBody = body\.replace\(/);
  for (const path of ["/admin", "/admin/news", "/admin/news/editorial", "/admin/reports", "/admin/news-comments", "/admin/forum-comments", "/admin/operations", "/admin/batch-workspace", "/admin/copilot", "/admin/platforms", "/admin/platform-classification", "/admin/platform-coverage", "/admin/platform-monitoring", "/admin/platform-regulatory", "/admin/platform-regulatory-candidates", "/admin/platform-research-runs", "/admin/platform-reviews"]) {
    assert.ok(smokeScript.includes(`"${path}"`), `missing protected-route smoke check for ${path}`);
  }


});