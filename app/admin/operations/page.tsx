import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

function formatDate(value?: string | null) {
  if (!value) return "暂无运行记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间不可用" : date.toLocaleString("zh-CN", { timeZone: "UTC", hour12: false }) + " UTC";
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="card"><small className="muted">{label}</small><h2>{value}</h2></div>;
}

export const dynamic = "force-dynamic";

export default async function ContentOperationsPage() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || profile.role !== "admin" || profile.account_status !== "active") redirect("/forum");

  const [sourcesResult, runsResult, pendingResult, approvedResult, downloadsResult, academyResult, forumResult] = await Promise.all([
    db.from("information_sources").select("source_key,name,status,verification_status,poll_interval_minutes,last_checked_at,last_success_at").order("source_key").limit(100),
    db.from("ingestion_runs").select("source_key_snapshot,status,started_at,finished_at,fetched_count,inserted_count,duplicate_count,error_summary").order("started_at", { ascending: false }).limit(20),
    db.from("news_items").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("news_items").select("id", { count: "exact", head: true }).eq("status", "approved"),
    db.from("platform_downloads").select("verified_at").order("verified_at", { ascending: false }).limit(1),
    db.from("academy_articles").select("id,updated_at", { count: "exact" }).order("updated_at", { ascending: false }).limit(1),
    db.from("forum_posts").select("id,created_at", { count: "exact" }).order("created_at", { ascending: false }).limit(1),
  ]);

  const sources = sourcesResult.data ?? [];
  const runs = runsResult.data ?? [];
  const activeSources = sources.filter((s) => s.status === "active");
  const latestRun = runs[0];
  const failedRuns = runs.filter((r) => r.status === "failed" || r.status === "partial").length;
  const sections = [
    { name: "金融资讯", cadence: "每 30 分钟触发", last: formatDate(latestRun?.finished_at ?? latestRun?.started_at), state: runsResult.error ? "数据库表不可读" : latestRun?.status ?? "暂无运行记录", detail: "最多 10 个来源 / 轮，每来源最多 5 条；高风险内容进入人工审核。" },
    { name: "平台软件下载", cadence: "每天 03:17 UTC", last: formatDate(downloadsResult.data?.[0]?.verified_at), state: downloadsResult.error ? "数据库表不可读" : "定时任务已配置", detail: "每轮最多扫描 40 家已发布且已核验的平台；仅发现官网链接。" },
    { name: "知识学院", cadence: "内容维护时更新", last: formatDate(academyResult.data?.[0]?.updated_at), state: academyResult.error ? "数据库表不可读" : "课程内容库", detail: "课程数量与最近更新时间来自 academy_articles。" },
    { name: "论坛社区", cadence: "会员提交时更新", last: formatDate(forumResult.data?.[0]?.created_at), state: forumResult.error ? "数据库表不可读" : "用户驱动", detail: "帖子发布与审核遵循论坛状态及管理员审核规则。" },
  ];

  return (
    <main className="container">
      <div className="admin-heading">
        <div><span className="section-kicker">CONTENT OPERATIONS</span><h1>内容运营调度中心</h1><p className="muted">查看各板块的计划频率、数据库记录的最近活动和资讯采集运行结果。</p></div>
        <a className="btn secondary" href="/admin">返回管理后台</a>
      </div>
      <div className="grid">
        <Metric label="已启用资讯来源" value={sourcesResult.error ? "—" : activeSources.length} />
        <Metric label="待审核资讯" value={pendingResult.error ? "—" : pendingResult.count ?? 0} />
        <Metric label="已发布资讯" value={approvedResult.error ? "—" : approvedResult.count ?? 0} />
        <Metric label="最近 20 次采集中的失败/部分成功" value={runsResult.error ? "—" : failedRuns} />
      </div>
      <section className="section">
        <h2>板块更新状态</h2>
        <div className="grid">
          {sections.map((section) => (
            <article className="card" key={section.name}>
              <h3>{section.name}</h3>
              <p><b>计划频率：</b>{section.cadence}</p>
              <p><b>最近记录：</b>{section.last}</p>
              <p><b>当前状态：</b>{section.state}</p>
              <small className="muted">{section.detail}</small>
            </article>
          ))}
        </div>
      </section>
      <section className="section">
        <h2>资讯来源监控</h2>
        {sourcesResult.error ? <div className="notice">无法读取 information_sources：{sourcesResult.error.message}</div> : (
          <div className="table-wrap"><table><thead><tr><th>来源</th><th>状态</th><th>核验</th><th>轮询间隔</th><th>最近检查</th><th>最近成功</th></tr></thead><tbody>
            {sources.map((source) => <tr key={source.source_key}><td>{source.name}</td><td>{source.status}</td><td>{source.verification_status}</td><td>{source.poll_interval_minutes ? source.poll_interval_minutes + " 分钟" : "未设置"}</td><td>{formatDate(source.last_checked_at)}</td><td>{formatDate(source.last_success_at)}</td></tr>)}
            {!sources.length && <tr><td colSpan={6}>暂无来源记录</td></tr>}
          </tbody></table></div>
        )}
      </section>
      <section className="section">
        <h2>最近 20 次资讯采集运行</h2>
        {runsResult.error ? <div className="notice">无法读取 ingestion_runs：{runsResult.error.message}</div> : (
          <div className="table-wrap"><table><thead><tr><th>来源</th><th>开始时间</th><th>结束时间</th><th>状态</th><th>抓取</th><th>新增</th><th>重复</th><th>错误摘要</th></tr></thead><tbody>
            {runs.map((run) => <tr key={run.source_key_snapshot + run.started_at}><td>{run.source_key_snapshot}</td><td>{formatDate(run.started_at)}</td><td>{formatDate(run.finished_at)}</td><td>{run.status}</td><td>{run.fetched_count}</td><td>{run.inserted_count}</td><td>{run.duplicate_count}</td><td>{run.error_summary || "—"}</td></tr>)}
            {!runs.length && <tr><td colSpan={8}>暂无采集运行记录</td></tr>}
          </tbody></table></div>
        )}
      </section>
      <p className="muted">说明：计划频率来自仓库中的 Worker 配置；最近活动来自 Supabase 数据库。若显示“暂无运行记录”或“数据库表不可读”，不代表任务正常运行。页面数据在打开时读取，刷新页面可重新查询。</p>
    </main>
  );
}
