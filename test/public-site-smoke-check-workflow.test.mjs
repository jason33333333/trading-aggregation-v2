import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public smoke check runs after deployment and checks the deployed revision", async () => {
  const workflow = await readFile(new URL("../.github/workflows/public-site-smoke-check.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_run:\s*\n\s+workflows:\s*\["Deploy main site to Cloudflare Workers"\]/);
  assert.match(workflow, /ref:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\|\|\s*github\.sha\s*\}\}/);
  assert.match(workflow, /push:\s*\n\s+branches:\s*\[main\]\s*\n\s+paths:\s*\n\s+- "scripts\/public-site-smoke-check\.mjs"\s*\n\s+- "\.github\/workflows\/public-site-smoke-check\.yml"/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
});
