const ESMA_REGISTER_HOST = "registers.esma.europa.eu";
const GOVERNMENT_REGISTER_DOMAINS = [
  "fca.org.uk", "cysec.gov.cy", "mas.gov.sg", "finanstilsynet.dk",
  "securities-administrators.ca", "bafin.de", "esma.europa.eu", "regafi.fr",
  "knf.gov.pl", "centralbank.ie", "fi.se", "finma.ch", "sec.gov", "afm.nl",
  "cnmv.es", "sfc.hk", "mfsa.mt", "asic.gov.au", "dfsa.ae",
  "finanssivalvonta.fi", "data.gov.au", "cftc.gov"
];

export function isOfficialGovernmentRegisterUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      GOVERNMENT_REGISTER_DOMAINS.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}

export function getEsmaSnapshotRecord(platform) {
  const legal = Array.isArray(platform?.legal_entities) ? platform.legal_entities[0] : null;
  if (!legal || typeof legal !== "object") return null;
  const registerUrl = String(legal.official_register_url || "");
  const evidence = String(legal.evidence_quote || "");
  let host = "";
  try { host = new URL(registerUrl).hostname.toLowerCase(); } catch { return null; }
  const activeActivities = evidence.match(/Active authorised activities:\\s*(.*?)(?:\\s*\\|\\s*(?:LEI|Registration|Company)\\s*:|$)/i)?.[1] || "";
  const hasRelevantPermission = /reception and transmission of orders|execution of orders|dealing on own account|operation of a multilateral trading facility|operation of an organised trading facility|operation of a regulated market|placing of financial instruments|underwriting of financial instruments/i.test(activeActivities);
  if (
    !isOfficialGovernmentRegisterUrl(registerUrl) ||
    host !== ESMA_REGISTER_HOST ||
    !/\\bStatus:\\s*Active\\b/i.test(evidence) ||
    !hasRelevantPermission
  ) return null;

  return {
    id: "esma-snapshot-" + String(platform.id),
    entity_name: String(legal.legal_name || platform.name || "未提供法律实体名称"),
    jurisdiction: String(legal.jurisdiction || platform.region || "待确认"),
    regulator_name: String(legal.regulator || "ESMA 官方登记数据（主管机关见登记快照）"),
    registration_number: String(legal.registration_number || ""),
    register_url: registerUrl,
    authorization_scope: activeActivities,
    record_status: "active",
    verification_status: "corroborated",
    checked_at: platform.last_verified_at || null,
    notes: "此记录来自 ESMA 官方 MiFID 登记数据快照。快照显示实体状态和至少一项相关授权活动为 Active；这不等于已完成国家主管机关逐项人工复核，也不证明该实体是面向零售客户的独立交易平台。请继续核对开户实体、品牌关系和客户适用地区。"
  };
}
