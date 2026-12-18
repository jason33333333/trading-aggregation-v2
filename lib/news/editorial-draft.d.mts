export type EditorialLanguage = {
  headline: string;
  dek: string;
  body_markdown: string;
  seo_title: string;
  seo_description: string;
};
export type NormalizedEditorial = {
  zh: EditorialLanguage;
  en: EditorialLanguage;
  riskLevel: "low" | "medium" | "high";
  riskReasons: string[];
  verificationQuestions: string[];
  mustHumanReview: true;
};
export const NEWS_EDITORIAL_MODEL: string;
export const NEWS_EDITORIAL_PROMPT_VERSION: string;
export const NEWS_EDITORIAL_RESPONSE_FORMAT: Record<string, unknown>;
export function normalizeEditorialResponse(raw: unknown): NormalizedEditorial;
export function renderEditorialMarkdown(editorial: NormalizedEditorial): string;
export function sha256Hex(value: string): Promise<string>;
export function buildEditorialEvidence(source: Record<string, unknown>, sourceHash: string): Array<Record<string, unknown>>;
