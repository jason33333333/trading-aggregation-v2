const MAX_PLATFORMS = 5;
const MAX_PLATFORM_CANDIDATES = 500;
const MAX_PAGES = 6;
const MAX_HTML_BYTES = 900_000;
const PAGE_TIMEOUT_MS = 12_000;
const KEYWORDS = /(regulat|license|licen[cs]e|legal|entity|about|company|fee|pricing|spread|commission|swap|instrument|product|market|execution|slippage|deposit|withdraw|risk|complaint|terms|account)/i;

function decodeText(s) {
  return String(s || "").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => { const x=Number(n); return x<=0x10ffff?String.fromCodePoint(x):" "; })
    .replace(/\s+/g, " ").trim();
}
function isPublicHttpsUrl(value) {
  try {
    const u=new URL(value), h=u.hostname.toLowerCase().replace(/^\[|\]$/g,"").replace(/\.$/,"");
    if(u.protocol!=="https:"||u.username||u.password||!h||h==="localhost"||h.endsWith(".localhost")||h.endsWith(".local")) return false;
    if(h.includes(":")) return false;
    if(/^\d+(?:\.\d+){3}$/.test(h)){
      const a=h.split(".").map(Number); if(a.some(n=>n<0||n>255))return false;
      const [x,y,z]=a;
      if(x===0||x===10||x===127||x>=224||(x===100&&y>=64&&y<=127)||(x===169&&y===254)||(x===172&&y>=16&&y<=31)||
        (x===192&&(y===168||(y===0&&(z===0||z===2))||(y===88&&z===99)))||
        (x===198&&(y===18||y===19||(y===51&&z===100)))||(x===203&&y===0&&z===113)) return false;
    }
    return true;
  } catch { return false; }
}
function rootHost(host){return host.toLowerCase().replace(/^www\./,"").replace(/\.$/,"");}
export function isOfficialHost(host, officialHost) {
  const h=rootHost(host), o=rootHost(officialHost);
  return h===o||h.endsWith("."+o);
}
export function selectPlatformsForBatch(platforms,states=[],limit=MAX_PLATFORMS) {
  const lastScanned=new Map((states||[]).map(x=>[x.platform_id,x.last_scanned_at]));
  return [...(platforms||[])].sort((a,b)=>{
    const at=lastScanned.get(a.id),bt=lastScanned.get(b.id);
    if(!at&&!bt)return a.name.localeCompare(b.name);
    if(!at)return -1;
    if(!bt)return 1;
    return Date.parse(at)-Date.parse(bt)||a.name.localeCompare(b.name);
  }).slice(0,limit);
}
export function classifyPage(url,label="") {
  const v=(url+" "+label).toLowerCase();
  // Match the most specific evidence classes before broader commercial/risk terms.
  if(/complaint|complaints|grievance|dispute|ombudsman|customer[-_ ]?service[-_ ]?case/.test(v))return "complaint";
  if(/slippage|price[-_ ]?improvement|execution[-_ ]?quality/.test(v))return "slippage";
  if(/regulat|license|licen[cs]e|legal|entity|authori[sz]ation/.test(v))return "regulation";
  if(/fee|pricing|spread|commission|swap|cost|charge/.test(v))return "fees";
  if(/execution|order|fill|trade[-_ ]?execution/.test(v))return "spread";
  if(/deposit|withdraw|funding|payment/.test(v))return "withdrawal";
  if(/risk|warning|scam|fraud|investor[-_ ]?alert/.test(v))return "news";
  if(/instrument|product|market|asset/.test(v))return "other";
  if(/about|company|history/.test(v))return "company";
  return "other";
}
export function extractCandidatePages(html,pageUrl,officialHost) {
  const result=[],seen=new Set([new URL(pageUrl).href]);
  const re=/<a\b([^>]*?)href\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while((m=re.exec(html))&&result.length<MAX_PAGES-1){
    const label=decodeText(m[5]||m[1]+" "+m[4]).slice(0,140);
    if(!KEYWORDS.test(m[3]+" "+label))continue;
    let u;try{u=new URL(m[3],pageUrl);}catch{continue;}
    if(!isPublicHttpsUrl(u.href)||!isOfficialHost(u.hostname,officialHost))continue;
    u.hash="";
    if(seen.has(u.href))continue;
    seen.add(u.href);result.push({url:u.href,label});
  }
  return result;
}
async function readHtml(url,officialHost) {
  let current=url;
  for(let hop=0;hop<=5;hop++){
    if(!isPublicHttpsUrl(current))throw new Error("Unsafe or non-public HTTPS URL");
    const target=new URL(current);
    if(!isOfficialHost(target.hostname,officialHost))throw new Error("Redirect left official domain");
    const res=await fetch(current,{redirect:"manual",headers:{
      "User-Agent":"TradingAggregationResearchBot/1.0 (+source-attributed-profile-research)",
      Accept:"text/html,application/xhtml+xml"
    },signal:AbortSignal.timeout(PAGE_TIMEOUT_MS)});
    if([301,302,303,307,308].includes(res.status)){
      const loc=res.headers.get("location");
      if(!loc||hop===5)throw new Error("Redirect limit or missing location");
      let next;try{next=new URL(loc,current).href;}catch{throw new Error("Invalid redirect target");}
      if(!isPublicHttpsUrl(next)||!isOfficialHost(new URL(next).hostname,officialHost))throw new Error("Redirect target outside public official HTTPS domain");
      current=next;continue;
    }
    if(!res.ok)throw new Error("HTTP "+res.status);
    if(!/text\/html|application\/xhtml\+xml/i.test(res.headers.get("content-type")||""))throw new Error("Not HTML");
    const reader=res.body?.getReader();if(!reader)throw new Error("Empty response");
    const chunks=[];let total=0;
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
      if(total>MAX_HTML_BYTES){await reader.cancel();throw new Error("HTML size limit exceeded");}
      chunks.push(value);
    }
    const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
    return {html:new TextDecoder().decode(bytes),url:current};
  }
  throw new Error("Redirect limit exceeded");
}
async function db(env,path,options={}) {
  const base=new URL(env.SUPABASE_URL);
  if(base.protocol!=="https:")throw new Error("Supabase URL must use HTTPS");
  const url=new URL("/rest/v1/"+path,base);
  const key=env.SUPABASE_SERVICE_ROLE_KEY;
  const res=await fetch(url,{method:options.method||"GET",headers:{
    apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",
    ...(options.prefer?{Prefer:options.prefer}:{})
  },body:options.body===undefined?undefined:JSON.stringify(options.body)});
  const raw=await res.text();if(!res.ok)throw new Error("Supabase "+res.status+": "+raw.slice(0,180));
  return raw?JSON.parse(raw):null;
}
function meta(html,pattern){const m=html.match(pattern);return m?decodeText(m[1]).slice(0,500):"";}
function summarizePage(html){
  const title=meta(html,/<title[^>]*>([\s\S]*?)<\/title>/i)||
    meta(html,/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i);
  const description=meta(html,/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i)||
    meta(html,/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)/i);
  return {title,description,excerpt:decodeText(html).slice(0,900)};
}
async function scanOne(env,platform){
  const base=new URL(platform.website_url);
  if(!isPublicHttpsUrl(base.href))throw new Error("Platform website must be public HTTPS");
  const home=await readHtml(base.href,base.hostname);
  const candidates=extractCandidatePages(home.html,home.url,base.hostname);
  const pages=[{url:home.url,label:"Official homepage"},...candidates],seen=new Set();
  let captured=0,duplicates=0,failed=0;
  for(const candidate of pages.slice(0,MAX_PAGES)){
    try{
      const page=candidate.url===home.url?home:await readHtml(candidate.url,base.hostname);
      if(seen.has(page.url))continue;seen.add(page.url);
      const summary=summarizePage(page.html),type=classifyPage(page.url,candidate.label);
      const title=(summary.title||candidate.label||platform.name).slice(0,240);
      const description=[summary.description,summary.excerpt].filter(Boolean).join(" | ").slice(0,1500);
      const q=new URLSearchParams({select:"id",platform_id:"eq."+platform.id,source_url:"eq."+page.url,limit:"1"});
      const existing=await db(env,"platform_evidence?"+q.toString());
      if(existing?.length){duplicates++;continue;}
      await db(env,"platform_evidence",{method:"POST",prefer:"return=minimal",body:{
        platform_id:platform.id,evidence_type:type,title:"待核验｜"+title,title_en:"Unverified source page | "+title,
        source_name:platform.name+" official website",source_url:page.url,
        summary_zh:"自动采集的官网页面线索，尚未核验，不代表页面陈述已被独立证实。页面描述："+description,
        summary_en:"Automatically collected official-site lead; not independently verified. Page description: "+description,
        verification_status:"unverified",observed_at:new Date().toISOString()
      }});
      captured++;
    }catch(e){failed++;console.log(JSON.stringify({platform:platform.name,page:candidate.url,error:String(e.message||e).slice(0,180)}));}
  }
  return {platform:platform.name,pages_seen:seen.size,evidence_added:captured,duplicates,failed};
}
async function run(env){
  if(!env.SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY)throw new Error("Missing Supabase configuration");
  const startedAt=Date.now();
  let runId=null;
  try {
    const inserted=await db(env,"platform_profile_research_runs",{method:"POST",prefer:"return=representation",body:{status:"running",started_at:new Date(startedAt).toISOString()}});
    runId=inserted?.[0]?.id||null;
  } catch(e) { console.warn("research run history unavailable; apply its database migration",String(e.message||e).slice(0,160)); }
  try {
    const allPlatforms=await db(env,"platforms?select=id,name,website_url&website_url=not.is.null&order=name.asc&limit="+MAX_PLATFORM_CANDIDATES);
    let stateRows=[],stateAvailable=true;
    try {
      stateRows=await db(env,"platform_profile_research_state?select=platform_id,last_scanned_at");
    } catch(e) {
      stateAvailable=false;
      console.warn("platform scan rotation unavailable; apply the platform research migration",String(e.message||e).slice(0,160));
    }
    const rows=selectPlatformsForBatch(allPlatforms,stateRows,MAX_PLATFORMS);
    const results=[];
    for(const p of rows){
      let result;
      try { result={ok:true,...await scanOne(env,p)}; }
      catch(e) { result={ok:false,platform:p.name,error:String(e.message||e).slice(0,180),pages_seen:0,evidence_added:0,duplicates:0,failed:1}; }
      results.push(result);
      if(stateAvailable) try {
        const now=new Date().toISOString();
        await db(env,"platform_profile_research_state?on_conflict=platform_id",{method:"POST",prefer:"resolution=merge-duplicates,return=minimal",body:{
          platform_id:p.id,last_scanned_at:now,last_status:result.ok?(result.failed?"partial":"succeeded"):"failed",
          last_pages_seen:result.pages_seen||0,last_evidence_added:result.evidence_added||0,
          last_duplicates:result.duplicates||0,last_failed_pages:result.failed||0,updated_at:now
        }});
      } catch(e) { console.error("could not update platform scan rotation state",p.name,String(e.message||e).slice(0,160)); }
    }
    const summary={checked:results.length,candidates_available:(allPlatforms||[]).length,pages_seen:results.reduce((n,x)=>n+(x.pages_seen||0),0),evidence_added:results.reduce((n,x)=>n+(x.evidence_added||0),0),duplicates:results.reduce((n,x)=>n+(x.duplicates||0),0),failed_pages:results.reduce((n,x)=>n+(x.failed||0),0),results};
    if(runId) try {
      await db(env,"platform_profile_research_runs?id=eq."+encodeURIComponent(runId),{method:"PATCH",prefer:"return=minimal",body:{status:summary.failed_pages||results.some(x=>!x.ok)?"partial":"succeeded",finished_at:new Date().toISOString(),duration_ms:Date.now()-startedAt,platforms_scanned:summary.checked,pages_scanned:summary.pages_seen,evidence_added:summary.evidence_added,duplicates:summary.duplicates,failed_pages:summary.failed_pages,results}});
    } catch(e) { console.error("could not finalize research run history",String(e.message||e).slice(0,160)); }
    return {...summary,run_id:runId,batch_limit:MAX_PLATFORMS,rotation_enabled:stateAvailable};
  } catch(e) {
    if(runId) try { await db(env,"platform_profile_research_runs?id=eq."+encodeURIComponent(runId),{method:"PATCH",prefer:"return=minimal",body:{status:"failed",finished_at:new Date().toISOString(),duration_ms:Date.now()-startedAt,error_summary:String(e.message||e).slice(0,500)}}); } catch {}
    throw e;
  }
}
export default {
  async scheduled(_event,env,ctx){ctx.waitUntil(run(env).then(r=>console.log(JSON.stringify(r))).catch(e=>console.error("platform profile research failed",e)));},
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==="/health")return Response.json({ok:true,worker:"platform-profile-research-crawler"});
    if(url.pathname==="/run"&&request.method==="POST"){
      if(!env.CRAWLER_TRIGGER_SECRET||request.headers.get("authorization")!=="Bearer "+env.CRAWLER_TRIGGER_SECRET)return new Response("Unauthorized",{status:401});
      try{return Response.json(await run(env));}catch(e){return Response.json({error:String(e.message||e)},{status:500});}
    }
    return new Response("Not found",{status:404});
  }
};
