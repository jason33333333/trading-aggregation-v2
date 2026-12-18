import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const PAGE_SIZE = 50;

async function requireStaff() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }
  return { db, user };
}

async function moderatePlatformReview(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const reviewId = String(formData.get("review_id") || "").trim();
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").trim().slice(0, 1000);
  if (!reviewId || !["approved", "rejected"].includes(decision)) {
    redirect("/admin/platform-reviews?result=invalid");
  }

  const { data, error } = await db.from("platform_reviews")
    .update({
      status: decision,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString()
    })
    .eq("id", reviewId)
    .eq("status", "pending")
    .select("id,platform_id,rating,title")
    .maybeSingle();

  if (error) {
    console.error("[platform review moderation] update failed", { code: error.code });
    redirect("/admin/platform-reviews?result=update_error");
  }
  if (!data) redirect("/admin/platform-reviews?result=stale");

  const { data: platform } = await db.from("platforms")
    .select("slug").eq("id", data.platform_id).maybeSingle();

  const { error: auditError } = await db.from("admin_audit_logs").insert({
    actor_id: user.id,
    action: "platform_review_moderated",
    target_type: "platform_review",
    target_id: reviewId,
    details: {
      platform_id: data.platform_id,
      decision,
      rating: data.rating,
      title: String(data.title).slice(0, 120),
      note
    }
  });
  if (auditError) {
    console.error("[platform review moderation] supplemental audit failed", { code: auditError.code });
    redirect("/admin/platform-reviews?result=audit_warning");
  }

  revalidatePath("/admin/platform-reviews");
  revalidatePath("/platforms");
  if (platform?.slug) revalidatePath("/platforms/" + platform.slug);
  redirect("/admin/platform-reviews?result=" + decision);
}

export default async function PlatformReviewModerationPage({
  searchParams
}: {
  searchParams: Promise<{ result?: string; page?: string }>;
}) {
  const { db } = await requireStaff();
  const params = await searchParams;
  const requestedPage = Number.parseInt(String(params.page || "1"), 10);
  const page = Number.isFinite(requestedPage) ? Math.max(1, Math.min(10000, requestedPage)) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const [{ data: reviews, error }, { count: pendingCount }] = await Promise.all([
    db.from("platform_reviews")
      .select("id,platform_id,rating,title,body,created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1),
    db.from("platform_reviews")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
  ]);

  const pageCount = Math.max(1, Math.ceil((pendingCount ?? 0) / PAGE_SIZE));
  const platformIds = [...new Set((reviews ?? []).map(review => review.platform_id))];
  const { data: platforms } = platformIds.length
    ? await db.from("platforms").select("id,name,slug").in("id", platformIds)
    : { data: [] };
  const platformById = new Map((platforms ?? []).map(platform => [platform.id, platform]));
  const messages: Record<string, string> = {
    approved: "评价已通过审核并公开。",
    rejected: "评价已驳回，不会公开。",
    stale: "该评价已被其他管理员处理，请刷新队列。",
    invalid: "审核请求无效。",
    update_error: "评价状态更新失败，请检查数据库权限和日志。",
    audit_warning: "评价状态已改变，但补充管理员日志写入失败；数据库变更审计仍会保留。"
  };

  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading">
      <div>
        <span className="section-kicker">PLATFORM REVIEW MODERATION</span>
        <h1>平台用户评价审核</h1>
        <p className="muted">只有邮箱已验证的活跃用户可以提交评价。所有新评价默认待审核，审核通过后才会在公开平台档案中展示。</p>
      </div>
      <span className="tag">授权人员专用</span>
    </div>
    {params.result && messages[params.result] && <div className="notice" role="status">{messages[params.result]}</div>}
    {error && <div className="notice">评价队列读取失败：{error.message}</div>}
    <section className="grid">
      <article className="card"><p className="muted">待审核总数</p><h2>{(pendingCount ?? 0).toLocaleString("en-US")}</h2></article>
      <article className="card"><p className="muted">当前载入</p><h2>{(reviews ?? []).length}</h2></article>
      <article className="card"><p className="muted">单账号 / 单平台</p><h2>1 条</h2></article>
    </section>
    <div className="notice">
      <strong>审核边界：</strong>核对评价是否描述真实使用体验、是否含个人资料、广告、侮辱或无法证实的违法指控。
      评价通过只表示内容符合本站发布规则，不代表本站证实评价者的每项主张。风险指控仍须有独立证据。
    </div>
    {!error && (!reviews || reviews.length === 0) && <div className="notice">当前没有待审核的平台评价。</div>}
    <section className="grid">
      {(reviews ?? []).map(review => {
        const platform = platformById.get(review.platform_id);
        return <article className="card" key={review.id}>
          <span className="tag">{platform?.name || "未知平台"} · {review.rating}/5</span>
          <h3>{review.title}</h3>
          <p style={{ whiteSpace: "pre-wrap" }}>{review.body}</p>
          <p className="muted">提交时间：{new Date(review.created_at).toLocaleString("zh-CN")}</p>
          {platform?.slug && <p><a href={"/platforms/" + platform.slug} target="_blank" rel="noreferrer">查看平台档案 ↗</a></p>}
          <form action={moderatePlatformReview} className="form">
            <input type="hidden" name="review_id" value={review.id} />
            <label>审核备注<textarea name="note" rows={2} maxLength={1000} placeholder="记录审核理由（可选）" /></label>
            <div className="actions">
              <button className="btn" name="decision" value="approved">通过并公开</button>
              <button className="btn secondary" name="decision" value="rejected">驳回</button>
            </div>
          </form>
        </article>;
      })}
    </section>
    <nav className="actions" aria-label="评价审核分页">
      {page > 1 && <a className="btn secondary" href={"/admin/platform-reviews?page=" + (page - 1)}>上一页</a>}
      <span className="muted">第 {page} / {pageCount} 页 · 每页 {PAGE_SIZE} 条</span>
      {page < pageCount && <a className="btn secondary" href={"/admin/platform-reviews?page=" + (page + 1)}>下一页</a>}
    </nav>
  </main>;
}
