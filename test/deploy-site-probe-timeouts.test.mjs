import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

function section(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, "workflow section markers must exist: " + startMarker);
  return source.slice(start, end);
}

test("post-deploy edge and asset probes have bounded request and retry budgets", async () => {
  const workflow = await readFile(new URL("../.github/workflows/deploy-site.yml", import.meta.url), "utf8");
  const edge = section(workflow, "name: Wait for Cloudflare edge propagation", "- name: Install Playwright browser");
  assert.match(edge, /seq 1 12/);
  assert.match(edge, /--connect-timeout 2 --max-time 4/);
  assert.doesNotMatch(edge, /--max-time 10|seq 1 18/);

  const assets = section(workflow, "name: Verify Wickline assets on the deployed Worker", "- name: Verify every HTML-referenced Wickline stylesheet");
  assert.match(assets, /attempt" -le 6/);
  assert.match(assets, /--connect-timeout 3 --max-time 6/);
  assert.doesNotMatch(assets, /--max-time 20|attempt" -le 18/);

  const favicons = section(workflow, "name: Verify site and Wickline favicon assets", "- name: Verify Turnstile on the deployed login page");
  assert.match(favicons, /attempt" -le 6/);
  assert.match(favicons, /--connect-timeout 3 --max-time 6/);
  assert.doesNotMatch(favicons, /--max-time 20|attempt" -le 18/);

  const turnstile = section(workflow, "name: Verify Turnstile on the deployed login page", "- name: Verify real Yahoo GC=F futures candles");
  assert.match(turnstile, /attempt" -le 6/);
  assert.match(turnstile, /--connect-timeout 3 --max-time 6/);
  assert.doesNotMatch(turnstile, /--max-time 20|attempt" -le 12/);
});
