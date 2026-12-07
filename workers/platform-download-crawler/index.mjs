const MAX_PLATFORMS_PER_RUN = 40;
const MAX_HTML_BYTES = 1_000_000;
const MAX_LINKS_PER_PLATFORM = 30;
const STORE_HOSTS = new Set(["play.google.com", "apps.apple.com", "itunes.apple.com"]);

function requireConfig(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing Supabase configuration");
}
async function db(env, path, { method = "GET", body, prefer } = {}) {
  const url = new URL("/rest/v1/" + path, env.SUPABASE_URL);
  const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await res.text();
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
async function run(env) {
  requireConfig(env);
  const platforms = await db(env, "platforms?select=id,name,website_url,verification_status&published=eq.true&verification_status=eq.verified&website_url=not.is.null&order=name.asc&limit=" + MAX_PLATFORMS_PER_RUN);
  const results = [];
  for (const platform of platforms || []) {
    try { results.push({ ok: true, ...await scanPlatform(env, platform) }); }
    catch (error) { results.push({ ok: false, platform: platform.name, error: String(error.message || error).slice(0, 200) }); }
  }
  return { checked: results.length, discovered: results.reduce((sum, row) => sum + (row.found || 0), 0), results };
}
export default {
  async scheduled(_event, env, ctx) { ctx.waitUntil(run(env).then((result) => console.log(JSON.stringify(result))).catch((error) => console.error("download discovery failed", error))); },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ ok: true, worker: "platform-download-link-crawler" });
    if (url.pathname === "/run" && request.method === "POST") {
      const secret = env.CRAWLER_TRIGGER_SECRET;
      if (!secret || request.headers.get("authorization") !== "Bearer " + secret) return new Response("Unauthorized", { status: 401 });
      try { return Response.json(await run(env)); } catch (error) { return Response.json({ error: String(error.message || error) }, { status: 500 }); }
    }
    return new Response("Not found", { status: 404 });
  },
};
