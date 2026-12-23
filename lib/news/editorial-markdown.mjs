function sectionBetween(markdown, startHeading, endHeading) {
  const start = markdown.indexOf(startHeading);
  if (start < 0) throw new Error("Missing section: " + startHeading);
  const contentStart = start + startHeading.length;
  const end = endHeading ? markdown.indexOf(endHeading, contentStart) : markdown.length;
  if (end < 0) throw new Error("Missing section: " + endHeading);
  return markdown.slice(contentStart, end).trim();
}

function parseLanguageSection(section, label) {
  const lines = section.split(/\r?\n/);
  const headlineLine = lines.findIndex(line => line.startsWith("# "));
  if (headlineLine < 0) throw new Error(label + " headline is required");
  const headline = lines[headlineLine].slice(2).trim();
  const dekLine = lines.findIndex((line, index) => index > headlineLine && line.trim().length > 0);
  const seoTitleIndex = lines.findIndex(line => line.startsWith("**SEO title:**"));
  const seoDescriptionIndex = lines.findIndex(line => line.startsWith("**SEO description:**"));
  if (!headline || dekLine < 0 || seoTitleIndex < 0 || seoDescriptionIndex < 0 || seoDescriptionIndex < seoTitleIndex) {
    throw new Error(label + " section is incomplete");
  }
  const dek = lines[dekLine].trim();
  const body = lines.slice(dekLine + 1, seoTitleIndex).join("\n").trim();
  const seo_title = lines[seoTitleIndex].slice("**SEO title:**".length).trim();
  const seo_description = lines[seoDescriptionIndex].slice("**SEO description:**".length).trim();
  if (!body) throw new Error(label + " body is required");
  return { headline: headline.slice(0, 300), dek: dek.slice(0, 600), body_markdown: body.slice(0, 30000), seo_title: seo_title.slice(0, 300), seo_description: seo_description.slice(0, 600) };
}

function listItems(section) {
  return section.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith("- ")).map(line => line.slice(2).trim()).filter(Boolean).slice(0, 8);
}

export function parseEditorialMarkdown(markdown) {
  if (typeof markdown !== "string" || markdown.length > 20000) throw new Error("Draft must be text up to 20000 characters");
  const zh = sectionBetween(markdown, "## 中文", "## English");
  const en = sectionBetween(markdown, "## English", "## 风险评估");
  const risk = sectionBetween(markdown, "## 风险评估", null);
  const riskMatch = risk.match(/风险等级：\s*(low|medium|high)/i);
  const reasons = sectionBetween(risk, "### 风险原因", "### 发布前待核实问题");
  const questions = sectionBetween(risk, "### 发布前待核实问题", null);
  return {
    zh: parseLanguageSection(zh, "Chinese"),
    en: parseLanguageSection(en, "English"),
    riskLevel: riskMatch ? riskMatch[1].toLowerCase() : "medium",
    riskReasons: listItems(reasons),
    verificationQuestions: listItems(questions)
  };
}
