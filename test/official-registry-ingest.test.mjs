import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {
  buildRegistryCandidateRows,
  parseFiCompanyCsv,
  parseFinmaWorkbook,
} from "../scripts/official-registry-ingest.mjs";

test("Swedish FI CSV parser handles BOM, quoted semicolons, sections and corporate IDs", () => {
  const csv = "\uFEFFName;Corporate identification number\r\nMain businesss: Investment firms\r\n\"Alpha; Markets AB\";556123-4567\r\nBeta Finans AB;556234-5678\r\nGamma Capital AB;556345-6789\r\nDelta Invest AB;556456-7890\r\nEpsilon AB;556567-8901\r\nZeta AB;556678-9012\r\nEta AB;556789-0123\r\nTheta AB;556890-1234\r\nIota AB;556901-2345\r\nKappa AB;556012-3456\r\nLambda AB;556111-2222\r\nMu AB;556222-3333\r\n";
  const candidates = parseFiCompanyCsv(csv, "https://www.fi.se/en/our-registers/company-register/index?format=csv");
  assert.equal(candidates.length, 12);
  assert.equal(candidates[0].candidate_name, "Alpha; Markets AB");
  assert.match(candidates[0].permitted_activities, /Investment firms/);
  assert.match(candidates[0].evidence_quote, /556123-4567/);
});

test("Swedish FI parser accepts Swedish headings, HTML tables and missing foreign registration numbers", () => {
  const dataRows = Array.from({ length: 11 }, (_, index) =>
    "<tr><td>Example FI Entity " + index + " AB</td><td>" + (index === 2 ? "" : "556123-" + String(4560 + index)) + "</td></tr>"
  ).join("");
  const html = "<html><table><tr><th>Namn</th><th>Organisationsnummer</th></tr>" +
    "<tr><td>Main businesss: Investment firm</td><td></td></tr>" + dataRows + "</table></html>";
  const candidates = parseFiCompanyCsv(html, "https://www.fi.se/en/our-registers/company-register/index?format=csv");
  assert.equal(candidates.length, 11);
  assert.equal(candidates[2].registration_number, "");
  assert.match(candidates[2].evidence_quote, /Not supplied in this official register row/);
  assert.match(candidates[0].permitted_activities, /Investment firm/);
});

test("FINMA workbook parser retains licensing classes and discontinuation flags", () => {
  const matrix = [
    ["Name", "City", "Licensing", "foreign control", "no activity as securities firm", "non-account-holding securities firms", "about to cease operations", "Category"],
    ["Example Bank AG", "Zürich", "Bank", "", "", "", "", "4"],
    ["Example Securities SA", "Genève", "Securities firm", "X", "", "X", "", "5"],
    ["Example Foreign Branch", "Basel", "Foreign bank branch office", "", "", "", "", "5"],
    ["Example Winding Down AG", "Lugano", "Bank", "", "", "", "X", "5"],
    ["Unlicensed Company", "Bern", "Other", "", "", "", "", ""],
    ["Another Bank", "Bern", "Bank", "", "", "", "", "3"],
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(matrix), "Register");
  const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
  const candidates = parseFinmaWorkbook(buffer, "https://www.finma.ch/en/register.xlsx", "17.12.2026");
  assert.equal(candidates.length, 5);
  assert.match(candidates[1].permitted_activities, /Securities firm/);
  assert.match(candidates[3].evidence_quote, /about to cease operations: X/);
  assert.match(candidates[3].evidence_quote, /17\.12\.2026/);
});

test("official registry rows preserve pending-review defaults and never auto-publish", () => {
  const rows = buildRegistryCandidateRows([{
    candidate_name: "Example Securities AG",
    legal_entity_name: "Example Securities AG",
    registration_number: "",
    permitted_activities: "FINMA licensing class: Securities firm",
    evidence_quote: "FINMA official register snapshot",
    source_url: "https://www.finma.ch/en/register.xlsx",
  }], "CH_FINMA_REGISTER", {
    regulator_name: "瑞士金融市场监管局",
    jurisdiction: "瑞士",
  }, "2026-12-18T00:00:00.000Z");
  assert.equal(rows[0].candidate_status, undefined);
  assert.equal(rows[0].last_seen_at, "2026-12-18T00:00:00.000Z");
  assert.equal(rows[0].source_key, "CH_FINMA_REGISTER");
});
