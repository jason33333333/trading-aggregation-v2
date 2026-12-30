import { fetchTextWithTimeout, runWithWorkerAudit } from "../../lib/audit/worker.mjs";

const MAX_PLATFORMS_PER_RUN = 40;
const MAX_HTML_BYTES = 1_000_000;
const MAX_LINKS_PER_PLATFORM = 30;
const MAX_EVIDENCE_CONTENT_BYTES = 512_000;
const STORE_HOSTS = new Set(["play.google.com", "apps.apple.com", "itunes.apple.com"]);

function requireConfig(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing Supabase configuration");
}
async function db(env, path, { method = "GET", body, prefer } = {}) {
  const url = new URL("/rest/v1/" + path, env.SUPABASE_URL);
  const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const { response: res, raw } = await fetchTextWithTimeout(url, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  }, 20_000, "Supabase platform-download REST request");
  if (!res.ok) throw new Error("Supabase request failed: " + res.status + " " + raw.slice(0, 250));
  return raw ? JSON.parse(raw) : null;
}
function cleanText(value) {
  return value.replace(/<[^>]*>/g, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}
function rootHost(host) {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  return parts.length > 2 ? parts.slice(-2).join(".") : parts.join(".");
}
export function allowedHost(host, officialHost) {
  const h = host.toLowerCase().replace(/^www\./, "");
  const o = officialHost.toLowerCase().replace(/^www\./, "");
  return h === o || h.endsWith("." + o) || STORE_HOSTS.has(h);
}
export function classify(label, url) {
  const value = (label + " " + url).toLowerCase();
  if (/apps\.apple\.com|itunes\.apple\.com/.test(value) || /iphone|ipad|ios|app store/.test(value)) return "ios";
  if (/play\.google\.com/.test(value) || /android|google play|apk/.test(value)) return "android";
  if (/macos|mac os|\.dmg(?:$|[?#])|\.pkg(?:$|[?#])|mac download/.test(value)) return "macos";
  if (/windows|\.exe(?:$|[?#])|\.msi(?:$|[?#])|pc client/.test(value)) return "windows";
  if (/web trader|web trading|browser platform|web platform/.test(value)) return "web";
  return null;
}
export function extractLinks(html, pageUrl, officialHost) {
  const found = [];
  const anchor = /<a\b([^>]*?)href\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match;
  while ((match = anchor.exec(html)) && found.length < MAX_LINKS_PER_PLATFORM) {
    const href = match[3].trim();
    if (!href || /^(javascript:|mailto:|tel:|#)/i.test(href)) continue;
    let target;
    try { target = new URL(href, pageUrl); } catch { continue; }
    if (target.protocol !== "https:" || !allowedHost(target.hostname, officialHost)) continue;
    target.hash = "";
    const label = cleanText(match[5]) || cleanText(match[1] + " " + match[4]);
    const device = classify(label, target.href);
    if (!device) continue;
    found.push({ url: target.href, label, device, store: STORE_HOSTS.has(target.hostname.toLowerCase()) });
  }
  return found;
}
async function fetchOfficialPage(site) {
  const start = new URL(site);
  if (start.protocol !== "https:" || start.username || start.password) throw new Error("Official website must be HTTPS");
  const response = await fetch(start.href, { redirect: "follow", headers: { "User-Agent": "TradingAggregationDownloadLinkBot/1.0 (+official-link-discovery)", Accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("Official page returned HTTP " + response.status);
  const finalUrl = new URL(response.url || start.href);
  if (finalUrl.protocol !== "https:" || !allowedHost(finalUrl.hostname, start.hostname)) throw new Error("Redirect left official website domain");
  const type = response.headers.get("content-type") || "";
  if (!/text\/html|application\/xhtml\+xml/i.test(type)) throw new Error("Official website did not return HTML");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty website response");
  const chunks = []; let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_HTML_BYTES) { await reader.cancel(); throw new Error("Official page exceeded size limit"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { html: new TextDecoder().decode(bytes), finalUrl: finalUrl.href, officialHost: start.hostname };
}
async function scanPlatform(env, platform) {
  const page = await fetchOfficialPage(platform.website_url);
  const links = extractLinks(page.html, page.finalUrl, page.officialHost);
  let inserted = 0;
  for (const link of links) {
    const isStore = link.store;
    const row = {
      platform_id: platform.id,
      device_type: link.device,
      distribution: isStore ? (link.device === "ios" ? "apple_app_store" : "google_play") : "official_site",
      label_zh: link.label || ({android:"安卓官方入口",ios:"苹果官方入口",windows:"Windows 官方入口",macos:"macOS 官方入口",web:"网页版入口"}[link.device]),
      label_en: link.label,
      download_url: link.url,
      official_source_url: page.finalUrl,
      verification_status: "verified",
      verified_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      region_notes: "从已核验平台的 HTTPS 官方网站直接发现；链接限官方域名或官方应用商店",
    };
    const lookup = new URLSearchParams({ select: "id", platform_id: "eq." + platform.id, download_url: "eq." + link.url, limit: "1" });
    const existing = await db(env, "platform_downloads?" + lookup.toString());
    if (existing?.length) {
      await db(env, "platform_downloads?id=eq." + existing[0].id, { method: "PATCH", body: { ...row, updated_at: new Date().toISOString() }, prefer: "return=minimal" });
    } else {
      await db(env, "platform_downloads", { method: "POST", body: row, prefer: "return=minimal" });
    }
    inserted++;
  }
  return { platform: platform.name, found: links.length, saved: inserted };
}
export function isEligibleDownloadPlatform(platform) {
  return platform?.published === true &&
    typeof platform.website_url === "string" &&
    platform.website_url.trim().length > 0 &&
    isPublicHttpsUrl(platform.website_url);
}

export function isEligibleEvidenceMonitoringItem(item) {
  return item?.platform?.published === true &&
    ["verified", "corroborated"].includes(item?.verification_status);
}

export function isPublicHttpsUrl(value) {
  try {
    const u = new URL(value);
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (u.protocol !== "https:" || u.username || u.password) return false;
    if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return false;
    // Reject IPv6 literals until the Worker has a vetted IPv6 range parser.
    // This blocks loopback, link-local, ULA, IPv4-mapped and unusual encodings.
    if (h.includes(":")) return false;
    if (/^\d+(?:\.\d+){3}$/.test(h)) {
      const octets = h.split(".").map(Number);
      if (octets.some(n => n < 0 || n > 255)) return false;
      const [a,b,c] = octets;
      if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2) || (b === 88 && c === 99) || (b === 168))) return false;
      if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
      if (a === 203 && b === 0 && c === 113) return false;
      if (a === 255) return false;
    }
    return true;
  } catch { return false; }
}

async function fetchSafeEvidenceResponse(sourceUrl, method, extraHeaders = {}) {
  let current = sourceUrl;
  for (let hop = 0; hop <= 5; hop++) {
    if (!isPublicHttpsUrl(current)) return { skipped: true, reason: "unsafe_redirect_target" };
    const response = await fetch(current, {
      method,
      redirect: "manual",
      headers: {
        "User-Agent": "TradingAggregationEvidenceMonitor/1.0 (+source-health-check)",
        "Accept": "text/html,application/pdf,application/xml,*/*",
        ...extraHeaders
      },
      signal: AbortSignal.timeout(12000)
    });
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === 5) return { skipped: true, reason: "redirect_limit_or_missing_location" };
      try { current = new URL(location, current).href; }
      catch { return { skipped: true, reason: "invalid_redirect_location" }; }
      continue;
    }
    return { response, finalUrl: current };
  }
  return { skipped: true, reason: "redirect_limit" };
}

export function normalizeEvidenceText(html) {
  return html.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ").trim();
}
export function summarizeTextChange(previousText, currentText, maxChars = 900) {
  const before = String(previousText || ""), after = String(currentText || "");
  let prefix = 0, suffix = 0;
  const sharedLimit = Math.min(before.length, after.length);
  while (prefix < sharedLimit && before[prefix] === after[prefix]) prefix++;
  while (suffix < before.length-prefix && suffix < after.length-prefix &&
    before[before.length-1-suffix] === after[after.length-1-suffix]) suffix++;
  const oldEnd=before.length-suffix, newEnd=after.length-suffix;
  const oldStart=Math.max(prefix,Math.min(oldEnd,prefix));
  const newStart=Math.max(prefix,Math.min(newEnd,prefix));
  return {
    previousExcerpt:before.slice(oldStart,Math.min(oldEnd,oldStart+maxChars)),
    currentExcerpt:after.slice(newStart,Math.min(newEnd,newStart+maxChars)),
    truncated:(oldEnd-oldStart)>maxChars||(newEnd-newStart)>maxChars||before.length>12000||after.length>12000
  };
}

async function fetchEvidenceContent(sourceUrl) {
  let current=sourceUrl, response;
  for(let hop=0;hop<=5;hop++){
    if(!isPublicHttpsUrl(current))return {skipped:true,reason:"unsafe_redirect_target"};
    response=await fetch(current,{method:"GET",redirect:"manual",headers:{
      "User-Agent":"TradingAggregationEvidenceMonitor/1.0 (+source-content-check)",
      "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9"
    },signal:AbortSignal.timeout(12000)});
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get("location");
      if(!location||hop===5)return {skipped:true,reason:"redirect_limit_or_missing_location"};
      current=new URL(location,current).href;continue;
    }
    break;
  }
  if(!response)return {skipped:true,reason:"no_response"};
  if([401,403,429].includes(response.status))return {skipped:true,restricted:true,status:response.status,reason:"source_restricted_or_rate_limited"};
  if(!response.ok)return {skipped:true,status:response.status,reason:"content_fetch_http_"+response.status};
  const contentType=(response.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
  if(!["text/html","application/xhtml+xml","application/xml","text/xml"].includes(contentType))
    return {skipped:true,reason:"unsupported_content_type",contentType};
  const reader=response.body?.getReader();
  if(!reader)return {skipped:true,reason:"empty_content_body",contentType};
  const chunks=[];let total=0;
  while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>MAX_EVIDENCE_CONTENT_BYTES){await reader.cancel();return {skipped:true,reason:"content_size_limit_exceeded",bytes:total,contentType};}
    chunks.push(value);
  }
  const bytes=new Uint8Array(total);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  const normalized=normalizeEvidenceText(new TextDecoder().decode(bytes));
  if(!normalized)return {skipped:true,reason:"empty_normalized_content",bytes:total,contentType};
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(normalized));
  const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  return {sha256,bytes:total,contentType,finalUrl:current,normalizedText:normalized.slice(0,12000)};
}

async function monitorEvidence(env) {
  // Only monitor evidence already reviewed and attached to a verified, published dossier.
  const evidence = await db(env,
    "platform_evidence?select=id,platform_id,source_url,verification_status,platform:platforms!inner(published,verification_status)&verification_status=in.(verified,corroborated)&platform.published=eq.true&limit=120");
  const results = [];
  for (const item of (evidence || []).filter(isEligibleEvidenceMonitoringItem)) {
    if (!isPublicHttpsUrl(item.source_url)) {
      results.push({ ok:false, evidenceId:item.id, reason:"unsafe_or_non_https_url" });
      continue;
    }
    const lookup = new URLSearchParams({select:"id,last_http_status,last_final_url,last_etag,last_modified,last_checked_at,consecutive_failures,last_content_sha256,last_content_checked_at,last_content_type,last_content_bytes,last_content_error,last_content_text",evidence_id:"eq."+item.id,limit:"1"});
    const previousRows = await db(env,"platform_evidence_monitoring?"+lookup.toString());
    const previous = previousRows?.[0] || null;
    let status = null, finalUrl = item.source_url, etag = null, lastModified = null, errorText = null;
    let contentSnapshot = null;
    try {
      let checked = await fetchSafeEvidenceResponse(item.source_url, "HEAD");
      if (checked.skipped) throw new Error(checked.reason);
      let response = checked.response;
      finalUrl = checked.finalUrl;
      status = response.status;
      etag = response.headers.get("etag");
      lastModified = response.headers.get("last-modified");
      if (status === 405 || status === 501) {
        checked = await fetchSafeEvidenceResponse(item.source_url, "GET", { "Range": "bytes=0-0" });
        if (checked.skipped) throw new Error(checked.reason);
        response = checked.response;
        status = response.status;
        finalUrl = checked.finalUrl;
        etag = response.headers.get("etag") || etag;
        lastModified = response.headers.get("last-modified") || lastModified;
        try { await response.body?.cancel(); } catch {}
      }
    } catch(error) { errorText=String(error?.message || error).slice(0,180); }
    const checkedAt=new Date().toISOString();
    const restricted=[401,403,429].includes(status);
    const failed=!restricted&&(!!errorText || status===null || status<200 || status>=400);
    if(!failed&&!restricted){try{contentSnapshot=await fetchEvidenceContent(finalUrl);}catch(contentError){contentSnapshot={skipped:true,reason:String(contentError?.message||contentError).slice(0,160)};}}
    const finalHostChanged=(()=>{try{return new URL(finalUrl).hostname.toLowerCase()!==new URL(item.source_url).hostname.toLowerCase()}catch{return true}})();
    const createEvent=async(type,oldValue,newValue,extra={})=>{
      const eventKey=(type+"|"+String(oldValue||"").slice(0,120)+"|"+String(newValue||"").slice(0,120)).slice(0,500);
      await db(env,"platform_evidence_change_events",{method:"POST",body:{
        evidence_id:item.id,platform_id:item.platform_id,event_key:eventKey,event_type:type,
        previous_value:oldValue?String(oldValue).slice(0,500):null,current_value:newValue?String(newValue).slice(0,500):null,...extra
      },prefer:"resolution=ignore-duplicates,return=minimal"});
    };
    if(failed && (!previous || (previous.consecutive_failures||0)===0)) {
      await createEvent("http_error",previous?.last_http_status??"previously healthy",errorText||("HTTP "+status));
    }
    if(!failed && finalHostChanged) await createEvent("redirect_domain_changed",previous?.last_final_url||item.source_url,finalUrl);
    if(!failed && previous && ((previous.last_etag && etag && previous.last_etag!==etag)||(previous.last_modified && lastModified && previous.last_modified!==lastModified))) {
      await createEvent("source_metadata_changed",
        [previous.last_etag,previous.last_modified].filter(Boolean).join(" | "),
        [etag,lastModified].filter(Boolean).join(" | "));
    }
    const contentChanged=!!contentSnapshot?.sha256&&!!previous?.last_content_sha256&&contentSnapshot.sha256!==previous.last_content_sha256;
    if(contentChanged) {
      const diff=summarizeTextChange(previous?.last_content_text,contentSnapshot.normalizedText);
      await createEvent("source_content_changed",previous.last_content_sha256,contentSnapshot.sha256,{
        previous_excerpt:diff.previousExcerpt||"（无法提取旧版差异片段）",
        current_excerpt:diff.currentExcerpt||"（无法提取新版差异片段）",
        excerpt_truncated:diff.truncated
      });
    }
    const record={
      evidence_id:item.id,platform_id:item.platform_id,source_url:item.source_url,
      last_http_status:status,last_final_url:finalUrl,last_etag:etag,last_modified:lastModified,
      last_checked_at:checkedAt,consecutive_failures:failed?(previous?.consecutive_failures||0)+1:0,
      last_error:restricted?"source_restricted_or_rate_limited":errorText,
      last_content_sha256:contentSnapshot?.sha256||previous?.last_content_sha256||null,
      last_content_checked_at:contentSnapshot?.sha256?checkedAt:previous?.last_content_checked_at||null,
      last_content_type:contentSnapshot?.contentType||previous?.last_content_type||null,
      last_content_bytes:contentSnapshot?.bytes??previous?.last_content_bytes??null,
      last_content_error:contentSnapshot?.reason||null,
      last_content_text:contentSnapshot?.normalizedText??previous?.last_content_text??null,updated_at:checkedAt
    };
    await db(env,"platform_evidence_monitoring?on_conflict=evidence_id",{method:"POST",body:record,prefer:"resolution=merge-duplicates,return=minimal"});
    results.push({ok:!failed,evidenceId:item.id,status,error:errorText,redirectChanged:finalHostChanged,restricted,contentChanged,contentSkipped:contentSnapshot?.reason||null});
  }
  return {checked:results.length,failed:results.filter(x=>!x.ok).length,alerts:results.filter(x=>x.redirectChanged||x.contentChanged||!x.ok).length,results};
}

async function run(env, triggerSource = "manual") {
  requireConfig(env);
  const startedAt = Date.now();
  const startedIso = new Date(startedAt).toISOString();
  let runId = null;
  try {
    const created = await db(env, "platform_evidence_monitor_runs", {
      method: "POST",
      body: { trigger_source: triggerSource, status: "running", started_at: startedIso },
      prefer: "return=representation"
    });
    runId = created?.[0]?.id || null;
  } catch (error) {
    // Older deployments may not have applied the run-history migration yet.
    console.warn("monitor run history unavailable:", String(error?.message || error).slice(0, 180));
  }
  try {
    const platforms = await db(env, "platforms?select=id,name,website_url,verification_status&published=eq.true&website_url=not.is.null&order=name.asc&limit=" + MAX_PLATFORMS_PER_RUN);
    const eligiblePlatforms = (platforms || []).filter(isEligibleDownloadPlatform);
    const results = [];
    for (const platform of eligiblePlatforms) {
      try { results.push({ ok: true, ...await scanPlatform(env, platform) }); }
      catch (error) { results.push({ ok: false, platform: platform.name, error: String(error.message || error).slice(0, 200) }); }
    }
    let evidenceMonitoring = { deferred: true, reason: "not_run" };
    try { evidenceMonitoring = await monitorEvidence(env); }
    catch (error) { evidenceMonitoring = { deferred: true, reason: String(error?.message || error).slice(0, 180) }; }
    const evidenceRows = evidenceMonitoring.results || [];
    const platformFailures = results.filter(row => !row.ok).length;
    const evidenceFailures = evidenceRows.filter(row => !row.ok).length;
    const alerts = evidenceMonitoring.alerts || 0;
    const hasFailures = platformFailures > 0 || evidenceFailures > 0 || !!evidenceMonitoring.deferred;
    const failureCodes = [];
    if (platformFailures > 0) failureCodes.push("platform_scan_failures");
    if (evidenceMonitoring.deferred && evidenceMonitoring.reason !== "not_run") failureCodes.push("evidence_monitoring_deferred");
    if (evidenceFailures > 0) failureCodes.push("evidence_monitoring_failures");
    if (results.length === 0) failureCodes.push("no_eligible_platforms");
    if (!runId) failureCodes.push("run_history_unavailable");
    const summary = {
      checked: results.length,
      discovered: results.reduce((sum, row) => sum + (row.found || 0), 0),
      results,
      evidenceMonitoring,
      auditSummary: {
        platforms_scanned: results.length,
        platform_failures: platformFailures,
        evidence_scanned: evidenceRows.length,
        evidence_failures: evidenceFailures,
        evidence_deferred: Boolean(evidenceMonitoring.deferred && evidenceMonitoring.reason !== "not_run"),
        run_history_available: Boolean(runId),
        failure_codes: failureCodes
      }
    };
    if (runId) {
      await db(env, "platform_evidence_monitor_runs?id=eq." + runId, {
        method: "PATCH",
        body: {
          status: hasFailures ? "partial" : "succeeded",
          finished_at: new Date().toISOString(),
          duration_ms: Date.now() - startedAt,
          platforms_scanned: results.length,
          platforms_succeeded: results.length - platformFailures,
          platforms_failed: platformFailures,
          evidence_scanned: evidenceRows.length,
          evidence_succeeded: evidenceRows.length - evidenceFailures,
          evidence_failed: evidenceFailures,
          alerts_created: alerts,
          error_summary: [evidenceMonitoring.reason, ...results.filter(row => !row.ok).map(row => row.error), ...evidenceRows.filter(row => !row.ok).map(row => row.error || row.reason)].filter(Boolean).join(" | ").slice(0, 1500)
        },
        prefer: "return=minimal"
      });
    }
    return { ...summary, status: hasFailures ? "partial" : "success", runId, durationMs: Date.now() - startedAt };
  } catch (error) {
    if (runId) {
      try {
        await db(env, "platform_evidence_monitor_runs?id=eq." + runId, {
          method: "PATCH",
          body: { status: "failed", finished_at: new Date().toISOString(), duration_ms: Date.now() - startedAt, error_summary: String(error?.message || error).slice(0, 1500) },
          prefer: "return=minimal"
        });
      } catch (logError) { console.error("failed to finalize monitor run log", logError); }
    }
    throw error;
  }
}
export default {
  async scheduled(_event, env, ctx) { ctx.waitUntil(runWithWorkerAudit(env, { module: "platform_download_crawler", workerName: "trading-aggregation-platform-download-crawler", action: "scheduled" }, () => run(env, "scheduled")).then((result) => console.log(JSON.stringify(result))).catch((error) => console.error("download discovery failed", error))); },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      const configured = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
      return Response.json({ ok: configured, configured, worker: "platform-download-link-crawler" }, { status: configured ? 200 : 503 });
    }
    if (url.pathname === "/run" && request.method === "POST") {
      const secret = env.CRAWLER_TRIGGER_SECRET;
      if (!secret || request.headers.get("authorization") !== "Bearer " + secret) return new Response("Unauthorized", { status: 401 });
      try { return Response.json(await runWithWorkerAudit(env, { module: "platform_download_crawler", workerName: "trading-aggregation-platform-download-crawler", action: "manual" }, () => run(env))); } catch (error) { return Response.json({ error: String(error.message || error) }, { status: 500 }); }
    }
    return new Response("Not found", { status: 404 });
  },
};
