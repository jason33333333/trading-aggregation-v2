"use client";
import { useMemo, useState } from "react";
import Link from "next/link";

type Platform = {
  id: string; name: string; name_en: string | null; slug: string;
  category: string; region: string | null; description_zh: string | null;
  verification_status: string; last_verified_at: string | null; website_url: string | null;
};
const labels: Record<string,string> = {forex:"外汇",gold:"黄金",stocks:"股票",futures:"期货",crypto:"加密货币",other:"其他"};
const verification: Record<string,string> = {verified:"已核验",partially_verified:"部分核验",under_review:"审核中",unverified:"待核验"};
export function PlatformDirectory({ platforms }: { platforms: Platform[] }) {
  const [query,setQuery] = useState("");
  const [category,setCategory] = useState("all");
  const [region,setRegion] = useState("all");
  const [status,setStatus] = useState("all");
  const regions = useMemo(()=>[...new Set(platforms.map(p=>p.region).filter((x):x is string=>Boolean(x)))].sort(),[platforms]);
  const filtered = useMemo(()=>{
    const q=query.trim().toLocaleLowerCase();
    return platforms.filter(p=>{
      const text=[p.name,p.name_en,p.slug,p.description_zh,p.region].filter(Boolean).join(" ").toLocaleLowerCase();
      return (!q||text.includes(q))&&(category==="all"||p.category===category)&&(region==="all"||p.region===region)&&(status==="all"||p.verification_status===status);
    });
  },[platforms,query,category,region,status]);
  return <>
    <section className="card" aria-label="平台筛选">
      <label htmlFor="platform-search">搜索平台名称、地区或介绍</label>
      <input id="platform-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="例如：平台名称、英国、黄金…" />
      <div className="actions">
        <label>品类 <select value={category} onChange={e=>setCategory(e.target.value)}><option value="all">全部品类</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>地区 <select value={region} onChange={e=>setRegion(e.target.value)}><option value="all">全部地区</option>{regions.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label>核验状态 <select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">全部状态</option>{Object.entries(verification).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <button type="button" className="btn secondary" onClick={()=>{setQuery("");setCategory("all");setRegion("all");setStatus("all");}}>清除筛选</button>
      </div>
      <p className="muted" aria-live="polite">显示 {filtered.length} / {platforms.length} 家平台。列表按名称排序，不代表推荐或排名。</p>
    </section>
    {filtered.length===0&&<div className="notice">没有符合条件的平台档案。可尝试清除筛选条件。</div>}
    <section className="grid">{filtered.map(p=><article className="card" key={p.id}>
      <span className="tag">{labels[p.category]??p.category} · {p.region??"地区待补充"}</span>
      <h3>{p.name}</h3>{p.name_en&&<p className="muted">{p.name_en}</p>}
      <p>{p.description_zh||"平台介绍待补充。"}</p>
      <small>核验状态：{verification[p.verification_status]??"待核验"}</small>
      {p.last_verified_at&&<p className="muted">最近核验：{new Date(p.last_verified_at).toLocaleDateString("zh-CN")}</p>}
      {p.website_url&&<p><a href={p.website_url} target="_blank" rel="noreferrer">平台官网 ↗</a></p>}
      <Link href={`/platforms/${p.slug}`}>查看档案详情 →</Link>
    </article>)}</section>
  </>;
}
