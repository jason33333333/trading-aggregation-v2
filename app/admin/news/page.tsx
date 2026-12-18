import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { NewsEditorialPreview } from "@/components/NewsEditorialPreview";
import { renderEditorialMarkdown } from "@/lib/news/editorial-draft.mjs";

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

  const { data: moderated, error } = await db.rpc("moderate_news_item", {
    p_news_item_id: newsId,
    p_decision: decision,
    p_reason: note,
  });
  if (error) {
    console.error("[news moderation] RPC failed", { newsId, code: error.code, message: error.message });
    redirect("/admin/news?result=update_error");
  }
  if (!moderated) redirect("/admin/news?result=not_pending");

  revalidatePath("/admin/news");
  revalidatePath("/news");
  redirect("/admin/news?result=success");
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

type EditorialVersion = {
  id: string;
  news_item_id: string;
  language_code: "zh" | "en";
  revision: number;
  headline: string;
  dek: string;
  body_markdown: string;
  seo_title: string;
  seo_description: string;
  editorial_status: string;
  fact_check_status: string;
  risk_level: "low" | "medium" | "high";
  editorial_notes: unknown;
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

  const [
    { data: items, error },
    { data: sources, error: sourcesError },
    { data: runs, error: runsError },
  ] = await Promise.all([
    db.from("news_items")
      .select("id,title,summary,canonical_url,source_name_snapshot,published_at,fetched_at,status")
      .in("status", ["pending", "filtered"])
      .order("fetched_at", { ascending: false })
      .limit(100),
    db.from("information_sources")
      .select("id,name,name_en,source_key,source_type,country_code,website_url,feed_url,allowed_hosts,verification_status,status,poll_interval_minutes,source_trust_score,last_checked_at,last_success_at")
      .order("name", { ascending: true })
      .limit(200),
    db.from("ingestion_runs")
      .select("id,source_id,source_key_snapshot,status,started_at,finished_at,fetched_count,inserted_count,duplicate_count,skipped_count,error_summary")
      .order("started_at", { ascending: false })
      .limit(50),
  ]);
  const latestRunBySource = new Map<string, NonNullable<typeof runs>[number]>();
  for (const run of runs || []) {
    if (run.source_id && !latestRunBySource.has(run.source_id)) latestRunBySource.set(run.source_id, run);
  }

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

  const editorialByItem = new Map<string, {
    draft: string;
    versions: {
      zh?: { id: string; revision: number };
      en?: { id: string; revision: number };
      fact_check_status?: string;
      risk_level?: string;
    };
  }>();
  if (!error && items?.length) {
    const { data: editorialRows, error: editorialError } = await db.from("news_editorial_versions")
      .select("id,news_item_id,language_code,revision,headline,dek,body_markdown,seo_title,seo_description,editorial_status,fact_check_status,risk_level,editorial_notes,created_at")
      .in("news_item_id", items.map((item) => item.id))
      .order("revision", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500);
    if (editorialError) {
      console.error("[admin-news] editorial versions unavailable", { code: editorialError.code });
    } else {
      const latestVersions = new Map<string, { zh?: EditorialVersion; en?: EditorialVersion }>();
      for (const row of (editorialRows || []) as EditorialVersion[]) {
        const current = latestVersions.get(row.news_item_id) || {};
        if (row.language_code === "zh" && !current.zh) current.zh = row;
        if (row.language_code === "en" && !current.en) current.en = row;
        latestVersions.set(row.news_item_id, current);
      }
      for (const [newsId, pair] of latestVersions) {
        if (!pair.zh || !pair.en) continue;
        const notes = Array.isArray(pair.zh.editorial_notes) ? pair.zh.editorial_notes as Array<{ kind?: string; items?: string[] }> : [];
        const noteItems = (kind: string) => notes.find((note) => note.kind === kind)?.items || [];
        const editorial = {
          zh: { headline: pair.zh.headline, dek: pair.zh.dek, body_markdown: pair.zh.body_markdown, seo_title: pair.zh.seo_title, seo_description: pair.zh.seo_description },
          en: { headline: pair.en.headline, dek: pair.en.dek, body_markdown: pair.en.body_markdown, seo_title: pair.en.seo_title, seo_description: pair.en.seo_description },
          riskLevel: pair.zh.risk_level,
          riskReasons: noteItems("risk_reasons"),
          verificationQuestions: noteItems("verification_questions"),
          mustHumanReview: true as const,
        };
        editorialByItem.set(newsId, {
          draft: renderEditorialMarkdown(editorial),
          versions: {
            zh: { id: pair.zh.id, revision: pair.zh.revision },
            en: { id: pair.en.id, revision: pair.en.revision },
            fact_check_status: pair.zh.fact_check_status,
            risk_level: pair.zh.risk_level,
          },
        });
      }
    }
  }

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
      <section className="card" style={{ marginBottom: "1.5rem" }}>
        <h2>新闻来源与采集运行监控</h2>
        <p className="muted">只读运营视图：展示来源启用状态、核验状态、允许域名和最近采集运行。此页面不会更改来源信任分、启用状态或采集配置。</p>
        {sourcesError ? (
          <div className="notice">无法读取来源清单：{sourcesError.message}</div>
        ) : (
          <>
            <p className="muted">登记来源：{sources?.length ?? 0} 个 · 已启用：{(sources || []).filter((source) => source.status === "active").length} 个 · 已核验：{(sources || []).filter((source) => source.verification_status === "verified").length} 个</p>
            {!(sources || []).length && <p className="muted">当前没有来源记录。</p>}
            <div className="grid">
              {(sources || []).map((source) => {
                const run = latestRunBySource.get(source.id);
                return (
                  <article className="card" key={source.id}>
                    <div className="actions" style={{ marginTop: 0 }}>
                      <span className="tag">{source.status}</span>
                      <span className="tag">核验：{source.verification_status}</span>
                      <span className="tag">信任分：{source.source_trust_score}/100</span>
                    </div>
                    <h3>{source.name} {source.name_en ? <span className="muted">/ {source.name_en}</span> : null}</h3>
                    <p className="muted">{source.source_key} · {source.source_type} · {source.country_code || "国家/地区未注明"}</p>
                    <p><a href={source.website_url} target="_blank" rel="noreferrer">来源官网</a>{source.feed_url ? <> · <a href={source.feed_url} target="_blank" rel="noreferrer">订阅源</a></> : null}</p>
                    <p className="muted">允许域名：{(source.allowed_hosts || []).join(", ") || "未配置"} · 轮询间隔：{source.poll_interval_minutes ? `${source.poll_interval_minutes} 分钟` : "未配置"}</p>
                    <p className="muted">最近检查：{source.last_checked_at ? new Date(source.last_checked_at).toLocaleString("zh-CN") : "无记录"} · 最近成功：{source.last_success_at ? new Date(source.last_success_at).toLocaleString("zh-CN") : "无记录"}</p>
                    {run ? (
                      <div className="notice">
                        <strong>最近一次采集运行：{run.status}</strong>
                        <p>开始：{new Date(run.started_at).toLocaleString("zh-CN")} · 抓取 {run.fetched_count} · 新增 {run.inserted_count} · 重复 {run.duplicate_count} · 跳过 {run.skipped_count}</p>
                        {run.error_summary && <p>错误摘要：{run.error_summary}</p>}
                      </div>
                    ) : <p className="muted">尚无采集运行记录；来源已登记不等于采集已成功。</p>}
                  </article>
                );
              })}
            </div>
          </>
        )}
        {runsError && <p className="muted">采集运行记录暂不可用：{runsError.message}</p>}
      </section>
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
                  <NewsEditorialPreview newsId={item.id} initialDraft={editorialByItem.get(item.id)?.draft || ""} initialVersions={editorialByItem.get(item.id)?.versions || null} />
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
