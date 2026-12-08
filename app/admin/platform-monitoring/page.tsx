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
async function reviewEvent(formData:FormData) {
  "use server";
  const {db,user}=await requireStaff();
  const id=String(formData.get("event_id")||"");
  const decision=String(formData.get("decision")||"");
  const note=String(formData.get("note")||"").trim().slice(0,1000);
  if(!id||!["reviewed","dismissed"].includes(decision)) redirect("/admin/platform-monitoring?result=invalid");
  const {data,error}=await db.from("platform_evidence_change_events").update({
    review_status:decision,reviewed_by:user.id,reviewed_at:new Date().toISOString(),review_note:note
  }).eq("id",id).eq("review_status","pending").select("id").maybeSingle();
  if(error||!data) redirect("/admin/platform-monitoring?result=save_error");
  revalidatePath("/admin/platform-monitoring");
  redirect("/admin/platform-monitoring?result=saved");
}
export default async function PlatformMonitoringPage({searchParams}:{searchParams:Promise<{result?:string}>}) {
  const {db}=await requireStaff();
  const {result}=await searchParams;
  const {data:runs,error:runError}=await db.from("platform_evidence_monitor_runs")
    .select("id,trigger_source,status,started_at,finished_at,duration_ms,platforms_scanned,platforms_succeeded,platforms_failed,evidence_scanned,evidence_succeeded,evidence_failed,alerts_created,error_summary")
    .order("started_at",{ascending:false}).limit(20);
  const {data:events,error}=await db.from("platform_evidence_change_events")
    .select("id,event_type,previous_value,current_value,previous_excerpt,current_excerpt,excerpt_truncated,detected_at,review_status,platforms(name,name_en,slug),platform_evidence(title,source_name,source_url)")
    .eq("review_status","pending").order("detected_at",{ascending:false}).limit(200);
  const labels:Record<string,string>={http_error:"来源无法访问 / HTTP 错误",redirect_domain_changed:"来源跳转域名变化",source_metadata_changed:"来源页面元数据变化",source_content_changed:"来源网页正文内容变化"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">SOURCE MONITORING</span><h1>平台证据变更监测</h1><p className="muted">自动检查已核验且已公开平台档案的证据链接。所有变化仅进入人工复核，不会自动改变平台核验状态。</p></div><span className="tag">授权人员专用</span></div>
    {result==="saved"&&<div className="notice" role="status">复核结果已保存。</div>}
    {result==="invalid"&&<div className="notice" role="status">提交内容无效。</div>}
    {result==="save_error"&&<div className="notice" role="status">保存失败，记录可能已被其他审核员处理，请刷新确认。</div>}
    {error&&<div className="notice">读取监测队列失败：{error.message}。请确认已执行平台证据监测数据库迁移。</div>}
    <section className="content-section">
      <div className="admin-heading"><div><h2>最近监测运行</h2><p className="muted">显示最近 20 次自动或手动执行记录。运行日志只供授权人员查看。</p></div></div>
      {runError&&<div className="notice">运行历史暂不可用：{runError.message}。请确认已执行 platform evidence monitor runs 数据库迁移。</div>}
      {!runError&&!runs?.length&&<div className="notice">暂无运行记录。下一次监测任务执行后会显示在这里。</div>}
      {!runError&&!!runs?.length&&<div className="table-wrap"><table><thead><tr><th>开始时间</th><th>触发方式</th><th>状态</th><th>平台</th><th>证据</th><th>提醒</th><th>耗时</th><th>错误摘要</th></tr></thead><tbody>{runs.map((run:any)=><tr key={run.id}>
        <td>{new Date(run.started_at).toLocaleString("zh-CN")}</td>
        <td>{run.trigger_source==="scheduled"?"定时任务":"手动运行"}</td>
        <td>{({running:"运行中",succeeded:"成功",partial:"部分失败",failed:"失败"} as Record<string,string>)[run.status]||run.status}</td>
        <td>{run.platforms_succeeded}/{run.platforms_scanned} 成功 · {run.platforms_failed} 失败</td>
        <td>{run.evidence_succeeded}/{run.evidence_scanned} 成功 · {run.evidence_failed} 失败</td>
        <td>{run.alerts_created}</td>
        <td>{run.duration_ms==null?"—":(run.duration_ms/1000).toFixed(1)+" 秒"}</td>
        <td>{run.error_summary||"—"}</td>
      </tr>)}</tbody></table></div>}
    </section>
    {!error&&<p className="muted">待复核事件：{events?.length??0}。系统监测 HTTP 可访问性、跳转域名及 ETag / Last-Modified 元数据；元数据变化不代表监管内容发生实质变化。</p>}
    {!events?.length&&!error&&<div className="notice">当前没有待复核事件。</div>}
    <section className="grid">{(events??[]).map((event:any)=><article className="card" key={event.id}>
      <span className="tag">{labels[event.event_type]||event.event_type}</span>
      <h3>{event.platforms?.name||"未知平台"}{event.platforms?.name_en?" / "+event.platforms.name_en:""}</h3>
      <p><strong>证据：</strong>{event.platform_evidence?.title||"未命名证据"} · {event.platform_evidence?.source_name||"来源待识别"}</p>
      <p><a href={event.platform_evidence?.source_url||"#"} target="_blank" rel="noreferrer">打开原始来源 ↗</a></p>
      <p className="muted">发现时间：{new Date(event.detected_at).toLocaleString("zh-CN")}</p>
      <div className="notice"><strong>变化标识</strong><pre>{event.previous_value||"无记录"} → {event.current_value||"无记录"}</pre></div>
      {event.event_type==="source_content_changed"&&<div className="notice"><strong>正文差异摘要（限长片段）</strong><p><strong>变化前：</strong></p><pre>{event.previous_excerpt||"未保存旧版差异片段"}</pre><p><strong>变化后：</strong></p><pre>{event.current_excerpt||"未保存新版差异片段"}</pre>{event.excerpt_truncated&&<p className="muted">差异片段已截断；请打开原始来源核对完整上下文。</p>}</div>}
      {event.event_type!=="source_content_changed"&&<div className="notice"><strong>变化前</strong><pre>{event.previous_value||"无记录"}</pre><strong>变化后</strong><pre>{event.current_value||"无记录"}</pre></div>}
      <form action={reviewEvent} className="form"><input type="hidden" name="event_id" value={event.id}/><label>复核备注<input name="note" maxLength={1000} placeholder="记录是否为有效来源变化"/></label><div className="actions"><button className="btn" name="decision" value="reviewed">已复核</button><button className="btn secondary" name="decision" value="dismissed">忽略此提醒</button></div></form>
    </article>)}</section>
  </main>;
}
