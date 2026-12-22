"use client";

import { useMemo, useState } from "react";
import { NewsEngagement } from "@/components/NewsEngagement";

type NewsItem = {
  id: string;
  title: string;
  summary: string | null;
  canonical_url: string;
  source_name_snapshot: string;
  source_website_url_snapshot: string;
  published_at: string | null;
  fetched_at: string;
  category: string;
};

const categories = ["全部", "监管机构", "交易所", "其他来源（待分类）"];
const ranges = [
  { value: "all", label: "全部时间" },
  { value: "24h", label: "最近 24 小时" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
];

export function NewsFeed({ items }: { items: NewsItem[] }) {
  const [category, setCategory] = useState("全部");
  const [range, setRange] = useState("all");
  const [source, setSource] = useState("all");
  const [query, setQuery] = useState("");

  const sources = useMemo(() => Array.from(new Set(items.map(item => item.source_name_snapshot).filter(Boolean))).sort((a,b) => a.localeCompare(b, "zh-CN")), [items]);
  const filtered = useMemo(() => {
    const now = Date.now();
    const durations: Record<string, number> = { "24h": 24 * 60 * 60 * 1000, "7d": 7 * 86400000, "30d": 30 * 86400000 };
    const term = query.trim().toLocaleLowerCase();
    return items.filter(item => {
      if (category !== "全部" && item.category !== category) return false;
      if (source !== "all" && item.source_name_snapshot !== source) return false;
      const date = new Date(item.published_at || item.fetched_at).getTime();
      if (range !== "all" && (!Number.isFinite(date) || now - date > durations[range] || date > now + 86400000)) return false;
      if (term && ![item.title, item.summary || "", item.source_name_snapshot].join(" ").toLocaleLowerCase().includes(term)) return false;
      return true;
    });
  }, [items, category, range, source, query]);

  return <div className="news-feed">
    <section className="card news-filter-panel" aria-label="资讯筛选">
      <div className="news-filter-heading"><div><span className="section-kicker">DISCOVER OFFICIAL UPDATES</span><h2>筛选资讯</h2></div><span className="muted">{filtered.length} / {items.length} 条</span></div>
      <div className="news-category-filters" role="group" aria-label="来源类别">
        {categories.map(value => <button key={value} type="button" className={category === value ? "btn" : "btn secondary"} aria-pressed={category === value} onClick={() => setCategory(value)}>{value}</button>)}
      </div>
      <div className="news-filter-controls">
        <label>时间范围
          <select value={range} onChange={event => setRange(event.target.value)}>
            {ranges.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label>来源机构
          <select value={source} onChange={event => setSource(event.target.value)}>
            <option value="all">全部机构</option>
            {sources.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="news-keyword-filter">关键词
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索标题、摘要或机构名称" />
        </label>
      </div>
      <p className="muted news-filter-note">类别按来源机构的官方域名白名单归类；未匹配域名显示为“其他来源（待分类）”。时间筛选优先使用原文发布时间，缺失时使用本站收录时间。</p>
    </section>
    {filtered.length ? <section className="news-results" aria-live="polite">
      {filtered.map(item => <article className="card news-item-card" key={item.id}>
        <div className="news-item-meta"><span className="tag">{item.category}</span><span className="tag">官方来源</span></div>
        <p className="muted news-source-name">{item.source_name_snapshot}</p>
        <h2>{item.title}</h2>
        <p className="news-item-summary">{item.summary || "请打开官方原文查看完整公告。"}</p>
        <div className="news-item-dates">
          <span>发布时间：{item.published_at ? new Date(item.published_at).toLocaleString("zh-CN") : "未注明"}</span>
          <span>本站收录：{new Date(item.fetched_at).toLocaleDateString("zh-CN")}</span>
        </div>
        <div className="news-item-links">
          <a className="btn" href={item.canonical_url} target="_blank" rel="noopener noreferrer">查看官方原文 ↗</a>
          <a href={item.source_website_url_snapshot} target="_blank" rel="noopener noreferrer">机构官网</a>
        </div>
        <NewsEngagement newsId={item.id} />
      </article>)}
    </section> : <div className="notice">没有符合当前筛选条件的资讯。请调整类别、时间、机构或关键词。</div>}
  </div>;
}
