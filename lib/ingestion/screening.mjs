const HIGH_RISK = [
  ["allegation", /\b(alleged|allegation|accused|charges?|charged|investigation|lawsuit|complaint|fraud|scam|ponzi|money laundering|criminal|illegal|sanction|penalty|fine|revoked|suspended|warning list|stolen|theft|bankrupt|insolvency|default|hack|breach|market manipulation|insider trading|misconduct|misrepresentation|embezzlement|bribery|corruption|cease and desist|regulatory action|liquidation)\b|涉嫌|指控|被调查|诉讼|投诉|欺诈|诈骗|传销|洗钱|刑事|违法|制裁|罚款|吊销|暂停牌照|警示名单|盗窃|破产|违约|黑客|数据泄露|操纵市场|内幕交易|不当行为|虚假陈述|挪用资金|贿赂|腐败|责令停止|监管行动|清盘|资不抵债/i],
  ["guaranteed_profit_claim", /\b(guaranteed returns?|risk[- ]free profit|100% win rate|sure profit)\b|稳赚|保本|保证收益|百分百胜率/i],
];
const PROMOTIONAL = /\b(sign up now|join now|limited time|deposit bonus|referral bonus|exclusive offer|copy our trades|trading signals|vip signals)\b|立即开户|开户链接|注册送彩金|入金赠金|稳赚策略|带单|喊单|内幕消息/i;
const RELEVANCE = /\b(forex|foreign exchange|broker|brokerage|securities|derivatives|futures|options|commodit|gold|bullion|crypto|cryptocurrency|digital asset|bitcoin|ethereum|exchange|trading|investor|investment|market|regulat|financial|enforcement|investor alert|securities commission|clearing|settlement|margin|leverage|commodity|stock|equity)\b|外汇|黄金|贵金属|经纪商|券商|证券|衍生品|期货|期权|加密资产|数字资产|比特币|以太坊|交易所|交易|投资者|投资|市场|监管|金融|执法|保证金|杠杆|股票/i;
const OFFICIAL_SOURCE_TYPES = new Set(["government", "regulator", "exchange"]);

function clamp(value) { return Math.max(0, Math.min(100, Math.round(value))); }

export function screenNewsItem(item, source, { autoPublish = false } = {}) {
  const title = String(item.title || "").trim();
  const summary = String(item.summary || "").trim();
  const text = title + " " + summary;
  const signals = [];
  const reasons = [];
  const verified = source.verification_status === "verified";
  const sourceType = String(source.source_type || "other");
  const sourceScore = clamp(Number(source.source_trust_score ?? 50));
  const highRiskMatches = HIGH_RISK.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (highRiskMatches.length) {
    signals.push(...highRiskMatches);
    reasons.push("包含法律、执法、投诉、欺诈或收益承诺等高敏感表达，不能仅凭标题自动认定事实。");
  }

  const promotional = PROMOTIONAL.test(text);
  if (promotional) {
    signals.push("promotional_language");
    reasons.push("检测到明显营销或招揽交易表达。");
  }

  const relevanceHits = (text.match(new RegExp(RELEVANCE.source, "gi")) || []).length;
  const relevanceScore = clamp(relevanceHits === 0 ? 0 : 25 + Math.min(75, relevanceHits * 18));
  if (relevanceScore < 15) reasons.push("与外汇、黄金、证券、期货、加密资产或金融监管主题的关联度不足。");

  let qualityScore = 35;
  if (title.length >= 12 && title.length <= 220) qualityScore += 25;
  else if (title.length >= 5) qualityScore += 12;
  if (/^https:\/\//i.test(String(item.url || ""))) qualityScore += 15;
  if (item.publishedAt && Number.isFinite(Date.parse(item.publishedAt))) qualityScore += 15;
  if (summary.length >= 30) qualityScore += 10;
  else if (summary.length > 0) qualityScore += 5;
  if (!title || !item.url) qualityScore = 0;
  qualityScore = clamp(qualityScore);

  let riskScore = 5;
  if (highRiskMatches.length) riskScore += 65;
  if (promotional) riskScore += 45;
  if (!verified) riskScore += 20;
  if (sourceScore < 60) riskScore += 15;
  if (!item.publishedAt || !Number.isFinite(Date.parse(item.publishedAt))) riskScore += 10;
  if (item.publishedAt && Number.isFinite(Date.parse(item.publishedAt))) {
    const ageDays = (Date.now() - Date.parse(item.publishedAt)) / 86400000;
    if (ageDays > 365) riskScore += 10;
    if (ageDays < -1) riskScore += 20;
  }
  riskScore = clamp(riskScore);

  const riskLevel = riskScore >= 60 || highRiskMatches.length ? "high" : riskScore >= 25 ? "medium" : "low";
  let decision = "manual_review";
  if (relevanceScore < 15 || (promotional && !OFFICIAL_SOURCE_TYPES.has(sourceType))) {
    decision = "filtered";
    reasons.push("自动过滤：主题不相关或具有明显推广性质；记录保留供审计，不公开展示。");
  } else if (
    autoPublish &&
    verified &&
    OFFICIAL_SOURCE_TYPES.has(sourceType) &&
    /^https:\/\//i.test(String(item.url || "")) &&
    title.length > 0
  ) {
    // Official public-body statements are published with their original URL and
    // source attribution. Risk signals remain visible for readers; publication
    // does not mean the platform independently verifies allegations or claims.
    decision = "auto_approved";
    reasons.push("已核验官方机构来源：按用户政策免人工审核发布，保留原文出处；风险信号仅作提示，不代表本站认定原文指控或陈述属实。");
    if (highRiskMatches.length) reasons.push("官方来源内容包含高风险/指控表述，页面必须提示读者以原文为准并自行判断。");
  } else {
    if (!autoPublish) reasons.push("自动发布开关未启用，当前仅采集和评分，不自动公开。");
    if (highRiskMatches.length) reasons.push("高风险内容必须人工复核。");
    else if (!verified || sourceScore < 90 || qualityScore < 85 || relevanceScore < 40 || riskScore > 15) {
      reasons.push("未同时满足自动发布的全部门槛，进入人工复核队列。");
    }
  }

  return {
    sourceScore, qualityScore, relevanceScore, riskScore, riskLevel,
    decision, matchedSignals: [...new Set(signals)], reasons,
    ruleVersion: "2026-12-08.1",
  };
}
