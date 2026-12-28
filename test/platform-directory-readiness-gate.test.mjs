import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("platform directory hard-filter changes require a production backfill and pre-deploy plan", async () => {
  const workflow = await readFile(new URL("../.github/workflows/platform-directory-readiness-gate.yml", import.meta.url), "utf8");

  assert.match(workflow, /pull_request_target:/);
  assert.match(workflow, /branches:\s*\[main\]/);
  assert.match(workflow, /app\/platforms\/page\.tsx/);
  assert.match(workflow, /app\/admin\/platform-domains\/page\.tsx/);
  assert.match(workflow, /lib\/platform-directory-eligibility\.mjs/);
  assert.match(workflow, /lib\/platform-official-domain\.mjs/);
  assert.match(workflow, /supabase\/migrations\/\*\*/);
  assert.match(workflow, /actions\/github-script@v7/);
  assert.match(workflow, /github\.rest\.pulls\.listFiles/);
  assert.match(workflow, /Production directory backfill/);
  assert.match(workflow, /Pre-deploy verification/);
});

test("production readiness gate is read-only and never executes pull-request code", async () => {
  const workflow = await readFile(new URL("../.github/workflows/platform-directory-readiness-gate.yml", import.meta.url), "utf8");

  assert.match(workflow, /permissions:\s*\n\s+contents: read\s*\n\s+pull-requests: read/);
  assert.match(workflow, /pull_request_target deliberately uses only this trusted base-branch/);
  assert.doesNotMatch(workflow, /actions\/checkout/);
  assert.doesNotMatch(workflow, /method:\s*["'](?:POST|PATCH|PUT|DELETE)["']/i);
  assert.match(workflow, /method: "GET"/);
  assert.match(workflow, /SUPABASE_SERVICE_ROLE_KEY/);
});

test("production gate requires active exact-host verified evidence for every published market category", async () => {
  const workflow = await readFile(new URL("../.github/workflows/platform-directory-readiness-gate.yml", import.meta.url), "utf8");

  for (const category of ["forex", "gold", "stocks", "futures", "crypto", "indices", "commodities", "bonds", "options", "funds"]) {
    assert.ok(workflow.includes('"' + category + '"'), "missing market category " + category);
  }
  assert.match(workflow, /published: "eq\.true"/);
  assert.match(workflow, /verification_status: "eq\.verified"/);
  assert.match(workflow, /expires_at\.is\.null,expires_at\.gt\./);
  assert.match(workflow, /row\.platform_id === platform\.id/);
  assert.match(workflow, /row\.website_host\.toLowerCase\(\) === host/);
  assert.match(workflow, /normalizeHttpsHost\(row\.website_url\) === host/);
  assert.match(workflow, /missing\.length > 0/);
  assert.match(workflow, /Public platform directory smoke/);
});
