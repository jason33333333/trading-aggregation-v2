const MAX_PLATFORMS = 30;
const MAX_PAGES = 6;
const MAX_HTML_BYTES = 900_000;
const PAGE_TIMEOUT_MS = 12_000;
const KEYWORDS = /(regulat|license|licen[cs]e|legal|entity|about|company|fee|pricing|spread|commission|swap|instrument|product|market|execution|slippage|deposit|withdraw|risk|complaint|terms|account)/i;

function decodeText(s) {
  return s.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'").replace(/&nbsp;/gi, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ").trim();
}
function rootHost(host) {
  return host.toLowerCase().replace(/^www\./, "");
}
export function isOfficialHost(host, officialHost) {
  const h = rootHost(host), o = rootHost(officialHost);
  return h === o || h.endsWith("." + o);
}
export function classifyPage(url, label = "") {
  const v = (url + " " + label).toLowerCase();
  if (/regulat|license|licen[cs]e|legal|entity/.test(v)) return "regulation";
  if (/fee|pricing|spread|commission|swap|cost/.test(v)) return "fees";
  if (/execution|slippage|order|fill/.test(v)) return "spread";
  if (/deposit|withdraw|funding|payment/.test(v)) return "withdrawal";
  if (/risk|complaint|warning|scam|fraud/.test(v)) return "news";
  if (/instrument|product|market|asset/.test(v)) return "other";
  if (/about|company|history/.test(v)) return "company";
  return "other";
}
export function extractCandidatePages(html, pageUrl, officialHost) {
  const result = [], seen = new Set([new URL(pageUrl).href]);
  const re = /<a\b([^>]*?)href\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while ((m = re.exec(html)) && result.length < MAX_PAGES - 1) {
    const label = decodeText(m[5] || m[1] + " " + m[4]).slice(0, 140);
    if (!KEYWORDS.test(m[3] + " " + label)) continue;
    let u;
    try { u = new URL(m[3], pageUrl); } catch { continue; }
    if (u.protocol !== "https:" || !isOfficialHost(u.hostname, officialHost)) continue;
    u.hash = "";
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    result.push({ url: u.href, label });
  }
  return result;
}
function meta(html, pattern) {
  const m = html.match(pattern);
  return m ? decodeText(m[1]).slice(0, 500) : "";
}
async function readHtml(url, officialHost) {
  const start = new URL(url);
  if (start.protocol !== "https:" || !isOfficialHost(start.hostname, officialHost)) throw new Error("URL is outside HTTPS official domain");
  const res = await fetch(start.href, { redirect: "follow", headers: { "User-Agent": "TradingAggregationResearchBot/1.0 (+source-attributed-profile-research)", Accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const finalUrl = new URL(res.url || start.href);
  if (finalUrl.protocol !== "https:" || !isOfficialHost(finalUrl.hostname, officialHost)) throw new Error("Redirect left official domain");
  if (!/text\/html|application\/xhtml\+xml/i.test(res.headers.get("content-type") || "")) throw new Error("Not HTML");
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Empty response");
  const chunks = []; let total = 0;
  while (true) {
    const {done,value} = await reader.read(); if (done) break;
    total += value.byteLength;
    if (total > MAX_HTML_BYTES) { await reader.cancel(); throw new Error("HTML size limit exceeded"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  return { html: new TextDecoder().decode(bytes), url: finalUrl.href };
}
async function db(env, path, options = {}) {
  const url = new URL("/rest/v1/" + path, env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(url, { method: options.method || "GET", headers: { apikey:key, Authorization:"Bearer "+key, "Content-Type":"application/json", ...(options.prefer?{Prefer:options.prefer}:{}) }, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  const raw = await res.text();
  if (!res.ok) throw new Error("Supabase " + res.status + ": " + raw.slice(0,180));
  return raw ? JSON.parse(raw) : null;
}
function summarizePage(html) {
  const title = meta(html, /<title[^>]*>([\s\S]*?)<\/title>/i) || meta(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i);
  const description = meta(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) || meta(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)/i);
  const text = decodeText(html).slice(0, 1800);
  return { title, description, excerpt: text.slice(0, 900) };
}
async function scanOne(env, platform) {
  const base = new URL(platform.website_url);
  if (base.protocol !== "https:") throw new Error("Platform website is not HTTPS");
  const home = await readHtml(base.href, base.hostname);
  const candidates = extractCandidatePages(home.html, home.url, base.hostname);
  const pages = [{url:home.url,label:"Official homepage"}, ...candidates];
  const seen = new Set();
  let captured = 0, skipped = 0;
  for (const candidate of pages.slice(0, MAX_PAGES)) {
    try {
      const page = candidate.url === home.url ? home : await readHtml(candidate.url, base.hostname);
      if (seen.has(page.url)) continue;
      seen.add(page.url);
      const summary = summarizePage(page.html);
      const type = classifyPage(page.url, candidate.label);
      const title = (summary.title || candidate.label || platform.name).slice(0, 240);
      const description = [summary.description, summary.excerpt].filter(Boolean).join(" | ").slice(0, 1500);
      const q = new URLSearchParams({select:"id",platform_id:"eq."+platform.id,source_url:"eq."+page.url,limit:"1"});
      const existing = await db(env, "platform_evidence?"+q.toString());
      if (existing?.length) { skipped++; continue; }
      await db(env, "platform_evidence", {method:"POST",prefer:"return=minimal",body:{
        platform_id:platform.id, evidence_type:type, title:"待核验｜"+title, title_en:"Unverified source page | "+title,
        source_name:platform.name+" official website", source_url:page.url,
        summary_zh:"自动采集的官网页面线索，尚未核验，不代表页面陈述已被独立证实。页面描述："+description,
        summary_en:"Automatically collected official-site lead; not independently verified. Page description: "+description,
        verification_status:"unverified", observed_at:new Date().toISOString()
      }});
      captured++;
    } catch (e) { console.log(JSON.stringify({platform:platform.name,page:candidate.url,error:String(e.message||e).slice(0,180)})); }
  }
  return {platform:platform.name,pages_seen:seen.size,evidence_added:captured,duplicates:skipped};
}
async function run(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing Supabase configuration");
  const rows = await db(env,"platforms?select=id,name,website_url&website_url=not.is.null&order=name.asc&limit="+MAX_PLATFORMS);
  const results=[];
  for (const p of rows||[]) { try { results.push({ok:true,...await scanOne(env,p)}); } catch(e) { results.push({ok:false,platform:p.name,error:String(e.message||e).slice(0,180)}); } }
  const report={checked:results.length,evidence_added:results.reduce((n,x)=>n+(x.evidence_added||0),0),results};
  console.log(JSON.stringify(report)); return report;
}
export default {
  async scheduled(_event,env,ctx){ctx.waitUntil(run(env).catch(e=>console.error("platform profile research failed",e)));},
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==="/health") return Response.json({ok:true,worker:"platform-profile-research-crawler"});
    if(url.pathname==="/run"&&request.method==="POST"){
      if(!env.CRAWLER_TRIGGER_SECRET||request.headers.get("authorization")!=="Bearer "+env.CRAWLER_TRIGGER_SECRET) return new Response("Unauthorized",{status:401});
      try{return Response.json(await run(env));}catch(e){return Response.json({error:String(e.message||e)},{status:500});}
    }
    return new Response("Not found",{status:404});
  }
};
