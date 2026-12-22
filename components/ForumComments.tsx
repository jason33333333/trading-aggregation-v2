"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { ContentReportButton } from "@/components/ContentReportButton";

type ForumComment = {
  id: string;
  body: string;
  created_at: string;
};

export function ForumComments({
  postId,
  comments,
  canComment,
}: {
  postId: string;
  comments: ForumComment[];
  canComment: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) {
      setNotice("请先填写评论内容。");
      return;
    }

    setBusy(true);
    setNotice("");
    try {
      const supabase = createClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) throw new Error("请先登录后再发表评论。");
      if (!user.email_confirmed_at) throw new Error("请先完成邮箱验证，再提交评论。");

      const { error } = await supabase.from("forum_comments").insert({
        post_id: postId,
        author_id: user.id,
        body: trimmed,
        status: "pending",
      });
      if (error) throw error;

      setBody("");
      setNotice("评论已提交，管理员审核通过后才会公开显示。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "评论提交失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="forum-comments" aria-label="帖子评论">
      <h4>评论（{comments.length}）</h4>
      {comments.length === 0 ? (
        <p className="muted">目前还没有公开评论。</p>
      ) : (
        <ul className="forum-comment-list">
          {comments.map(comment => (
            <li key={comment.id} className="forum-comment">
              <p>{comment.body}</p>
              <div className="forum-comment-meta">
                <small className="muted">{new Date(comment.created_at).toLocaleString("zh-CN")}</small>
                <ContentReportButton targetType="comment" targetId={comment.id} />
              </div>
            </li>
          ))}
        </ul>
      )}

      {canComment ? (
        <form className="form forum-comment-form" onSubmit={submit}>
          <label htmlFor={`forum-comment-${postId}`}>发表评论</label>
          <textarea
            id={`forum-comment-${postId}`}
            value={body}
            onChange={event => setBody(event.target.value)}
            rows={3}
            maxLength={5000}
            required
            disabled={busy}
            placeholder="请围绕主题理性交流，不要发布个人隐私或未经证实的指控。"
          />
          <button className="btn secondary" type="submit" disabled={busy || !body.trim()}>
            {busy ? "提交中…" : "提交评论审核"}
          </button>
        </form>
      ) : (
        <p className="muted">登录并完成邮箱验证后可以发表评论。<Link href="/login">登录 / 注册</Link></p>
      )}
      {notice && <p className="muted" role="status">{notice}</p>}
    </section>
  );
}
