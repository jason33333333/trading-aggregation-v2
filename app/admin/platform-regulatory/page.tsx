import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function requireStaff() {
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user) redirect("/login");
  const {data:profile}=await db.from("profiles").select("role,account_status").eq("id",user.id).maybeSingle();
  if(!profile||!["admin","moderator"].includes(profile.role)||profile.account_status!=="active") redirect("/platforms");
  return {db,user};
}
const recordStatuses=["active","restricted","suspended","withdrawn","not_found","unknown"] as const;
const decisions=["verified","corroborated","disputed","unverified"] as const;

async function addRecord(formData:FormData) {
  "use server";
  const {db,user}=await requireStaff();
  const platformId=String(formData.get("platform_id")||"");
  const entityName=String(formData.get("entity_name")||"").trim().slice(0,240);
  const jurisdiction=String(formData.get("jurisdiction")||"").trim().slice(0,120);
  const regulator=String(formData.get("regulator_name")||"").trim().slice(0,200);
  const number=String(formData.get("registration_number")||"").trim().slice(0,160);
  const url=String(formData.get("register_url")||"").trim();
  const scope=String(formData.get("authorization_scope")||"").trim().slice(0,2000);
  const status=String(formData.get("record_status")||"unknown");
  let valid=false; try { valid=new URL(url).protocol==="https:"; } catch {}
  if(!platformId||entityName.length<2||jurisdiction.length<2||regulator.length<2||!valid||!recordStatuses.includes(status as typeof recordStatuses[number])) redirect("/admin/platform-regulatory?result=invalid");
  const {data,error}=await db.from("platform_regulatory_records").insert({
    platform_id:platformId,entity_name:entityName,jurisdiction,regulator_name:regulator,
    registration_number:number,register_url:url,authorization_scope:scope,record_status:status,
    verification_status:"unverified",created_by:user.id
  }).select("id").maybeSingle();
  if(error||!data) { console.error("[platform regulatory] create failed",{code:error?.code,message:error?.message}); redirect("/admin/platform-regulatory?result=save_error"); }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_regulatory_record_added",target_type:"platform",target_id:platformId,details:{entity_name:entityName,jurisdiction,regulator,registration_number:number,register_url:url}});
  revalidatePath("/admin/platform-regulatory"); revalidatePath("/platforms");
  redirect("/admin/platform-regulatory?result=created");
}

async function reviewRecord(formData:FormData) {
  "use server";
  const {db,user}=await requireStaff();
  const id=String(formData.get("record_id")||"");
  const platformId=String(formData.get("platform_id")||"");
  const decision=String(formData.get("decision")||"");
  const note=String(formData.get("review_note")||"").trim().slice(0,1000);
  if(!id||!platformId||!decisions.includes(decision as typeof decisions[number])||(decision==="verified"&&note.length<8)) redirect("/admin/platform-regulatory?result=invalid");
  const reviewedAt=new Date().toISOString();
  const {data,error}=await db.from("platform_regulatory_records").update({
    verification_status:decision,notes:note,reviewed_by:user.id,reviewed_at:reviewedAt,
    checked_at:decision==="verified"?reviewedAt:null,
    source_checked_at:decision==="verified"?reviewedAt:null
  }).eq("id",id).eq("platform_id",platformId).select("id").maybeSingle();
  if(error||!data) { console.error("[platform regulatory] review failed",{code:error?.code,message:error?.message}); redirect("/admin/platform-regulatory?result=review_error"); }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_regulatory_record_reviewed",target_type:"platform_regulatory_record",target_id:id,details:{platform_id:platformId,decision,note}});
  revalidatePath("/admin/platform-regulatory"); revalidatePath("/platforms");
  redirect("/admin/platform-regulatory?result=reviewed");
}

