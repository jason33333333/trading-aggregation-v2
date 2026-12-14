import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function PlatformClassificationPage() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/platforms");

  const { data, error } = await db.from("platforms")
    .select("name,name_en,slug,category,region,website_url,description_zh,instruments,verification_status")
    .eq("published", true).or("category.eq.other,category.is.null").order("name").limit(500);
  const rows = data ?? [];
  const marketNames: Record<string,string> = { forex:"外汇", gold:"黄金", stocks:"股票", futures:"期货", crypto:"加密资产", indices:"指数", commodities:"大宗商品", bonds:"债券", options:"期权", funds:"基金及 ETF" };
  const items = rows.map((row: any) => {
    const raw = typeof row.instruments === "string" ? (() => { try { return JSON.parse(row.instruments); } catch { return {}; } })() : row.instruments || {};
    const cats = Array.isArray(raw?.market_categories) ? raw.market_categories : [];
    const tokens = cats.flatMap((x: any) => [x?.market,x?.market_en,x?.product_type,...(Array.isArray(x?.product_types)?x.product_types:[])].filter(Boolean).map(String));
    const markets = Object.entries(marketNames).filter(([key,label]) => tokens.some((t:string) => t.toLowerCase().includes(key) || t.toLowerCase().includes(label))).map(([,label])=>label);
    const name = [row.name,row.name_en,row.description_zh].filter(Boolean).join(" ");
    const kind = /asset management|wealth management|资产管理/i.test(name) ? "资产 / 财富管理机构线索" : /investment adviser|investment advisor|投资顾问/i.test(name) ? "投资顾问机构线索" : /bank|银行/i.test(name) ? "银行相关实体线索" : /broker|dealer|经纪/i.test(name) ? "经纪业务线索，仍需核实" : "机构类型不明确";
    return { ...row, markets:[...new Set(markets)], tokens, kind };
  });
  const suggested = items.filter((x:any)=>x.markets.length).length;
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <h1>平台市场分类审核工作台</h1>
    <p className="muted">先检查已公开但分类为“其他 / 未分类”的档案。当前页面只根据已有字段生成初步提示，不会自动修改市场分类、核验状态或公开资料。</p>
    {error && <div className="notice">读取失败：{error.message}</div>}
    {!error && <section className="grid">
      <article className="card"><p className="muted">待检查档案</p><h2>{items.length}</h2></article>
      <article className="card"><p className="muted">已有市场字段可提示</p><h2>{suggested}</h2></article>
      <article className="card"><p className="muted">缺少市场依据</p><h2>{items.length-suggested}</h2></article>
    </section>}
    <div className="notice"><strong>审核原则：</strong>市场提示仅来自现有 market_categories 字段；机构类型提示仅来自名称或简介关键词，不构成事实认定。管理员必须核对官网、可交易产品、客户类型及具体法律实体。没有证据时保持待分类。</div>
    <section className="grid">{items.map((x:any)=><article className="card" key={x.slug}>
      <span className="tag">{x.category || "未分类"} · {x.verification_status}</span>
      <h3>{x.name}{x.name_en && x.name_en!==x.name ? " / "+x.name_en : ""}</h3>
      <p>{x.region || "地区未知"} · {x.kind}</p>
      <p><strong>市场字段提示：</strong>{x.markets.length ? x.markets.join("、") : "无法判断"}</p>
      <p className="muted"><strong>字段依据：</strong>{x.tokens.length ? x.tokens.join("、") : "没有结构化市场品种字段"}</p>
      <div className="actions">
        {x.website_url && <a className="btn secondary" href={x.website_url} target="_blank" rel="noreferrer">打开官网 ↗</a>}
        <a className="btn secondary" href={"/platforms/"+x.slug}>查看档案 →</a>
        <a className="btn secondary" href="/admin/platforms">档案审核 →</a>
      </div>
    </article>)}</section>
  </main>;
}
