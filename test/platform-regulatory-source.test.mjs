import test from "node:test";
import assert from "node:assert/strict";
import { isOfficialRegulatorSource } from "../lib/platform-regulatory-source.mjs";

test("accepts HTTPS URLs on the regulator's own domain and subdomains", () => {
  assert.equal(isOfficialRegulatorSource("英国金融行为监管局 (FCA)", "https://register.fca.org.uk/s/firm?id=123"), true);
  assert.equal(isOfficialRegulatorSource("CySEC", "https://www.cysec.gov.cy/en-GB/entities/"), true);
  assert.equal(isOfficialRegulatorSource("Monetary Authority of Singapore", "https://eservices.mas.gov.sg/fid/"), true);
  assert.equal(isOfficialRegulatorSource("FINRA", "https://files.brokercheck.finra.org/firm/firm_36418.pdf"), true);
});

test("rejects lookalike domains, wrong regulator domains and unsafe URL forms", () => {
  assert.equal(isOfficialRegulatorSource("FCA", "https://fca.org.uk.evil.example/register"), false);
  assert.equal(isOfficialRegulatorSource("FCA", "https://example.com/fca-register"), false);
  assert.equal(isOfficialRegulatorSource("FCA", "http://register.fca.org.uk/s/firm"), false);
  assert.equal(isOfficialRegulatorSource("Unknown Regulator", "https://register.fca.org.uk/s/firm"), false);
  assert.equal(isOfficialRegulatorSource("Securities Commission of Exampleland", "https://www.sec.gov/edgar"), false);
  assert.equal(isOfficialRegulatorSource("FCA", "https://user:pass@register.fca.org.uk/s/firm"), false);
});

test("accepts official register domains for all configured regulator sources", () => {
  const cases = [
    ["丹麦金融监管局", "https://virksomhedsregister.finanstilsynet.dk/index-en.html"],
    ["加拿大证券管理机构", "https://info.securities-administrators.ca/nrsmobile/nrssearch.aspx"],
    ["塞浦路斯证券交易委员会", "https://www.cysec.gov.cy/en-GB/entities/"],
    ["德国联邦金融监管局", "https://www.bafin.de/EN/die-bafin/"],
    ["新加坡金融管理局", "https://eservices.mas.gov.sg/fid/"],
    ["欧洲证券和市场管理局", "https://www.esma.europa.eu/publications-and-data/"],
    ["法国审慎监管与处置局", "https://www.regafi.fr/"],
    ["波兰金融监管局", "https://nuk.knf.gov.pl/en/ENTITIES/entities_search"],
    ["澳大利亚证券与投资委员会", "https://asic.gov.au/"],
    ["爱尔兰中央银行", "https://registers.centralbank.ie/DownloadsPage.aspx"],
    ["瑞典金融监管局", "https://www.fi.se/en/vara-register/"],
    ["瑞士金融市场监管局", "https://www.finma.ch/en/"],
    ["美国全国期货协会", "https://www.nfa.futures.org/BasicNet/"],
    ["美国证券交易委员会", "https://adviserinfo.sec.gov/"],
    ["美国金融业监管局", "https://brokercheck.finra.org/"],
    ["芬兰金融监管局", "https://www.finanssivalvonta.fi/en/registers/"],
    ["英国金融行为监管局", "https://register.fca.org.uk/"],
    ["荷兰金融市场管理局", "https://www.afm.nl/export.aspx?format=xml&type=8f59acf7-047b-4009-9fa7-90a264e6f3ef"],
    ["西班牙国家证券市场委员会", "https://www.cnmv.es/Portal/"],
    ["香港证券及期货事务监察委员会", "https://www.sfc.hk/en/"],
    ["马耳他金融服务管理局", "https://fsr.mfsa.mt/Licences/"],
    ["迪拜金融服务管理局", "https://www.dfsa.ae/"]
  ];
  for (const [name, url] of cases) {
    assert.equal(isOfficialRegulatorSource(name, url), true, name + " should match its official domain");
  }
});
