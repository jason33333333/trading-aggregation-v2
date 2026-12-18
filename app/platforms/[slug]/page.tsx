import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import VerificationStatusBadge from "@/components/VerificationStatusBadge";

const GOVERNMENT_REGISTER_DOMAINS = [
  "fca.org.uk", "cysec.gov.cy", "mas.gov.sg", "finanstilsynet.dk",
  "securities-administrators.ca", "bafin.de", "esma.europa.eu", "regafi.fr",
  "knf.gov.pl", "centralbank.ie", "fi.se", "finma.ch", "sec.gov", "afm.nl",
  "cnmv.es", "sfc.hk", "mfsa.mt", "asic.gov.au", "dfsa.ae",
  "finanssivalvonta.fi", "data.gov.au", "cftc.gov"
];
function isOfficialGovernmentRegisterUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      GOVERNMENT_REGISTER_DOMAINS.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}

function getEsmaSnapshotRecord(platform: any) {
  const legal = Array.isArray(platform?.legal_entities) ? platform.legal_entities[0] : null;
  if (!legal || typeof legal !== "object") return null;
  const registerUrl = String(legal.official_register_url || "");
  const evidence = String(legal.evidence_quote || "");
  let host = "";
  try { host = new URL(registerUrl).hostname.toLowerCase(); } catch { return null; }
  const activeActivities = evidence.match(/Active authorised activities:\s*(.*?)(?:\s*\|\s*(?:LEI|Registration|Company)\s*:|$)/i)?.[1] || "";
  const hasRelevantPermission = /reception and transmission of orders|execution of orders|dealing on own account|operation of a multilateral trading facility|operation of an organised trading facility|operation of a regulated market|placing of financial instruments|underwriting of financial instruments/i.test(activeActivities);
  if (
    !isOfficialGovernmentRegisterUrl(registerUrl) ||
    !(host === "registers.esma.europa.eu" || host.endsWith(".registers.esma.europa.eu")) ||
    !/\bStatus:\s*Active\b/i.test(evidence) ||
    !hasRelevantPermission
  ) return null;

  return {
    id: "esma-snapshot-" + String(platform.id),
    entity_name: String(legal.legal_name || platform.name || "未提供法律实体名称"),
    jurisdiction: String(legal.jurisdiction || platform.region || "待确认"),
    regulator_name: String(legal.regulator || "ESMA 官方登记数据（主管机关见登记快照）"),
    registration_number: String(legal.registration_number || ""),
    register_url: registerUrl,
    authorization_scope: activeActivities,
    record_status: "active",
    verification_status: "corroborated",
    checked_at: platform.last_verified_at || null,
    notes: "此记录来自 ESMA 官方 MiFID 登记数据快照。快照显示实体状态和至少一项相关授权活动为 Active；这不等于已完成国家主管机关逐项人工复核，也不证明该实体是面向零售客户的独立交易平台。请继续核对开户实体、品牌关系和客户适用地区。"
  };
}


