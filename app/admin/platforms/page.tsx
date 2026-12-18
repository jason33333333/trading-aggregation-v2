import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isOfficialRegulatorSource } from "@/lib/platform-regulatory-source.mjs";

async function requireStaff() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/platforms");
  return { db, user };
}

const evidenceTypes = ["regulation","fees","spread","slippage","withdrawal","complaint","news","company","other"] as const;

async function createPlatform(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const name = String(formData.get("name") || "").trim().slice(0,160);
  const name_en = String(formData.get("name_en") || "").trim().slice(0,160);
  const slug = String(formData.get("slug") || "").trim().toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,100);
  const category = String(formData.get("category") || "");
  const region = String(formData.get("region") || "").trim().slice(0,100);
  const website_url = String(formData.get("website_url") || "").trim();
  const description_zh = String(formData.get("description_zh") || "").trim().slice(0,4000);
  const description_en = String(formData.get("description_en") || "").trim().slice(0,4000);
  let validWebsite = false;
  try { validWebsite = !website_url || new URL(website_url).protocol === "https:"; } catch {}
  if (!name || !slug || !["forex","gold","stocks","futures","crypto","other"].includes(category) || !validWebsite) redirect("/admin/platforms?result=invalid");
  const { error } = await db.from("platforms").insert({
    name, name_en: name_en || null, slug, category, region: region || null,
    website_url: website_url || null, description_zh, description_en,
    verification_status: "unverified", published: false, created_by: user.id, updated_by: user.id
  });
  if (error) {
    console.error("[platform admin] create failed", {code:error.code,message:error.message});
    redirect("/admin/platforms?result=save_error");
  }
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=created");
}

async function updatePlatformDetails(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const id = String(formData.get("id") || "").trim();
  const name = String(formData.get("name") || "").trim().slice(0,160);
  const name_en = String(formData.get("name_en") || "").trim().slice(0,160);
  const slug = String(formData.get("slug") || "").trim().toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,100);
  const category = String(formData.get("category") || "");
  const region = String(formData.get("region") || "").trim().slice(0,100);
  const website_url = String(formData.get("website_url") || "").trim();
  const description_zh = String(formData.get("description_zh") || "").trim().slice(0,4000);
  const description_en = String(formData.get("description_en") || "").trim().slice(0,4000);
  let validWebsite = !website_url;
  try { if (website_url) validWebsite = new URL(website_url).protocol === "https:"; } catch {}
  if (!id || !name || !slug || !["forex","gold","stocks","futures","crypto","other"].includes(category) || !validWebsite) {
    redirect("/admin/platforms?result=invalid");
  }
  const { data, error } = await db.from("platforms").update({
    name,name_en:name_en||null,slug,category,region:region||null,website_url:website_url||null,
    description_zh,description_en,updated_by:user.id,updated_at:new Date().toISOString()
  }).eq("id",id).select("id").maybeSingle();
  if (error || !data) {
    console.error("[platform admin] profile edit failed",{code:error?.code,message:error?.message});
    redirect("/admin/platforms?result=save_error");
  }
  await db.from("admin_audit_logs").insert({
    actor_id:user.id,action:"platform_profile_updated",target_type:"platform",target_id:id,
    details:{fields_updated:["name","name_en","slug","category","region","website_url","description_zh","description_en"]}
  });
  revalidatePath("/admin/platforms");revalidatePath("/platforms");revalidatePath("/platforms/"+slug);
  redirect("/admin/platforms?result=profile_updated");
}

