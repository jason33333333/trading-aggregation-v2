import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  getAsicOfficialDownloadCandidates,
  parseAsicAfsLicenseeTsvAsync,
} from "../workers/platform-profile-research-crawler/index.mjs";

const SOURCE_KEY = "AU_ASIC_PRO_REGISTERS";
const DATASET_ID = "ab7eddce-84df-4098-bc8f-500d0d9776d1";
const RESOURCE_FALLBACK = "https://data.gov.au/data/dataset/" + DATASET_ID + "/resource/d98a113d-6b50-40e6-b65f-2612efc877f4/download/afs_lic_202612.csv";
const MAX_DATASET_BYTES = 20_000_000;
const BATCH_SIZE = 100;
const UPSERT_CONCURRENCY = 6;

function requiredEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) throw new Error("Missing required environment variable: " + name);
  return value;
}

function assertOfficialDataGovUrl(value) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (url.protocol !== "https:" || host !== "data.gov.au" ||
      !url.pathname.includes("/dataset/" + DATASET_ID + "/resource/") ||
      !url.pathname.includes("/download/")) {
    throw new Error("ASIC resource URL is not an approved official data.gov.au dataset download");
  }
  return url;
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: "follow" });
  } finally {
    clearTimeout(timer);
  }
}

export function isRetryableOfficialHttpStatus(status) {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function retryDelayMs(response, attempt) {
  const retryAfter = response?.headers?.get?.("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const parsed = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, 10_000);
  }
  return attempt === 0 ? 1_000 : 3_000;
}

export async function fetchOfficialWithRetry(url, init = {}, timeoutMs = 30_000, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
        redirect: "follow",
      });
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
    if (response) {
      if (!isRetryableOfficialHttpStatus(response.status) || attempt === 2) return response;
      // Discard the retryable response before opening another connection.
      // A cancellation failure must not hide the original HTTP retry path.
      try {
        await response.body?.cancel();
      } catch {
        // Best-effort cleanup only; the bounded retry policy remains authoritative.
      }
      await sleep(retryDelayMs(response, attempt));
      continue;
    }
    if (attempt === 2) throw lastError;
    await sleep(attempt === 0 ? 1_000 : 3_000);
  }
  throw lastError || new Error("Official ASIC request failed without a response");
}

