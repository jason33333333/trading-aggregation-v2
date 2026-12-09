"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

type Platform = {
  id: string; name: string; name_en: string | null; slug: string;
  category: string; region: string | null; website_url: string | null;
  description_zh: string | null; verification_status: string; published: boolean;
};
type Evidence = {
  platform_id: string; evidence_type: string; verification_status: string;
};
type RegulatoryRecord = { platform_id: string; verification_status: string };
const requiredTypes = [
  ["regulation", "监管与牌照"],
  ["company", "法律实体"],
  ["fees", "费用与佣金"],
  ["spread", "点差与执行"],
  ["slippage", "滑点"],
  ["withdrawal", "出入金"],
  ["complaint", "投诉与风险记录"],
] as const;
const statusNames: Record<string,string> = {
  verified: "已核验", corroborated: "交叉佐证", unverified: "待核验",
  disputed: "有争议", under_review: "审核中", partially_verified: "部分核验",
};
export function PlatformCoverage({ platforms, evidence, regulatoryRecords }: { platforms: Platform[]; evidence: Evidence[]; regulatoryRecords: RegulatoryRecord[] }) {
  const [query,setQuery] = useState("");
  const [filter,setFilter] = useState("incomplete");
  const rows = useMemo(() => {
    const byPlatform = new Map<string,Evidence[]>();
    const regulatoryByPlatform = new Map<string,RegulatoryRecord[]>();
    for (const item of evidence) {
      const list = byPlatform.get(item.platform_id) ?? [];
      list.push(item); byPlatform.set(item.platform_id,list);
    }
    for (const item of regulatoryRecords) {
      const list = regulatoryByPlatform.get(item.platform_id) ?? [];
      list.push(item); regulatoryByPlatform.set(item.platform_id,list);
    }
    return platforms.map(platform => {
      const items = byPlatform.get(platform.id) ?? [];
      const registryItems = regulatoryByPlatform.get(platform.id) ?? [];
      const checked = new Set(items.filter(x => ["verified","corroborated"].includes(x.verification_status)).map(x => x.evidence_type));
      if (registryItems.some(x => x.verification_status === "verified")) checked.add("regulation");
      const pending = items.filter(x => !["verified","corroborated"].includes(x.verification_status)).length + registryItems.filter(x => !["verified","corroborated"].includes(x.verification_status)).length;
      const missing = requiredTypes.filter(([key]) => !checked.has(key));
      const percent = Math.round((requiredTypes.length-missing.length)/requiredTypes.length*100);
      return { ...platform, items, missing, pending, percent, verified: requiredTypes.length-missing.length };
    }).filter(p => {
      const q=query.trim().toLocaleLowerCase();
      const matches = !q || [p.name,p.name_en,p.slug,p.region].filter(Boolean).join(" ").toLocaleLowerCase().includes(q);
      return matches && (filter==="all" || (filter==="incomplete" && p.missing.length>0) || (filter==="pending" && p.pending>0) || (filter==="complete" && p.missing.length===0));
    }).sort((a,b)=>a.percent-b.percent || b.pending-a.pending || a.name.localeCompare(b.name));
  },[platforms,evidence,regulatoryRecords,query,filter]);
  return <>
    <section className="card">
      <div className="actions">
        <label>搜索平台<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="名称、英文名或地区"/></label>
        <label>筛选<select value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="incomplete">有资料缺口</option><option value="pending">有待核验证据</option>
          <option value="complete">必需证据齐全</option><option value="all">全部平台</option>
        </select></label>
      </div>
      <p className="muted">当前显示 {rows.length} / {platforms.length} 个平台。完整度只统计已核验或交叉佐证的必需证据，不把自动采集的待核验内容算作已完成。</p>
    </section>
    {!rows.length && <div className="notice">没有符合筛选条件的平台。</div>}
    <section className="grid">
      {rows.map(p=><article className="card" key={p.id}>
        <div className="actions" style={{justifyContent:"space-between"}}>
          <span className="tag">{p.category} · {p.region || "地区待补充"}</span>
          <strong>{p.percent}%</strong>
        </div>
        <h3>{p.name}{p.name_en&&<small> / {p.name_en}</small>}</h3>
        <div aria-label={"证据完整度 "+p.percent+"%"} style={{height:8,background:"var(--surface-muted, #e5e7eb)",borderRadius:8,overflow:"hidden"}}>
          <div style={{height:"100%",width:p.percent+"%",background:"var(--accent, #2563eb)"}}/>
        </div>
        <p className="muted">{p.verified}/{requiredTypes.length} 项必需证据已核验 · {p.pending} 条待核验或争议证据 · {p.published?"已公开":"未公开"}</p>
        <h4>待补齐的核验证据</h4>
        {p.missing.length ? <ul>{p.missing.map(([key,label])=><li key={key}>{label}</li>)}</ul> : <p>必需证据类别已齐全；仍需持续监测来源有效性。</p>}
        {p.pending>0&&<p className="muted">另有 {p.pending} 条采集或提交的证据尚未完成核验。</p>}
        <Link href="/admin/platforms">进入平台档案审核 →</Link>
      </article>)}
    </section>
    <section className="card">
      <h2>完整度计算口径</h2>
      <p>监管与牌照、法律实体、费用与佣金、点差与执行、滑点、出入金、投诉与风险记录，共 7 类。每类至少一条状态为“已核验”或“交叉佐证”的证据才计入完成度。</p>
      <p className="muted">“投诉与风险记录”也包括经查证的“未发现公开记录”核查结果；不能因为没有投诉资料就默认没有风险。此工作台只提示缺口，不自动认证平台或发布档案。</p>
    </section>
  </>;
}