async function createEvidence(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const platformId = String(formData.get("platform_id") || "");
  const evidenceType = String(formData.get("evidence_type") || "");
  const title = String(formData.get("title") || "").trim().slice(0,240);
  const sourceName = String(formData.get("source_name") || "").trim().slice(0,160);
  const sourceUrl = String(formData.get("source_url") || "").trim();
  const summaryZh = String(formData.get("summary_zh") || "").trim().slice(0,3000);
  const summaryEn = String(formData.get("summary_en") || "").trim().slice(0,3000);
  let validUrl = false;
  try { const u = new URL(sourceUrl); validUrl = u.protocol === "https:"; } catch {}
  if (!platformId || !title || !evidenceTypes.includes(evidenceType as typeof evidenceTypes[number]) || !validUrl) redirect("/admin/platforms?result=evidence_invalid");
  const { data: platform } = await db.from("platforms").select("id").eq("id",platformId).maybeSingle();
  if (!platform) redirect("/admin/platforms?result=evidence_invalid");
  const { error } = await db.from("platform_evidence").insert({
    platform_id:platformId, evidence_type:evidenceType, title, source_name:sourceName || null,
    source_url:sourceUrl, summary_zh:summaryZh, summary_en:summaryEn,
    verification_status:"unverified", submitted_by:user.id
  });
  if (error) {
    console.error("[platform admin] evidence create failed",{code:error.code,message:error.message});
    redirect("/admin/platforms?result=evidence_error");
  }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_evidence_added",target_type:"platform",target_id:platformId,details:{evidence_type:evidenceType,title,source_url:sourceUrl}});
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=evidence_created");
}

async function reviewEvidence(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const evidenceId = String(formData.get("evidence_id") || "");
  const platformId = String(formData.get("platform_id") || "");
  const decision = String(formData.get("decision") || "");
  if (!evidenceId || !platformId || !["verified","corroborated","disputed","unverified"].includes(decision)) redirect("/admin/platforms?result=invalid");
  const { data, error } = await db.from("platform_evidence").update({
    verification_status:decision, reviewed_by:user.id, reviewed_at:new Date().toISOString()
  }).eq("id",evidenceId).eq("platform_id",platformId).select("id").maybeSingle();
  if (error || !data) {
    console.error("[platform admin] evidence review failed",{code:error?.code,message:error?.message});
    redirect("/admin/platforms?result=evidence_error");
  }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_evidence_reviewed",target_type:"platform_evidence",target_id:evidenceId,details:{platform_id:platformId,decision}});
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=evidence_reviewed");
}

async function createRegulatoryRecord(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const platformId = String(formData.get("platform_id") || "");
  const entityName = String(formData.get("entity_name") || "").trim().slice(0,240);
  const jurisdiction = String(formData.get("jurisdiction") || "").trim().slice(0,120);
  const regulatorName = String(formData.get("regulator_name") || "").trim().slice(0,200);
  const registrationNumber = String(formData.get("registration_number") || "").trim().slice(0,160);
  const registerUrl = String(formData.get("register_url") || "").trim();
  const authorizationScope = String(formData.get("authorization_scope") || "").trim().slice(0,2000);
  const recordStatus = String(formData.get("record_status") || "unknown");
  let validUrl = false;
  try { validUrl = new URL(registerUrl).protocol === "https:"; } catch {}
  if (!platformId || entityName.length<2 || jurisdiction.length<2 || regulatorName.length<2 ||
      !registrationNumber || !validUrl || !["active","restricted","suspended","withdrawn","not_found","unknown"].includes(recordStatus)) {
    redirect("/admin/platforms?result=license_record_incomplete");
  }
  const { error } = await db.from("platform_regulatory_records").insert({
    platform_id:platformId, entity_name:entityName, jurisdiction, regulator_name:regulatorName,
    registration_number:registrationNumber, register_url:registerUrl, authorization_scope:authorizationScope,
    record_status:recordStatus, verification_status:"unverified", created_by:user.id
  });
  if (error) {
    console.error("[platform admin] regulatory record create failed",{code:error.code,message:error.message});
    redirect("/admin/platforms?result=license_record_error");
  }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_license_record_added",target_type:"platform",target_id:platformId,details:{entity_name:entityName,regulator_name:regulatorName,registration_number:registrationNumber,register_url:registerUrl}});
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=license_record_created");
}