async function readDataset(response) {
  if (!response.ok) throw new Error("ASIC dataset download HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error("ASIC dataset download returned an empty file");
  if (bytes.byteLength > MAX_DATASET_BYTES) {
    throw new Error("ASIC dataset exceeded the " + MAX_DATASET_BYTES + " byte safety cap");
  }
  return new TextDecoder("utf-8").decode(bytes);
}

async function fetchOfficialDataset() {
  const metadataUrls = [
    "https://www.data.gov.au/data/api/3/action/package_show?id=" + DATASET_ID,
    "https://data.gov.au/data/api/3/action/package_show?id=" + DATASET_ID,
  ];
  let resources = [];
  let datasetTitle = "ASIC Australian Financial Services Licensee Dataset";
  const metadataErrors = [];
  for (const metadataUrl of metadataUrls) {
    try {
      const response = await fetchOfficialWithRetry(metadataUrl, {
        headers: { Accept: "application/json", "User-Agent": "TradingAggregationASICIngest/1.0" },
      }, 20_000);
      if (!response.ok) throw new Error("metadata HTTP " + response.status);
      const metadata = await response.json();
      if (metadata?.success !== true || !Array.isArray(metadata?.result?.resources)) {
        throw new Error("CKAN metadata did not contain a valid resource list");
      }
      resources = metadata.result.resources;
      datasetTitle = String(metadata.result.title || datasetTitle).slice(0, 240);
      break;
    } catch (error) {
      metadataErrors.push(String(error?.message || error).slice(0, 180));
    }
  }
  const resource = resources.find(item =>
    /\.tsv(?:$|\?)/i.test(String(item.url || "")) || String(item.format || "").toUpperCase() === "TSV"
  ) || resources.find(item =>
    /\.csv(?:$|\?)/i.test(String(item.url || "")) || String(item.format || "").toUpperCase() === "CSV"
  );
  const candidateUrl = resource?.url || RESOURCE_FALLBACK;
  const candidates = getAsicOfficialDownloadCandidates(candidateUrl);
  const errors = [];
  for (const url of candidates) {
    try {
      assertOfficialDataGovUrl(url);
      const response = await fetchOfficialWithRetry(url, {
        headers: {
          Accept: "text/tab-separated-values,text/csv,application/octet-stream,*/*",
          "User-Agent": "TradingAggregationASICIngest/1.0",
        },
      }, 60_000);
      const finalUrl = response.url || url;
      assertOfficialDataGovUrl(finalUrl);
      const content = await readDataset(response);
      return {
        content,
        url: finalUrl,
        datasetTitle,
        resourceName: String(resource?.name || new URL(url).pathname.split("/").pop() || "").slice(0, 240),
        metadataFallbackUsed: !resource,
      };
    } catch (error) {
      errors.push(String(error?.message || error).slice(0, 240));
    }
  }
  throw new Error("ASIC official dataset download failed. Metadata: " +
    (metadataErrors.join(" | ") || "available") + "; downloads: " + errors.join(" | "));
}

export function buildAsicCandidateRows(candidates, source, timestamp = new Date().toISOString()) {
  return candidates.map(item => ({
    source_key: source.source_key,
    regulator_name: source.regulator_name,
    jurisdiction: source.jurisdiction,
    candidate_name: item.candidate_name,
    legal_entity_name: item.legal_entity_name,
    registration_number: item.registration_number,
    licence_date: item.licence_date,
    platform_name: item.platform_name,
    permitted_activities: item.permitted_activities,
    evidence_quote: item.evidence_quote,
    source_url: item.evidence_url,
    last_seen_at: timestamp,
    updated_at: timestamp,
  }));
}

function supabaseHeaders(key, extra = {}) {
  return {
    apikey: key,
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function supabaseRequest(baseUrl, key, path, init = {}) {
  const response = await fetchWithTimeout(new URL("/rest/v1/" + path, baseUrl), {
    ...init,
    headers: supabaseHeaders(key, init.headers || {}),
  }, 30_000);
  const raw = await response.text();
  if (!response.ok) {
    throw new Error("Supabase " + (init.method || "GET") + " " + path.split("?")[0] +
      " failed with HTTP " + response.status + ": " + raw.slice(0, 700));
  }
  return { response, raw };
}

async function writeAudit(baseUrl, key, event) {
  try {
    await supabaseRequest(baseUrl, key, "audit_events", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(event),
    });
  } catch (error) {
    console.warn("ASIC audit event write failed:", String(error?.message || error).slice(0, 240));
  }
}

function auditEvent(common, eventType, status, action, durationMs = null, metadata = {}) {
  return {
    ...common,
    event_type: eventType,
    status,
    action,
    duration_ms: durationMs,
    error_code: null,
    metadata,
  };
}

async function updateSource(baseUrl, key, patch) {
  await supabaseRequest(baseUrl, key,
    "platform_regulatory_sources?source_key=eq." + encodeURIComponent(SOURCE_KEY), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
    });
}

async function upsertBatches(baseUrl, key, rows) {
  const batches = [];
  for (let index = 0; index < rows.length; index += BATCH_SIZE) {
    batches.push(rows.slice(index, index + BATCH_SIZE));
  }
  let completed = 0;
  for (let offset = 0; offset < batches.length; offset += UPSERT_CONCURRENCY) {
    const group = batches.slice(offset, offset + UPSERT_CONCURRENCY);
    const results = await Promise.allSettled(group.map(batch =>
      supabaseRequest(baseUrl, key,
        "platform_regulatory_discovery_candidates?on_conflict=source_key,candidate_name,registration_number", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify(batch),
        }).then(() => batch.length)
    ));
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw new Error("ASIC candidate upsert failed: " +
      String(failed.reason?.message || failed.reason).slice(0, 500));
    completed += results.reduce((total, result) =>
      total + (result.status === "fulfilled" ? result.value : 0), 0);
  }
  return { batches: batches.length, attemptedRows: completed };
}

