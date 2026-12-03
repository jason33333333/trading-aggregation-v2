import { createClient } from "@/lib/supabase/server";
import { NewsEngagement } from "@/components/NewsEngagement";

export const metadata = {
  title: "金融监管与市场资讯 | 交易聚合",
  description: "来自官方监管机构与交易所的金融市场资讯，保留来源与原文链接。",
};

export default async function NewsPage() {
  let items: any[] = [];
  let unavailable = false;
  try {
    const db = await createClient();
    const { data, error } = await db.from("news_items")
      .select("id,title,summary,canonical_url,source_name_snapshot,source_website_url_snapshot,published_at,fetched_at")
      .eq("status", "approved")
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(50);
    if (error) throw error;
    items = data || [];
  } catch {
    unavailable = true;
  }

  return (
    <main className="container content-page content-news">
      <h1>金融监管与市场资讯</h1>
      <p className="muted">仅展示通过系统筛选并获准公开的资讯。每条新闻均标注来源机构并链接原文；摘要仅用于导航，不替代原文。</p>
      {unavailable ? (
        <div className="notice">资讯系统正在配置中，数据库迁移完成后将显示已审核资讯。</div>
      ) : !items.length ? (
        <div className="notice">暂时没有已审核发布的资讯。</div>
      ) : (
        <section className="grid">
          {items.map((item) => (
            <article className="card" key={item.id}>
              <span className="tag">来源：{item.source_name_snapshot}</span>
              <h3>{item.title}</h3>
              <p>{item.summary || "请打开原文查看完整公告。"}</p>
              <p className="muted">发布时间：{item.published_at ? new Date(item.published_at).toLocaleString("zh-CN") : "未注明"} · 收录：{new Date(item.fetched_at).toLocaleDateString("zh-CN")}</p>
              <p className="muted">来源机构：{item.source_name_snapshot}</p>
              <p><a href={item.canonical_url} target="_blank" rel="noreferrer">查看来源原文 →</a>{item.source_website_url_snapshot && <> · <a href={item.source_website_url_snapshot} target="_blank" rel="noreferrer">机构官网</a></>}</p>
              <NewsEngagement newsId={item.id}/>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}
