import { fetchFeed } from "../../lib/ingestion/feed-parser.mjs";
import { screenNewsItem } from "../../lib/ingestion/screening.mjs";
import { fetchTextWithTimeout, runWithWorkerAudit } from "../../lib/audit/worker.mjs";

const MAX_SOURCES_PER_RUN = 10;
const MAX_ITEMS_PER_SOURCE = 5;
const ENGINE_VERSION = "0.1.0";

function requireConfig(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Collector requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY secrets");
  }
}

async function supabase(env, path, { method = "GET", body, prefer } = {}) {
  const url = new URL("/rest/v1/" + path, env.SUPABASE_URL);
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (prefer) headers.Prefer = prefer;
  const { response, raw } = await fetchTextWithTimeout(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }, 20_000, "Supabase news-collector REST request");
  if (!response.ok) {
    // Never include request headers or secrets in logs/errors.
    throw new Error("Supabase REST request failed (" + response.status + "): " + raw.slice(0, 300));
  }
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

function inFilter(values) {
  return "in.(" + values.map((value) => '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"').join(",") + ")";
}

function languageCode(item) {
  const text = (item.title || "") + " " + (item.summary || "");
  return /[\u3400-\u9fff]/.test(text) ? "zh" : text.trim() ? "en" : "und";
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function updateRun(env, runId, values) {
  await supabase(env, "ingestion_runs?id=eq." + encodeURIComponent(runId), {
    method: "PATCH", body: values, prefer: "return=minimal",
  });
}

async function recoverStaleRun(env, source, now) {
  const q = new URLSearchParams({
    select: "id,started_at",
    source_id: "eq." + source.id,
    status: "eq.running",
    order: "started_at.desc",
    limit: "1",
  });
  const rows = await supabase(env, "ingestion_runs?" + q.toString());
  const stale = rows?.[0];
  if (!stale) return;
  const started = Date.parse(stale.started_at);
  if (!Number.isFinite(started) || now.getTime() - started < 45 * 60000) return;
  await supabase(env, "ingestion_runs?id=eq." + encodeURIComponent(stale.id) + "&status=eq.running", {
    method: "PATCH",
    body: {
      status: "failed",
      finished_at: now.toISOString(),
      error_summary: "Stale run lock recovered after 45 minutes without completion.",
    },
    prefer: "return=minimal",
  });
}

async function collectSource(env, source, now) {
  let runId = null;
  const counts = { fetched: 0, inserted: 0, duplicates: 0, filtered: 0, reviewed: 0, autoApproved: 0, errors: 0 };
  try {
    await recoverStaleRun(env, source, now);
    const run = await supabase(env, "ingestion_runs", {
      method: "POST",
      body: {
        source_id: source.id,
        source_key_snapshot: source.source_key,
        status: "running",
        started_at: now.toISOString(),
      },
      prefer: "return=representation",
    });
    runId = run?.[0]?.id;
    if (!runId) throw new Error("Could not create ingestion run lock");

    const userAgent = String(env.NEWS_USER_AGENT || "").trim();
    if (!userAgent || !/[^\s@]+@[^\s@]+\.[^\s@]+/.test(userAgent)) {
      throw new Error("Set NEWS_USER_AGENT to a declared product name and monitored contact email before collecting SEC feeds");
    }
    const items = await fetchFeed(source.feed_url, {
      allowedHosts: source.allowed_hosts,
      sourceId: source.id,
      sourceName: source.name,
      timeoutMs: 10000,
      maxBytes: 1024 * 1024,
      fetchImpl: (url, options) => fetch(url, {
        ...options,
        headers: { ...options.headers, "User-Agent": userAgent },
      }),
    });
    // Cap each individual source to five valid feed entries per scheduled run.
    const selected = items.filter((item) => item.url && item.url.startsWith("https://")).slice(0, MAX_ITEMS_PER_SOURCE);
    counts.fetched = selected.length;
    const urls = selected.map((item) => item.url);
    const externalIds = selected.map((item) => item.guid).filter(Boolean);
    const existingUrls = new Set();
    const existingIds = new Set();

    if (urls.length) {
      const q = new URLSearchParams({
        select: "canonical_url",
        // URL dedupe is global across sources so syndicated copies are not re-ingested.
        canonical_url: inFilter(urls),
      });
      const rows = await supabase(env, "news_items?" + q.toString());
      for (const row of rows || []) existingUrls.add(row.canonical_url);
    }
    if (externalIds.length) {
      const q = new URLSearchParams({
        select: "external_id",
        source_id: "eq." + source.id,
        external_id: inFilter(externalIds),
      });
      const rows = await supabase(env, "news_items?" + q.toString());
      for (const row of rows || []) if (row.external_id) existingIds.add(row.external_id);
    }

    for (const item of selected) {
      if (existingUrls.has(item.url) || (item.guid && existingIds.has(item.guid))) {
        counts.duplicates++;
        continue;
      }
      const published = item.publishedAt && Number.isFinite(Date.parse(item.publishedAt))
        ? new Date(item.publishedAt).toISOString() : null;
      const inserted = await supabase(env, "news_items", {
        method: "POST",
        body: {
          source_id: source.id,
          source_name_snapshot: source.name,
          source_website_url_snapshot: source.website_url,
          external_id: item.guid,
          canonical_url: item.url,
          title: item.title,
          summary: item.summary || "",
          language_code: languageCode(item),
          published_at: published,
          fetched_at: now.toISOString(),
          status: "pending",
        },
        prefer: "return=representation",
      });
      const newsId = inserted?.[0]?.id;
      if (!newsId) {
        counts.errors++;
        continue;
      }
      counts.inserted++;
      existingUrls.add(item.url);
      if (item.guid) existingIds.add(item.guid);

      const assessment = screenNewsItem(item, source, {
        autoPublish: env.NEWS_AUTO_PUBLISH_ENABLED === "true",
      });
      const event = {
        news_item_id: newsId,
        engine_version: ENGINE_VERSION,
        rule_version: assessment.ruleVersion,
        source_score: assessment.sourceScore,
        quality_score: assessment.qualityScore,
        relevance_score: assessment.relevanceScore,
        risk_score: assessment.riskScore,
        risk_level: assessment.riskLevel,
        decision: assessment.decision,
        corroboration_count: 0,
        matched_signals: assessment.matchedSignals,
        reasons: assessment.reasons,
        content_sha256: await sha256([item.title, item.summary, item.url].join("\n")),
      };

      try {
        await supabase(env, "news_screening_events", {
          method: "POST", body: event, prefer: "return=minimal",
        });
        const nextStatus = assessment.decision === "auto_approved" ? "approved"
          : assessment.decision === "filtered" ? "filtered" : "pending";
        await supabase(env, "news_items?id=eq." + encodeURIComponent(newsId), {
          method: "PATCH", body: { status: nextStatus }, prefer: "return=minimal",
        });
        if (nextStatus === "approved") counts.autoApproved++;
        else if (nextStatus === "filtered") counts.filtered++;
        else counts.reviewed++;
      } catch {
        // If the screening record cannot be persisted, the item remains pending.
        counts.errors++;
      }
    }

    const finishedAt = new Date().toISOString();
    await supabase(env, "information_sources?id=eq." + encodeURIComponent(source.id), {
      method: "PATCH",
      body: counts.errors
        ? { last_checked_at: finishedAt }
        : { last_checked_at: finishedAt, last_success_at: finishedAt },
      prefer: "return=minimal",
    });
    await updateRun(env, runId, {
      status: counts.errors ? "partial" : "succeeded",
      finished_at: finishedAt,
      fetched_count: counts.fetched,
      inserted_count: counts.inserted,
      duplicate_count: counts.duplicates,
      skipped_count: counts.filtered,
      error_summary: counts.errors ? "Some items could not be inserted or screened; they were not auto-published." : "",
      details: counts,
    });
    return counts;
  } catch (error) {
    const finishedAt = new Date().toISOString();
    if (runId) {
      try {
        await updateRun(env, runId, {
          status: "failed",
          finished_at: finishedAt,
          fetched_count: counts.fetched,
          inserted_count: counts.inserted,
          duplicate_count: counts.duplicates,
          skipped_count: counts.filtered,
          error_summary: String(error?.message || "Unknown collector error").slice(0, 500),
          details: counts,
        });
      } catch { /* keep original source failure */ }
    }
    throw error;
  }
}

export async function validatePendingSources(env, now = new Date()) {
  if (env.NEWS_SOURCE_VALIDATION_ENABLED !== "true") {
    return { skipped: true, reason: "source validation is disabled", checked: 0, activated: 0 };
  }
  requireConfig(env);
  const userAgent = String(env.NEWS_USER_AGENT || "").trim();
  if (!userAgent || !userAgent.includes("@") || !userAgent.includes(".")) {
    return { skipped: true, reason: "declared NEWS_USER_AGENT is not configured", checked: 0, activated: 0 };
  }
  const query = new URLSearchParams({
    select: "id,source_key,name,source_type,website_url,feed_url,allowed_hosts,verification_evidence_url,validation_success_count,last_validation_at",
    status: "eq.pending_review",
    verification_status: "eq.unverified",
    collection_method: "in.(rss,atom)",
    order: "source_key.asc",
    limit: "10",
  });
  const sources = await supabase(env, "information_sources?" + query.toString());
  const results = [];
  let activated = 0;
  for (const source of sources || []) {
    const lastValidation = source.last_validation_at ? Date.parse(source.last_validation_at) : 0;
    if (lastValidation && now.getTime() - lastValidation < 25 * 60000) {
      results.push({ source: source.source_key, skipped: "validation interval not reached" });
      continue;
    }
    try {
      if (!source.verification_evidence_url) throw new Error("official verification evidence URL is missing");
      const website = new URL(source.website_url);
      const feed = new URL(source.feed_url);
      const evidence = new URL(source.verification_evidence_url);
      if (website.protocol !== "https:" || feed.protocol !== "https:" || evidence.protocol !== "https:") {
        throw new Error("website, feed, and evidence URLs must use HTTPS");
      }
      if (website.hostname !== feed.hostname || website.hostname !== evidence.hostname) {
        throw new Error("website, feed, and evidence must share the official host");
      }
      if (!Array.isArray(source.allowed_hosts) || !source.allowed_hosts.includes(feed.hostname)) {
        throw new Error("feed host is not in the explicit allowlist");
      }
      if (!["government", "regulator", "exchange"].includes(source.source_type)) {
        throw new Error("only official government, regulator, or exchange sources can be promoted");
      }
      const items = await fetchFeed(source.feed_url, {
        allowedHosts: source.allowed_hosts,
        sourceId: source.id,
        sourceName: source.name,
        timeoutMs: 10000,
        maxBytes: 1024 * 1024,
        fetchImpl: (url, options) => fetch(url, {
          ...options,
          headers: { ...options.headers, "User-Agent": userAgent },
        }),
      });
      if (!items.length) throw new Error("feed returned no parseable HTTPS article entries");
      const successCount = Number(source.validation_success_count || 0) + 1;
      const promote = successCount >= 2;
      await supabase(env, "information_sources?id=eq." + encodeURIComponent(source.id), {
        method: "PATCH",
        body: {
          validation_success_count: successCount,
          last_validation_at: now.toISOString(),
          last_validation_error: null,
          ...(promote ? {
            verification_status: "verified",
            status: "active",
            last_checked_at: now.toISOString(),
          } : {}),
        },
        prefer: "return=minimal",
      });
      if (promote) activated++;
      results.push({
        source: source.source_key,
        parseableItems: items.length,
        consecutiveSuccesses: successCount,
        activated: promote,
      });
    } catch (error) {
      await supabase(env, "information_sources?id=eq." + encodeURIComponent(source.id), {
        method: "PATCH",
        body: {
          validation_success_count: 0,
          last_validation_at: now.toISOString(),
          last_validation_error: String(error?.message || "validation failed").slice(0, 500),
        },
        prefer: "return=minimal",
      });
      results.push({ source: source.source_key, error: String(error?.message || "validation failed").slice(0, 240) });
    }
  }
  return { skipped: false, checked: results.length, activated, results };
}

export async function runScheduledCollection(env, now = new Date()) {
  requireConfig(env);
  let sourceValidation;
  try {
    sourceValidation = await validatePendingSources(env, now);
  } catch (error) {
    // Source-validation schema may not be migrated yet. Keep the established
    // SEC/verified-source ingestion path running and report validation as deferred.
    sourceValidation = {
      skipped: true,
      reason: "source validation deferred; apply the official-source validation migration",
      error: String(error?.message || "validation unavailable").slice(0, 240),
    };
  }
  if (env.NEWS_INGESTION_ENABLED !== "true") {
    return { skipped: true, reason: "NEWS_INGESTION_ENABLED is not true", sourceValidation };
  }
  const sources = await supabase(
    env,
    "information_sources?select=id,source_key,name,source_type,website_url,feed_url,allowed_hosts,verification_status,source_trust_score,poll_interval_minutes,last_checked_at&status=eq.active&verification_status=eq.verified&collection_method=in.(rss,atom)&order=source_key.asc&limit=" + MAX_SOURCES_PER_RUN,
  );
  const results = [];
  for (const source of sources || []) {
    const interval = Math.max(15, Number(source.poll_interval_minutes || 30));
    const lastChecked = source.last_checked_at ? Date.parse(source.last_checked_at) : 0;
    if (lastChecked && now.getTime() - lastChecked < interval * 60000) {
      results.push({ source: source.source_key, skipped: "poll interval not reached" });
      continue;
    }
    try {
      results.push({ source: source.source_key, ...(await collectSource(env, source, now)) });
    } catch (error) {
      const message = String(error?.message || "failed");
      if (message.includes("(409)")) results.push({ source: source.source_key, skipped: "another scheduled run is active" });
      else results.push({ source: source.source_key, error: message.slice(0, 300) });
    }
  }
  return { skipped: false, sources: results.length, results, sourceValidation };
}

export default {
  async scheduled(controller, env, ctx) {
    const startedAt = Date.now();
    const scheduledTime = Number.isFinite(controller?.scheduledTime)
      ? new Date(controller.scheduledTime).toISOString()
      : null;
    console.log("[news-collector] cron invocation started", JSON.stringify({
      cron: controller?.cron || null,
      scheduledTime,
      startedAt: new Date(startedAt).toISOString(),
    }));

    const execution = runWithWorkerAudit(env, { module: "news_collector", workerName: "trading-aggregation-news-collector", action: "scheduled" }, () => runScheduledCollection(env)).then((result) => {
      console.log("[news-collector] scheduled run completed", JSON.stringify({
        elapsedMs: Date.now() - startedAt,
        ...result,
      }));
    }).catch((error) => {
      console.error("[news-collector] scheduled run failed", JSON.stringify({
        elapsedMs: Date.now() - startedAt,
        message: String(error?.message || error),
      }));
    });
    ctx.waitUntil(execution);
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      const health = {
        service: "trading-aggregation-news-collector",
        enabled: env.NEWS_INGESTION_ENABLED === "true",
        autoPublishEnabled: env.NEWS_AUTO_PUBLISH_ENABLED === "true",
        database: "not_checked",
        source: null,
        latestRun: null,
        checks: {
          supabaseCredentialsPresent: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
          userAgentFormatValid: /[^\s@]+@[^\s@]+\.[^\s@]+/.test(String(env.NEWS_USER_AGENT || "").trim()),
        },
      };

      if (health.checks.supabaseCredentialsPresent) {
        try {
          const sources = await supabase(env,
            "information_sources?select=source_key,source_type,feed_url,allowed_hosts,verification_status,status,source_trust_score,last_checked_at,last_success_at&source_key=eq.SEC_PRESS_RELEASES&limit=1");
          const source = sources?.[0] || null;
          health.database = "ok";
          if (source) {
            let feedHostAllowed = false;
            try {
              const parsedFeed = new URL(source.feed_url);
              feedHostAllowed = parsedFeed.protocol === "https:" &&
                Array.isArray(source.allowed_hosts) &&
                source.allowed_hosts.includes(parsedFeed.hostname);
            } catch { /* malformed source URL */ }
            health.source = {
              sourceKey: source.source_key,
              sourceType: source.source_type,
              active: source.status === "active",
              verified: source.verification_status === "verified",
              feedHostAllowed,
              trustScore: source.source_trust_score,
              lastCheckedAt: source.last_checked_at,
              lastSuccessAt: source.last_success_at,
            };
            health.checks.sourceReady = health.source.active && health.source.verified && feedHostAllowed;
          } else {
            health.checks.sourceReady = false;
          }

          const runs = await supabase(env,
            "ingestion_runs?select=status,started_at,finished_at,fetched_count,inserted_count,duplicate_count,skipped_count,error_summary&source_key_snapshot=eq.SEC_PRESS_RELEASES&order=started_at.desc&limit=1");
          const latest = runs?.[0];
          if (latest) {
            health.latestRun = {
              status: latest.status,
              startedAt: latest.started_at,
              finishedAt: latest.finished_at,
              fetchedCount: latest.fetched_count,
              insertedCount: latest.inserted_count,
              duplicateCount: latest.duplicate_count,
              skippedCount: latest.skipped_count,
              hasError: Boolean(latest.error_summary),
            };
          }
        } catch (error) {
          // Expose only a coarse HTTP class; never return response bodies, URLs, headers, or secrets.
          const message = String(error?.message || "");
          const statusMatch = message.match(/Supabase REST request failed \((\d{3})\)/);
          health.database = "unavailable";
          health.databaseErrorCode = statusMatch
            ? "supabase_http_" + statusMatch[1]
            : message.includes("fetch") || message.includes("network")
              ? "network_error"
              : "request_error";
        }
      } else {
        health.database = "credentials_missing";
      }

      const latestFinishedAt = Date.parse(health.latestRun?.finishedAt || "");
      const latestRunAgeMs = Number.isFinite(latestFinishedAt) ? Date.now() - latestFinishedAt : Infinity;
      health.checks.latestRunPresent = Boolean(health.latestRun);
      health.checks.latestRunFresh = latestRunAgeMs >= 0 && latestRunAgeMs <= 75 * 60 * 1000;
      health.checks.latestRunSucceeded = health.latestRun?.status === "succeeded";

      const ok = health.enabled && health.checks.supabaseCredentialsPresent &&
        health.database === "ok" && health.checks.sourceReady === true &&
        health.checks.userAgentFormatValid &&
        health.checks.latestRunPresent && health.checks.latestRunFresh &&
        health.checks.latestRunSucceeded;
      return Response.json({ ...health, status: ok ? "ready" : "degraded" }, { status: ok ? 200 : 503 });
    }
    if (request.method === "GET" && url.pathname === "/sources") {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return Response.json({ service: "trading-aggregation-news-collector", status: "unavailable", reason: "database_credentials_missing" }, { status: 503 });
      }
      try {
        const rows = await supabase(env,
          "information_sources?select=source_key,name,source_type,country_code,status,verification_status,validation_success_count,last_validation_at,last_validation_error,last_success_at&source_type=in.(government,regulator,exchange)&order=source_key.asc&limit=100");
        const sources = (rows || []).map((source) => ({
          sourceKey: source.source_key,
          name: source.name,
          sourceType: source.source_type,
          countryCode: source.country_code,
          active: source.status === "active",
          verified: source.verification_status === "verified",
          validationSuccessCount: Number(source.validation_success_count || 0),
          lastValidationAt: source.last_validation_at,
          lastSuccessAt: source.last_success_at,
          hasValidationError: Boolean(source.last_validation_error),
        }));
        return Response.json({
          service: "trading-aggregation-news-collector",
          status: "ok",
          validationEnabled: env.NEWS_SOURCE_VALIDATION_ENABLED === "true",
          sourceCount: sources.length,
          activeVerifiedCount: sources.filter((source) => source.active && source.verified).length,
          pendingValidationCount: sources.filter((source) => !source.verified).length,
          sources,
        });
      } catch (error) {
        const message = String(error?.message || "");
        const statusMatch = message.match(/Supabase REST request failed \((\d{3})\)/);
        return Response.json({
          service: "trading-aggregation-news-collector",
          status: "unavailable",
          databaseErrorCode: statusMatch ? "supabase_http_" + statusMatch[1] : "request_error",
        }, { status: 503 });
      }
    }
    return new Response("Not found", { status: 404 });
  },
};
