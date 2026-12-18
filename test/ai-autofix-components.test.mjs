import test from "node:test";
import assert from "node:assert/strict";
import { classifyModelResponse, extractUnifiedDiff, isAllowedRepairPath, validateUnifiedDiff } from "../scripts/ai-autofix-components.mjs";

test("AI repair allowlist accepts presentational components and one pure feed parser", () => {
  assert.equal(isAllowedRepairPath("components/ChartWorkspace.tsx"), true);
  assert.equal(isAllowedRepairPath("lib/ingestion/feed-parser.mjs"), true);
  assert.equal(isAllowedRepairPath("test/ingestion/feed-parser.test.mjs"), false);
  assert.equal(isAllowedRepairPath("lib/ingestion/screening.mjs"), false);
  assert.equal(isAllowedRepairPath("lib/ingestion/source-validation.mjs"), false);
  assert.equal(isAllowedRepairPath("components/CopilotReviewPanel.tsx"), false);
  assert.equal(isAllowedRepairPath("app/page.tsx"), false);
  assert.equal(isAllowedRepairPath("workers/platform-profile-research-crawler/index.mjs"), false);
  assert.equal(isAllowedRepairPath("components/../app/page.tsx"), false);
  assert.equal(isAllowedRepairPath("components/AuthPanel.tsx"), false);
});

test("extracts a unified diff from a model response", () => {
  const response = "Some explanation\n" +
    "diff --git a/components/ChartWorkspace.tsx b/components/ChartWorkspace.tsx\n" +
    "--- a/components/ChartWorkspace.tsx\n" +
    "+++ b/components/ChartWorkspace.tsx\n" +
    "@@ -1 +1 @@\n-old\n+new";
  assert.match(extractUnifiedDiff(response), /^diff --git /);
});

test("accepts a minimal patch to one allowed component", () => {
  const patch = [
    "diff --git a/components/ChartWorkspace.tsx b/components/ChartWorkspace.tsx",
    "--- a/components/ChartWorkspace.tsx",
    "+++ b/components/ChartWorkspace.tsx",
    "@@ -1 +1 @@",
    "-old",
    "+new"
  ].join("\n");
  assert.deepEqual(validateUnifiedDiff(patch), { ok: true, files: ["components/ChartWorkspace.tsx"] });
});

test("accepts a minimal patch to the exact pure feed parser file", () => {
  const patch = [
    "diff --git a/lib/ingestion/feed-parser.mjs b/lib/ingestion/feed-parser.mjs",
    "--- a/lib/ingestion/feed-parser.mjs",
    "+++ b/lib/ingestion/feed-parser.mjs",
    "@@ -1 +1 @@",
    "-old",
    "+new"
  ].join("\n");
  assert.deepEqual(validateUnifiedDiff(patch), { ok: true, files: ["lib/ingestion/feed-parser.mjs"] });
});

test("rejects patches that touch sensitive paths or multiple files", () => {
  const sensitive = [
    "diff --git a/app/api/auth/route.ts b/app/api/auth/route.ts",
    "--- a/app/api/auth/route.ts",
    "+++ b/app/api/auth/route.ts",
    "@@ -1 +1 @@",
    "-old",
    "+new"
  ].join("\n");
  assert.equal(validateUnifiedDiff(sensitive).ok, false);
  const multiple = [
    "diff --git a/components/ChartWorkspace.tsx b/components/ChartWorkspace.tsx",
    "--- a/components/ChartWorkspace.tsx",
    "+++ b/components/ChartWorkspace.tsx",
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "diff --git a/components/ChartToolbar.tsx b/components/ChartToolbar.tsx",
    "--- a/components/ChartToolbar.tsx",
    "+++ b/components/ChartToolbar.tsx",
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "diff --git a/components/ChartLegend.tsx b/components/ChartLegend.tsx",
    "--- a/components/ChartLegend.tsx",
    "+++ b/components/ChartLegend.tsx",
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "diff --git a/components/ChartPanel.tsx b/components/ChartPanel.tsx",
    "--- a/components/ChartPanel.tsx",
    "+++ b/components/ChartPanel.tsx",
    "@@ -1 +1 @@",
    "-old",
    "+new"
  ].join("\n");
  assert.equal(validateUnifiedDiff(multiple).ok, false);
});

test("rejects new files, renames and binary patches", () => {
  const bad = "diff --git a/components/New.tsx b/components/New.tsx\nnew file mode 100644\n--- /dev/null\n+++ b/components/New.tsx";
  assert.equal(validateUnifiedDiff(bad).ok, false);
});

test("classifies a plain-text OK response as a safe no-patch acknowledgement", () => {
  assert.deepEqual(classifyModelResponse("OK"), { kind: "no_patch_ack", detail: "OK" });
  assert.deepEqual(classifyModelResponse("  ok.  "), { kind: "no_patch_ack", detail: "OK" });
});

test("classifies an OK acknowledgement inside a JSON chat response as a safe no-op", () => {
  assert.deepEqual(
    classifyModelResponse(JSON.stringify({ choices: [{ message: { content: "OK" } }] })),
    { kind: "no_patch_ack", detail: "OK" }
  );
});

test("does not mistake arbitrary non-JSON provider output for an OK acknowledgement", () => {
  assert.deepEqual(classifyModelResponse("temporarily unavailable"), {
    kind: "invalid_json",
    detail: "temporarily unavailable"
  });
});

test("passes through a valid JSON chat completion for normal diff validation", () => {
  const payload = { choices: [{ message: { content: "NO_SAFE_PATCH" } }] };
  assert.deepEqual(classifyModelResponse(JSON.stringify(payload)), { kind: "json", payload });
});
