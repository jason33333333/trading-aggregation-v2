import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("AI quality audit preserves failing test output at the end of its issue log", async () => {
  const workflow = await readFile(new URL("../.github/workflows/ai-autonomous-quality-audit.yml", import.meta.url), "utf8");
  assert.match(workflow, /TEST_LOG=\/tmp\/ai-audit-tests\.log/);
  assert.match(workflow, /TEST_FAILED=0/);
  assert.match(workflow, /"\$@" > "\$TEST_LOG" 2>&1/);
  assert.match(workflow, /TEST_FAILED=1/);
  assert.match(workflow, /TEST FAILURE DETAILS \(last 6,000 chars\)/);
  assert.match(workflow, /tail -c 6000 "\$TEST_LOG"/);
  assert.ok(workflow.indexOf("TEST FAILURE DETAILS") > workflow.indexOf("platform research Worker health"));
});
