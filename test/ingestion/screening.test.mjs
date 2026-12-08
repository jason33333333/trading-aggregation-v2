import test from "node:test";
import assert from "node:assert/strict";
import { screenNewsItem } from "../../lib/ingestion/screening.mjs";

const official = {
  source_type: "regulator",
  verification_status: "verified",
  source_trust_score: 95,
};
const item = {
  title: "SEC announces new investor protection rules for securities markets",
  summary: "The regulator published a new rule proposal for securities market participants and investors.",
  url: "https://www.sec.gov/newsroom/press-releases/example",
  publishedAt: "2026-11-30T08:00:00Z",
};

test("official low-risk and relevant release can pass auto-publish threshold", () => {
  const result = screenNewsItem(item, official, { autoPublish: true });
  assert.equal(result.decision, "auto_approved");
  assert.equal(result.riskLevel, "low");
  assert.ok(result.qualityScore >= 85);
  assert.ok(result.relevanceScore >= 40);
});

test("verified official-source allegations auto-publish with high-risk flags and attribution reason", () => {
  const result = screenNewsItem({
    ...item,
    title: "SEC charges broker with alleged fraud and investor deception",
  }, official, { autoPublish: true });
  assert.equal(result.decision, "auto_approved");
  assert.equal(result.riskLevel, "high");
  assert.ok(result.matchedSignals.includes("allegation"));
  assert.ok(result.reasons.some((reason) => reason.includes("保留原文出处")));
});

test("unverified publishers cannot auto-publish", () => {
  const result = screenNewsItem(item, {
    ...official,
    verification_status: "unverified",
    source_trust_score: 50,
    source_type: "news_provider",
  }, { autoPublish: true });
  assert.notEqual(result.decision, "auto_approved");
});

test("off-topic items are filtered from publication", () => {
  const result = screenNewsItem({
    title: "Local sports club announces new season",
    summary: "Community events and membership details for the new season.",
    url: "https://example.org/news",
    publishedAt: "2026-11-30T08:00:00Z",
  }, official, { autoPublish: true });
  assert.equal(result.decision, "filtered");
});

test("promotional trading claims are never auto-published", () => {
  const result = screenNewsItem({
    ...item,
    title: "Guaranteed returns, join now and get a deposit bonus",
  }, { ...official, source_type: "news_provider" }, { autoPublish: true });
  assert.equal(result.decision, "filtered");
});

test("auto-publish disabled keeps even eligible items in review", () => {
  const result = screenNewsItem(item, official, { autoPublish: false });
  assert.equal(result.decision, "manual_review");
});

test("scores are bounded and every result carries a rule version", () => {
  const result = screenNewsItem(item, official, { autoPublish: true });
  for (const key of ["sourceScore", "qualityScore", "relevanceScore", "riskScore"]) {
    assert.ok(result[key] >= 0 && result[key] <= 100);
  }
  assert.equal(result.ruleVersion, "2026-12-08.1");
});

test("verified official regulator and exchange notices with risk terms auto-publish while retaining risk flags", () => {
  for (const title of [
    "Regulator investigates market manipulation in securities markets",
    "Exchange reports insider trading concerns involving listed stocks",
    "监管机构调查操纵市场及内幕交易行为",
  ]) {
    const result = screenNewsItem({ ...item, title }, official, { autoPublish: true });
    assert.equal(result.decision, "auto_approved");
    assert.equal(result.riskLevel, "high");
    assert.ok(result.matchedSignals.includes("allegation"));
  }
});

test("verified official-source misconduct and insolvency notices publish with warnings", () => {
  for (const title of [
    "Broker faces misconduct allegations in investor accounts",
    "Regulator announces bribery investigation at financial firm",
    "Exchange warns of insolvency and liquidation risk at broker",
  ]) {
    const result = screenNewsItem({ ...item, title }, official, { autoPublish: true });
    assert.equal(result.decision, "auto_approved");
    assert.equal(result.riskLevel, "high");
  }
});

test("verified government agency sources can auto-publish relevant official information", () => {
  const result = screenNewsItem(item, { ...official, source_type: "government" }, { autoPublish: true });
  assert.equal(result.decision, "auto_approved");
});

test("unverified government sources cannot auto-publish", () => {
  const result = screenNewsItem(item, { ...official, source_type: "government", verification_status: "unverified" }, { autoPublish: true });
  assert.equal(result.decision, "manual_review");
});
