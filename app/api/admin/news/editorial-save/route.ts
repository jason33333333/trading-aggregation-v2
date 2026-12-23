import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildEditorialEvidence, sha256Hex } from "@/lib/news/editorial-draft.mjs";
import { parseEditorialMarkdown } from "@/lib/news/editorial-markdown.mjs";

function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

export async function POST(request: NextRequest) {
  try {
    if (!sameOrigin(request)) return NextResponse.json({ error: "请求来源校验失败。" }, { status: 403 });
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
    if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
      return NextResponse.json({ error: "仅限有效管理员或版主使用。" }, { status: 403 });
    }

    const payload = await request.json() as { newsId?: unknown; draft?: unknown };
    const newsId = typeof payload.newsId === "string" ? payload.newsId.slice(0, 80) : "";
    const draft = typeof payload.draft === "string" ? payload.draft : "";
    if (!/^[0-9a-f-]{36}$/i.test(newsId)) return NextResponse.json({ error: "新闻编号无效。" }, { status: 400 });
    if (!draft.trim() || draft.length > 20000) return NextResponse.json({ error: "稿件不能为空且不得超过 20000 字符。" }, { status: 400 });

    const { data: item, error } = await db.from("news_items")
      .select("id,title,summary,canonical_url,source_name_snapshot,source_website_url_snapshot,published_at,fetched_at,status")
      .eq("id", newsId).maybeSingle();
    if (error || !item) return NextResponse.json({ error: "找不到这条新闻。" }, { status: 404 });
    if (!["pending", "filtered", "approved"].includes(item.status)) {
      return NextResponse.json({ error: "该新闻当前状态不允许保存编辑稿。" }, { status: 409 });
    }

    const editorial = parseEditorialMarkdown(draft);
    const source = {
      title: String(item.title || "").slice(0, 500),
      summary: String(item.summary || "").slice(0, 2000),
      publisher: String(item.source_name_snapshot || "").slice(0, 200),
      publisherWebsite: String(item.source_website_url_snapshot || "").slice(0, 500),
      originalUrl: String(item.canonical_url || "").slice(0, 1000),
      publishedAt: item.published_at || null,
      fetchedAt: item.fetched_at || null,
    };
    const sourceHash = await sha256Hex(JSON.stringify(source));
    const { data: savedVersions, error: saveError } = await db.rpc("save_news_editorial_draft", {
      p_news_item_id: newsId,
      p_zh: editorial.zh,
      p_en: editorial.en,
      p_risk_level: editorial.riskLevel,
      p_risk_reasons: editorial.riskReasons,
      p_verification_questions: editorial.verificationQuestions,
      p_must_human_review: true,
      p_source_content_sha256: sourceHash,
      p_model_id: "human-edited",
      p_prompt_version: "human-edit-v1",
      p_evidence: buildEditorialEvidence(source, sourceHash)
    });
    if (saveError) {
      console.error("[admin-news-editorial-save] failed", { code: saveError.code });
      return NextResponse.json({ error: "服务器保存失败，请保留本机备份后重试。" }, { status: 500 });
    }
    return NextResponse.json({ saved: true, savedVersions, savedAt: new Date().toISOString(), factCheckStatus: "needs_human_review" }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "稿件格式无效。";
    return NextResponse.json({ error: message.slice(0, 300) }, { status: 400 });
  }
}
