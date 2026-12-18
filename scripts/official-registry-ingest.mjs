import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import XLSX from "xlsx";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const SOURCES = {
  SE_FI_COMPANY_REGISTER: {
    regulator_name: "瑞典金融监管局", jurisdiction: "瑞典",
    download_url: "https://www.fi.se/en/our-registers/company-register/index?area=&cat=V%C3%84RD&format=csv&huvudkategori=",
  },
  CH_FINMA_REGISTER: {
    regulator_name: "瑞士金融市场监管局", jurisdiction: "瑞士",
    source_url: "https://www.finma.ch/en/finma-public/authorised-institutions-individuals-and-products/",
  },
  IE_CBI_REGISTERS: {
    regulator_name: "爱尔兰中央银行", jurisdiction: "爱尔兰",
    download_url: "https://registers.centralbank.ie/PreRenderedReports/32.pdf",
  },
  US_SEC_ACTIVE_BROKER_DEALERS: {
    regulator_name: "美国证券交易委员会", jurisdiction: "美国",
    download_url: "https://www.sec.gov/foia/frequently-requested-documents/company-information-about-active-broker-dealers",
  },
};
const BATCH_SIZE = 100;
const MAX_DOWNLOAD_BYTES = 5_000_000;

function requiredEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) throw new Error("Missing required environment variable: " + name);
  return value;
}
function assertOfficialUrl(value, host, pattern) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== host || !pattern.test(url.pathname))
    throw new Error("Rejected non-official registry URL: " + url.origin + url.pathname);
  return url;
}
async function fetchBytes(url, accept, maxBytes = MAX_DOWNLOAD_BYTES, userAgent = "TradingAggregationOfficialRegistryIngest/1.0") {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(45_000),
    headers: { Accept: accept, "User-Agent": userAgent } });
  const finalUrl = response.url || url;
  if (new URL(finalUrl).hostname !== new URL(url).hostname) throw new Error("Registry download redirected outside its official host");
  if (!response.ok) throw new Error("Official registry download HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || bytes.byteLength > maxBytes) throw new Error("Official registry download has invalid size: " + bytes.byteLength);
  return { bytes, finalUrl, contentType: response.headers.get("content-type") || "" };
}
function parseDelimited(text, delimiter = ";") {
  const input = String(text || "").replace(/^\uFEFF/, "");
  const rows = []; let row = [], field = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field.length === 0) quoted = true;
    else if (ch === delimiter) { row.push(field.trim()); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(field.trim()); field = "";
      if (row.some(cell => cell !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field.trim());
  if (row.some(cell => cell !== "")) rows.push(row);
  return rows;
}
function normalizeHeader(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function decodeHtmlCell(value) {
  return String(value || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ").trim();
}
function parseFiHtmlTable(html) {
  const rows = [];
  for (const match of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(cell => decodeHtmlCell(cell[1]));
    if (cells.some(Boolean)) rows.push(cells);
  }
  return rows;
}
function isFiNameHeader(value) {
  const header = normalizeHeader(value);
  return ["name", "firm name", "company name", "namn", "foretagsnamn"].includes(header) ||
    /^(legal )?(entity|company|firm) name$/.test(header);
}
function isFiRegistrationHeader(value) {
  const header = normalizeHeader(value);
  return /corporate identification|corporate identity|corporate id number|organisation number|organization number|organisationsnummer|organisations nr|org number|org nr|registration number|company registration number/.test(header);
}
export function parseFiCompanyCsv(csvText, sourceUrl = SOURCES.SE_FI_COMPANY_REGISTER.download_url) {
  const input = String(csvText || "").replace(/^\uFEFF/, "");
  const rows = /<(?:html|table|tr)\b/i.test(input) ? parseFiHtmlTable(input) : parseDelimited(input, ";");
  if (rows.length < 10) throw new Error("FI register response is unexpectedly small; refusing to mark the source successful");
  const headerIndex = rows.findIndex(row =>
    row.some(isFiNameHeader) && row.some(isFiRegistrationHeader));
  if (headerIndex < 0) {
    const preview = rows.slice(0, 4).map(row => row.slice(0, 4).join(" | ")).join(" / ").slice(0, 500);
    throw new Error("FI register headers were not recognized; response preview: " + preview);
  }
  const headers = rows[headerIndex];
  const nameIndex = headers.findIndex(isFiNameHeader);
  const idIndex = headers.findIndex(isFiRegistrationHeader);
  const leiIndex = headers.findIndex(value => normalizeHeader(value) === "lei code");
  const businessIndex = headers.findIndex(value => /^(main business|huvudverksamhet)$/.test(normalizeHeader(value)));
  let currentBusiness = "Not stated in official export";
  const candidates = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const first = String(row[0] || "").trim();
    const section = first.match(/^(?:main businesss?|huvudverksamhet)\s*:\s*(.+)$/i);
    if (section) { currentBusiness = section[1].trim(); continue; }
    const name = String(row[nameIndex] || "").trim();
    const registration = String(row[idIndex] || "").trim();
    const rowBusiness = businessIndex >= 0 ? String(row[businessIndex] || "").trim() : "";
    if (rowBusiness) currentBusiness = rowBusiness;
    const leiCode = leiIndex >= 0 ? String(row[leiIndex] || "").trim() : "";
    if (!name || /^[-—]+$/.test(name) || normalizeHeader(name).startsWith("main business")) continue;
    if (registration && !/^[0-9A-Z][0-9A-Z -]{4,30}$/i.test(registration)) continue;
    const registrationEvidence = registration || "Not supplied in this official register row";
    candidates.push({
      candidate_name: name, legal_entity_name: name, registration_number: registration,
      permitted_activities: "FI register main business: " + currentBusiness +
        "; register search filter: Investment firm (category filter, not a claim that the entity is a retail broker)",
      evidence_quote: ["Finansinspektionen Company Register official export snapshot",
        "Register search filter: category Investment firm", "Main business: " + currentBusiness,
        "Name: " + name, "Corporate ID number: " + registrationEvidence,
        ...(leiCode ? ["LEI code: " + leiCode] : [])].join(" | "),
      source_url: sourceUrl,
    });
  }
  if (candidates.length < 10) throw new Error("FI register produced fewer than 10 qualified legal-entity rows");
  return candidates;
}
function findHeaderRow(matrix) {
  for (let i = 0; i < Math.min(matrix.length, 12); i++) {
    const cells = (matrix[i] || []).map(normalizeHeader);
    if (cells.includes("name") && cells.includes("licensing")) return i;
  }
  return -1;
}
export function parseFinmaWorkbook(buffer, sourceUrl, snapshotDate = "date not stated") {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error("FINMA workbook has no worksheets");
  const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "", raw: false });
  const headerRow = findHeaderRow(matrix);
  if (headerRow < 0) throw new Error("FINMA workbook headers were not recognized");
  const headers = matrix[headerRow].map(normalizeHeader);
  const idx = { name: headers.indexOf("name"), city: headers.indexOf("city"),
    licensing: headers.indexOf("licensing"), category: headers.indexOf("category") };
  const flagIndexes = headers.map((header, index) => ({ header, index }))
    .filter(item => /about to cease operations|no activity as securities firm|non account holding securities firms|foreign control/.test(item.header));
  const accepted = /^(bank|securities firm|foreign bank branch office|foreign securities firm branch office)$/i;
  const candidates = [];
  for (const row of matrix.slice(headerRow + 1)) {
    const name = String(row[idx.name] || "").trim();
    const licensing = String(row[idx.licensing] || "").trim();
    if (!name || !accepted.test(licensing)) continue;
    const city = idx.city >= 0 ? String(row[idx.city] || "").trim() : "";
    const category = idx.category >= 0 ? String(row[idx.category] || "").trim() : "";
    const flags = flagIndexes.filter(item => {
      const value = String(row[item.index] || "").trim();
      return value !== "" && value !== "0" && value.toLowerCase() !== "false";
    }).map(item => item.header + ": " + String(row[item.index]).trim());
    const evidence = ["FINMA official authorised banks and securities firms register snapshot",
      "Snapshot date: " + snapshotDate, "Name: " + name, "City: " + city,
      "Licensing: " + licensing, "Category: " + category,
      "Registration number: not included in this FINMA list", ...flags].filter(Boolean).join(" | ");
    candidates.push({
      candidate_name: name, legal_entity_name: name, registration_number: "",
      permitted_activities: "FINMA licensing class: " + licensing + (flags.length ? "; register flags: " + flags.join("; ") : ""),
      evidence_quote: evidence, source_url: sourceUrl,
    });
  }
  if (candidates.length < 5) throw new Error("FINMA workbook produced fewer than 5 bank/securities-firm rows");
  return candidates;
}
function extractFinmaWorkbookUrl(html, pageUrl) {
  const matches = [...String(html).matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
  for (const match of matches) {
    const href = match[2].replace(/&amp;/g, "&");
    let url; try { url = new URL(href, pageUrl); } catch { continue; }
    if (!["www.finma.ch", "finma.ch"].includes(url.hostname.toLowerCase())) continue;
    if (/\/bewilligungstraeger\/xlsx\/beh\.xlsx$/i.test(url.pathname)) return url.href;
  }
  throw new Error("FINMA official page did not expose the expected authorised banks/securities firms XLSX");
}
function extractFinmaSnapshotDate(html) {
  const text = String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const match = text.match(/Updated:\s*(\d{2}\.\d{2}\.\d{4})/i);
  return match ? match[1] : "date not stated on listing page";
}
export 
const isPdfDate = value => /^(?:\d{1,2}\s+[A-Za-z]{3}\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4})$/.test(String(value || "").trim());
export function extractCbiSnapshotDate(items) {
  const text = (items || []).map(item => item?.str || "").join(" ").replace(/\s+/g, " ");
  const match = text.match(/Run Date:\s*(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i);
  return match ? match[1] : "date not stated in PDF";
}
export function parseCbiInvestmentFirmItems(items, sourceUrl, snapshotDate = "date not stated") {
  const normalized = (items || []).filter(item => item && typeof item.str === "string" && item.str.trim())
    .map(item => ({ text: item.str.trim(), x: Number(item.transform?.[4] || 0),
      y: Number(item.transform?.[5] || 0), page: Number(item.pageNumber || 1) }));
  const dateItems = normalized.filter(item => isPdfDate(item.text));
  const clusters = new Map();
  for (const item of dateItems) {
    const key = Math.round(item.x / 10);
    clusters.set(key, [...(clusters.get(key) || []), item]);
  }
  const authCluster = [...clusters.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (!authCluster || authCluster[1].length < 5)
    throw new Error("CBI MiFID PDF did not expose a stable authorisation-date column");
  const authX = authCluster[1].reduce((sum, item) => sum + item.x, 0) / authCluster[1].length;
  const tiedHeading = normalized.find(item => /^register of tied agents\b/i.test(item.text));
  const records = [];
  const seen = new Set();
  for (const dateItem of authCluster[1]) {
    if (tiedHeading && (dateItem.page > tiedHeading.page ||
      (dateItem.page === tiedHeading.page && dateItem.y < tiedHeading.y))) continue;
    const left = normalized.filter(item => item.page === dateItem.page &&
      Math.abs(item.y - dateItem.y) < 2.2 && item.x < authX - 5)
      .sort((a, b) => a.x - b.x);
    let name = left.map(item => item.text).join(" ").replace(/\s+/g, " ").trim();
    if (!name || /^(?:register|central bank|page \d+|name and address)$/i.test(name)) continue;
    const nextDateY = authCluster[1].filter(item => item.page === dateItem.page && item.y < dateItem.y)
      .reduce((nearest, item) => Math.max(nearest, item.y), -Infinity);
    const nameStartX = left[0]?.x ?? 0;
    const hasLegalSuffix = /(?:limited|ltd\.?|dac|plc|p\.l\.c\.|s\.a\.|ag|se|gmbh|b\.v\.|n\.v\.|oy|as|a\/s|llc|inc\.?)\s*$/i.test(name);
    if (!hasLegalSuffix) {
      const continuationLines = new Map();
      for (const item of normalized.filter(item => item.page === dateItem.page &&
        item.y < dateItem.y && item.y > Math.max(nextDateY, dateItem.y - 30) &&
        Math.abs(item.x - nameStartX) < 12)) {
        const key = Math.round(item.y / 2) * 2;
        continuationLines.set(key, [...(continuationLines.get(key) || []), item]);
      }
      const appended = [];
      for (const [lineY, lineItems] of [...continuationLines.entries()].sort((a, b) => b[0] - a[0])) {
        const lineText = lineItems.sort((a, b) => a.x - b.x).map(item => item.text).join(" ").replace(/\s+/g, " ").trim();
        if (/^(?:t\s*\/\s*a|trading as|formerly|po box|p\.o\. box|unit \d+|level \d+|floor \d+|suite \d+|\d+\s|dublin\b|cork\b|galway\b|limerick\b)/i.test(lineText)) break;
        appended.push(lineText);
        if (/(?:limited|ltd\.?|dac|plc|p\.l\.c\.|s\.a\.|ag|se|gmbh|b\.v\.|n\.v\.|oy|as|a\/s|llc|inc\.?)\s*$/i.test(lineText)) {
          name += " " + appended.join(" ");
          break;
        }
      }
    }
    const identity = [dateItem.page, Math.round(dateItem.y), name].join("|");
    if (seen.has(identity)) continue;
    seen.add(identity);
    const revocation = dateItems.find(item => item.page === dateItem.page &&
      Math.abs(item.y - dateItem.y) < 2.2 && item.x > authX + 10);
    records.push({ name, authDate: dateItem.text, revocationDate: revocation?.text || "", pageNumber: dateItem.page });
  }
  const candidates = records.map(row => ({
    candidate_name: row.name, legal_entity_name: row.name, registration_number: "",
    permitted_activities: "Central Bank of Ireland MiFID Investment Firm register; authorised/deemed authorised under SI No. 375/2017; detailed business-service and instrument columns are not asserted by this parser; verify permissions in the official record" +
      (row.revocationDate ? "; revocation date listed: " + row.revocationDate + " (manual status review required)" : ""),
    evidence_quote: ["CBI official Register of Investment Firms (MiFID)", "Snapshot date: " + snapshotDate,
      "Name and Address: " + row.name, "Authorisation date: " + row.authDate,
      ...(row.revocationDate ? ["Revocation date: " + row.revocationDate] : []),
      "PDF page: " + row.pageNumber, "Registration number: not provided in this PDF register"].join(" | "),
    source_url: sourceUrl,
  }));
  if (candidates.length < 5) throw new Error("CBI MiFID PDF yielded fewer than 5 firm rows from the authorisation-date column; refusing ingestion");
  return candidates;
}
async function extractPdfTextItems(bytes) {
  const loadingTask = pdfjsLib.getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false });
  const document = await loadingTask.promise;
  const allItems = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      allItems.push(...content.items.filter(item => typeof item.str === "string").map(item => ({
        str: item.str, transform: item.transform, pageNumber,
      })));
    }
  } finally {
    await document.destroy();
  }
  return allItems;
}
async function scanCbi() {
  const url = assertOfficialUrl(SOURCES.IE_CBI_REGISTERS.download_url, "registers.centralbank.ie", /\/PreRenderedReports\/32\.pdf$/i);
  const { bytes, finalUrl } = await fetchBytes(url.href, "application/pdf", 20_000_000);
  if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46)
    throw new Error("CBI official register response is not a PDF");
  const items = await extractPdfTextItems(bytes);
  return parseCbiInvestmentFirmItems(items, finalUrl, extractCbiSnapshotDate(items));
}

export function decodeSecActiveBrokerDealerBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be" };
  }
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192));
  const pairs = Math.floor(sample.length / 2);
  let evenNulls = 0;
  let oddNulls = 0;
  for (let i = 0; i < pairs * 2; i += 2) {
    if (sample[i] === 0) evenNulls++;
    if (sample[i + 1] === 0) oddNulls++;
  }
  if (pairs >= 16 && oddNulls / pairs > 0.2) {
    return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le-no-bom" };
  }
  if (pairs >= 16 && evenNulls / pairs > 0.2) {
    return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be-no-bom" };
  }
  return { text: new TextDecoder("utf-8").decode(bytes), encoding: "utf-8" };
}

export function getDeclaredSecUserAgent(value) {
  const userAgent = String(value || "").trim();
  if (!userAgent || !/[^\s@]+@[^\s@]+\.[^\s@]+/.test(userAgent)) {
    throw new Error("SEC downloads require NEWS_USER_AGENT with a monitored contact email");
  }
  return userAgent.slice(0, 240);
}

export function splitSecActiveBrokerDealerCells(line, delimiter) {
  const cells = String(line || "").split(delimiter).map(value => value.trim().replace(/^"|"$/g, ""));
  // The SEC export has eight documented fields but emits a final tab for an empty ninth cell.
  if (cells.length === 9 && cells[8] === "") cells.pop();
  return cells;
}