const fieldLabels: Record<string,string> = {
  nfa_id:"NFA 编号", regulator:"监管机构", legal_name:"法律实体名称", jurisdiction:"司法辖区",
  company_number:"公司注册号", firm_reference_number:"监管注册号", afsl_number:"AFSL 编号",
  company_registration_number:"公司注册号", source_url:"官方来源", verification_status:"核验状态",
  instrument:"交易品种", market:"市场", product:"产品", asset_class:"资产类别",
  fee_type:"费用类型", amount:"费用金额", currency:"币种", details:"费用说明", notes:"备注",
  name:"名称", type:"类型", status:"状态", country:"国家/地区", region:"适用地区",
  url:"来源链接", observed_at:"记录时间"
};
function StructuredData({value,emptyText}:{value:unknown;emptyText:string}) {
  let data=value;
  if(typeof data==="string") { try { data=JSON.parse(data); } catch { return <p>{String(data)}</p>; } }
  if(data===null||data===undefined||data===""||(Array.isArray(data)&&data.length===0)||(typeof data==="object"&&!Array.isArray(data)&&Object.keys(data as object).length===0)) return <p className="muted">{emptyText}</p>;
  const render=(v:any,path:string):any=>{
    if(v===null||v===undefined||v==="") return <span className="muted">暂无</span>;
    if(Array.isArray(v)) return v.length?<ul>{v.map((item,i)=><li key={path+"-"+i}>{render(item,path+"-"+i)}</li>)}</ul>:<span className="muted">暂无记录</span>;
    if(typeof v==="object") return <dl>{Object.entries(v).map(([k,val])=><div key={path+"-"+k} style={{marginBottom:".55rem"}}><dt style={{fontWeight:600}}>{fieldLabels[k]??k.replaceAll("_"," ")}</dt><dd style={{marginInlineStart:"0",overflowWrap:"anywhere"}}>{render(val,path+"-"+k)}</dd></div>)}</dl>;
    if(typeof v==="string"&&/^https?:\/\//i.test(v)) return <a href={v} target="_blank" rel="noreferrer">打开来源 ↗</a>;
    return String(v);
  };
  return <div style={{overflowWrap:"anywhere"}}>{render(data,"root")}</div>;
}


function tooltipText(value: unknown, emptyText: string): string {
  if (value === null || value === undefined || value === "") return emptyText;
  let data: any = value;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { return data; }
  }
  const flatten = (v: any): string => {
    if (v === null || v === undefined || v === "") return "";
    if (Array.isArray(v)) return v.map(flatten).filter(Boolean).join("；");
    if (typeof v === "object") return Object.entries(v).map(([k, x]) => `${fieldLabels[k] ?? k.replaceAll("_", " ")}：${flatten(x)}`).filter(Boolean).join("；");
    return String(v);
  };
  const result = flatten(data);
  return result.length > 600 ? result.slice(0, 600) + "…" : result || emptyText;
}

function BrokerInfoTable({ rows }: { rows: { label: string; value: unknown; emptyText: string }[] }) {
  return <section className="card">
    <h2>券商信息总览 / Broker Overview</h2>
    <p className="muted">电脑端鼠标悬停可快速预览，点击“查看详情”展开完整内容；手机端点击查看。</p>
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
        <thead><tr>
          <th style={{ padding: ".7rem", borderBottom: "1px solid var(--border, #ddd)" }}>项目</th>
          <th style={{ padding: ".7rem", borderBottom: "1px solid var(--border, #ddd)" }}>内容概况</th>
          <th style={{ padding: ".7rem", borderBottom: "1px solid var(--border, #ddd)" }}>详细信息</th>
        </tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.label}>
          <th scope="row" style={{ padding: ".7rem", borderBottom: "1px solid var(--border, #ddd)", whiteSpace: "nowrap" }}>{row.label}</th>
          <td style={{ padding: ".7rem", borderBottom: "1px solid var(--border, #ddd)", minWidth: 160 }}>{tooltipText(row.value, row.emptyText).slice(0, 100)}</td>
          <td style={{ padding: ".7rem", borderBottom: "1px solid var(--border, #ddd)", minWidth: 120 }}>
            <details title={tooltipText(row.value, row.emptyText)}>
              <summary style={{ cursor: "pointer", color: "var(--link, #2563eb)", fontWeight: 600 }}>查看详情</summary>
              <div style={{ padding: ".65rem .2rem", maxWidth: "min(680px, 80vw)", overflowWrap: "anywhere" }}>
                <StructuredData value={row.value} emptyText={row.emptyText} />
              </div>
            </details>
          </td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

async function submitPlatformReview(formData: FormData) {
  "use server";
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");

  const platformId = String(formData.get("platform_id") || "").trim();
  const { data: platform } = await db.from("platforms")
    .select("id,slug").eq("id", platformId).eq("published", true).maybeSingle();
  if (!platform) redirect("/platforms");

  const rating = Number(formData.get("rating"));
  const title = String(formData.get("title") || "").trim().slice(0, 120);
  const body = String(formData.get("body") || "").trim().slice(0, 3000);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 ||
      title.length < 5 || body.length < 20) {
    redirect("/platforms/" + platform.slug + "?review=invalid");
  }

  const { data: profile } = await db.from("profiles")
    .select("account_status").eq("id", user.id).maybeSingle();
  if (!user.email_confirmed_at || profile?.account_status !== "active") {
    redirect("/platforms/" + platform.slug + "?review=verification_required");
  }

  const { error } = await db.from("platform_reviews").insert({
    platform_id: platform.id,
    author_id: user.id,
    rating,
    title,
    body,
    status: "pending"
  });
  if (error?.code === "23505") {
    redirect("/platforms/" + platform.slug + "?review=already_submitted");
  }
  if (error) {
    console.error("[platform review] submit failed", { code: error.code });
    redirect("/platforms/" + platform.slug + "?review=error");
  }

  revalidatePath("/platforms");
  revalidatePath("/platforms/" + platform.slug);
  redirect("/platforms/" + platform.slug + "?review=submitted");
}

