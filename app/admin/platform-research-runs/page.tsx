import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function PlatformResearchRunsPage() {
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user) redirect("/login");
  const {data:profile}=await db.from("profiles").select("role,account_status").eq("id",user.id).maybeSingle();
  if(!profile||!["admin","moderator"].includes(profile.role)||profile.account_status!=="active") redirect("/platforms");
  const {data:runs,error}=await db.from("platform_profile_research_runs")
    .select("id,status,started_at,finished_at,duration_ms,platforms_scanned,pages_scanned,evidence_added,duplicates,failed_pages,error_summary,results")
    .order("started_at",{ascending:false}).limit(30);
  const statusLabel:Record<string,string>={running:"运行中",succeeded:"成功",partial:"部分失败",failed:"失败"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">OFFICIAL PROFILE RESEARCH</span><h1>平台官网资料采集记录</h1><p className="muted">查看定时采集实际扫描量、证据新增量、重复项与失败页面。采集结果全部进入待核验流程。</p></div><span className="tag">授权人员专用</span></div>
    {error&&<div className="notice">运行历史暂不可用：{error.message}。请先执行 20261208_platform_profile_research_runs.sql 数据库迁移。</div>}
    {!error&&!runs?.length&&<div className="notice">暂无采集运行记录。定时任务执行后会自动生成记录。</div>}
    {!!runs?.length&&<div className="table-wrap"><table><thead><tr><th>开始时间</th><th>状态</th><th>平台</th><th>页面</th><th>新增证据</th><th>重复</th><th>失败页</th><th>耗时</th></tr></thead><tbody>
      {runs.map((run:any)=><tr key={run.id}><td>{new Date(run.started_at).toLocaleString("zh-CN")}</td><td>{statusLabel[run.status]||run.status}</td><td>{run.platforms_scanned}</td><td>{run.pages_scanned}</td><td>{run.evidence_added}</td><td>{run.duplicates}</td><td>{run.failed_pages}</td><td>{run.duration_ms==null?"—":(run.duration_ms/1000).toFixed(1)+" 秒"}</td></tr>)}
    </tbody></table></div>}
    {!!runs?.length&&<section className="content-section"><h2>逐平台结果</h2>{runs.map((run:any)=><article className="card" key={run.id}><h3>{new Date(run.started_at).toLocaleString("zh-CN")} · {statusLabel[run.status]||run.status}</h3>{run.error_summary&&<p className="notice">{run.error_summary}</p>}<div className="table-wrap"><table><thead><tr><th>平台</th><th>结果</th><th>页面</th><th>新增证据</th><th>重复</th><th>失败</th><th>错误</th></tr></thead><tbody>{(Array.isArray(run.results)?run.results:[]).map((item:any,i:number)=><tr key={i}><td>{item.platform||"—"}</td><td>{item.ok?"完成":"失败"}</td><td>{item.pages_seen??"—"}</td><td>{item.evidence_added??"—"}</td><td>{item.duplicates??"—"}</td><td>{item.failed??"—"}</td><td>{item.error||"—"}</td></tr>)}</tbody></table></div></article>)}</section>}
  </main>;
}
