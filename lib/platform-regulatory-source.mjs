const REGULATOR_DOMAINS = [
  { names: ["fca", "financial conduct authority", "英国金融行为监管局"], domains: ["fca.org.uk"] },
  { names: ["mas", "monetary authority of singapore", "新加坡金融管理局"], domains: ["mas.gov.sg"] },
  { names: ["cysec", "cyprus securities and exchange commission", "塞浦路斯证券交易委员会"], domains: ["cysec.gov.cy"] },
  { names: ["asic", "australian securities and investments commission", "澳大利亚证券与投资委员会"], domains: ["asic.gov.au"] },
  { names: ["finra", "financial industry regulatory authority", "美国金融业监管局"], domains: ["finra.org"] },
  { names: ["nfa", "national futures association", "美国全国期货协会"], domains: ["nfa.futures.org"] },
  { names: ["cftc", "commodity futures trading commission", "美国商品期货交易委员会"], domains: ["cftc.gov"] },
  { names: ["sec", "securities and exchange commission", "美国证券交易委员会"], domains: ["sec.gov"] },
  { names: ["dfsa", "dubai financial services authority", "迪拜金融服务管理局"], domains: ["dfsa.ae"] },
  { names: ["danish fsa", "finanstilsynet", "丹麦金融监管局"], domains: ["finanstilsynet.dk"] }
];

/**
 * Check that a licence evidence URL belongs to the regulator named on the record.
 * This validates source ownership, not the contents or current permission scope;
 * a staff member must still inspect the exact register entry before verification.
 */
export function isOfficialRegulatorSource(regulatorName, registerUrl) {
  if (typeof regulatorName !== "string" || typeof registerUrl !== "string") return false;
  let url;
  try { url = new URL(registerUrl); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const name = regulatorName.normalize("NFKC").toLocaleLowerCase();
  const matchesAlias = alias => {
    if (/^[a-z]{2,5}$/.test(alias)) return new RegExp("(^|[^a-z0-9])" + alias + "([^a-z0-9]|$)").test(name);
    return name.includes(alias);
  };
  const matched = REGULATOR_DOMAINS.filter(entry => entry.names.some(matchesAlias));
  if (!matched.length) return false;
  const host = url.hostname.toLocaleLowerCase();
  return matched.some(entry => entry.domains.some(domain => host === domain || host.endsWith("." + domain)));
}