export default async function PlatformRegulatoryAdmin({searchParams}:{searchParams:Promise<{result?:string}>}) {
  const {db}=await requireStaff();
  const {result}=await searchParams;
  const [{data:platforms,error:platformError},{data:records,error:recordError},{data:researchRuns,error:researchRunsError}]=await Promise.all([
    db.from("platforms").select("id,name,name_en,slug").order("name").limit(500),
    db.from("platform_regulatory_records").select("id,platform_id,entity_name,jurisdiction,regulator_name,registration_number,register_url,authorization_scope,record_status,verification_status,checked_at,reviewed_at,notes").order("created_at",{ascending:false}).limit(1000),
    db.from("platform_profile_research_runs").select("id,status,started_at,finished_at,platforms_scanned,pages_scanned,evidence_added,regulatory_candidates_added,failed_pages,ai_extraction_status,ai_model,results").order("started_at",{ascending:false}).limit(8)
  ]);
  const names=new Map((platforms??[]).map(p=>[p.id,p.name]));
  const messages:Record<string,string>={created:"监管登记已保存为待核验记录。",reviewed:"核验决定已保存。",invalid:"请检查必填字段和 HTTPS 官方登记链接。",save_error:"保存失败，请检查数据库迁移和权限。",review_error:"核验状态更新失败。"};
  const statusNames:Record<string,string>={active:"有效",restricted:"受限制",suspended:"暂停",withdrawn:"撤销",not_found:"未查到",unknown:"未知"};
  const verifyNames:Record<string,string>={unverified:"待核验",verified:"已核验",corroborated:"交叉印证",disputed:"有争议"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">REGULATORY REGISTER CHECKS</span><h1>监管登记核验</h1><p className="muted">逐一核对具体法律实体、司法辖区、监管机构和登记编号。品牌名或集团名不能代替开户实体。</p></div><span className="tag">授权人员专用</span></div>
    {result&&messages[result]&&<div className="notice" role="status">{messages[result]}</div>}
    {platformError&&<div className="notice">平台列表读取失败：{platformError.message}</div>}
    {recordError&&<div className="notice">监管记录读取失败：{recordError.message}</div>}
    <section className="card">
      <h2>AI 管家 · 自动监管研究</h2>
      <p className="muted">研究 Worker 每日定时运行。AI 只从平台官方网页提取法律实体、牌照编号和监管线索，并将候选项保存为待核验记录；它不会查询结果未证实的牌照状态，也不会自动公开监管结论。</p>
      {researchRunsError&&<div className="notice">研究运行记录暂时不可读取：{researchRunsError.message}</div>}
      {!researchRunsError&&!researchRuns?.length&&<div className="notice">尚无 AI 监管研究运行记录。下一次定时任务运行后会显示结果。</div>}
      {!!researchRuns?.length&&<div className="grid">{researchRuns.map(run=>{
        const runResults=Array.isArray(run.results)?run.results as Array<Record<string,unknown>>:[];
        const statusLabel:Record<string,string>={running:"运行中",succeeded:"成功",partial:"部分完成",failed:"失败"};
        return <article className="card" key={run.id}>
          <span className="tag">{statusLabel[run.status]||run.status}</span>
          <h3>{new Date(run.started_at).toLocaleString("zh-CN")}</h3>
          <p>扫描平台：{run.platforms_scanned} · 页面：{run.pages_scanned} · 官网线索：{run.evidence_added} · 监管候选：{run.regulatory_candidates_added} · 失败页面：{run.failed_pages}</p>
          <p className="muted">AI：{run.ai_extraction_status||"未运行"} · 模型：{run.ai_model||"—"}</p>
          {runResults.map((item,index)=><p key={index} className="muted">{String(item.platform||"平台")}：新增待核验监管候选 {Number(item.regulatory_candidates_added||0)}；AI 状态 {String(item.ai_extraction_status||"未知")}</p>)}
        </article>;
      })}</div>}
    </section>
    <section className="card"><h2>新增监管登记线索</h2><p className="muted">必须使用监管机构官方登记册或监管机构正式公告的 HTTPS 链接。新记录默认待核验，不会立即公开。</p>
      <form action={addRecord} className="form">
        <label>对应平台<select name="platform_id" required>{(platforms??[]).map(p=><option key={p.id} value={p.id}>{p.name}{p.name_en?" / "+p.name_en:""}</option>)}</select></label>
        <div className="grid"><label>法律实体完整名称<input name="entity_name" required maxLength={240} placeholder="必须与监管登记册一致"/></label><label>司法辖区 / 开户地区<input name="jurisdiction" required maxLength={120} placeholder="例如：英国、澳大利亚、美国"/></label><label>监管机构<input name="regulator_name" required maxLength={200} placeholder="例如：FCA、ASIC、CFTC"/></label><label>登记编号<input name="registration_number" maxLength={160}/></label><label>登记状态<select name="record_status">{Object.entries(statusNames).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></div>
        <label>监管授权范围<input name="authorization_scope" maxLength={2000} placeholder="以监管登记册原文为准"/></label>
        <label>官方登记册原始链接<input name="register_url" type="url" required placeholder="https://监管机构官方域名/..."/></label>
        <button className="btn" type="submit">保存待核验记录</button>
      </form>
    </section>
    <section><h2>登记记录（{records?.length??0}）</h2>{!records?.length?<div className="notice">尚无监管登记线索。添加后在此逐条复核。</div>:<div className="grid">{records.map(r=><article className="card" key={r.id}>
      <span className="tag">{verifyNames[r.verification_status]||r.verification_status} · {statusNames[r.record_status]||r.record_status}</span>
      <h3>{r.entity_name}</h3><p>{names.get(r.platform_id)||"未知平台"} · {r.jurisdiction}</p><p><strong>{r.regulator_name}</strong> · {r.registration_number||"未提供编号"}</p><p>{r.authorization_scope||"未记录授权范围"}</p><p><a href={r.register_url} target="_blank" rel="noreferrer">打开监管机构原始登记 ↗</a></p>
      <p className="muted">官方登记核验时间：{r.checked_at?new Date(r.checked_at).toLocaleString("zh-CN"):"尚未核验"} · 最近审核：{r.reviewed_at?new Date(r.reviewed_at).toLocaleString("zh-CN"):"尚未审核"}</p>
      <form action={reviewRecord} className="form"><input type="hidden" name="record_id" value={r.id}/><input type="hidden" name="platform_id" value={r.platform_id}/><label>审核备注<input name="review_note" required maxLength={1000} defaultValue={r.notes||""} placeholder="记录实体匹配依据、授权范围及核验日期"/></label><div className="actions"><button className="btn" name="decision" value="verified">核验通过并公开</button><button className="btn secondary" name="decision" value="corroborated">交叉印证</button><button className="btn secondary" name="decision" value="disputed">存在争议</button><button className="btn secondary" name="decision" value="unverified">重置待核验</button></div></form>
    </article>)}</div>}</section>
  </main>;
}
