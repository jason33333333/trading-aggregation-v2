"use client";

import { useEffect, useState } from "react";

export function SectionSearch({ placeholder = "搜索本版块内容、名称或关键词…" }: { placeholder?: string }) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const items = Array.from(document.querySelectorAll<HTMLElement>("main .card, main .grid > article, main [data-searchable], main .market-item, main .service-card"));
    for (const item of items) {
      const text = (item.innerText || item.textContent || "").toLocaleLowerCase();
      item.hidden = !!normalized && !text.includes(normalized);
    }
    return () => { for (const item of items) item.hidden = false; };
  }, [query]);
  return (
    <div className="section-search-dock" role="search" aria-label="搜索当前版块">
      <span aria-hidden="true">⌕</span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder={placeholder} aria-label="搜索当前版块内容" />
      {query && <button type="button" onClick={() => setQuery("")}>清除</button>}
      <small>{query ? "正在筛选当前版块" : "搜索当前页面"}</small>
    </div>
  );
}