export function detectSecActiveBrokerDealerDelimiter(lines = []) {
  const sample = lines.slice(0, Math.min(lines.length, 200));
  const candidates = new Set(["\t"]);
  for (const line of sample) {
    for (const character of line) {
      if (character === "\r" || character === "\n" || character === " " || /[A-Za-z0-9]/.test(character)) continue;
      candidates.add(character);
    }
  }
  const scores = [...candidates].map(delimiter => {
    let eightColumnRows = 0;
    let validCikRows = 0;
    for (const line of lines) {
      const cells = splitSecActiveBrokerDealerCells(line, delimiter);
      if (cells.length !== 8) continue;
      eightColumnRows++;
      if (/^\d{1,10}$/.test(cells[0]) && cells[1].length >= 2) validCikRows++;
    }
    return { delimiter, code: delimiter.codePointAt(0), eightColumnRows, validCikRows };
  }).sort((a, b) => b.validCikRows - a.validCikRows || b.eightColumnRows - a.eightColumnRows || a.code - b.code);
  return scores[0] || { delimiter: "\t", code: 9, eightColumnRows: 0, validCikRows: 0, scores: [] };
}

export function parseSecActiveBrokerDealerText(text, sourceUrl, snapshotDate = "date not stated") {
  // SEC snapshots may use CRLF, LF, or legacy CR-only record separators.
  const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).filter(line => line.trim());
  const detected = detectSecActiveBrokerDealerDelimiter(lines);
  const rows = [];
  const delimiter = detected.delimiter;
  const eightColumnRows = detected.eightColumnRows;
  const validCikRows = detected.validCikRows;
  for (const line of lines) {
    const cells = line.split(delimiter).map(value => value.trim().replace(/^"|"$/g, ""));
    if (cells.length !== 8) continue;
    const [cik, name, fileNumber, address1, address2, city, state, zip] = cells;
    if (!/^\d{1,10}$/.test(cik) || !name || name.length < 2 || name.length > 100) continue;
    if (fileNumber && fileNumber.length > 25) continue;
    if (state && state.length > 2) continue;
    rows.push({
      candidate_name: name,
      legal_entity_name: name,
      registration_number: fileNumber,
      permitted_activities: "SEC monthly active broker-dealer list; the SEC file identifies firms as active broker-dealers registered with the SEC; verify detailed registrations, memberships and permissions in FINRA BrokerCheck and current SEC records",
      evidence_quote: [
        "SEC Company Information About Active Broker-Dealers",
        "Snapshot: " + snapshotDate,
        "CIK: " + cik,
        "SEC reporting file number: " + (fileNumber || "not supplied"),
        "Business address: " + [address1, address2, city, state, zip].filter(Boolean).join(", "),
        "SEC data note: compiled through an automated process and not independently reviewed by SEC staff"
      ].join(" | "),
      source_url: sourceUrl,
    });
  }
  if (rows.length < 100) {
    const delimiterCode = "0x" + detected.code.toString(16).padStart(2, "0");
    throw new Error("SEC active broker-dealer file yielded fewer than 100 valid records; refusing ingestion (nonempty_lines=" + lines.length +
      ", detected_delimiter=" + delimiterCode + ", eight_column_rows=" + eightColumnRows + ", valid_cik_rows=" + validCikRows + ")");
  }
  return rows;
}

