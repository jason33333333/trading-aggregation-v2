import { SectionSearch } from "@/components/SectionSearch";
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
    <main className="container content-page content-news"><SectionSearch placeholder="搜索资讯标题、监管机构、关键词…"/>
      <h1>金融监管与市场资讯</h1>
      <p className="muted">官方机构资讯经来源核验后可免人工审核发布，并保留机构名称、原文链接与发布时间。涉及指控、调查、处罚等内容仅代表发布机构原文所述，不代表本站独立认定事实；请会员查阅原文并自行判断。</p>
      {unavailable ? (
        <div className="notice">资讯系统正在配置中，数据库迁移完成后将显示已审核资讯。</div>
      ) : !items.length ? (
        <div className="notice">暂时没有已审核发布的资讯。</div>
      ) : (
        <section className="grid">
          {items.map((item) => (
            <article className="card" key={item.id}>
              <span className="tag">官方来源：{item.source_name_snapshot}</span>\n              <p className="muted">官方原文转载摘要 · 请以来源机构原文为准，读者自行判断</p>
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
