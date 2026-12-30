import test from "node:test";
import assert from "node:assert/strict";
import { inspectOperationsModelResponse } from "../workers/agent-operation-queue/index.mjs";

test("AI response diagnostics identify a direct response without storing its contents", () => {
  assert.deepEqual(inspectOperationsModelResponse({ response: "private model text" }), {
    result_type: "object",
    recognized_fields: ["response"],
    response_type: "string",
    response_length: 17,
    nested_result_type: "missing",
    nested_result_recognized_fields: []
  });
});

test("AI response diagnostics identify nested response shape", () => {
  const diagnostics = inspectOperationsModelResponse({ result: { response: "" } });
  assert.equal(diagnostics.result_type, "object");
  assert.deepEqual(diagnostics.recognized_fields, ["result"]);
  assert.equal(diagnostics.nested_result_type, "object");
  assert.deepEqual(diagnostics.nested_result_recognized_fields, ["response"]);
  assert.equal(diagnostics.response_type, "string");
  assert.equal(diagnostics.response_length, 0);
});

test("AI response diagnostics never include model response content", () => {
  const diagnostics = inspectOperationsModelResponse({ response: "SECRET_DO_NOT_STORE" });
  assert.equal(JSON.stringify(diagnostics).includes("SECRET_DO_NOT_STORE"), false);
});

test("AI response diagnostics tolerate null and primitive results", () => {
  assert.equal(inspectOperationsModelResponse(null).result_type, "null");
  assert.equal(inspectOperationsModelResponse("plain text").response_length, 10);
});
