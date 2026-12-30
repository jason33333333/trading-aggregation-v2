import test from "node:test";
import assert from "node:assert/strict";
import { extractOperationsModelText, inspectOperationsModelResponse } from "../workers/agent-operation-queue/index.mjs";

test("AI response diagnostics identify a direct response without storing its contents", () => {
  assert.deepEqual(inspectOperationsModelResponse({ response: "private model text" }), {
    result_type: "object",
    recognized_fields: ["response"],
    response_type: "string",
    response_length: 18,
    nested_result_type: "missing",
    nested_result_recognized_fields: [],
    choices_count: null,
    first_choice_type: "missing",
    first_choice_recognized_fields: [],
    first_choice_message_type: "missing",
    first_choice_message_recognized_fields: [],
    choice_text_type: "missing",
    choice_text_length: 0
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
  assert.equal(diagnostics.choices_count, null);
});

test("AI response diagnostics never include model response content", () => {
  const diagnostics = inspectOperationsModelResponse({ response: "SECRET_DO_NOT_STORE" });
  assert.equal(JSON.stringify(diagnostics).includes("SECRET_DO_NOT_STORE"), false);
});

test("AI response diagnostics tolerate null and primitive results", () => {
  assert.equal(inspectOperationsModelResponse(null).result_type, "null");
  assert.equal(inspectOperationsModelResponse("plain text").response_length, 10);
});

test("AI text extraction supports Workers AI OpenAI-compatible choices at the top level", () => {
  const expected = JSON.stringify({ overall_status: "watch" });
  assert.equal(extractOperationsModelText({
    choices: [{ message: { content: expected } }]
  }), expected);
});

test("AI text extraction supports choices nested under response and result wrappers", () => {
  assert.equal(extractOperationsModelText({
    response: { choices: [{ message: { content: "nested response content" } }] }
  }), "nested response content");
  assert.equal(extractOperationsModelText({
    result: { choices: [{ message: { content: "nested result content" } }] }
  }), "nested result content");
});

test("AI text extraction supports text choices and preserves legacy response formats", () => {
  assert.equal(extractOperationsModelText({ choices: [{ text: "choice text" }] }), "choice text");
  assert.equal(extractOperationsModelText({ response: "legacy response" }), "legacy response");
  assert.equal(extractOperationsModelText({ result: { response: "nested legacy response" } }), "nested legacy response");
  assert.equal(extractOperationsModelText("plain response"), "plain response");
});

test("AI response diagnostics describe choice structure without storing generated text", () => {
  const diagnostics = inspectOperationsModelResponse({
    response: { choices: [{ message: { content: "SECRET_GENERATED_CONTENT" } }] },
    choices: [{ message: { content: "SECRET_GENERATED_CONTENT" } }]
  });
  assert.equal(diagnostics.choices_count, 1);
  assert.deepEqual(diagnostics.first_choice_recognized_fields, ["message"]);
  assert.equal(diagnostics.choice_text_type, "string");
  assert.equal(diagnostics.choice_text_length, "SECRET_GENERATED_CONTENT".length);
  assert.equal(JSON.stringify(diagnostics).includes("SECRET_GENERATED_CONTENT"), false);
});
