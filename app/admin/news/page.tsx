import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function moderateNews(formData: FormData) {
  "use server";
  const newsId = String(formData.get("news_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").slice(0, 2000);
  if (!newsId || !["approved", "rejected", "hidden"].includes(decision)) {
    redirect("/admin/news?result=invalid");
  }

  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  const { data: updated, error } = await db.from("news_items")
    .update({ status: decision })
    .eq("id", newsId)
    .in("status", ["pending", "filtered"])
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("[news moderation] update failed", { newsId, code: error.code, message: error.message });
    redirect("/admin/news?result=update_error");
  }
  if (!updated) redirect("/admin/news?result=not_pending");

  const { error: auditError } = await db.from("moderation_actions").insert({
    moderator_id: user.id,
    target_type: "news",
    target_id: newsId,
    action: decision === "approved" ? "approve" : decision === "rejected" ? "reject" : "hide",
    reason: note,
  });
  revalidatePath("/admin/news");
  revalidatePath("/news");
  redirect("/admin/news?result=" + (auditError ? "audit_warning" : "success"));
}

type Screening = {
  news_item_id: string;
  source_score: number;
  quality_score: number;
  relevance_score: number;
  risk_score: number;
  risk_level: string;
  decision: string;
  matched_signals: string[];
  reasons: string[];
  rule_version: string;
  created_at: string;
};

export default async function AdminNewsPage({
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

  const { data: items, error } = await db.from("news_items")
    .select("id,title,summary,canonical_url,source_name_snapshot,published_at,fetched_at,status")
    .in("status", ["pending", "filtered"])
    .order("fetched_at", { ascending: false })
    .limit(100);

  let screenings: Screening[] = [];
  if (!error && items?.length) {
    const { data } = await db.from("news_screening_events")
      .select("news_item_id,source_score,quality_score,relevance_score,risk_score,risk_level,decision,matched_signals,reasons,rule_version,created_at")
      .in("news_item_id", items.map((item) => item.id))
      .order("created_at", { ascending: false });
    screenings = (data || []) as Screening[];
  }
  const latest = new Map<string, Screening>();
  for (const event of screenings) if (!latest.has(event.news_item_id)) latest.set(event.news_item_id, event);

  const messages: Record<string, string> = {
    success: "审核完成，状态已更新并写入操作日志。",
    audit_warning: "状态已更新，但审核日志写入失败，请检查管理员日志。",
    update_error: "更新失败，请确认数据库迁移已执行并检查服务日志。",
    not_pending: "该条资讯已被其他管理员处理，请刷新页面。",
    invalid: "审核请求无效。",
  };

  return (
    <main className="container">
      <h1>自动资讯审查台</h1>
      <p className="muted">自动系统负责采集、初筛和风险评分；管理员/版主处理高风险、争议和低置信度内容。自动评分是分流依据，不代表事实认定。</p>
      {result && <div className="notice" role="status">{messages[result] || "操作已处理。"}</div>}
      {error ? (
        <div className="notice">资讯数据库尚未启用或迁移未完成。请先按已审查的迁移方案建立资讯表，再启用采集器。系统未能读取审核队列：{error.message}</div>
      ) : (
        <>
          <p className="muted">待处理及自动过滤记录：{items?.length ?? 0} 条（最多显示 100 条）。</p>
          {!items?.length && <div className="notice">当前没有待处理资讯。</div>}
          <section className="grid">
            {(items || []).map((item) => {
              const event = latest.get(item.id);
              return (
                <article className="card" key={item.id}>
                  <div className="actions" style={{ marginTop: 0 }}>
                    <span className="tag">{item.status === "filtered" ? "自动过滤 · 可复核" : "待人工复核"}</span>
                    {event && <span className="tag">风险：{event.risk_level} / {event.risk_score}</span>}
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.summary || "来源未提供摘要，请打开原文核验。"}</p>
                  <p className="muted">来源：{item.source_name_snapshot}</p>
                  <p className="muted">发布时间：{item.published_at ? new Date(item.published_at).toLocaleString("zh-CN") : "未提供"} · 采集时间：{new Date(item.fetched_at).toLocaleString("zh-CN")}</p>
                  <p><a href={item.canonical_url} target="_blank" rel="noreferrer">打开官方原文核验</a></p>
                  {event ? (
                    <div className="notice">
                      <strong>自动审查评分（规则 {event.rule_version}）</strong>
                      <p>来源可信度 {event.source_score}/100 · 内容质量 {event.quality_score}/100 · 主题相关性 {event.relevance_score}/100 · 风险 {event.risk_score}/100</p>
                      <p>系统建议：{event.decision === "filtered" ? "过滤" : event.decision === "auto_approved" ? "自动通过" : "人工复核"}</p>
                      {event.matched_signals?.length > 0 && <p>命中信号：{event.matched_signals.join("、")}</p>}
                      {event.reasons?.length > 0 && <ul>{event.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
                    </div>
                  ) : <p className="muted">暂无自动评分记录；请人工核验。</p>}
                  <form action={moderateNews} className="form">
                    <input type="hidden" name="news_id" value={item.id} />
                    <label>审核备注<textarea name="note" rows={2} maxLength={2000} /></label>
                    <div className="actions">
                      <button className="btn" name="decision" value="approved">核验通过并发布</button>
                      <button className="btn secondary" name="decision" value="rejected">驳回</button>
                      <button className="btn secondary" name="decision" value="hidden">隐藏</button>
                    </div>
                  </form>
                </article>
              );
            })}
          </section>
        </>
      )}
    </main>
  );
}
