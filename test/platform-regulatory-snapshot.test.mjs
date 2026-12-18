import test from "node:test";
import assert from "node:assert/strict";
import { getEsmaSnapshotRecord, isOfficialGovernmentRegisterUrl } from "../lib/platform-regulatory-snapshot.mjs";

const url = "https://registers.esma.europa.eu/solr/esma_registers_upreg/select?q=example";

function platform(evidence, overrides = {}) {
  return {
    id: "platform-1",
    name: "Example Markets Ltd",
    region: "欧盟",
    last_verified_at: "2026-12-18T00:00:00Z",
    legal_entities: [{
      legal_name: "Example Markets Ltd",
      jurisdiction: "德国",
      regulator: "BaFin",
      registration_number: "LEI: 529900EXAMPLE",
      official_register_url: url,
      evidence_quote: evidence
    }],
    ...overrides
  };
}

test("creates a corroborated ESMA snapshot only for active entities with active investment permissions", () => {
  const record = getEsmaSnapshotRecord(platform(
    "Legal entity: Example Markets Ltd | Status: Active | Active authorised activities: Reception and transmission of orders; Execution of orders | LEI: 529900EXAMPLE"
  ));
  assert.equal(record.entity_name, "Example Markets Ltd");
  assert.equal(record.record_status, "active");
  assert.equal(record.verification_status, "corroborated");
  assert.match(record.authorization_scope, /Execution of orders/);
  assert.match(record.notes, /不等于已完成国家主管机关逐项人工复核/);
});

test("rejects inactive entities and entries without relevant active permissions", () => {
  assert.equal(getEsmaSnapshotRecord(platform(
    "Legal entity: Example Markets Ltd | Status: Suspended | Active authorised activities: Execution of orders"
  )), null);
  assert.equal(getEsmaSnapshotRecord(platform(
    "Legal entity: Example Markets Ltd | Status: Active | Active authorised activities: General investment advice"
  )), null);
  assert.equal(getEsmaSnapshotRecord(platform(
    "Legal entity: Example Markets Ltd | Status: Active"
  )), null);
});

test("rejects lookalike hosts, non-HTTPS URLs, and other regulator domains", () => {
  assert.equal(getEsmaSnapshotRecord(platform(
    "Legal entity: Example Markets Ltd | Status: Active | Active authorised activities: Execution of orders"
  , { legal_entities: [{ official_register_url: "https://registers.esma.europa.eu.example.com/x", evidence_quote: "Status: Active | Active authorised activities: Execution of orders" }] })), null);
  assert.equal(isOfficialGovernmentRegisterUrl("https://esma.europa.eu/register"), true);
  assert.equal(isOfficialGovernmentRegisterUrl("https://registers.esma.europa.eu.example.com/x"), false);
  assert.equal(isOfficialGovernmentRegisterUrl("http://registers.esma.europa.eu/x"), false);
  assert.equal(isOfficialGovernmentRegisterUrl("https://user:pass@registers.esma.europa.eu/x"), false);
});
