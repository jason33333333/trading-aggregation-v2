import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { normalizeHttpsHost } from "@/lib/platform-official-domain.mjs";

async function requireStaff() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/platforms");
  return { db, user, role: profile.role };
}

async function submitDomainEvidence(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const platformId = String(formData.get("platform_id") || "").trim();
  const websiteUrl = String(formData.get("website_url") || "").trim();
  const websiteHost = normalizeHttpsHost(websiteUrl);
  const evidenceSourceUrl = String(formData.get("evidence_source_url") || "").trim();
  const evidenceSummary = String(formData.get("evidence_summary") || "").trim().slice(0, 2000);
  let sourceIsHttps = false;
  try { sourceIsHttps = new URL(evidenceSourceUrl).protocol === "https:"; } catch {}
  if (!platformId || !websiteHost || !sourceIsHttps || evidenceSummary.length < 20) {
    redirect("/admin/platform-domains?result=invalid");
  }
  const { data: platform } = await db.from("platforms").select("id,website_url").eq("id", platformId).maybeSingle();
  if (!platform || normalizeHttpsHost(platform.website_url || "") !== websiteHost) {
    redirect("/admin/platform-domains?result=domain_mismatch");
  }
  const { error } = await db.from("platform_official_domain_evidence").insert({
    platform_id: platformId,
    website_host: websiteHost,
    website_url: websiteUrl,
    evidence_source_url: evidenceSourceUrl,
    evidence_summary: evidenceSummary,
    verification_status: "pending",
    submitted_by: user.id
  });
  if (error) {
    console.error("[official domain] evidence insert failed", { code: error.code, message: error.message });
    redirect("/admin/platform-domains?result=save_error");
  }
  await db.from("admin_audit_logs").insert({
    actor_id: user.id,
    action: "platform_official_domain_evidence_submitted",
    target_type: "platform",
    target_id: platformId,
    details: { website_host: websiteHost, evidence_source_url: evidenceSourceUrl }
  });
  revalidatePath("/admin/platform-domains");
  revalidatePath("/platforms");
  redirect("/admin/platform-domains?result=submitted");
}

async function reviewDomainEvidence(formData: FormData) {
  "use server";
  const { db, user, role } = await requireStaff();
  if (role !== "admin") redirect("/admin/platform-domains?result=admin_required");
  const evidenceId = String(formData.get("evidence_id") || "").trim();
  const platformId = String(formData.get("platform_id") || "").trim();
  const decision = String(formData.get("decision") || "");
  const reviewNote = String(formData.get("review_note") || "").trim().slice(0, 1000);
  const expiresRaw = String(formData.get("expires_at") || "").trim();
  const allowed = ["verified", "rejected", "revoked"];
  if (!evidenceId || !platformId || !allowed.includes(decision) || (decision === "verified" && reviewNote.length < 8)) {
    redirect("/admin/platform-domains?result=review_invalid");
  }
  let expiresAt: string | null = null;
  if (expiresRaw) {
    const parsed = new Date(expiresRaw);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) redirect("/admin/platform-domains?result=review_invalid");
    expiresAt = parsed.toISOString();
  }
  const { data: evidence, error: readError } = await db.from("platform_official_domain_evidence")
    .select("id,platform_id,website_host,website_url,evidence_source_url,evidence_summary")
    .eq("id", evidenceId).eq("platform_id", platformId).maybeSingle();
  if (readError || !evidence) redirect("/admin/platform-domains?result=review_error");
  const { data: platform } = await db.from("platforms").select("website_url").eq("id", platformId).maybeSingle();
  if (!platform || normalizeHttpsHost(platform.website_url || "") !== evidence.website_host
    || normalizeHttpsHost(evidence.website_url) !== evidence.website_host) {
    redirect("/admin/platform-domains?result=domain_mismatch");
  }
  const { data, error } = await db.from("platform_official_domain_evidence").update({
    verification_status: decision,
    reviewed_by: user.id,
    reviewed_at: new Date().toISOString(),
    review_note: reviewNote,
    expires_at: expiresAt
  }).eq("id", evidenceId).eq("platform_id", platformId).select("id").maybeSingle();
  if (error || !data) {
    console.error("[official domain] evidence review failed", { code: error?.code, message: error?.message });
    redirect("/admin/platform-domains?result=review_error");
  }
  await db.from("admin_audit_logs").insert({
    actor_id: user.id,
    action: "platform_official_domain_evidence_reviewed",
    target_type: "platform_official_domain_evidence",
    target_id: evidenceId,
    details: { platform_id: platformId, website_host: evidence.website_host, decision, review_note: reviewNote }
  });
  revalidatePath("/admin/platform-domains");
  revalidatePath("/platforms");
  redirect("/admin/platform-domains?result=reviewed");
}

export default async function PlatformOfficialDomainsPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const { db, role } = await requireStaff();
  const params = await searchParams;
  const [{ data: platforms, error: platformError }, { data: evidence, error: evidenceError }] = await Promise.all([
    db.from("platforms").select("id,name,name_en,website_url").not("website_url", "is", null).order("name").limit(1000),
    db.from("platform_official_domain_evidence").select("id,platform_id,website_host,website_url,evidence_source_url,evidence_summary,verification_status,expires_at,review_note,created_at,reviewed_at").order("created_at", { ascending: false }).limit(1000)
  ]);
  const platformMap = new Map((platforms ?? []).map((p: any) => [p.id, p]));
  const messages: Record<string, string> = {
    invalid: "请填写有效的 HTTPS 官网、证据来源和至少 20 个字符的说明。",
    domain_mismatch: "提交官网域名必须与平台档案当前 website_url 的主机名完全一致。",
    save_error: "证据保存失败，请检查唯一性、数据库迁移和权限。",
    submitted: "官网归属证据已登记为待审核，尚未对公众生效。",
    review_invalid: "审核参数无效；核验通过必须填写至少 8 个字符的审核说明，过期时间必须是未来时间。",
    review_error: "审核失败，请检查记录和权限。",
    reviewed: "审核结果已保存，并已刷新公开目录缓存。",
    admin_required: "只有处于 active 状态的管理员可以核验、驳回或撤销官网归属证据；审核员可提交证据并查看队列。"
  };
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">OFFICIAL DOMAIN EVIDENCE</span><h1>品牌官网域名核验</h1><p className="muted">HTTPS 只证明连接加密，不证明网站属于某品牌。只有管理员审核通过、证据来源能支持品牌与域名关联、且域名与平台档案精确匹配的记录，才可用于公开目录。</p></div><span className="tag">管理员 / 审核员</span></div>
    {params.result && messages[params.result] && <div className="notice" role="status">{messages[params.result]}</div>}
    {platformError && <div className="notice">平台档案读取失败：{platformError.message}</div>}
    {evidenceError && <div className="notice">官网证据读取失败：{evidenceError.message}</div>}
    <section className="card"><h2>登记官网归属证据</h2><p className="muted">证据来源必须明确支持品牌与官网域名的关系，例如品牌法律文件、监管机构资料中明确列出的官网，或可验证的官方声明。仅仅是官网首页、HTTPS 证书或搜索结果不足以单独证明归属。</p>
      <form action={submitDomainEvidence} className="form">
        <label>平台档案<select name="platform_id" required defaultValue=""><option value="" disabled>选择平台</option>{(platforms ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}{p.name_en ? " / "+p.name_en : ""} · {p.website_url}</option>)}</select></label>
        <label>平台官网 HTTPS<input name="website_url" type="url" required placeholder="必须与档案当前官网域名完全匹配"/></label>
        <label>证明品牌—域名关联的来源 HTTPS<input name="evidence_source_url" type="url" required placeholder="官方法律文件 / 监管资料 / 可验证声明"/></label>
        <label>证据说明<textarea name="evidence_summary" required minLength={20} maxLength={2000} rows={3} placeholder="说明来源中哪项内容将品牌名称与该域名关联起来；不要只写“官网”。"/></label>
        <button className="btn" type="submit">提交待审核证据</button>
      </form>
    </section>
    <section><h2>官网证据审核队列（{(evidence ?? []).length}）</h2>{!(evidence ?? []).length ? <div className="notice">暂无官网归属证据。</div> : <div className="grid">{(evidence ?? []).map((item: any) => {
      const platform: any = platformMap.get(item.platform_id);
      return <article className="card" key={item.id}>
        <span className="tag">{item.verification_status} · {platform?.name || "平台档案不存在"}</span>
        <h3>{item.website_host}</h3>
        <p><a href={item.website_url} target="_blank" rel="noreferrer">打开申报官网 ↗</a> · <a href={item.evidence_source_url} target="_blank" rel="noreferrer">查看归属证据 ↗</a></p>
        <p>{item.evidence_summary}</p>
        <p className="muted">提交：{new Date(item.created_at).toLocaleString("zh-CN")} · 到期：{item.expires_at ? new Date(item.expires_at).toLocaleDateString("zh-CN") : "未设置"}</p>
        {item.review_note && <p>上次审核说明：{item.review_note}</p>}
        {role === "admin" ? <form action={reviewDomainEvidence} className="form">
          <input type="hidden" name="evidence_id" value={item.id}/><input type="hidden" name="platform_id" value={item.platform_id}/>
          <label>审核说明<input name="review_note" required minLength={8} maxLength={1000} placeholder="核验品牌与域名归属的具体证据"/></label>
          <label>核验到期日（可选）<input name="expires_at" type="date"/></label>
          <div className="actions">
            <button className="btn" name="decision" value="verified">核验通过</button>
            <button className="btn secondary" name="decision" value="rejected">驳回</button>
            <button className="btn secondary" name="decision" value="revoked">撤销核验</button>
          </div>
        </form> : <p className="muted">仅 active 管理员可审核官网归属证据。</p>}
      </article>;
    })}</div>}</section>
  </main>;
}