export async function runAsicRegistryIngestion(env = process.env) {
  const baseUrl = requiredEnv("SUPABASE_URL", env);
  const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY", env);
  const correlationId = randomUUID();
  const startedAt = Date.now();
  const common = {
    actor_type: "system",
    module: "platform_profile_research_crawler",
    action: "asic_github_actions",
    target_type: "regulator_source",
    target_id: SOURCE_KEY,
    correlation_id: correlationId,
    environment: "production",
    metadata: {},
  };
  const write = (type, status, action, metadata = {}) =>
    writeAudit(baseUrl, key, auditEvent(common, type, status, action, null, metadata));
  await write("task.platform_profile_research_crawler.started", "started", "asic_github_actions");
  try {
    await write("task.platform_profile_research_crawler.phase_started", "started", "phase_asic_metadata_download");
    const dataset = await fetchOfficialDataset();
    await write("task.platform_profile_research_crawler.phase_success", "success", "phase_asic_metadata_download", {
      resource_name: dataset.resourceName,
      metadata_fallback_used: dataset.metadataFallbackUsed,
    });

    await write("task.platform_profile_research_crawler.phase_started", "started", "phase_asic_parse_dataset");
    const parsed = await parseAsicAfsLicenseeTsvAsync(dataset.content, dataset.url);
    if (!parsed.length) throw new Error("ASIC dataset parsed successfully but yielded zero evidence-qualified corporate intermediary candidates");
    const rows = buildAsicCandidateRows(parsed, {
      source_key: SOURCE_KEY,
      regulator_name: "澳大利亚证券与投资委员会",
      jurisdiction: "澳大利亚",
    });
    await write("task.platform_profile_research_crawler.phase_success", "success", "phase_asic_parse_dataset", {
      records_parsed: parsed.recordsParsed,
      candidates_qualified: rows.length,
      dataset_bytes: new TextEncoder().encode(dataset.content).byteLength,
    });

    await write("task.platform_profile_research_crawler.phase_started", "started", "phase_asic_upsert_candidates", {
      candidates: rows.length,
    });
    const upsert = await upsertBatches(baseUrl, key, rows);
    await updateSource(baseUrl, key, {
      last_checked_at: new Date().toISOString(),
      last_scan_status: "success",
      last_scan_error: null,
    });
    await write("task.platform_profile_research_crawler.phase_success", "success", "phase_asic_upsert_candidates", upsert);
    const summary = {
      ok: true,
      source_key: SOURCE_KEY,
      dataset_title: dataset.datasetTitle,
      resource_name: dataset.resourceName,
      records_parsed: parsed.recordsParsed,
      candidates_qualified: rows.length,
      candidate_rows_upserted: upsert.attemptedRows,
      upsert_batches: upsert.batches,
      auto_published: 0,
      duration_ms: Date.now() - startedAt,
      correlation_id: correlationId,
    };
    await write("task.platform_profile_research_crawler.success", "success", "asic_github_actions", summary);
    return summary;
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    try {
      await updateSource(baseUrl, key, {
        last_checked_at: new Date().toISOString(),
        last_scan_status: "failed",
        last_scan_error: message,
      });
    } catch (updateError) {
      console.error("Could not persist ASIC source failure:", String(updateError?.message || updateError).slice(0, 240));
    }
    await write("task.platform_profile_research_crawler.failure", "failure", "asic_github_actions", {
      error_summary: message,
      duration_ms: Date.now() - startedAt,
    });
    throw error;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedPath && import.meta.url === invokedPath) {
  runAsicRegistryIngestion().then(result => {
    console.log(JSON.stringify(result));
  }).catch(error => {
    console.error("ASIC registry ingestion failed:", String(error?.message || error).slice(0, 1000));
    process.exitCode = 1;
  });
}
