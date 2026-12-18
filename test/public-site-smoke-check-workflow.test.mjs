import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public smoke check runs only after deployment and checks the deployed revision", async () => {
  const workflow = await readFile(new URL("../.github/workflows/public-site-smoke-check.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_run:\s*\n\s+workflows:\s*\["Deploy main site to Cloudflare Workers"\]/);
  assert.match(workflow, /ref:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\|\|\s*github\.sha\s*\}\}/);
  assert.doesNotMatch(workflow, /^\s{2}push:/m, "push-triggered checks can race the production deployment");
  assert.match(workflow, /schedule:\s*\n\s+- cron: "\*\/30 \* \* \* \*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
  assert.match(workflow, /github\.event_name != 'workflow_run'[\s\S]*github\.event\.workflow_run\.conclusion == 'success'/);

  const smokeScript = await readFile(new URL("../scripts/public-site-smoke-check.mjs", import.meta.url), "utf8");
  assert.match(smokeScript, /marketProfileSlugs\s*=\s*\[/);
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
});
