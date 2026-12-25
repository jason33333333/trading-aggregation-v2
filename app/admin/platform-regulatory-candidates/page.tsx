import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const PAGE_SIZE = 50;
const decisions = ["rejected", "duplicate"] as const;

async function requireStaff() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/platforms");
  }
  return { db, user };
}

async function reviewCandidate(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const id = String(formData.get("candidate_id") || "").trim();
  const decision = String(formData.get("decision") || "");
  if (!id || !decisions.includes(decision as typeof decisions[number])) {
    redirect("/admin/platform-regulatory-candidates?result=invalid");
  }

  const { data, error } = await db.from("platform_regulatory_discovery_candidates")
    .update({ candidate_status: decision, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("candidate_status", "pending_review")
    .select("id,source_key,candidate_name")
    .maybeSingle();

  if (error) {
    console.error("[regulatory candidate review] update failed", { code: error.code, message: error.message });
    redirect("/admin/platform-regulatory-candidates?result=save_error");
  }
  if (!data) redirect("/admin/platform-regulatory-candidates?result=stale");

  // The database trigger writes the authoritative status-change audit event.
  // This metadata-only admin log is supplemental and contains no personal data.
  const { error: auditError } = await db.from("admin_audit_logs").insert({
    actor_id: user.id,
    action: "regulatory_discovery_candidate_reviewed",
    target_type: "platform_regulatory_discovery_candidate",
    target_id: id,
    details: { source_key: data.source_key, decision, candidate_name: String(data.candidate_name).slice(0, 160) }
  });
  if (auditError) {
    console.error("[regulatory candidate review] supplemental admin log failed", { code: auditError.code });
  }

  revalidatePath("/admin/platform-regulatory-candidates");
  revalidatePath("/admin/platform-regulatory");
  redirect("/admin/platform-regulatory-candidates?result=" + decision);
}

async function createDraftFromCandidate(formData: FormData) {
  "use server";
  const { db } = await requireStaff();
  const id = String(formData.get("candidate_id") || "").trim();
  if (!id) redirect("/admin/platform-regulatory-candidates?result=invalid");

  const { data, error } = await db.rpc("create_platform_draft_from_regulatory_candidate", {
    p_candidate_id: id
  });
  if (error) {
    console.error("[regulatory candidate draft] creation failed", { code: error.code, message: error.message });
    redirect("/admin/platform-regulatory-candidates?status=accepted&result=create_error");
  }

  revalidatePath("/admin/platform-regulatory-candidates");
  revalidatePath("/admin/platforms");
  revalidatePath("/admin/platform-regulatory");
  redirect("/admin/platform-regulatory-candidates?status=accepted&result=" + (data?.created ? "draft_created" : data?.linked_existing ? "linked_existing" : "already_linked"));
}

export default async function RegulatoryCandidateReviewPage({
  searchParams
}: {
  searchParams: Promise<{ q?: string; source?: string; activity?: string; page?: string; status?: string; result?: string }>;
}) {
  const { db } = await requireStaff();
  const params = await searchParams;
  const q = String(params.q || "").trim().slice(0, 120);
  const source = String(params.source || "").trim().slice(0, 100);
  const activity = ["investment", "bank", "asset_management", "insurance"].includes(String(params.activity || "")) ? String(params.activity) : "";
  const status = params.status === "accepted" ? "accepted" : "pending_review";
  const requestedPage = Number.parseInt(String(params.page || "1"), 10);
  const page = Number.isFinite(requestedPage) ? Math.max(1, Math.min(10000, requestedPage)) : 1;
  const offset = (page - 1) * PAGE_SIZE;

  let candidateQuery = db.from("platform_regulatory_discovery_candidates")
     .select("id,source_key,regulator_name,jurisdiction,candidate_name,legal_entity_name,registration_number,permitted_activities,evidence_quote,source_url,candidate_status,first_seen_at,last_seen_at,platform_name,licence_date,linked_platform_id", { count: "exact" })
    .eq("candidate_status", status)
    .order("last_seen_at", { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);
  if (status === "accepted") candidateQuery = candidateQuery.is("linked_platform_id", null);
  if (q) candidateQuery = candidateQuery.ilike("candidate_name", "%" + q + "%");
  if (source) candidateQuery = candidateQuery.eq("source_key", source);
  // Indicative text filters only; they do not determine regulatory eligibility.
  if (activity === "investment") candidateQuery = candidateQuery.or("permitted_activities.ilike.%investment service%,permitted_activities.ilike.%broker%,permitted_activities.ilike.%dealing%,permitted_activities.ilike.%execution of orders%,permitted_activities.ilike.%financial instrument%");
  if (activity === "bank") candidateQuery = candidateQuery.or("permitted_activities.ilike.%bank%,permitted_activities.ilike.%deposit%,permitted_activities.ilike.%banca%,permitted_activities.ilike.%credit institution%");
  if (activity === "asset_management") candidateQuery = candidateQuery.or("permitted_activities.ilike.%asset management%,permitted_activities.ilike.%portfolio management%,permitted_activities.ilike.%fund management%,permitted_activities.ilike.%AIFM%,permitted_activities.ilike.%UCITS%");
  if (activity === "insurance") candidateQuery = candidateQuery.or("permitted_activities.ilike.%insurance%,permitted_activities.ilike.%insurer%,permitted_activities.ilike.%assicurazione%,permitted_activities.ilike.%versicherung%");

  const [{ data: candidates, error, count }, { data: sources, error: sourceError }] = await Promise.all([
    candidateQuery,
    db.from("platform_regulatory_sources").select("source_key,regulator_name").order("regulator_name")
  ]);

  const [pendingCountQuery, acceptedCountQuery] = await Promise.all([
    db.from("platform_regulatory_discovery_candidates").select("id", { count: "exact", head: true }).eq("candidate_status", "pending_review"),
    db.from("platform_regulatory_discovery_candidates").select("id", { count: "exact", head: true }).eq("candidate_status", "accepted").is("linked_platform_id", null)
  ]);
  const pendingCount = pendingCountQuery.count ?? 0;
  const acceptedCount = acceptedCountQuery.count ?? 0;
  const pageCount = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const messages: Record<string, string> = {
    accepted: "已接受该监管候选线索。注意：接受候选不等于平台已核验或已公开。",
    rejected: "已将该候选标记为不采纳。",
    duplicate: "已将该候选标记为重复项。",
    draft_created: "已创建待核验平台档案。它尚未公开，也不会进入排名。",
    linked_existing: "已将候选关联到已有平台档案，未创建重复档案。",
    already_linked: "该候选已经关联平台档案。",
    create_error: "创建待核验档案失败，请检查权限和数据库日志。",
    invalid: "提交无效，请刷新后重试。",
    stale: "该候选已被其他审核操作处理，请刷新列表。",
    save_error: "候选状态更新失败，请检查权限和数据库日志。"
  };

  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a> · <a href="/admin/platform-regulatory">监管登记核验 →</a></p>
    <div className="admin-heading">
      <div>
        <span className="section-kicker">REGULATORY DISCOVERY REVIEW</span>
        <h1>监管发现候选复核</h1>
        <p className="muted">审核官方监管来源发现的法律实体。接受候选会创建一个未公开、待核验的档案；只有完成独立核验后才能发布。</p>
      </div>
      <span className="tag">授权人员专用</span>
    </div>
    {params.result && messages[params.result] && <div className="notice" role="status">{messages[params.result]}</div>}
    <section className="grid">
      <article className="card"><p className="muted">待复核候选</p><h2>{pendingCount.toLocaleString("en-US")}</h2></article>
      <article className="card"><p className="muted">已接受、待建档</p><h2>{acceptedCount.toLocaleString("en-US")}</h2></article>
      <article className="card"><p className="muted">每页显示</p><h2>{PAGE_SIZE}</h2></article>
    </section>
    <div className="notice">
      <strong>审核边界：</strong>“创建待核验档案”只建立未发布记录，不代表已确认平台身份或有效牌照。必须另行核对官方登记原文、法律实体、授权活动、牌照状态及其是否实际提供交易服务。资产管理、银行、投资顾问等机构不能仅凭名称自动归类为交易平台。
    </div>
    <section className="card">
      <h2>筛选候选</h2>
      {sourceError && <div className="notice">监管来源列表读取失败：{sourceError.message}</div>}
      <form method="get" className="form">
        <label>审核状态<select name="status" defaultValue={status}>
          <option value="pending_review">待复核候选</option>
          <option value="accepted">已接受、待建档</option>
        </select></label>
        <label>候选名称搜索<input name="q" defaultValue={q} maxLength={120} placeholder="按候选法律实体名称搜索" /></label>
        <label>许可活动（关键词筛选）<select name="activity" defaultValue={activity}>
          <option value="">全部许可活动</option>
          <option value="investment">投资服务 / 经纪 / 订单执行</option>
          <option value="bank">银行 / 存款 / 信贷</option>
          <option value="asset_management">资产 / 基金 / 投资组合管理</option>
          <option value="insurance">保险</option>
        </select></label>
        <label>监管来源<select name="source" defaultValue={source}>
          <option value="">全部监管来源</option>
          {(sources ?? []).map(item => <option key={item.source_key} value={item.source_key}>{item.regulator_name} · {item.source_key}</option>)}
        </select></label>
        <button className="btn" type="submit">筛选</button>
        <a className="btn secondary" href="/admin/platform-regulatory-candidates">清除筛选</a>
      </form>
    </section>
    {error && <div className="notice">候选队列读取失败：{error.message}</div>}
    {!error && (!candidates || candidates.length === 0) && <div className="notice">当前筛选条件下没有待复核候选。</div>}
    <section className="grid">
      {(candidates ?? []).map(candidate => <article className="card" key={candidate.id}>
        <span className="tag">{candidate.jurisdiction} · {candidate.source_key}</span>
        <h3>{candidate.candidate_name}</h3>
        {candidate.platform_name && <p><strong>可能对应品牌：</strong>{candidate.platform_name}</p>}
        <p><strong>法律实体：</strong>{candidate.legal_entity_name || "尚未单独识别"}</p>
        <p><strong>监管机构：</strong>{candidate.regulator_name} · <strong>登记编号：</strong>{candidate.registration_number || "未提供"}</p>
        {candidate.licence_date && <p><strong>登记/牌照日期：</strong>{candidate.licence_date}</p>}
        <p><strong>许可活动：</strong>{candidate.permitted_activities || "来源未提供结构化许可活动"}</p>
        <blockquote>{candidate.evidence_quote || "来源未提供摘录，请打开原始登记链接核对。"}</blockquote>
        <p><a href={candidate.source_url} target="_blank" rel="noreferrer">打开官方来源原文 ↗</a></p>
        <p className="muted">首次发现：{new Date(candidate.first_seen_at).toLocaleString("zh-CN")} · 最近发现：{new Date(candidate.last_seen_at).toLocaleString("zh-CN")}</p>
        <form action={createDraftFromCandidate} className="form">
          <input type="hidden" name="candidate_id" value={candidate.id} />
          <button className="btn" type="submit">{status === "accepted" ? "创建待核验平台档案" : "接受并创建待核验档案"}</button>
        </form>
        {status === "pending_review" && <form action={reviewCandidate} className="form">
          <input type="hidden" name="candidate_id" value={candidate.id} />
          <div className="actions">
            <button className="btn secondary" name="decision" value="duplicate">标记重复</button>
            <button className="btn secondary" name="decision" value="rejected">不采纳</button>
          </div>
        </form>}
      </article>)}
    </section>
    <nav className="actions" aria-label="候选分页">
      {page > 1 && <a className="btn secondary" href={"/admin/platform-regulatory-candidates?" + new URLSearchParams({ ...(q ? { q } : {}), ...(source ? { source } : {}), ...(activity ? { activity } : {}), status, page: String(page - 1) })}>上一页</a>}
      <span className="muted">第 {page} / {pageCount} 页</span>
      {page < pageCount && <a className="btn secondary" href={"/admin/platform-regulatory-candidates?" + new URLSearchParams({ ...(q ? { q } : {}), ...(source ? { source } : {}), ...(activity ? { activity } : {}), status, page: String(page + 1) })}>下一页</a>}
    </nav>
  </main>;
}
