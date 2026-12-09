"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import VerificationStatusBadge from "@/components/VerificationStatusBadge";

type MarketItem = { market?: string; market_en?: string; product_type?: string; product_types?: string[]; availability?: string; verification_status?: string };
type Platform = {
  id:string; name:string; name_en:string|null; slug:string; category:string;
  region:string|null; description_zh:string|null; verification_status:string;
  last_verified_at:string|null; website_url:string|null; instruments:unknown;
};
const markets = [
  {key:"forex",label:"外汇市场",aliases:["外汇","forex","spot currencies","currencies"]},
  {key:"gold",label:"黄金及贵金属",aliases:["黄金","贵金属","gold","precious metals","us spot gold"]},
  {key:"stocks",label:"股票市场",aliases:["股票","股份","股市","stocks","shares","equities"]},
  {key:"futures",label:"期货市场",aliases:["期货","futures"]},
  {key:"crypto",label:"加密资产市场",aliases:["加密货币","加密资产","cryptocurrency","crypto"]},
  {key:"indices",label:"指数市场",aliases:["指数","股指","指数期货","indices"]},
  {key:"commodities",label:"大宗商品",aliases:["大宗商品","商品","commodities"]},
  {key:"bonds",label:"债券市场",aliases:["债券","国债","公司债","bonds"]},
  {key:"options",label:"期权市场",aliases:["期权","股票期权","指数期权","options"]},
  {key:"funds",label:"基金及ETF",aliases:["基金","共同基金","交易所交易基金","etf","funds"]},
];
const verification:Record<string,string>={verified:"完全核验",corroborated:"部分核验",partially_verified:"部分核验",under_review:"部分核验",unverified:"未经核验",pending_staff_review:"未经核验"};
function getMarkets(p:Platform) {
  const raw=(p.instruments as {market_categories?:MarketItem[]}|null)?.market_categories;
  if(Array.isArray(raw)&&raw.length) {
    const values=raw.flatMap(x=>[x.market,x.market_en,x.product_type,...(x.product_types??[])].filter(Boolean).map(v=>String(v).toLocaleLowerCase()));
    const found=markets.filter(m=>m.aliases.some(a=>values.some(v=>v.includes(a.toLocaleLowerCase())||a.toLocaleLowerCase().includes(v))));
    if(found.length) return found.map(m=>m.key);
  }
  return [p.category||"other"];
}
export function PlatformDirectory({platforms}:{platforms:Platform[]}) {
  const [query,setQuery]=useState(""); const [category,setCategory]=useState("all");
  const [region,setRegion]=useState("all"); const [status,setStatus]=useState("all");
  const regions=useMemo(()=>[...new Set(platforms.map(p=>p.region).filter((x):x is string=>Boolean(x)))].sort(),[platforms]);
  const filtered=useMemo(()=>{
    const q=query.trim().toLocaleLowerCase();
    return platforms.filter(p=>{
      const marketsForPlatform=getMarkets(p);
      const text=[p.name,p.name_en,p.slug,p.description_zh,p.region].filter(Boolean).join(" ").toLocaleLowerCase();
      return (!q||text.includes(q))&&(category==="all"||marketsForPlatform.includes(category))&&(region==="all"||p.region===region)&&(status==="all"||p.verification_status===status);
    });
  },[platforms,query,category,region,status]);
  const grouped=useMemo(()=>markets.map(m=>({ ...m,items:filtered.filter(p=>getMarkets(p).includes(m.key))})).filter(g=>g.items.length),[filtered]);
  const other=filtered.filter(p=>!markets.some(m=>getMarkets(p).includes(m.key)));
  return <>
    <section className="card" aria-label="平台筛选">
      <label htmlFor="platform-search">搜索平台名称、地区或介绍</label>
      <input id="platform-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="例如：平台名称、英国、黄金…" />
      <div className="actions">
        <label>市场分类 <select value={category} onChange={e=>setCategory(e.target.value)}><option value="all">全部市场</option>{markets.map(m=><option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
        <label>地区 <select value={region} onChange={e=>setRegion(e.target.value)}><option value="all">全部地区</option>{regions.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label>核验状态 <select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">全部状态</option>{Object.entries(verification).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <button type="button" className="btn secondary" onClick={()=>{setQuery("");setCategory("all");setRegion("all");setStatus("all");}}>清除筛选</button>
      </div>
      <p className="muted" aria-live="polite">符合筛选条件的平台：{filtered.length} 家。综合平台可同时出现在多个市场分组；分类依据档案中的交易品种资料，地区和产品资格仍需以开户实体为准。分组不代表推荐或排名。</p>
    </section>
    {filtered.length===0&&<div className="notice">没有符合条件的平台档案。可尝试清除筛选条件。</div>}
    {grouped.map(group=><section key={group.key} aria-labelledby={`market-${group.key}`}>
      <div className="section-heading"><h2 id={`market-${group.key}`}>{group.label}</h2><span className="muted">{group.items.length} 家平台</span></div>
      <section className="grid">{group.items.map(p=><article className="card" key={p.id}>
        <span className="tag">{group.label} · {p.region??"地区待补充"}</span>
        <h3>{p.name}</h3>{p.name_en&&<p className="muted">{p.name_en}</p>}
        <p>{p.description_zh||"平台介绍待补充。"}</p>
        <small>核验状态： <VerificationStatusBadge status={p.verification_status} label={verification[p.verification_status]??"未经核验"} /></small>
        {p.last_verified_at&&<p className="muted">最近核验：{new Date(p.last_verified_at).toLocaleDateString("zh-CN")}</p>}
        {p.website_url&&<p><a href={p.website_url} target="_blank" rel="noreferrer">平台官网 ↗</a></p>}
        <Link href={`/platforms/${p.slug}`}>查看档案详情 →</Link>
      </article>)}</section>
    </section>)}
    {other.length>0&&<section><h2>其他市场</h2><section className="grid">{other.map(p=><article className="card" key={p.id}><span className="tag">{p.category} · {p.region??"地区待补充"}</span><h3>{p.name}</h3><Link href={`/platforms/${p.slug}`}>查看档案详情 →</Link></article>)}</section></section>}
  </>;
}
