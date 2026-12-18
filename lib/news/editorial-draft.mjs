export const NEWS_EDITORIAL_MODEL = "@cf/meta/llama-3.1-8b-instruct";
export const NEWS_EDITORIAL_PROMPT_VERSION = "bilingual-json-v1";

const languageSchema = {
  type: "object",
  properties: {
    headline: { type: "string" },
    dek: { type: "string" },
    body_markdown: { type: "string" },
    seo_title: { type: "string" },
    seo_description: { type: "string" }
  },
  required: ["headline", "dek", "body_markdown", "seo_title", "seo_description"],
  additionalProperties: false
};

export const NEWS_EDITORIAL_RESPONSE_FORMAT = {
  type: "json_schema",
  json_schema: {
    type: "object",
    properties: {
      zh: languageSchema,
      en: languageSchema,
      risk_level: { type: "string", enum: ["low", "medium", "high"] },
      risk_reasons: { type: "array", items: { type: "string" } },
      verification_questions: { type: "array", items: { type: "string" } },
      must_human_review: { type: "boolean" }
    },
    required: ["zh", "en", "risk_level", "risk_reasons", "verification_questions", "must_human_review"],
    additionalProperties: false
  }
};

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function normalizeLanguage(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(label + " editorial object is missing");
  }
  const result = {
    headline: cleanText(value.headline, 300),
    dek: cleanText(value.dek, 600),
    body_markdown: cleanText(value.body_markdown, 30000),
    seo_title: cleanText(value.seo_title, 300),
    seo_description: cleanText(value.seo_description, 600)
  };
  if (!result.headline) throw new Error(label + " headline is required");
  if (!result.body_markdown) throw new Error(label + " body is required");
  return result;
}

function normalizeList(value, maxItems = 8) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxItems).map(item => cleanText(item, 500)).filter(Boolean);
}

export function normalizeEditorialResponse(raw) {
  let parsed = raw;
  if (typeof parsed === "string") {
    const text = parsed.trim().replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "");
    parsed = JSON.parse(text);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("AI response must be a JSON object");
  }
  const riskLevel = ["low", "medium", "high"].includes(parsed.risk_level) ? parsed.risk_level : "medium";
  return {
    zh: normalizeLanguage(parsed.zh, "Chinese"),
    en: normalizeLanguage(parsed.en, "English"),
    riskLevel,
    riskReasons: normalizeList(parsed.risk_reasons),
    verificationQuestions: normalizeList(parsed.verification_questions),
    // This workflow always requires a human check, even if the model suggests otherwise.
    mustHumanReview: true
  };
}

export function renderEditorialMarkdown(editorial) {
  const section = (label, item) => [
    "## " + label,
    "",
    "# " + item.headline,
    "",
    item.dek,
    "",
    item.body_markdown,
    "",
    "**SEO title:** " + item.seo_title,
    "",
    "**SEO description:** " + item.seo_description
  ].join("\n");
  return [
    "# AI 双语新闻编辑初稿",
    "",
    section("中文", editorial.zh),
    "",
    section("English", editorial.en),
    "",
    "## 风险评估",
    "",
    "- 风险等级：" + editorial.riskLevel,
    "- 必须人工复核：是",
    "",
    "### 风险原因",
    ...(editorial.riskReasons.length ? editorial.riskReasons.map(x => "- " + x) : ["- 模型未列出额外风险原因；仍须人工核验。"]),
    "",
    "### 发布前待核实问题",
    ...(editorial.verificationQuestions.length ? editorial.verificationQuestions.map(x => "- " + x) : ["- 打开原始来源并独立核实关键信息。"]),
    "",
    "> 本稿仅依据当前抓取的标题与摘要生成，不代表独立事实核验结果，不得自动发布。"
  ].join("\n");
}

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function buildEditorialEvidence(source, sourceHash) {
  return [{
    kind: "source_snapshot",
    source_name: cleanText(source.publisher, 200),
    source_website: cleanText(source.publisherWebsite, 500),
    title: cleanText(source.title, 500),
    url: cleanText(source.originalUrl, 1000),
    summary_excerpt: cleanText(source.summary, 2000),
    published_at: source.publishedAt || null,
    fetched_at: source.fetchedAt || null,
    source_content_sha256: sourceHash,
    limitations: "Only the captured title and summary were supplied to the model. The original source and material claims require independent human verification."
  }];
}
