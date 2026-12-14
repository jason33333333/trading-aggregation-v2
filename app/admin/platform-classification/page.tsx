import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function PlatformClassificationPage() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/platforms");

  const { data, error } = await db.from("platforms")
    .select("id,name,name_en,slug,category,region,website_url,description_zh,instruments,verification_status")
    .eq("published", true).or("category.eq.other,category.is.null").order("name").limit(500);
  const rows = data ?? [];
  const ids = rows.map((row: any) => row.id);
  const [evidenceResult, regulatoryResult, runResult] = ids.length ? await Promise.all([
    db.from("platform_evidence").select("id,platform_id,evidence_type,title,source_name,source_url,summary_zh,verification_status,observed_at").in("platform_id", ids).order("observed_at", { ascending: false }).limit(1500),
    db.from("platform_regulatory_records").select("id,platform_id,entity_name,jurisdiction,regulator_name,registration_number,register_url,verification_status,notes,created_at").in("platform_id", ids).order("created_at", { ascending: false }).limit(1000),
    db.from("platform_profile_research_runs").select("started_at,status,ai_extraction_status,ai_model,regulatory_candidates_added,platforms_scanned").order("started_at", { ascending: false }).limit(1)
  ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  const evidenceByPlatform = new Map<string, any[]>();
  for (const item of evidenceResult.data ?? []) {
    const list = evidenceByPlatform.get(item.platform_id) ?? [];
    if (list.length < 4) list.push(item);
    evidenceByPlatform.set(item.platform_id, list);
  }
  const regulatoryByPlatform = new Map<string, any[]>();
  for (const item of regulatoryResult.data ?? []) {
    const list = regulatoryByPlatform.get(item.platform_id) ?? [];
    if (list.length < 3) list.push(item);
    regulatoryByPlatform.set(item.platform_id, list);
  }
  const marketNames: Record<string,string> = { forex:"外汇", gold:"黄金", stocks:"股票", futures:"期货", crypto:"加密资产", indices:"指数", commodities:"大宗商品", bonds:"债券", options:"期权", funds:"基金及 ETF" };
  const items = rows.map((row: any) => {
    const raw = typeof row.instruments === "string" ? (() => { try { return JSON.parse(row.instruments); } catch { return {}; } })() : row.instruments || {};
    const cats = Array.isArray(raw?.market_categories) ? raw.market_categories : [];
    const tokens = cats.flatMap((x: any) => [x?.market,x?.market_en,x?.product_type,...(Array.isArray(x?.product_types)?x.product_types:[])].filter(Boolean).map(String));
    const markets = Object.entries(marketNames).filter(([key,label]) => tokens.some((t:string) => t.toLowerCase().includes(key) || t.toLowerCase().includes(label))).map(([,label])=>label);
    const name = [row.name,row.name_en,row.description_zh].filter(Boolean).join(" ");
    const kind = /asset management|wealth management|资产管理/i.test(name) ? "资产 / 财富管理机构线索" : /investment adviser|investment advisor|投资顾问/i.test(name) ? "投资顾问机构线索" : /bank|银行/i.test(name) ? "银行相关实体线索" : /broker|dealer|经纪/i.test(name) ? "经纪业务线索，仍需核实" : "机构类型不明确";
    return { ...row, markets:[...new Set(markets)], tokens, kind,
      evidence:evidenceByPlatform.get(row.id) ?? [], regulatory:regulatoryByPlatform.get(row.id) ?? [] };
  });
  const suggested = items.filter((x:any)=>x.markets.length).length;
  const latestRun = runResult.data?.[0];
  const evidenceError = evidenceResult.error || regulatoryResult.error;
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">AI-ASSISTED CLASSIFICATION</span><h1>平台市场分类审核工作台</h1><p className="muted">把已有市场字段、官网采集证据和 AI 提取的监管实体线索放在同一处核对。系统只提供线索，不自动改变分类、核验状态或公开状态。</p></div><a className="btn secondary" href="/admin/platform-research-runs">查看 AI 采集运行记录 ↗</a></div>
    {error && <div className="notice">读取平台失败：{error.message}</div>}
    {evidenceError && <div className="notice">部分证据暂不可读取：{evidenceError.message}</div>}
    {!error && <section className="grid">
      <article className="card"><p className="muted">待检查档案</p><h2>{items.length}</h2></article>
      <article className="card"><p className="muted">已有市场字段可提示</p><h2>{suggested}</h2></article>
      <article className="card"><p className="muted">缺少市场依据</p><h2>{items.length-suggested}</h2></article>
      <article className="card"><p className="muted">本轮 AI 监管线索新增</p><h2>{latestRun?.regulatory_candidates_added ?? "—"}</h2><small className="muted">AI 状态：{latestRun?.ai_extraction_status ?? "暂无记录"}</small></article>
    </section>}
    {latestRun && <p className="muted">最近研究任务：{new Date(latestRun.started_at).toLocaleString("zh-CN")} · 扫描 {latestRun.platforms_scanned ?? 0} 家 · 模型 {latestRun.ai_model || "未记录"}</p>}
    <div className="notice"><strong>审核原则：</strong>市场提示仅来自已存结构化市场字段；官网页面和 AI 监管线索均为待核验资料，不代表平台自述已被独立证实，更不代表已获监管授权。必须核对法律实体、官网域名、可交易产品、客户类型及司法辖区。没有足够证据时保持“无法判断”。</div>
    <section className="grid">{items.map((x:any)=><article className="card" key={x.slug}>
      <span className="tag">{x.category || "未分类"} · {x.verification_status}</span>
      <h3>{x.name}{x.name_en && x.name_en!==x.name ? " / "+x.name_en : ""}</h3>
      <p>{x.region || "地区未知"} · {x.kind}</p>
      <p><strong>已有市场字段提示：</strong>{x.markets.length ? x.markets.join("、") : "无法判断"}</p>
      <p className="muted"><strong>字段依据：</strong>{x.tokens.length ? x.tokens.join("、") : "没有结构化市场品种字段"}</p>
      {!!x.evidence.length && <>
        <h4>官网采集证据（最多显示 4 条）</h4>
        {x.evidence.map((ev:any)=><div className="notice" key={ev.id}>
          <strong>{ev.title}</strong><p className="muted">{ev.evidence_type} · {ev.verification_status} · {ev.source_name || "来源名称待确认"}</p>
          <p>{ev.summary_zh || "暂无摘要"}</p><a href={ev.source_url} target="_blank" rel="noreferrer">查看原始页面 ↗</a>
        </div>)}
      </>}
      {!!x.regulatory.length && <>
        <h4>AI / 结构化监管实体线索（最多显示 3 条）</h4>
        {x.regulatory.map((reg:any)=><div className="notice" key={reg.id}>
          <strong>{reg.entity_name}</strong><p className="muted">{reg.jurisdiction} · {reg.regulator_name} · {reg.registration_number || "无登记编号"} · {reg.verification_status}</p>
          <p>{reg.notes || "尚无补充说明"}</p><a href={reg.register_url} target="_blank" rel="noreferrer">打开监管登记册 ↗</a>
        </div>)}
      </>}
      {!x.evidence.length && !x.regulatory.length && <p className="muted">目前没有已保存的官网证据或监管实体线索。</p>}
      <div className="actions">
        {x.website_url && <a className="btn secondary" href={x.website_url} target="_blank" rel="noreferrer">打开官网 ↗</a>}
        <a className="btn secondary" href={"/platforms/"+x.slug}>查看档案 →</a>
        <a className="btn secondary" href="/admin/platforms">档案审核 →</a>
      </div>
    </article>)}</section>
  </main>;
}
