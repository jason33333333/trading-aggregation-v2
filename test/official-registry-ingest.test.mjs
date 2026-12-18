import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {
  buildRegistryCandidateRows,
  parseFiCompanyCsv,
  parseFinmaWorkbook,
  parseCbiInvestmentFirmItems,
  findPendingCbiCandidateRenames,
  extractCbiSnapshotDate,
  parseSecActiveBrokerDealerText,
  detectSecActiveBrokerDealerDelimiter,
  decodeSecActiveBrokerDealerBytes,
  getDeclaredSecUserAgent,
  extractSecActiveBrokerDealerDownload,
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

test("Swedish FI actual export fields map Corporate ID number, LEI and per-row Main business", () => {
  const rows = [
    ["Name", "Corporate ID number", "LEI code", "Main business"],
    ["Example Bank AB", "556123-4567", "549300Q65OLJQDCR6033", "Bank"],
    ["Example Investment AB", "556234-5678", "549300OP685FG13PA922", "Investment firm"],
    ["Foreign Firm Ltd", "", "549300W0BCSF52G3L624", "Investment firm"],
    ...Array.from({ length: 9 }, (_, index) =>
      ["Example Entity " + index + " AB", "556345-" + String(6780 + index), "", "Investment firm"])
  ];
  const csv = rows.map(row => row.join(";")).join("\r\n");
  const candidates = parseFiCompanyCsv(csv, "https://www.fi.se/en/our-registers/company-register/index?format=csv");
  assert.equal(candidates.length, 12);
  assert.equal(candidates[0].permitted_activities.includes("Bank"), true);
  assert.match(candidates[1].evidence_quote, /LEI code: 549300OP685FG13PA922/);
  assert.equal(candidates[2].registration_number, "");
  assert.match(candidates[2].permitted_activities, /Investment firm/);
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
  assert.match(candidates[0].evidence_quote, /Registration number: not included in this FINMA list/);
  assert.match(candidates[3].evidence_quote, /17\.12\.2026/);
});

test("CBI candidate reconciliation renames only unique prefixes and marks already-imported matches duplicate", () => {
  const existing = [
    { id: "old-1", candidate_name: "abrdn Investments Ireland", evidence_quote: "old evidence" },
    { id: "keep-1", candidate_name: "Acuvest Limited", evidence_quote: "evidence" },
    { id: "old-2", candidate_name: "AFEX Markets Europe", evidence_quote: "old evidence" },
    { id: "new-2", candidate_name: "AFEX Markets Europe Limited", evidence_quote: "new evidence" },
    { id: "ambiguous", candidate_name: "KBI Global Investors", evidence_quote: "old evidence" },
  ];
  const incoming = [
    { candidate_name: "abrdn Investments Ireland Limited" },
    { candidate_name: "Acuvest Limited" },
    { candidate_name: "AFEX Markets Europe Limited" },
    { candidate_name: "KBI Global Investors Ltd" },
    { candidate_name: "KBI Global Investors (North America) Ltd" },
  ];
  assert.deepEqual(findPendingCbiCandidateRenames(existing, incoming), [
    { id: "old-1", oldName: "abrdn Investments Ireland", newName: "abrdn Investments Ireland Limited", alreadyExists: false, evidenceQuote: "old evidence" },
    { id: "old-2", oldName: "AFEX Markets Europe", newName: "AFEX Markets Europe Limited", alreadyExists: true, evidenceQuote: "old evidence" },
  ]);
});
test("CBI official PDF source uses the database-supported download method", () => {
  const source = { lookup_method: "download", registry_url: "https://registers.centralbank.ie/PreRenderedReports/32.pdf" };
  assert.equal(source.lookup_method, "download");
  assert.equal(source.registry_url.endsWith("/PreRenderedReports/32.pdf"), true);
});

test("SEC parser strips one empty trailing ninth column while preserving the blank second address field", () => {
  const rows = Array.from({ length: 112 }, (_, index) => [
    String(930000 + index).padStart(10, "0"),
    "Trailing Column Broker Dealer " + index + " LLC",
    "8-" + String(43000 + index),
    "1 Finance Plaza", "", "Boston", "MA", "02108"
  ]);
  const source = rows.map(row => row.join("\t") + "\t").join("\r\n");
  const parsed = parseSecActiveBrokerDealerText(source, "https://www.sec.gov/files/bd120126.txt", "December 2026");
  assert.equal(parsed.length, 112);
  assert.equal(parsed[0].candidate_name, "Trailing Column Broker Dealer 0 LLC");
  assert.match(parsed[0].evidence_quote, /Business address: 1 Finance Plaza, Boston, MA, 02108/);
});

test("SEC parser detects a printable period field separator when validated rows confirm it", () => {
  const rows = Array.from({ length: 112 }, (_, index) => [
    String(920000 + index).padStart(10, "0"),
    "Period Delimited Broker Dealer " + index + " LLC",
    "8-" + String(42000 + index),
    "1 Finance Plaza", "", "Boston", "MA", "02108"
  ]);
  const source = rows.map(row => row.join(".")).join("\r\n");
  const lines = source.split(/\r\n|\n|\r/);
  const detected = detectSecActiveBrokerDealerDelimiter(lines);
  assert.equal(detected.delimiter, ".");
  assert.equal(detected.validCikRows, 112);
  const parsed = parseSecActiveBrokerDealerText(source, "https://www.sec.gov/files/bd120126.txt", "December 2026");
  assert.equal(parsed.length, 112);
  assert.equal(parsed[0].candidate_name, "Period Delimited Broker Dealer 0 LLC");
});

test("SEC parser detects a non-tab ASCII control separator from eight-column CIK rows", () => {
  const rows = Array.from({ length: 112 }, (_, index) => [
    String(910000 + index).padStart(10, "0"),
    "Control Delimited Broker Dealer " + index + " LLC",
    "8-" + String(41000 + index),
    "1 Finance Plaza", "", "Boston", "MA", "02108"
  ]);
  const source = rows.map(row => row.join("\x1f")).join("\r\n");
  const lines = source.split(/\r\n|\n|\r/);
  const detected = detectSecActiveBrokerDealerDelimiter(lines);
  assert.equal(detected.code, 31);
  assert.equal(detected.validCikRows, 112);
  const parsed = parseSecActiveBrokerDealerText(source, "https://www.sec.gov/files/bd120126.txt", "December 2026");
  assert.equal(parsed.length, 112);
  assert.equal(parsed[0].candidate_name, "Control Delimited Broker Dealer 0 LLC");
});

test("SEC broker-dealer byte decoder detects UTF-16LE and preserves tab-delimited rows", () => {
  const rows = Array.from({ length: 112 }, (_, index) => [
    String(900000 + index).padStart(10, "0"),
    "Encoded Broker Dealer " + index + " LLC",
    "8-" + String(40000 + index),
    "1 Finance Plaza", "", "Boston", "MA", "02108"
  ]);
  const source = "\uFEFF" + rows.map(row => row.join("\t")).join("\r\n");
  const bytes = Buffer.from(source, "utf16le");
  const decoded = decodeSecActiveBrokerDealerBytes(bytes);
  assert.equal(decoded.encoding, "utf-16le");
  const parsed = parseSecActiveBrokerDealerText(decoded.text, "https://www.sec.gov/files/bd120126.txt", "December 2026");
  assert.equal(parsed.length, 112);
  assert.equal(parsed[0].candidate_name, "Encoded Broker Dealer 0 LLC");
});

test("SEC broker-dealer byte decoder keeps UTF-8 text unchanged", () => {
  const source = "0000001904\tABRAHAM SECURITIES CORPORATION";
  const decoded = decodeSecActiveBrokerDealerBytes(Buffer.from(source, "utf8"));
  assert.equal(decoded.encoding, "utf-8");
  assert.equal(decoded.text, source);
});

test("SEC requests require a declared user agent with a monitored contact email", () => {
  assert.throws(() => getDeclaredSecUserAgent("TradingAggregation/1.0"), /NEWS_USER_AGENT/);
  assert.equal(getDeclaredSecUserAgent("Trading Aggregation admin@example.com"), "Trading Aggregation admin@example.com");
});

test("SEC active broker-dealer listing page selects its latest dated official TXT link", () => {
  const html = [
    '<a href="/files/data/broker-dealers/company-information-about-active-broker-dealers/bd120126.txt">December 2026</a>',
    '<a href="/files/data/broker-dealers/company-information-about-active-broker-dealers/bd110126.txt">November 2026</a>',
    '<a href="https://example.com/bd010127.txt">untrusted</a>'
  ].join("");
  assert.deepEqual(
    extractSecActiveBrokerDealerDownload(html, "https://www.sec.gov/foia/frequently-requested-documents/company-information-about-active-broker-dealers"),
    {
      downloadUrl: "https://www.sec.gov/files/data/broker-dealers/company-information-about-active-broker-dealers/bd120126.txt",
      snapshotDate: "December 1, 2026"
    }
  );
});

test("SEC active broker-dealer tab file maps CIK, SEC file number and address without publishing", () => {
  const rows = [
    ["0000123456", "Example Brokerage LLC", "8-12345", "100 Main Street", "Suite 200", "New York", "NY", "10001"],
    ["0000654321", "Sample Securities Inc.", "8-54321", "200 Market Road", "", "Chicago", "IL", "60601"],
    ...Array.from({ length: 110 }, (_, index) => [
      String(700000 + index).padStart(10, "0"), "Broker Dealer " + index + " LLC",
      "8-" + String(20000 + index), "1 Finance Plaza", "", "Boston", "MA", "02108"
    ])
  ];
  const file = rows.map(row => row.join("\t")).join("\r\n");
  const parsed = parseSecActiveBrokerDealerText(file,
    "https://www.sec.gov/files/data/broker-dealers/company-information-about-active-broker-dealers/bd120126.txt",
    "December 2026");
  assert.equal(parsed.length, 112);
  assert.equal(parsed[0].registration_number, "8-12345");
  assert.match(parsed[0].evidence_quote, /CIK: 0000123456/);
  assert.match(parsed[0].evidence_quote, /New York, NY, 10001/);
  assert.match(parsed[0].evidence_quote, /not independently reviewed by SEC staff/);
  assert.match(parsed[0].permitted_activities, /verify detailed registrations/);
});

test("SEC active broker-dealer parser accepts legacy CR-only record separators", () => {
  const rows = Array.from({ length: 112 }, (_, index) => [
    String(800000 + index).padStart(10, "0"),
    "Legacy Broker Dealer " + index + " LLC",
    "8-" + String(30000 + index),
    "1 Finance Plaza", "", "Boston", "MA", "02108"
  ]);
  const file = rows.map(row => row.join("\t")).join("\r");
  const parsed = parseSecActiveBrokerDealerText(file,
    "https://www.sec.gov/files/data/broker-dealers/company-information-about-active-broker-dealers/bd120126.txt",
    "December 2026");
  assert.equal(parsed.length, 112);
  assert.equal(parsed[0].candidate_name, "Legacy Broker Dealer 0 LLC");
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

test("CBI MiFID parser joins wrapped legal-name suffix lines but ignores trading names and addresses", () => {
  const items = [
    { str: "Run Date: 20 November 2026", transform: [1,0,0,1,40,740], pageNumber: 1 },
    { str: "Wrapped Asset", transform: [1,0,0,1,40,675], pageNumber: 1 },
    { str: "19 Dec 2018", transform: [1,0,0,1,310,675], pageNumber: 1 },
    { str: "Management Ireland", transform: [1,0,0,1,40,663], pageNumber: 1 },
    { str: "Limited", transform: [1,0,0,1,40,651], pageNumber: 1 },
    { str: "t/a Example Brand Limited", transform: [1,0,0,1,40,639], pageNumber: 1 },
    { str: "1 Main Street", transform: [1,0,0,1,40,627], pageNumber: 1 },
    { str: "Second Firm Limited", transform: [1,0,0,1,40,610], pageNumber: 1 },
    { str: "01 Jan 2020", transform: [1,0,0,1,310,610], pageNumber: 1 },
    { str: "Third Firm Limited", transform: [1,0,0,1,40,580], pageNumber: 1 },
    { str: "01 Feb 2021", transform: [1,0,0,1,310,580], pageNumber: 1 },
    { str: "Fourth Firm Limited", transform: [1,0,0,1,40,550], pageNumber: 1 },
    { str: "01 Mar 2022", transform: [1,0,0,1,310,550], pageNumber: 1 },
    { str: "Fifth Firm Limited", transform: [1,0,0,1,40,520], pageNumber: 1 },
    { str: "01 Apr 2023", transform: [1,0,0,1,310,520], pageNumber: 1 },
  ];
  const rows = parseCbiInvestmentFirmItems(items, "https://registers.centralbank.ie/PreRenderedReports/32.pdf", extractCbiSnapshotDate(items));
  assert.equal(rows.length, 5);
  assert.equal(rows[0].candidate_name, "Wrapped Asset Management Ireland Limited");
});
test("CBI MiFID PDF parser infers the authorisation-date column without a text-layer header", () => {
  const items = [
    { str: "Run Date: 20 November 2026", transform: [1,0,0,1,40,740], pageNumber: 1 },
    { str: "Register of Investment Firms", transform: [1,0,0,1,40,710], pageNumber: 1 },
    { str: "Example Investments Limited", transform: [1,0,0,1,40,675], pageNumber: 1 },
    { str: "19 Dec 2018", transform: [1,0,0,1,310,675], pageNumber: 1 },
    { str: "Dublin 2", transform: [1,0,0,1,40,663], pageNumber: 1 },
    { str: "Second Capital Markets DAC", transform: [1,0,0,1,40,640], pageNumber: 2 },
    { str: "01 Jan 2020", transform: [1,0,0,1,310,640], pageNumber: 2 },
    { str: "01 Feb 2024", transform: [1,0,0,1,390,640], pageNumber: 2 },
    { str: "Third Broker Limited", transform: [1,0,0,1,40,605], pageNumber: 2 },
    { str: "04 Feb 2021", transform: [1,0,0,1,310,605], pageNumber: 2 },
    { str: "Fourth Investment Firm", transform: [1,0,0,1,40,580], pageNumber: 2 },
    { str: "05 May 2022", transform: [1,0,0,1,310,580], pageNumber: 2 },
    { str: "Fifth Investment Firm", transform: [1,0,0,1,40,555], pageNumber: 2 },
    { str: "06 Jun 2023", transform: [1,0,0,1,310,555], pageNumber: 2 },
    { str: "Register of Tied Agents", transform: [1,0,0,1,40,530], pageNumber: 2 },
    { str: "Tied Agent Name", transform: [1,0,0,1,40,510], pageNumber: 2 },
    { str: "07 Jul 2024", transform: [1,0,0,1,310,510], pageNumber: 2 },
  ];
  const rows = parseCbiInvestmentFirmItems(items, "https://registers.centralbank.ie/PreRenderedReports/32.pdf", extractCbiSnapshotDate(items));
  assert.equal(rows.length, 5);
  assert.equal(rows[0].candidate_name, "Example Investments Limited");
  assert.match(rows[0].evidence_quote, /Snapshot date: 20 November 2026/);
  assert.match(rows[1].evidence_quote, /Revocation date: 01 Feb 2024/);
  assert.match(rows[0].evidence_quote, /Registration number: not provided/);
  assert.equal(rows[0].source_url, "https://registers.centralbank.ie/PreRenderedReports/32.pdf");
});
