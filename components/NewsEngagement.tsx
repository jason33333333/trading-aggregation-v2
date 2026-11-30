"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Comment = { id: string; body: string; created_at: string };
export function NewsEngagement({ newsId }: { newsId: string }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState<Comment[]>([]);
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const db = useMemo(() => createClient(), []);

  const refresh = useCallback(async () => {
    const [{ data: auth }, { data: counts }, { data: rows }] = await Promise.all([
      db.auth.getUser(),
      db.rpc("get_news_reaction_counts", { p_news_item_ids: [newsId] }),
      db.from("news_comments").select("id,body,created_at").eq("news_item_id", newsId).eq("status", "approved").order("created_at", { ascending: true }).limit(50),
    ]);
    const uid = auth.user?.id ?? null;
    setUserId(uid);
    setLikes(Number(counts?.[0]?.reaction_count ?? 0));
    setComments(rows ?? []);
    if (uid) {
      const { data: reaction } = await db.from("news_reactions").select("id").eq("news_item_id", newsId).eq("user_id", uid).maybeSingle();
      setLiked(!!reaction);
    } else setLiked(false);
  }, [db, newsId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function toggleLike() {
    if (!userId) { setNotice("请先登录后点赞。"); return; }
    setBusy(true); setNotice("");
    const result = liked
      ? await db.from("news_reactions").delete().eq("news_item_id", newsId).eq("user_id", userId)
      : await db.from("news_reactions").insert({ news_item_id: newsId, user_id: userId });
    setBusy(false);
    if (result.error) setNotice("点赞操作未成功，请确认已登录并完成邮箱验证后重试。");
    else await refresh();
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId) { setNotice("请先登录并完成邮箱验证后评论。"); return; }
    const value = body.trim();
    if (!value) return;
    setBusy(true); setNotice("");
    const { error } = await db.from("news_comments").insert({ news_item_id: newsId, author_id: userId, body: value, status: "pending" });
    setBusy(false);
    if (error) setNotice("评论提交失败，请确认已登录并完成邮箱验证。");
    else { setBody(""); setNotice("评论已提交，审核通过后公开显示。"); }
  }

  return <div className="news-engagement">
    <div className="engagement-actions">
      <button className="btn secondary" type="button" onClick={toggleLike} disabled={busy}>{liked ? "♥ 已点赞" : "♡ 点赞"} · {likes}</button>
      <span className="muted">{comments.length} 条公开评论</span>
    </div>
    <h4>会员评论</h4>
    <form className="comment-form" onSubmit={submitComment}>
      <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={3000} rows={3} placeholder={userId ? "分享你的看法（最多 3000 字）" : "登录并验证邮箱后即可评论"} disabled={!userId || busy}/>
      <button className="btn" type="submit" disabled={!userId || busy || !body.trim()}>提交评论</button>
    </form>
    {notice && <p className="muted" role="status">{notice}</p>}
    {comments.map(comment => <div className="news-comment" key={comment.id}><p>{comment.body}</p><small className="muted">{new Date(comment.created_at).toLocaleString("zh-CN")}</small></div>)}
  </div>;
}
