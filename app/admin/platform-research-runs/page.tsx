import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function PlatformResearchRunsPage() {
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user)redirect("/login");
  const {data:profile}=await db.from("profiles").select("role,account_status").eq("id",user.id).maybeSingle();
  if(!profile||!["admin","moderator"].includes(profile.role)||profile.account_status!=="active")redirect("/platforms");
  const [{data:runs,error},{data:candidates,error:candidatesError}]=await Promise.all([
    db.from("platform_profile_research_runs")
      .select("id,status,started_at,finished_at,duration_ms,platforms_scanned,pages_scanned,evidence_added,duplicates,failed_pages,regulator_sources_scanned,regulator_sources_failed,discovery_candidates_found,public_discovery_platforms_added,error_summary,results")
      .order("started_at",{ascending:false}).limit(30),
    db.from("platform_regulatory_discovery_candidates")
      .select("id,source_key,regulator_name,jurisdiction,candidate_name,legal_entity_name,registration_number,permitted_activities,evidence_quote,source_url,candidate_status,first_seen_at,last_seen_at")
      .eq("candidate_status","pending_review").order("last_seen_at",{ascending:false}).limit(200)
  ]);
  const statusLabel:Record<string,string>={running:"运行中",succeeded:"成功",partial:"部分失败",failed:"失败"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">GLOBAL PLATFORM DISCOVERY</span><h1>全球平台官方来源扫描</h1><p className="muted">每日扫描已登记的官方监管来源和平台官网。AI 只提取原文中明确出现的候选名称，候选不会被自动标记为持牌或已核验。</p></div><span className="tag">授权人员专用</span></div>
    {error&&<div className="notice">运行历史暂不可用：{error.message}。请确认已执行平台资料采集运行历史迁移。</div>}
    {candidatesError&&<div className="notice">监管候选队列暂不可用：{candidatesError.message}。请确认已执行 20261210_global_platform_discovery.sql。</div>}
    <section className="content-section">
      <h2>待核验平台候选（{candidates?.length??0}）</h2>
      <p className="muted">候选来自官方登记册页面的原文抽取。只有核对法律实体、许可业务、品牌关系及适用地区后，才应转为公开平台档案。</p>
      {!!candidates?.length&&<div className="table-wrap"><table><thead><tr><th>候选名称</th><th>法律实体</th><th>司法辖区</th><th>监管机构</th><th>登记编号</th><th>业务范围线索</th><th>原文证据</th></tr></thead><tbody>
        {candidates.map((item:any)=><tr key={item.id}>
          <td>{item.candidate_name}</td><td>{item.legal_entity_name||"—"}</td><td>{item.jurisdiction}</td><td>{item.regulator_name}</td><td>{item.registration_number||"未提取"}</td>
          <td>{item.permitted_activities||"待核对"}</td><td><blockquote style={{margin:0,maxWidth:360}}>{item.evidence_quote}</blockquote><a href={item.source_url} target="_blank" rel="noreferrer">官方来源 ↗</a></td>
        </tr>)}
      </tbody></table></div>}
      {!candidatesError&&!candidates?.length&&<div className="notice">目前没有待核验候选。部分监管登记册需要人工搜索、验证码或专用 API，系统不会把无法访问的页面伪装成扫描成功。</div>}
    </section>
    <section className="content-section">
      <h2>每日扫描运行记录</h2>
      {error&&<div className="notice">运行历史暂不可用。</div>}
      {!error&&!runs?.length&&<div className="notice">暂无采集运行记录。定时任务执行后会自动生成记录。</div>}
      {!!runs?.length&&<div className="table-wrap"><table><thead><tr><th>开始时间</th><th>状态</th><th>已扫描平台</th><th>监管来源</th><th>候选线索</th><th>新增公开档案</th><th>页面</th><th>新增证据</th><th>失败页</th><th>耗时</th></tr></thead><tbody>
        {runs.map((run:any)=><tr key={run.id}><td>{new Date(run.started_at).toLocaleString("zh-CN")}</td><td>{statusLabel[run.status]||run.status}</td><td>{run.platforms_scanned}</td><td>{run.regulator_sources_scanned??0}（失败 {run.regulator_sources_failed??0}）</td><td>{run.discovery_candidates_found??0}</td><td>{run.public_discovery_platforms_added??0}</td><td>{run.pages_scanned}</td><td>{run.evidence_added}</td><td>{run.failed_pages}</td><td>{run.duration_ms==null?"—":(run.duration_ms/1000).toFixed(1)+" 秒"}</td></tr>)}
      </tbody></table></div>}
    </section>
    {!!runs?.length&&<section className="content-section"><h2>逐平台扫描结果</h2>{runs.map((run:any)=><article className="card" key={run.id}><h3>{new Date(run.started_at).toLocaleString("zh-CN")} · {statusLabel[run.status]||run.status}</h3>{run.error_summary&&<p className="notice">{run.error_summary}</p>}<div className="table-wrap"><table><thead><tr><th>平台</th><th>结果</th><th>页面</th><th>新增证据</th><th>重复</th><th>失败</th><th>错误</th></tr></thead><tbody>{(Array.isArray(run.results)?run.results:[]).map((item:any,i:number)=><tr key={i}><td>{item.platform||"—"}</td><td>{item.ok?"完成":"失败"}</td><td>{item.pages_seen??"—"}</td><td>{item.evidence_added??"—"}</td><td>{item.duplicates??"—"}</td><td>{item.failed??"—"}</td><td>{item.error||"—"}</td></tr>)}</tbody></table></div></article>)}</section>}
  </main>;
}
