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
  { names: ["danish fsa", "danish financial supervisory authority", "finanstilsynet", "丹麦金融监管局"], domains: ["finanstilsynet.dk"] },
  { names: ["csa", "canadian securities administrators", "加拿大证券管理机构"], domains: ["securities-administrators.ca"] },
  { names: ["bafin", "federal financial supervisory authority", "bundesanstalt für finanzdienstleistungsaufsicht", "德国联邦金融监管局"], domains: ["bafin.de"] },
  { names: ["esma", "european securities and markets authority", "欧洲证券和市场管理局"], domains: ["esma.europa.eu"] },
  { names: ["regafi", "acpr", "autorité de contrôle prudentiel et de résolution", "french prudential supervision and resolution authority", "法国审慎监管与处置局"], domains: ["regafi.fr"] },
  { names: ["knf", "polish financial supervision authority", "komisja nadzoru finansowego", "波兰金融监管局"], domains: ["knf.gov.pl"] },
  { names: ["central bank of ireland", "central bank ireland", "爱尔兰中央银行"], domains: ["centralbank.ie"] },
  { names: ["finansinspektionen", "swedish financial supervisory authority", "瑞典金融监管局"], domains: ["fi.se"] },
  { names: ["finma", "swiss financial market supervisory authority", "schweizerische finanzmarktaufsicht", "瑞士金融市场监管局"], domains: ["finma.ch"] },
  { names: ["finanssivalvonta", "finnish financial supervisory authority", "芬兰金融监管局"], domains: ["finanssivalvonta.fi"] },
  { names: ["afm", "authority for the financial markets", "netherlands authority for the financial markets", "荷兰金融市场管理局"], domains: ["afm.nl"] },
  { names: ["cnmv", "comisión nacional del mercado de valores", "spanish national securities market commission", "西班牙国家证券市场委员会"], domains: ["cnmv.es"] },
  { names: ["sfc", "securities and futures commission", "香港证券及期货事务监察委员会"], domains: ["sfc.hk"] },
  { names: ["mfsa", "malta financial services authority", "马耳他金融服务管理局"], domains: ["mfsa.mt"] }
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