export function buildRegistryCandidateRows(candidates, sourceKey, source, timestamp = new Date().toISOString()) {
  return candidates.map(item => ({
    source_key: sourceKey, regulator_name: source.regulator_name, jurisdiction: source.jurisdiction,
    candidate_name: item.candidate_name, legal_entity_name: item.legal_entity_name,
    registration_number: item.registration_number || "", permitted_activities: item.permitted_activities,
    evidence_quote: item.evidence_quote, source_url: item.source_url,
    last_seen_at: timestamp, updated_at: timestamp,
  }));
}
async function supabaseRequest(baseUrl, key, path, init = {}) {
  const response = await fetch(new URL("/rest/v1/" + path, baseUrl), { ...init, signal: AbortSignal.timeout(30_000),
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", ...(init.headers || {}) } });
  const raw = await response.text();
  if (!response.ok) throw new Error("Supabase " + (init.method || "GET") + " " + path.split("?")[0] +
    " failed HTTP " + response.status + ": " + raw.slice(0, 500));
  return raw ? JSON.parse(raw) : null;
}
async function writeAudit(baseUrl, key, event) {
  try { await supabaseRequest(baseUrl, key, "audit_events", { method: "POST",
    headers: { Prefer: "return=minimal" }, body: JSON.stringify(event) }); }
  catch (error) { console.warn("Registry audit write failed:", String(error?.message || error).slice(0, 200)); }
}
async function updateSource(baseUrl, key, sourceKey, patch) {
  await supabaseRequest(baseUrl, key, "platform_regulatory_sources?source_key=eq." + encodeURIComponent(sourceKey), {
    method: "PATCH", headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
}
async function upsertCandidates(baseUrl, key, rows) {
  let batches = 0;
  for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
    const batch = rows.slice(offset, offset + BATCH_SIZE);
    await supabaseRequest(baseUrl, key,
      "platform_regulatory_discovery_candidates?on_conflict=source_key,candidate_name,registration_number", {
        method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(batch),
      });
    batches++;
  }
  return { batches, attemptedRows: rows.length };
}
export function findPendingCbiCandidateRenames(existing, rows) {
  const incomingNames = [...new Set((rows || []).map(row => String(row.candidate_name || "").trim()).filter(Boolean))];
  const existingNames = new Set((existing || []).map(row => String(row?.candidate_name || "").trim()));
  const renames = [];
  for (const row of existing || []) {
    const oldName = String(row?.candidate_name || "").trim();
    if (!row?.id || !oldName) continue;
    const matches = incomingNames.filter(newName => newName.length > oldName.length && newName.startsWith(oldName + " "));
    if (matches.length === 1) renames.push({ id: row.id, oldName, newName: matches[0], alreadyExists: existingNames.has(matches[0]),
      evidenceQuote: String(row.evidence_quote || "") });
  }
  return renames;
}
async function reconcileCbiPendingCandidates(baseUrl, key, rows) {
  const existing = await supabaseRequest(baseUrl, key,
    "platform_regulatory_discovery_candidates?select=id,candidate_name,evidence_quote&source_key=eq.IE_CBI_REGISTERS&candidate_status=eq.pending_review");
  if (!Array.isArray(existing)) throw new Error("CBI pending candidate reconciliation did not return a row list");
  const renames = findPendingCbiCandidateRenames(existing, rows);
  let renamedRows = 0, markedDuplicateRows = 0;
  for (const item of renames) {
    const patch = item.alreadyExists
      ? { candidate_status: "duplicate", evidence_quote: [item.evidenceQuote, "Superseded by full legal name: " + item.newName].filter(Boolean).join(" | ") }
      : { candidate_name: item.newName };
    await supabaseRequest(baseUrl, key,
      "platform_regulatory_discovery_candidates?id=eq." + encodeURIComponent(item.id) +
      "&source_key=eq.IE_CBI_REGISTERS&candidate_status=eq.pending_review",
      { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(patch) });
    if (item.alreadyExists) markedDuplicateRows++; else renamedRows++;
  }
  return { renamedRows, markedDuplicateRows };
}

async function ingestSource(baseUrl, key, sourceKey, candidates, source, startedAt, correlationId) {
  const rows = buildRegistryCandidateRows(candidates, sourceKey, source);
  const reconciliation = sourceKey === "IE_CBI_REGISTERS"
    ? await reconcileCbiPendingCandidates(baseUrl, key, rows) : { renamedRows: 0, markedDuplicateRows: 0 };
  const result = await upsertCandidates(baseUrl, key, rows);
  const reconciledPendingRows = reconciliation.renamedRows + reconciliation.markedDuplicateRows;
  await updateSource(baseUrl, key, sourceKey, { last_checked_at: new Date().toISOString(),
    last_scan_status: "success", last_scan_error: null, lookup_method: source.lookup_method, registry_url: source.registry_url });
  await writeAudit(baseUrl, key, {
    actor_type: "system", module: "platform_profile_research_crawler", action: "official_registry_github_actions",
    target_type: "regulator_source", target_id: sourceKey, correlation_id: correlationId, environment: "production",
    event_type: "task.platform_profile_research_crawler.success", status: "success",
    duration_ms: Date.now() - startedAt, error_code: null,
    metadata: { source_key: sourceKey, parsed_candidates: rows.length, upserted_rows: result.attemptedRows,
      batches: result.batches, reconciled_pending_rows: reconciledPendingRows, auto_published: 0 },
  });
  return { source_key: sourceKey, candidates: rows.length, upserted_rows: result.attemptedRows,
    batches: result.batches, reconciled_pending_rows: reconciledPendingRows, auto_published: 0 };
}
async function scanSwedenFi() {
  const url = assertOfficialUrl(SOURCES.SE_FI_COMPANY_REGISTER.download_url, "www.fi.se",
    /\/en\/our-registers\/company-register\/index$/);
  const { bytes, finalUrl } = await fetchBytes(url.href, "text/csv,text/plain,*/*");
  return parseFiCompanyCsv(new TextDecoder("utf-8").decode(bytes), finalUrl);
}
async function scanFinma() {
  const pageUrl = SOURCES.CH_FINMA_REGISTER.source_url;
  const page = await fetch(pageUrl, { signal: AbortSignal.timeout(30_000),
    headers: { Accept: "text/html", "User-Agent": "TradingAggregationOfficialRegistryIngest/1.0" } });
  if (!page.ok) throw new Error("FINMA listing page HTTP " + page.status);
  const html = await page.text();
  if (html.length > 3_000_000) throw new Error("FINMA listing page exceeded safety limit");
  const workbookUrl = extractFinmaWorkbookUrl(html, pageUrl);
  assertOfficialUrl(workbookUrl, "www.finma.ch", /\/en\/~\/media\/finma\/dokumente\/bewilligungstraeger\/xlsx\/beh\.xlsx$/i);
  const { bytes, finalUrl } = await fetchBytes(workbookUrl,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream");
  return parseFinmaWorkbook(Buffer.from(bytes), finalUrl, extractFinmaSnapshotDate(html));
}
export function extractSecActiveBrokerDealerDownload(html, pageUrl) {
  const links = [...String(html).matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
  for (const match of links) {
    const href = match[2].replace(/&amp;/g, "&");
    let url;
    try { url = new URL(href, pageUrl); } catch { continue; }
    if (url.hostname.toLowerCase() !== "www.sec.gov" ||
      !/\/files\/data\/broker-dealers\/company-information-about-active-broker-dealers\/bd(\d{6})\.txt$/i.test(url.pathname)) continue;
    const dateToken = url.pathname.match(/bd(\d{6})\.txt$/i)?.[1];
    const month = Number(dateToken?.slice(0, 2));
    const day = Number(dateToken?.slice(2, 4));
    const year = Number("20" + dateToken?.slice(4, 6));
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const snapshotDate = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
      timeZone: "UTC", month: "long", day: "numeric", year: "numeric",
    });
    return { downloadUrl: url.href, snapshotDate };
  }
  throw new Error("SEC official page did not expose a dated active broker-dealer TXT download");
}
async function scanSecActiveBrokerDealers(userAgent) {
  const declaredUserAgent = getDeclaredSecUserAgent(userAgent);
  const pageUrl = "https://www.sec.gov/foia/frequently-requested-documents/company-information-about-active-broker-dealers";
  const page = await fetch(pageUrl, { signal: AbortSignal.timeout(30_000),
    headers: { Accept: "text/html", "User-Agent": declaredUserAgent } });
  if (!page.ok) throw new Error("SEC active broker-dealer listing page HTTP " + page.status);
  const html = await page.text();
  if (html.length > 2_000_000) throw new Error("SEC active broker-dealer listing page exceeded safety limit");
  const { downloadUrl, snapshotDate } = extractSecActiveBrokerDealerDownload(html, pageUrl);
  const url = assertOfficialUrl(downloadUrl, "www.sec.gov",
    /\/files\/data\/broker-dealers\/company-information-about-active-broker-dealers\/bd\d{6}\.txt$/i);
  const { bytes, finalUrl, contentType } = await fetchBytes(url.href, "text/plain,text/tab-separated-values,*/*", 3_000_000, declaredUserAgent);
  const decoded = decodeSecActiveBrokerDealerBytes(bytes);
  const text = decoded.text;
  try {
    return parseSecActiveBrokerDealerText(text, finalUrl, snapshotDate);
  } catch (error) {
    const firstLine = text.split(/\r\n|\n|\r/).find(line => line.trim()) || "";
    const preview = firstLine.slice(0, 160).replace(/[^\x20-\x7E]/g, ".");
    throw new Error(String(error?.message || error).slice(0, 500) +
      "; content_type=" + (contentType || "unknown") +
      "; download_bytes=" + bytes.byteLength +
      "; text_encoding=" + decoded.encoding +
      "; first_line_prefix=" + JSON.stringify(preview));
  }
}

export async function runOfficialRegistryIngestion(env = process.env) {
  const baseUrl = requiredEnv("SUPABASE_URL", env);
  const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY", env);
  const correlationId = randomUUID();
  const results = [];
  const jobs = [
    ["SE_FI_COMPANY_REGISTER", { regulator_name: "瑞典金融监管局", jurisdiction: "瑞典", lookup_method: "download", registry_url: "https://www.fi.se/en/our-registers/company-register/index?navigation=open" }, scanSwedenFi],
    ["CH_FINMA_REGISTER", { regulator_name: "瑞士金融市场监管局", jurisdiction: "瑞士", lookup_method: "download", registry_url: "https://www.finma.ch/en/finma-public/authorised-institutions-individuals-and-products/" }, scanFinma],
    ["IE_CBI_REGISTERS", { regulator_name: "爱尔兰中央银行", jurisdiction: "爱尔兰", lookup_method: "download", registry_url: "https://registers.centralbank.ie/PreRenderedReports/32.pdf" }, scanCbi],
    ["US_SEC_ACTIVE_BROKER_DEALERS", { regulator_name: "美国证券交易委员会", jurisdiction: "美国", lookup_method: "download", registry_url: "https://www.sec.gov/foia/frequently-requested-documents/company-information-about-active-broker-dealers" }, () => scanSecActiveBrokerDealers(env.NEWS_USER_AGENT)],
  ];
  for (const [sourceKey, source, scan] of jobs) {
    const startedAt = Date.now();
    try {
      await writeAudit(baseUrl, key, { actor_type: "system", module: "platform_profile_research_crawler",
        action: "official_registry_github_actions", target_type: "regulator_source", target_id: sourceKey,
        correlation_id: correlationId, environment: "production",
        event_type: "task.platform_profile_research_crawler.started", status: "started",
        duration_ms: null, error_code: null, metadata: { source_key: sourceKey } });
      const candidates = await scan();
      const result = await ingestSource(baseUrl, key, sourceKey, candidates, source, startedAt, correlationId);
      results.push(result);
      console.log(JSON.stringify({ ok: true, ...result, duration_ms: Date.now() - startedAt }));
    } catch (error) {
      const message = String(error?.message || error).slice(0, 500);
      try { await updateSource(baseUrl, key, sourceKey, { last_checked_at: new Date().toISOString(),
        last_scan_status: "failed", last_scan_error: message }); }
      catch (updateError) { console.error("Could not persist source failure:", String(updateError?.message || updateError).slice(0, 200)); }
      await writeAudit(baseUrl, key, { actor_type: "system", module: "platform_profile_research_crawler",
        action: "official_registry_github_actions", target_type: "regulator_source", target_id: sourceKey,
        correlation_id: correlationId, environment: "production",
        event_type: "task.platform_profile_research_crawler.failure", status: "failure",
        duration_ms: Date.now() - startedAt, error_code: null,
        metadata: { source_key: sourceKey, error_summary: message } });
      results.push({ source_key: sourceKey, ok: false, error: message });
      console.error(sourceKey + " ingestion failed: " + message);
    }
  }
  if (results.some(result => result.ok === false)) throw new Error("One or more official registry ingestions failed");
  return { ok: true, correlation_id: correlationId, sources: results, auto_published: 0 };
}
const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedPath && import.meta.url === invokedPath) {
  runOfficialRegistryIngestion().then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error("Official registry ingestion failed:", String(error?.message || error).slice(0, 1000)); process.exitCode = 1; });
}
