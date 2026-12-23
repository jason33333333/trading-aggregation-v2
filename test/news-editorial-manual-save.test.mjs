import test from "node:test";
import assert from "node:assert/strict";
import { parseEditorialMarkdown } from "../lib/news/editorial-markdown.mjs";

const sample = `# AI 双语新闻编辑初稿

## 中文

# 中文标题

中文导语

中文正文第一段。

中文正文第二段。

**SEO title:** 中文 SEO 标题

**SEO description:** 中文 SEO 描述

## English

# English headline

English dek

English body paragraph.

**SEO title:** English SEO title

**SEO description:** English SEO description

## 风险评估

- 风险等级：high
- 必须人工复核：是

### 风险原因
- 需要核对来源原文
- 涉及市场影响

### 发布前待核实问题
- 核实发布日期
- 核实数据口径

> 必须人工核验。`;

test("parses both languages and human-review metadata", () => {
  const parsed = parseEditorialMarkdown(sample);
  assert.equal(parsed.zh.headline, "中文标题");
  assert.match(parsed.zh.body_markdown, /中文正文第二段/);
  assert.equal(parsed.en.headline, "English headline");
  assert.equal(parsed.en.dek, "English dek");
  assert.equal(parsed.riskLevel, "high");
  assert.deepEqual(parsed.riskReasons, ["需要核对来源原文", "涉及市场影响"]);
  assert.deepEqual(parsed.verificationQuestions, ["核实发布日期", "核实数据口径"]);
});

test("rejects missing bilingual sections and oversized drafts", () => {
  assert.throws(() => parseEditorialMarkdown("# only"), /Missing section/);
  assert.throws(() => parseEditorialMarkdown("x".repeat(20001)), /up to 20000/);
});
