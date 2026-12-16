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
