import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEditorialResponse, renderEditorialMarkdown } from "../lib/news/editorial-draft.mjs";

const valid = {
  zh: { headline: "黄金市场摘要", dek: "来源摘要的忠实转述。", body_markdown: "只陈述来源提供的信息。", seo_title: "黄金市场", seo_description: "来源摘要。" },
  en: { headline: "Gold market brief", dek: "A faithful summary of the source.", body_markdown: "Only facts present in the source are stated.", seo_title: "Gold market", seo_description: "A source-based brief." },
  risk_level: "medium",
  risk_reasons: ["Market-moving subject"],
  verification_questions: ["Check the original source"],
  must_human_review: false
};

test("normalizes bilingual JSON and always requires human review", () => {
  const result = normalizeEditorialResponse(JSON.stringify(valid));
  assert.equal(result.zh.headline, "黄金市场摘要");
  assert.equal(result.en.headline, "Gold market brief");
  assert.equal(result.riskLevel, "medium");
  assert.equal(result.mustHumanReview, true);
  assert.deepEqual(result.riskReasons, ["Market-moving subject"]);
});

test("rejects malformed JSON and missing language headlines", () => {
  assert.throws(() => normalizeEditorialResponse("{bad"), /JSON|property/i);
  assert.throws(() => normalizeEditorialResponse({ ...valid, en: { ...valid.en, headline: "" } }), /English headline/);
});

test("bounds risk notes and renders a bilingual review disclaimer", () => {
  const result = normalizeEditorialResponse({
    ...valid,
    risk_reasons: Array.from({ length: 20 }, (_, i) => "reason " + i),
    verification_questions: ["question"]
  });
  assert.equal(result.riskReasons.length, 8);
  const markdown = renderEditorialMarkdown(result);
  assert.match(markdown, /中文/);
  assert.match(markdown, /English/);
  assert.match(markdown, /不得自动发布/);
});
