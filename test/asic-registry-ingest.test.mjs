import test from "node:test";
import assert from "node:assert/strict";
import { buildAsicCandidateRows } from "../scripts/asic-registry-ingest.mjs";

test("ASIC discovery rows retain official evidence and are never auto-published", () => {
  const rows = buildAsicCandidateRows([{
    candidate_name: "Example Markets Pty Ltd",
    legal_entity_name: "Example Markets Pty Ltd",
    registration_number: "123456",
    licence_date: "01/01/2020",
    platform_name: null,
    permitted_activities: "Derivatives; foreign exchange",
    evidence_quote: "ASIC AFS Licence Register snapshot | AFS licence number: 123456",
    evidence_url: "https://data.gov.au/data/dataset/ab7eddce-84df-4098-bc8f-500d0d9776d1/resource/example/download/afs.tsv",
  }], {
    source_key: "AU_ASIC_PRO_REGISTERS",
    regulator_name: "澳大利亚证券与投资委员会",
    jurisdiction: "澳大利亚",
  }, "2026-12-18T00:00:00.000Z");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].source_key, "AU_ASIC_PRO_REGISTERS");
  assert.equal(rows[0].candidate_name, "Example Markets Pty Ltd");
  assert.match(rows[0].source_url, /^https:\/\/data\.gov\.au\//);
  assert.equal(rows[0].last_seen_at, "2026-12-18T00:00:00.000Z");
  assert.equal("published" in rows[0], false);
  assert.equal("verification_status" in rows[0], false);
});