export default async function PlatformDetail({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{review?:string}>}) {
 const {slug}=await params;
 const query=await searchParams;
 const supabase=await createClient();
 const {data:platform,error}=await supabase.from("platforms").select("id,name,name_en,slug,category,region,founded_info,founded_info_en,description_zh,description_en,website_url,legal_entities,regulators,instruments,fees,execution_notes,execution_notes_en,risk_records,verification_status,last_verified_at,source_urls").eq("slug",slug).eq("published",true).maybeSingle();
 if(error||!platform) notFound();
 const {data:regulatoryRecordsRaw,error:regulatoryError}=await supabase.from("platform_regulatory_records")
  .select("id,entity_name,jurisdiction,regulator_name,registration_number,register_url,authorization_scope,record_status,verification_status,checked_at,notes")
  .eq("platform_id",platform.id).eq("record_status","active")
  .in("verification_status",["verified","corroborated"]).order("checked_at",{ascending:false});
 const reviewedRegulatoryRecords=(regulatoryRecordsRaw??[]).filter((record:any)=>isOfficialGovernmentRegisterUrl(record.register_url));
 // Some ESMA MiFID entities are intentionally published as unclassified, partially
 // verified official-register entries before a separate national-register record is
 // manually entered. Keep their public detail pages available, but only derive a
 // clearly labelled corroborated snapshot when the stored official evidence itself
 // states Active plus a relevant active investment-services permission.
 const esmaSnapshotRecord=getEsmaSnapshotRecord(platform);
 const regulatoryRecords=reviewedRegulatoryRecords.length?reviewedRegulatoryRecords:(esmaSnapshotRecord?[esmaSnapshotRecord]:[]);
 if((regulatoryError&&regulatoryRecords.length===0)||regulatoryRecords.length===0) notFound();
 // Only independently reviewed evidence is public. Unverified submissions stay in the staff workspace.
 const {data:evidence}=await supabase.from("platform_evidence").select("id,evidence_type,title,title_en,source_name,source_url,observed_at,summary_zh,summary_en,verification_status").eq("platform_id",platform.id).in("verification_status",["corroborated","verified"]).order("observed_at",{ascending:false});

 let downloads:any[]=[];
 try { const {data}=await supabase.from("platform_downloads").select("id,device_type,distribution,label_zh,label_en,download_url,official_source_url,version_label,minimum_os,region_notes,verified_at,expires_at").eq("platform_id",platform.id).eq("verification_status","verified").or("expires_at.is.null,expires_at.gt."+new Date().toISOString()).order("device_type"); downloads=data??[]; } catch {}
 const {data:publishedMetrics}=await supabase.from("platform_ranking_metrics")
  .select("metric_type,metric_value,metric_unit,period_label,source_name,source_url,source_category,methodology,sample_size,verification_status,observed_at")
  .eq("platform_id",platform.id).in("verification_status",["verified","corroborated"])
  .in("metric_type",["user_count","trading_volume"]).order("observed_at",{ascending:false});
 const metricRows=["user_count","trading_volume"].map(type=>({
   type,
   items:(publishedMetrics??[]).filter((row:any)=>row.metric_type===type)
 }));
 const regulatoryEvidence=(evidence??[]).filter((item:any)=>item.evidence_type==="regulation");
 const otherEvidence=(evidence??[]).filter((item:any)=>item.evidence_type!=="regulation");
 const {data:reviews}=await supabase.from("platform_reviews").select("id,rating,title,body,created_at").eq("platform_id",platform.id).eq("status","approved").order("created_at",{ascending:false}).limit(30);
 const {data:{user}}=await supabase.auth.getUser();
 let ownReview:any=null;
 if(user){
  const {data}=await supabase.from("platform_reviews").select("status,created_at").eq("platform_id",platform.id).eq("author_id",user.id).maybeSingle();
  ownReview=data;
 }
 const {data:profile}=user?await supabase.from("profiles").select("account_status").eq("id",user.id).maybeSingle():{data:null};

 return <main className="container"><p><a href="/platforms">← 返回平台目录</a></p><h1>{platform.name}</h1>{platform.name_en&&<p className="muted">{platform.name_en}</p>}
 <div className="notice">核验状态： <VerificationStatusBadge status={platform.verification_status} />。资料仅供独立研究参考，不构成开户推荐。核验时间：{platform.last_verified_at?new Date(platform.last_verified_at).toLocaleString("zh-CN"):"尚未记录"}。</div>
 <section className="card"><h2>牌照与经营数据状态</h2>
  <p>政府监管机构官方登记：{regulatoryRecords.some((record:any)=>record.verification_status==="verified")?<strong>至少一条记录已由本站最终核验</strong>:<strong>已匹配官方登记来源；本站最终人工审核待完成</strong>}。以下状态仅反映对应登记记录最近核对结果，不代表该品牌全球所有实体或产品均获许可。</p>
  <ul>{metricRows.map(({type,items}:any)=><li key={type}>{type==="user_count"?"用户数量":"交易量"}：
   {items.length===0?"未公开 / 暂无可核验数据":<ul>{items.map((item:any)=><li key={type+"-"+item.metric_unit+"-"+item.period_label+"-"+item.observed_at}>
    <strong>{Number(item.metric_value).toLocaleString("en-US")} {item.metric_unit}</strong>
    （{item.period_label||"统计周期未注明"}；{item.source_name||"来源未注明"}；{item.verification_status==="verified"?"本站已核验":"来源交叉印证"}）
    {item.methodology&&<span> · 口径：{item.methodology}</span>}
    {item.sample_size!==null&&item.sample_size!==undefined&&<span> · 样本量：{Number(item.sample_size).toLocaleString("en-US")}</span>}
    {item.source_url&&<> · <a href={item.source_url} target="_blank" rel="noreferrer">查看原始来源 ↗</a></>}
   </li>)}</ul>}</li>)}</ul>
  <p className="muted">账户总数、活跃客户、交易笔数、CFD 手数和名义成交额是不同指标，统计周期也可能不同，不能直接混合排名；只有单位和周期一致的数据才参与横向排名。经营数据缺失不影响符合官方有效牌照条件的平台收录；未公开不等于数值为零。</p>
 </section>
 <section className="card"><h2>基本资料</h2><p>{platform.description_zh}</p><p>{platform.founded_info||"成立信息待核验"}</p><p>地区：{platform.region||"待补充"}</p>{platform.website_url&&<p><a href={platform.website_url} target="_blank" rel="noreferrer">官方网站 ↗</a></p>}</section>
 <BrokerInfoTable rows={[
  {label:"法律实体",value:platform.legal_entities,emptyText:"法律实体资料待补充。"},
  {label:"监管机构与牌照",value:platform.regulators,emptyText:"监管登记资料待补充。"},
  {label:"交易市场与品种",value:platform.instruments,emptyText:"尚未录入有来源依据的交易品种。"},
  {label:"点差、佣金与费用",value:platform.fees,emptyText:"费用资料尚未录入；空白不代表免费。"},
  {label:"执行质量与滑点",value:platform.execution_notes,emptyText:"暂无已核验的执行与滑点说明。"},
  {label:"风险记录",value:platform.risk_records,emptyText:"暂无已完成核验并公开的风险记录。"},
  {label:"官方软件下载",value:downloads.map(d=>({设备:d.device_type,名称:d.label_zh,版本:d.version_label,下载链接:d.download_url,官方核验来源:d.official_source_url,核验日期:d.verified_at})),emptyText:"暂无已核验的官方软件下载入口。"},
  {label:"官方证据与来源",value:(evidence??[]).map(e=>({标题:e.title,类型:e.evidence_type,来源:e.source_name,摘要:e.summary_zh,原始链接:e.source_url,核验状态:e.verification_status,记录日期:e.observed_at})),emptyText:"暂无已公开的官方证据。"}
]} />
 <section className="grid">
  <article className="card"><h2>法律实体</h2><StructuredData value={platform.legal_entities} emptyText="法律实体资料待补充。"/></article>
  <article className="card"><h2>监管信息</h2><StructuredData value={platform.regulators} emptyText="监管登记资料待补充。"/></article>
  <article className="card"><h2>政府监管机构官方登记记录（按法律实体及地区）</h2>{(regulatoryRecords??[]).length===0?<p className="muted">暂无已完成工作人员最终审核的具体法律实体监管登记。品牌名称不等同于持牌法律实体；请按开户地区核对监管机构登记册。</p>:<ul>{(regulatoryRecords??[]).map(record=><li key={record.id}><strong>{record.entity_name}</strong><p>{record.jurisdiction} · {record.regulator_name} · {record.registration_number||"未提供登记编号"}</p><p>{record.authorization_scope||"授权范围未说明"} · 登记状态：{({active:"官方登记显示有效",restricted:"受限制",suspended:"暂停",withdrawn:"撤销",not_found:"未查到",unknown:"未知"} as Record<string,string>)[record.record_status]||record.record_status}</p><p>本站核验标签：{record.verification_status==="verified"?"已最终核验":"官方来源交叉印证，本站最终审核待完成"}</p><p className="muted">最近核对：{record.checked_at?new Date(record.checked_at).toLocaleDateString("zh-CN"):"未记录"} · <a href={record.register_url} target="_blank" rel="noreferrer">监管机构原始登记 ↗</a></p></li>)}</ul>}</article>
  <article className="card"><h2>交易品种</h2><StructuredData value={platform.instruments} emptyText="尚未录入有来源依据的交易品种；不代表平台不提供该市场。"/></article>
  <article className="card"><h2>费用信息</h2><StructuredData value={platform.fees} emptyText="费用资料尚未录入；请勿将空白理解为免费。"/></article>
 </section>
 <section className="card"><h2>官方交易软件下载 / Official Trading Software</h2><p className="muted">仅展示已核验且未过期的官方渠道。请核对平台法律实体、适用地区和系统要求。 / Only verified, non-expired official sources are shown.</p>{downloads.length===0?<p className="muted">暂未收录已核验的官方安装入口。请通过上方平台官网核对，不要使用来历不明的安装包。 / No verified download links are listed yet. Visit the official website above; avoid untrusted installers.</p>:<div className="grid">{(["android","ios","windows","macos","web"] as const).map(device=>{const items=downloads.filter(d=>d.device_type===device);if(!items.length)return null;const names:Record<string,string>={android:"安卓手机 / Android",ios:"苹果手机 / iPhone & iPad",windows:"Windows 电脑",macos:"Mac 电脑 / macOS",web:"网页版 / Web"};return <article className="card" key={device}><h3>{names[device]}</h3>{items.map(d=><p key={d.id}><a href={d.download_url} target="_blank" rel="noopener noreferrer">{d.label_zh} {d.label_en&&"/ "+d.label_en} ↗</a>{d.version_label&&<small> · {d.version_label}</small>}{d.minimum_os&&<small> · 系统要求：{d.minimum_os}</small>}<br/><small>官方来源：<a href={d.official_source_url} target="_blank" rel="noopener noreferrer">核验页面 ↗</a> · 核验时间：{d.verified_at?new Date(d.verified_at).toLocaleDateString("zh-CN"):"未记录"}</small></p>)}</article>})}</div>}</section>
 <section className="card"><h2>执行与风险记录</h2><p>{platform.execution_notes||"暂无已核验的执行说明。"}</p><StructuredData value={Array.isArray(platform.risk_records)?platform.risk_records.filter((item:any)=>["verified","corroborated"].includes(String(item?.verification_status||"").toLowerCase())):[]} emptyText="暂无已完成核验并公开的风险记录。未核验线索不会在公开页面展示；没有公开记录不代表不存在风险。"/></section>
 <section className="card"><h2>监管证据与风险披露 / Regulatory Evidence</h2><p className="muted">交叉印证（corroborated）表示已找到可信来源支持实体或历史记录，不等于工作人员最终核准，也不自动证明当前牌照有效或所有产品均获许可。请分别核对开户实体、司法辖区、登记状态及具体权限。</p>{regulatoryEvidence.length===0?<p className="muted">暂无已公开的监管证据。</p>:<ul>{regulatoryEvidence.map(item=><li key={item.id}><strong>{item.title}</strong>（{item.verification_status==="verified"?"已核验":"交叉印证"}）<p>{item.summary_zh}</p><p className="muted">{item.source_name||"监管来源"} · {item.observed_at?new Date(item.observed_at).toLocaleDateString("zh-CN"):"日期未记录"} · <a href={item.source_url} target="_blank" rel="noreferrer">查看原始证据 ↗</a></p></li>)}</ul>}</section>
 <section className="card"><h2>其他资料来源与证据</h2>{otherEvidence.length===0&&<p className="muted">暂无其他已核验或交叉印证的公开证据。平台提交的待核验资料不会在此展示。</p>}<ul>{otherEvidence.map(item=><li key={item.id}><strong>{item.title}</strong>（{item.evidence_type} · {item.verification_status==="verified"?"已核验":"交叉印证"}）— {item.summary_zh} <a href={item.source_url} target="_blank" rel="noreferrer">来源 ↗</a></li>)}</ul></section>
 <section className="card">
  <h2>用户评价 / User Reviews</h2>
  <p className="muted">评价仅限已登录且完成邮箱验证的用户。提交后进入人工审核，审核通过后才会公开；每个账号对同一平台只能提交一条评价。</p>
  {query.review==="submitted"&&<div className="notice" role="status">评价已提交，等待人工审核。 / Your review was submitted and is pending moderation.</div>}
  {query.review==="verification_required"&&<div className="notice" role="status">请先完成邮箱验证并确保账号状态正常，再提交评价。 / Verify your email and ensure your account is active before submitting.</div>}
  {query.review==="already_submitted"&&<div className="notice" role="status">该账号已经提交过此平台评价。 / This account has already reviewed this platform.</div>}
  {query.review==="error"&&<div className="notice" role="alert">评价提交失败，请稍后重试。 / Review submission failed; please try again later.</div>}
  {query.review==="invalid"&&<div className="notice" role="alert">评价内容不完整或评分无效。 / Please check the rating and review text.</div>}
  {(reviews??[]).length===0&&<p className="muted">目前没有审核通过的用户评价。</p>}
  {(reviews??[]).map(r=><article key={r.id}><strong>{r.title} · {r.rating}/5</strong><p>{r.body}</p></article>)}
  {ownReview?<p className="notice">你已提交评价，当前状态：{({pending:"待审核",approved:"已公开",rejected:"未通过",hidden:"已隐藏"} as Record<string,string>)[ownReview.status]||ownReview.status}。</p>:
    user&&profile?.account_status==="active"&&user.email_confirmed_at?
      <form action={submitPlatformReview} className="form">
        <input type="hidden" name="platform_id" value={platform.id}/>
        <label>评分 / Rating
          <select name="rating" defaultValue="5" required>
            <option value="5">5 · 非常满意</option><option value="4">4 · 满意</option><option value="3">3 · 一般</option><option value="2">2 · 不满意</option><option value="1">1 · 非常不满意</option>
          </select>
        </label>
        <label>标题 / Title<input name="title" minLength={5} maxLength={120} required placeholder="简要概括你的实际使用体验"/></label>
        <label>使用体验 / Your experience<textarea name="body" minLength={20} maxLength={3000} rows={5} required placeholder="请描述实际使用地区、账户类型、交易产品和体验；不要发布未经证实的指控。"/></label>
        <button className="btn" type="submit">提交评价（人工审核） / Submit for moderation</button>
      </form>:
      !user?<p><a href="/login">登录后提交评价 / Sign in to submit a review</a></p>:
      <p className="muted">请先完成邮箱验证并确保账号正常。 / Email verification is required.</p>}
</section>
 </main>;
}