async function reviewRegulatoryRecord(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const recordId = String(formData.get("record_id") || "");
  const platformId = String(formData.get("platform_id") || "");
  const decision = String(formData.get("decision") || "");
  const recordStatus = String(formData.get("record_status") || "");
  const reviewNote = String(formData.get("review_note") || "").trim().slice(0,1000);
  const allowedStatuses = ["active","restricted","suspended","withdrawn","not_found","unknown"];
  if (!recordId || !platformId || !["verified","corroborated","unverified"].includes(decision) || !allowedStatuses.includes(recordStatus)) {
    redirect("/admin/platforms?result=invalid");
  }
  if (decision === "verified" && reviewNote.length < 8) redirect("/admin/platforms?result=license_record_incomplete");
  const { data: record, error: readError } = await db.from("platform_regulatory_records")
    .select("id,entity_name,regulator_name,registration_number,register_url,authorization_scope,record_status,notes")
    .eq("id",recordId).eq("platform_id",platformId).maybeSingle();
  if (readError || !record) redirect("/admin/platforms?result=license_record_error");
  if (decision === "verified") {
    let validOfficialRecord = false;
    try {
      const url = new URL(record.register_url || "");
      validOfficialRecord = url.protocol === "https:" && !!record.entity_name?.trim() &&
        !!record.regulator_name?.trim() && !!record.registration_number?.trim() &&
        !!record.authorization_scope?.trim() && recordStatus === "active" &&
        isOfficialRegulatorSource(record.regulator_name, record.register_url);
    } catch {}
    if (!validOfficialRecord) redirect("/admin/platforms?result=license_record_incomplete");
  }
  const now = new Date().toISOString();
  const notes = reviewNote
    ? (String(record.notes || "") + "\nManual review: " + reviewNote).slice(0,2000)
    : record.notes;
  const { error } = await db.from("platform_regulatory_records").update({
    record_status:recordStatus, verification_status:decision, notes,
    checked_at:now, source_checked_at:now, reviewed_by:user.id,
    reviewed_at:now, updated_at:now
  }).eq("id",recordId).eq("platform_id",platformId);
  if (error) {
    console.error("[platform admin] regulatory review failed",{code:error.code,message:error.message});
    redirect("/admin/platforms?result=license_record_error");
  }
  await db.from("admin_audit_logs").insert({
    actor_id:user.id,action:"platform_license_record_reviewed",
    target_type:"platform_regulatory_record",target_id:recordId,
    details:{platform_id:platformId,decision,record_status:recordStatus,review_note_present:!!reviewNote}
  });
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=license_record_reviewed");
}

