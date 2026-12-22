import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type Report = {
  id: string;
  target_type: "post" | "comment" | "platform" | "review";
  target_id: string;
  reason: string;
  details: string | null;
  status: string;
  created_at: string;
};

async function handleReport(formData: FormData) {
  "use server";
  const reportId = String(formData.get("report_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").slice(0, 2000);
  if (!/^[0-9a-f-]{36}$/i.test(reportId) || !["reviewing", "resolved", "dismissed"].includes(decision)) {
    redirect("/admin/reports?result=invalid");
  }

  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  const { data: updated, error } = await db.from("content_reports")
    .update({
      status: decision,
      handled_by: user.id,
      handled_at: decision === "reviewing" ? null : new Date().toISOString(),
      resolution_note: note || null,
    })
    .eq("id", reportId)
    .in("status", ["pending", "reviewing"])
    .select("id")
    .maybeSingle();

  revalidatePath("/admin/reports");
  revalidatePath("/admin");
  if (error) redirect("/admin/reports?result=error");
  if (!updated) redirect("/admin/reports?result=already_handled");
  redirect("/admin/reports?result=success");
}

export const dynamic = "force-dynamic";

export default async function ContentReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const { result } = await searchParams;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  const { data, error } = await db.from("content_reports")
    .select("id,target_type,target_id,reason,details,status,created_at")
    .in("status", ["pending", "reviewing"])
    .order("created_at", { ascending: true })
    .limit(100);
  const reports = (data ?? []) as Report[];

  const ids = (type: Report["target_type"]) => reports.filter(report => report.target_type === type).map(report => report.target_id);
  const postIds = ids("post");
  const commentIds = ids("comment");
  const platformIds = ids("platform");
  const reviewIds = ids("review");

  let posts: any[] = [];
  let comments: any[] = [];
  let platforms: any[] = [];
  let reviews: any[] = [];
  if (postIds.length) {
    const result = await db.from("forum_posts").select("id,title,body,status,post_type").in("id", postIds);
    posts = result.data ?? [];
  }
  if (commentIds.length) {
    const result = await db.from("forum_comments").select("id,post_id,body,status").in("id", commentIds);
    comments = result.data ?? [];
  }
  if (platformIds.length) {
    const result = await db.from("platforms").select("id,name,slug,verification_status,published").in("id", platformIds);
    platforms = result.data ?? [];
  }
  if (reviewIds.length) {
    const result = await db.from("platform_reviews").select("id,platform_id,rating,title,body,status").in("id", reviewIds);
    reviews = result.data ?? [];
  }

  const relatedPostIds = comments.map(comment => comment.post_id).filter(Boolean);
  const reviewPlatformIds = reviews.map(review => review.platform_id).filter(Boolean);
  const allPlatformIds = Array.from(new Set([...platformIds, ...reviewPlatformIds]));
  if (relatedPostIds.length) {
    const result = await db.from("forum_posts").select("id,title").in("id", relatedPostIds);
    posts = [...posts, ...(result.data ?? []).filter(row => !posts.some(existing => existing.id === row.id))];
  }
  if (reviewPlatformIds.length) {
    const result = await db.from("platforms").select("id,name,slug,verification_status,published").in("id", allPlatformIds);
    platforms = result.data ?? platforms;
  }

  const postById = new Map(posts.map(post => [post.id, post]));
  const commentById = new Map(comments.map(comment => [comment.id, comment]));
  const platformById = new Map(platforms.map(platform => [platform.id, platform]));
  const reviewById = new Map(reviews.map(review => [review.id, review]));

  function targetSummary(report: Report) {
    if (report.target_type === "post") {
      const post = postById.get(report.target_id);
      return post ? { title: post.title, body: post.body, meta: "帖子 · " + post.post_type + " · 当前状态：" + post.status } : { title: "帖子内容不可读取", body: "", meta: "目标 ID：" + report.target_id };
    }
    if (report.target_type === "comment") {
      const comment = commentById.get(report.target_id);
      const parent = comment ? postById.get(comment.post_id) : null;
      return comment ? { title: "评论 · 所属主题：" + (parent?.title || "主题不可读取"), body: comment.body, meta: "评论当前状态：" + comment.status } : { title: "评论内容不可读取", body: "", meta: "目标 ID：" + report.target_id };
    }
    if (report.target_type === "platform") {
      const platform = platformById.get(report.target_id);
      return platform ? { title: platform.name, body: "", meta: "平台档案 · 核验状态：" + platform.verification_status + " · " + (platform.published ? "已发布" : "未发布") } : { title: "平台档案不可读取", body: "", meta: "目标 ID：" + report.target_id };
    }
    const review = reviewById.get(report.target_id);
    const platform = review ? platformById.get(review.platform_id) : null;
    return review ? { title: review.title || "平台用户评价", body: review.body, meta: (platform?.name || "关联平台未知") + " · " + review.rating + " / 5 · 评价状态：" + review.status } : { title: "用户评价不可读取", body: "", meta: "目标 ID：" + report.target_id };
  }

  return <main className="container content-page">
    <div className="admin-heading">
      <div><span className="section-kicker">COMMUNITY SAFETY</span><h1>内容举报处理</h1>
        <p className="muted">只处理举报单状态，不会自动删除、隐藏或修改被举报内容。需要进一步处置时，请进入相应内容审核页面。</p>
      </div>
      <a className="btn secondary" href="/admin">返回管理后台</a>
    </div>
    {result === "success" && <div className="notice" role="status">举报处理状态已保存，操作已写入数据库审计触发器。</div>}
    {result === "already_handled" && <div className="notice" role="status">该举报已被其他管理员处理，请刷新队列。</div>}
    {result === "error" && <div className="notice" role="alert">保存失败，请检查管理员权限和数据库日志。</div>}
    {result === "invalid" && <div className="notice" role="alert">提交的举报处理请求无效。</div>}
    {error && <div className="notice" role="alert">无法读取举报队列：{error.message}</div>}
    <p className="muted">待处理举报：{reports.length} 条（最多显示 100 条）。</p>
    {!error && reports.length === 0 && <div className="notice">当前没有待处理举报。</div>}
    <section className="grid">
      {reports.map(report => {
        const target = targetSummary(report);
        return <article className="card content-report-admin-card" key={report.id}>
          <div className="actions"><span className="tag">{report.target_type}</span><span className="tag">{report.status === "reviewing" ? "处理中" : "待处理"}</span></div>
          <h2>{target.title}</h2>
          <p className="muted">{target.meta}</p>
          {target.body && <p className="report-target-body">{target.body}</p>}
          <div className="report-reason"><b>举报原因：</b>{report.reason}</div>
          {report.details && <p><b>补充说明：</b>{report.details}</p>}
          <small className="muted">提交时间：{new Date(report.created_at).toLocaleString("zh-CN")}</small>
          <form action={handleReport} className="form">
            <input type="hidden" name="report_id" value={report.id} />
            <label>处理备注<textarea name="note" rows={2} maxLength={2000} placeholder="记录核查结论或后续处理说明…" /></label>
            <div className="actions">
              <button className="btn secondary" name="decision" value="reviewing">标记处理中</button>
              <button className="btn" name="decision" value="resolved">已处理</button>
              <button className="btn secondary" name="decision" value="dismissed">驳回举报</button>
            </div>
          </form>
        </article>;
      })}
    </section>
  </main>;
}
