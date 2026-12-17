import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const CANDIDATE_PAGE_SIZE=100;

function safeHttpsUrl(value:unknown):string|null {
  if(typeof value!=="string")return null;
  try { const url=new URL(value); return url.protocol==="https:"?url.toString():null; }
  catch { return null; }
}

export default async function PlatformResearchRunsPage({searchParams}:{searchParams:Promise<{candidatePage?:string}>}) {
  const params=await searchParams;
  const requestedPage=Number.parseInt(params.candidatePage??"1",10);
  const candidatePage=Number.isFinite(requestedPage)?Math.max(1,requestedPage):1;
  const candidateOffset=(candidatePage-1)*CANDIDATE_PAGE_SIZE;
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user)redirect("/login");
  const {data:profile}=await db.from("profiles").select("role,account_status").eq("id",user.id).maybeSingle();
  if(!profile||!["admin","moderator"].includes(profile.role)||profile.account_status!=="active")redirect("/platforms");
  const [{data:runs,error},{data:candidates,error:candidatesError,count:pendingCandidateCount}]=await Promise.all([
    db.from("platform_profile_research_runs")
      .select("id,status,started_at,finished_at,duration_ms,platforms_scanned,platforms_total,platforms_due,platforms_remaining_due,platforms_without_website,platform_scan_batch_limit,platform_scan_capacity_per_day,scheduled_interval_minutes,regulator_sources_scanned,regulator_sources_failed,regulator_sources_total,regulator_sources_due,regulator_sources_remaining_due,regulator_source_batch_limit,regulator_source_capacity_per_day,coverage_status,discovery_candidates_found,public_discovery_platforms_added,error_summary,results")
      .order("started_at",{ascending:false}).limit(30),
    db.from("platform_regulatory_discovery_candidates")
      .select("id,source_key,regulator_name,jurisdiction,candidate_name,legal_entity_name,registration_number,permitted_activities,evidence_quote,source_url,candidate_status,first_seen_at,last_seen_at",{count:"exact"})
      .eq("candidate_status","pending_review").order("last_seen_at",{ascending:false}).range(candidateOffset,candidateOffset+CANDIDATE_PAGE_SIZE-1)
  ]);
  const candidateTotal=pendingCandidateCount??0;
  const candidateTotalPages=Math.max(1,Math.ceil(candidateTotal/CANDIDATE_PAGE_SIZE));
  const currentCandidatePage=Math.min(candidatePage,candidateTotalPages);
  const statusLabel:Record<string,string>={running:"运行中",succeeded:"成功",partial:"部分失败",failed:"失败"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">GLOBAL PLATFORM DISCOVERY</span><h1>全球平台官方来源扫描</h1><p className="muted">每 15 分钟调度一次，按 24 小时到期队列轮转平台和监管来源；单轮最多处理 20 家平台官网，持续运行以完成每日覆盖。只对有官网 URL 的平台执行官网资料扫描；无官网记录单独统计。候选不会被自动标记为持牌或已核验。</p></div><span className="tag">授权人员专用</span></div>
    {error&&<div className="notice">运行历史暂不可用：{error.message}。请确认已执行平台资料采集运行历史迁移。</div>}
    {candidatesError&&<div className="notice">监管候选队列暂不可用：{candidatesError.message}。请确认已执行 20261210_global_platform_discovery.sql。</div>}
    {!!runs?.length&&<section className="content-section">
      <h2>扫描覆盖监控</h2>
      <div className="card">
        <p><strong>平台官网：</strong>本轮 {runs[0].platforms_scanned??0} / {runs[0].platforms_due??0} 家到期平台已处理；剩余到期 {runs[0].platforms_remaining_due??0} 家。</p>
        <p><strong>平台目录：</strong>可扫描官网记录 {runs[0].platforms_total??0} 家；无官网 URL {runs[0].platforms_without_website??0} 家。</p>
        <p><strong>官方监管来源：</strong>本轮 {runs[0].regulator_sources_scanned??0} / {runs[0].regulator_sources_due??0} 个到期来源已处理；剩余到期 {runs[0].regulator_sources_remaining_due??0} 个。</p>
        <p><strong>运行节奏：</strong>每 {runs[0].scheduled_interval_minutes??15} 分钟；平台单轮上限 {runs[0].platform_scan_batch_limit??0} 家；按当前配置理论处理能力最多 {runs[0].platform_scan_capacity_per_day??0} 家/日。覆盖状态：{runs[0].coverage_status==="complete"?"本轮到期队列已清空":runs[0].coverage_status==="in_progress"?"仍有待处理积压":"历史记录未提供"}</p>
        <p className="muted">这是调度容量，不是“全球全部平台已覆盖”的承诺。超过日处理能力的记录会保留在到期队列中；无官网平台需要通过监管登记册专用适配器或人工核验。</p>
      </div>
    </section>}
    <section className="content-section">
      <h2>待核验平台候选（总计 {candidateTotal}，当前展示 {candidates?.length??0}）</h2>
      <p className="muted">第 {currentCandidatePage} / {candidateTotalPages} 页，每页 {CANDIDATE_PAGE_SIZE} 条。候选列表按最近发现时间排序。</p>
      <p className="muted">候选来自官方登记册页面的原文抽取。只有核对法律实体、许可业务、品牌关系及适用地区后，才应转为公开平台档案。</p>
      {!!candidates?.length&&<div className="table-wrap"><table><thead><tr><th>候选名称</th><th>法律实体</th><th>司法辖区</th><th>监管机构</th><th>登记编号</th><th>业务范围线索</th><th>原文证据</th></tr></thead><tbody>
        {candidates.map((item:any)=><tr key={item.id}>
          <td>{item.candidate_name}</td><td>{item.legal_entity_name||"—"}</td><td>{item.jurisdiction}</td><td>{item.regulator_name}</td><td>{item.registration_number||"未提取"}</td>
          <td>{item.permitted_activities||"待核对"}</td><td><blockquote style={{margin:0,maxWidth:360}}>{item.evidence_quote}</blockquote><a href={item.source_url} target="_blank" rel="noreferrer">官方来源 ↗</a></td>
        </tr>)}
      </tbody></table></div>}
      {!candidatesError&&!candidates?.length&&<div className="notice">目前没有待核验候选。部分监管登记册需要人工搜索、验证码或专用 API，系统不会把无法访问的页面伪装成扫描成功。</div>}
      {candidateTotalPages>1&&<nav aria-label="监管候选分页" className="pagination" style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap",marginTop:16}}>
        {currentCandidatePage>1?<a className="button secondary" href={`/admin/platform-research-runs?candidatePage=${currentCandidatePage-1}`}>上一页</a>:<span className="muted">上一页</span>}
        <span className="muted">第 {currentCandidatePage} / {candidateTotalPages} 页（共 {candidateTotal} 条）</span>
        {currentCandidatePage<candidateTotalPages?<a className="button secondary" href={`/admin/platform-research-runs?candidatePage=${currentCandidatePage+1}`}>下一页</a>:<span className="muted">下一页</span>}
      </nav>}
    </section>
    <section className="content-section">
      <h2>每日扫描运行记录</h2>
      {error&&<div className="notice">运行历史暂不可用。</div>}
      {!error&&!runs?.length&&<div className="notice">暂无采集运行记录。定时任务执行后会自动生成记录。</div>}
      {!!runs?.length&&<div className="table-wrap"><table><thead><tr><th>开始时间</th><th>状态</th><th>已扫描平台</th><th>平台积压</th><th>监管来源</th><th>来源积压</th><th>候选线索</th><th>新增公开档案</th><th>页面</th><th>新增证据</th><th>失败页</th><th>耗时</th></tr></thead><tbody>
        {runs.map((run:any)=><tr key={run.id}><td>{new Date(run.started_at).toLocaleString("zh-CN")}</td><td>{statusLabel[run.status]||run.status}</td><td>{run.platforms_scanned} / {run.platforms_due??0}</td><td>{run.platforms_remaining_due??0}</td><td>{run.regulator_sources_scanned??0}（失败 {run.regulator_sources_failed??0}）</td><td>{run.regulator_sources_remaining_due??0}</td><td>{run.discovery_candidates_found??0}</td><td>{run.public_discovery_platforms_added??0}</td><td>{run.pages_scanned}</td><td>{run.evidence_added}</td><td>{run.failed_pages}</td><td>{run.duration_ms==null?"—":(run.duration_ms/1000).toFixed(1)+" 秒"}</td></tr>)}
      </tbody></table></div>}
    </section>
    {!!runs?.length&&<section className="content-section"><h2>逐平台扫描结果</h2>{runs.map((run:any)=><article className="card" key={run.id}><h3>{new Date(run.started_at).toLocaleString("zh-CN")} · {statusLabel[run.status]||run.status}</h3>{run.error_summary&&<p className="notice">{run.error_summary}</p>}<div className="table-wrap"><table><thead><tr><th>平台</th><th>结果</th><th>已读页面</th><th>实际请求</th><th>截断页</th><th>新增证据</th><th>重复</th><th>失败页</th><th>非网页跳过</th><th>诊断详情</th></tr></thead><tbody>{(Array.isArray(run.results)?run.results:[]).map((item:any,i:number)=><tr key={i}><td>{item.platform||"—"}</td><td>{!item.ok?"失败":item.failed||item.partial_pages?"部分":"成功"}</td><td>{item.pages_seen??"—"}</td><td>{item.pages_attempted??"—"}</td><td>{item.partial_pages??0}</td><td>{item.evidence_added??"—"}</td><td>{item.duplicates??"—"}</td><td>{item.failed??"—"}</td><td>{item.non_html_skipped??0}</td><td>{item.error&&<p className="notice">{item.error}</p>}{Array.isArray(item.failed_page_details)&&item.failed_page_details.length>0&&<div><strong>失败链接</strong><ul>{item.failed_page_details.map((detail:any,j:number)=><li key={j}><span>{detail.label||"页面"}：{detail.error||"采集失败"} </span><a href={safeHttpsUrl(detail.url)||undefined} target="_blank" rel="noreferrer">{detail.url||"URL 未提供"}</a></li>)}</ul></div>}{Array.isArray(item.non_html_skip_details)&&item.non_html_skip_details.length>0&&<div><strong>非网页资源（已安全跳过）</strong><ul>{item.non_html_skip_details.map((detail:any,j:number)=><li key={j}><span>{detail.label||"资源"}：{detail.status?"HTTP "+detail.status+" · ":""}{detail.content_type||""}{detail.reason?" · "+detail.reason:""}</span> <a href={safeHttpsUrl(detail.url)||undefined} target="_blank" rel="noreferrer">{detail.url||"URL 未提供"}</a></li>)}</ul></div>}{item.partial_pages>0&&<p className="muted">存在截断页面；相关证据仅为部分内容，必须人工复核。</p>}{!item.error&&!item.failed_page_details?.length&&!item.non_html_skip_details?.length&&!item.partial_pages&&"—"}</td></tr>)}</tbody></table></div></article>)}</section>}
  </main>;
}
