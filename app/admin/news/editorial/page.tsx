import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { NewsEditorialPreview } from "@/components/NewsEditorialPreview";
import { renderEditorialMarkdown } from "@/lib/news/editorial-draft.mjs";

type EditorialVersion = {
  id: string;
  news_item_id: string;
  language_code: "zh" | "en";
  revision: number;
  headline: string;
  dek: string;
  body_markdown: string;
  seo_title: string;
  seo_description: string;
  fact_check_status: string;
  risk_level: "low" | "medium" | "high";
  editorial_notes: unknown;
};

export default async function ApprovedNewsEditorialPage() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  const { data: items, error } = await db.from("news_items")
    .select("id,title,summary,canonical_url,source_name_snapshot,published_at,fetched_at")
    .eq("status", "approved")
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(50);

  let editorialByItem = new Map<string, {
    draft: string;
    versions: {
      zh?: { id: string; revision: number };
      en?: { id: string; revision: number };
      fact_check_status?: string;
      risk_level?: string;
    };
  }>();

  if (!error && items?.length) {
    const { data: rows, error: versionsError } = await db.from("news_editorial_versions")
      .select("id,news_item_id,language_code,revision,headline,dek,body_markdown,seo_title,seo_description,fact_check_status,risk_level,editorial_notes")
      .in("news_item_id", items.map(item => item.id))
      .order("revision", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500);

    if (!versionsError) {
      const latest = new Map<string, { zh?: EditorialVersion; en?: EditorialVersion }>();
      for (const row of (rows || []) as EditorialVersion[]) {
        const pair = latest.get(row.news_item_id) || {};
        if (row.language_code === "zh" && !pair.zh) pair.zh = row;
        if (row.language_code === "en" && !pair.en) pair.en = row;
        latest.set(row.news_item_id, pair);
      }
      for (const [newsId, pair] of latest) {
        if (!pair.zh || !pair.en) continue;
        const notes = Array.isArray(pair.zh.editorial_notes)
          ? pair.zh.editorial_notes as Array<{ kind?: string; items?: string[] }>
          : [];
        const noteItems = (kind: string) => notes.find(note => note.kind === kind)?.items || [];
        const editorial = {
          zh: { headline: pair.zh.headline, dek: pair.zh.dek, body_markdown: pair.zh.body_markdown, seo_title: pair.zh.seo_title, seo_description: pair.zh.seo_description },
          en: { headline: pair.en.headline, dek: pair.en.dek, body_markdown: pair.en.body_markdown, seo_title: pair.en.seo_title, seo_description: pair.en.seo_description },
          riskLevel: pair.zh.risk_level,
          riskReasons: noteItems("risk_reasons"),
          verificationQuestions: noteItems("verification_questions"),
          mustHumanReview: true as const,
        };
        editorialByItem.set(newsId, {
          draft: renderEditorialMarkdown(editorial),
          versions: {
            zh: { id: pair.zh.id, revision: pair.zh.revision },
            en: { id: pair.en.id, revision: pair.en.revision },
            fact_check_status: pair.zh.fact_check_status,
            risk_level: pair.zh.risk_level,
          },
        });
      }
    } else {
      console.error("[admin-news-editorial] versions unavailable", { code: versionsError.code });
    }
  }

  return (
    <main className="container">
      <span className="section-kicker">BILINGUAL NEWS EDITORIAL</span>
      <h1>已审核新闻双语编辑工作区</h1>
      <p className="muted">为已经通过新闻审核的内容补充中文与英文编辑初稿。AI 仅使用已收录标题、摘要和来源快照；生成结果保存为 draft，必须由编辑打开原文逐项核验。此页面不会更改新闻发布状态，也不会自动发布双语稿。</p>
      {error ? (
        <div className="notice">无法读取已审核新闻，请检查数据库连接后重试。</div>
      ) : !items?.length ? (
        <div className="notice">当前没有已审核新闻。</div>
      ) : (
        <>
          <p className="muted">最近已审核新闻：{items.length} 条（最多显示 50 条）。</p>
          <section className="grid">
            {items.map(item => {
              const saved = editorialByItem.get(item.id);
              return (
                <article className="card" key={item.id}>
                  <span className="tag">已审核原始新闻 · 双语稿仍需核验</span>
                  <h2>{item.title}</h2>
                  <p>{item.summary || "来源未提供摘要，请打开官方原文核验。"}</p>
                  <p className="muted">来源：{item.source_name_snapshot} · 发布时间：{item.published_at ? new Date(item.published_at).toLocaleString("zh-CN") : "未注明"}</p>
                  <p><a href={item.canonical_url} target="_blank" rel="noopener noreferrer">打开原始来源核验 ↗</a></p>
                  <NewsEditorialPreview
                    newsId={item.id}
                    initialDraft={saved?.draft || ""}
                    initialVersions={saved?.versions || null}
                  />
                </article>
              );
            })}
          </section>
        </>
      )}
    </main>
  );
}