async function updatePlatform(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const id = String(formData.get("id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").trim().slice(0,1000);
  if (!id || !["under_review","partially_verified","verified","unverified","unpublish"].includes(decision)) redirect("/admin/platforms?result=invalid");
  if (decision === "verified") {
    const { data: licenseRecords, error: licenseError } = await db.from("platform_regulatory_records")
      .select("id").eq("platform_id",id).eq("record_status","active")
      .eq("verification_status","verified").limit(1);
    if (licenseError || !licenseRecords?.length) redirect("/admin/platforms?result=license_required");
  }
  const update: Record<string, unknown> = { updated_by:user.id };
  if (decision === "unpublish") update.published = false;
  else {
    update.verification_status = decision;
    update.published = decision === "verified";
    if (decision === "verified") update.last_verified_at = new Date().toISOString();
  }
  const { data, error } = await db.from("platforms").update(update).eq("id",id).select("id").maybeSingle();
  if (error || !data) {
    console.error("[platform admin] update failed", {code:error?.code,message:error?.message});
    redirect("/admin/platforms?result=update_error");
  }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_status_changed",target_type:"platform",target_id:id,details:{decision,note}});
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=updated");
}

export default async function AdminPlatforms({searchParams}:{searchParams:Promise<{result?:string}>}) {
  const {db}=await requireStaff();
  const {result}=await searchParams;
  const {data:platforms,error}=await db.from("platforms")
    .select("id,name,name_en,slug,category,region,verification_status,published,last_verified_at,website_url,description_zh,description_en,created_at")
    .order("updated_at",{ascending:false}).limit(200);
  const evidenceByPlatform = new Map<string, any[]>();
  const regulatoryByPlatform = new Map<string, any[]>();
  for (const p of platforms ?? []) {
    const [{data:evidenceData},{data:regulatoryData}] = await Promise.all([
      db.from("platform_evidence").select("id,evidence_type,title,source_name,source_url,verification_status,observed_at,reviewed_at")
        .eq("platform_id",p.id).order("observed_at",{ascending:false}).limit(30),
      db.from("platform_regulatory_records").select("id,entity_name,jurisdiction,regulator_name,registration_number,register_url,authorization_scope,record_status,verification_status,checked_at")
        .eq("platform_id",p.id).order("checked_at",{ascending:false}).limit(20)
    ]);
    evidenceByPlatform.set(p.id,evidenceData ?? []);
    regulatoryByPlatform.set(p.id,regulatoryData ?? []);
  }
  const messages:Record<string,string>={
    created:"档案已创建，当前为未核验草稿。",profile_updated:"档案基本资料已保存；发布和核验状态未被自动更改。",updated:"档案状态已更新。",
    invalid:"提交内容无效，请检查字段。",save_error:"保存失败，可能是 slug 重复或数据库字段尚未迁移。",
    update_error:"状态更新失败，请检查数据库权限和日志。",
    evidence_invalid:"证据资料无效，请填写 HTTPS 来源链接和有效类型。",
    evidence_error:"证据保存或审核失败，请检查数据库权限和日志。",
    evidence_created:"证据已登记，当前仍为未核验状态。",
    evidence_reviewed:"证据核验状态已更新。",
    evidence_required:"发布需要核验依据。",
    license_required:"不能按“官方牌照已核验”发布：请先核对并审核通过一条有效、官方来源的持牌法律实体记录。没有用户数或交易量不影响发布。",
    license_record_reviewed:"监管牌照记录审核状态已更新。",
    license_record_created:"政府监管牌照记录已登记，当前为待核验状态。",
    license_record_incomplete:"不能标记为已核验：必须选择有效状态、填写人工核验备注，并具备法律实体、监管机构、牌照编号、授权范围及匹配的官方来源域名。",
    license_record_error:"监管牌照记录审核失败，请检查数据库权限和日志。"
  };
  const typeLabels:Record<string,string>={regulation:"监管注册",fees:"费用",spread:"点差",slippage:"滑点",withdrawal:"出入金",complaint:"投诉",news:"新闻",company:"公司实体",other:"其他"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">PLATFORM RESEARCH</span><h1>全球平台档案管理</h1><p className="muted">以政府/法定监管机构登记的有效牌照作为公开核验门槛；用户数、交易量等经营数据缺失不阻止发布，缺失项在前台标注“未公开/暂无可核验数据”。</p></div><span className="tag">管理员 / 审核员</span></div>
    {result&&messages[result]&&<div className="notice" role="status">{messages[result]}</div>}
    {error&&<div className="notice">读取平台档案失败：{error.message}</div>}
    <section className="card"><h2>新增平台档案</h2><p className="muted">新档案默认不公开、未核验。不要填写推测的监管或费用信息。</p>
      <form action={createPlatform} className="form">
        <div className="grid"><label>平台名称<input name="name" required maxLength={160}/></label><label>英文名称<input name="name_en" maxLength={160}/></label><label>唯一 slug<input name="slug" required pattern="[a-zA-Z0-9-]+" placeholder="example-broker"/></label><label>品类<select name="category" required><option value="forex">外汇</option><option value="gold">黄金</option><option value="stocks">股票</option><option value="futures">期货</option><option value="crypto">加密货币</option><option value="other">其他</option></select></label><label>主要地区<input name="region" maxLength={100} placeholder="例如：英国 / 全球"/></label><label>官网 HTTPS 地址<input name="website_url" type="url" placeholder="https://..."/></label></div>
        <label>中文介绍<textarea name="description_zh" rows={3} maxLength={4000}/></label><label>英文介绍<textarea name="description_en" rows={3} maxLength={4000}/></label>
        <button className="btn" type="submit">保存为未核验草稿</button>
      </form>
    </section>
    <section><h2>现有档案（最近更新优先）</h2>{!platforms?.length?<div className="notice">暂无平台档案。</div>:<div className="grid">{platforms.map(p=>{
      const evidence=evidenceByPlatform.get(p.id)??[];
      return <article className="card" key={p.id}>
        <span className="tag">{p.category} · {p.region||"地区待补充"}</span><h3>{p.name}{p.name_en&&<small> / {p.name_en}</small>}</h3><p className="muted">/{p.slug} · {p.verification_status} · {p.published?"公开":"未公开"}</p>{p.website_url&&<p><a href={p.website_url} target="_blank" rel="noreferrer">官网来源 ↗</a></p>}
        <details><summary>编辑档案基本资料</summary><form action={updatePlatformDetails} className="form">
          <input type="hidden" name="id" value={p.id}/>
          <label>平台/法律实体名称<input name="name" required maxLength={160} defaultValue={p.name}/></label>
          <label>英文名称<input name="name_en" maxLength={160} defaultValue={p.name_en||""}/></label>
          <label>唯一 slug<input name="slug" required maxLength={100} pattern="[a-zA-Z0-9-]+" defaultValue={p.slug}/></label>
          <label>品类<select name="category" defaultValue={p.category}><option value="forex">外汇</option><option value="gold">黄金</option><option value="stocks">股票</option><option value="futures">期货</option><option value="crypto">加密货币</option><option value="other">其他/待分类</option></select></label>
          <label>司法辖区/地区<input name="region" maxLength={100} defaultValue={p.region||""}/></label>
          <label>官方网站 HTTPS<input name="website_url" type="url" defaultValue={p.website_url||""} placeholder="https://..."/></label>
          <label>中文介绍<textarea name="description_zh" rows={3} maxLength={4000} defaultValue={p.description_zh||""}/></label>
          <label>英文介绍<textarea name="description_en" rows={3} maxLength={4000} defaultValue={p.description_en||""}/></label>
          <button className="btn" type="submit">保存基本资料</button>
        </form></details>
        <h4>政府监管牌照记录（{(regulatoryByPlatform.get(p.id)??[]).length}）</h4>
        {!(regulatoryByPlatform.get(p.id)??[]).length&&<p className="muted">暂无结构化牌照记录。请先由官方监管来源采集并登记；不得仅凭品牌名称推定持牌。</p>}
        {(regulatoryByPlatform.get(p.id)??[]).map(record=><div className="notice" key={record.id}>
          <strong>{record.entity_name}</strong>
          <p className="muted">{record.regulator_name} · {record.jurisdiction} · 牌照/登记编号：{record.registration_number||"缺失"} · 状态：{record.record_status} · 核验：{record.verification_status}</p>
          <p>{record.authorization_scope||"授权范围未说明"} · <a href={record.register_url} target="_blank" rel="noreferrer">打开监管机构登记来源 ↗</a></p>
          <form action={reviewRegulatoryRecord} className="form">
            <input type="hidden" name="record_id" value={record.id}/><input type="hidden" name="platform_id" value={p.id}/>
            <label>登记状态<select name="record_status" defaultValue={record.record_status}>
              <option value="active">有效</option><option value="restricted">受限制</option><option value="suspended">暂停</option><option value="withdrawn">撤销</option><option value="not_found">未查到</option><option value="unknown">未知</option>
            </select></label>
            <label>人工核验备注<input name="review_note" maxLength={1000} placeholder="核验官方登记原文、许可范围及当前状态；确认有效时至少填写8个字符"/></label>
            <div className="actions">
              <button className="btn" name="decision" value="verified">确认官方有效牌照</button>
              <button className="btn secondary" name="decision" value="corroborated">交叉印证</button>
              <button className="btn secondary" name="decision" value="unverified">重置待核验</button>
            </div>
          </form>
        </div>)}
        <details><summary>登记政府监管牌照记录</summary><form action={createRegulatoryRecord} className="form">
          <input type="hidden" name="platform_id" value={p.id}/>
          <label>持牌法律实体全称<input name="entity_name" required minLength={2} maxLength={240}/></label>
          <label>司法辖区<input name="jurisdiction" required minLength={2} maxLength={120} placeholder="例如：United Kingdom"/></label>
          <label>政府/法定监管机构<input name="regulator_name" required minLength={2} maxLength={200}/></label>
          <label>牌照/登记编号<input name="registration_number" required maxLength={160}/></label>
          <label>监管机构官方登记页 HTTPS<input name="register_url" type="url" required placeholder="https://监管机构官方域名/..."/></label>
          <label>授权业务范围<textarea name="authorization_scope" rows={2} maxLength={2000} required placeholder="按监管登记原文填写具体获准业务及产品范围"/></label>
          <label>登记状态<select name="record_status" defaultValue="unknown"><option value="active">有效</option><option value="restricted">受限制</option><option value="suspended">暂停</option><option value="withdrawn">撤销</option><option value="not_found">未查到</option><option value="unknown">未知</option></select></label>
          <button className="btn" type="submit">登记为待核验牌照</button>
        </form></details>
        <h4>证据档案（{evidence.length}）</h4>
        {!evidence.length&&<p className="muted">尚无证据。登记官方监管名录、平台法律文件、费用页面等可追溯来源。</p>}
        {evidence.map(item=><div className="notice" key={item.id}>
          <strong>{item.title}</strong><p className="muted">{typeLabels[item.evidence_type]||item.evidence_type} · {item.verification_status} · {item.source_name||"来源机构待填写"}</p>
          <a href={item.source_url} target="_blank" rel="noreferrer">打开原始来源 ↗</a>
          <form action={reviewEvidence} className="form"><input type="hidden" name="evidence_id" value={item.id}/><input type="hidden" name="platform_id" value={p.id}/><div className="actions">
            <button className="btn" name="decision" value="verified">核验属实</button>
            <button className="btn secondary" name="decision" value="corroborated">交叉印证</button>
            <button className="btn secondary" name="decision" value="disputed">存在争议</button>
            <button className="btn secondary" name="decision" value="unverified">重置未核验</button>
          </div></form>
        </div>)}
        <details><summary>登记新证据</summary><form action={createEvidence} className="form">
          <input type="hidden" name="platform_id" value={p.id}/>
          <label>证据类别<select name="evidence_type" required>{Object.entries(typeLabels).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>
          <label>证据标题<input name="title" required maxLength={240} placeholder="例如：监管机构登记记录"/></label>
          <label>来源机构<input name="source_name" maxLength={160} placeholder="例如：FCA / SEC / 平台官方费用页面"/></label>
          <label>原始来源 HTTPS 链接<input name="source_url" type="url" required placeholder="https://..."/></label>
          <label>中文摘要<textarea name="summary_zh" rows={2} maxLength={3000}/></label>
          <label>英文摘要<textarea name="summary_en" rows={2} maxLength={3000}/></label>
          <button className="btn" type="submit">登记为待核验</button>
        </form></details>
        <form action={updatePlatform} className="form"><input type="hidden" name="id" value={p.id}/><label>审核备注<input name="note" maxLength={1000} placeholder="记录核验依据或处理原因"/></label><div className="actions">
          <button className="btn secondary" name="decision" value="under_review">标记审核中</button>
          <button className="btn secondary" name="decision" value="partially_verified">部分核验</button>
          <button className="btn" name="decision" value="verified">官方牌照核验通过并公开</button>
          <button className="btn secondary" name="decision" value="unpublish">下架</button>
        </div></form>
        <p><a href={`/platforms/${p.slug}`}>查看公开详情（若已发布） →</a></p>
      </article>;
    })}</div>}</section>
  </main>;
}
