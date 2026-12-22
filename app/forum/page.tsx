import { SectionSearch } from "@/components/SectionSearch";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ForumPostForm } from "@/components/ForumPostForm";
import { ContentReportButton } from "@/components/ContentReportButton";
import { ForumComments } from "@/components/ForumComments";

export default async function ForumPage() {
  let posts: any[] = [];
  let signedIn = false;
  let verified = false;
  let activeAccount = false;
  let ready = false;
  let commentsByPost: Record<string, any[]> = {};
  try {
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    signedIn = !!user;
    verified = !!user?.email_confirmed_at;
    if (user) {
      const { data: profile } = await db.from("profiles")
        .select("account_status").eq("id", user.id).maybeSingle();
      activeAccount = profile?.account_status === "active";
    }
    const { data, error } = await db.from("forum_posts")
      .select("id,title,body,post_type,created_at")
      .eq("status", "approved")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw error;
    posts = data ?? [];
    if (posts.length > 0) {
      const { data: commentRows, error: commentsError } = await db.from("forum_comments")
        .select("id,post_id,body,created_at")
        .in("post_id", posts.map(post => post.id))
        .eq("status", "approved")
        .order("created_at", { ascending: true });
      if (!commentsError && commentRows) {
        commentsByPost = commentRows.reduce((groups: Record<string, any[]>, comment: any) => {
          (groups[comment.post_id] ??= []).push(comment);
          return groups;
        }, {});
      }
    }
    ready = true;
  } catch {
    // Keep the public forum shell visible when the database is unavailable.
  }

  return <main className="container content-page content-forum">
    <SectionSearch placeholder="搜索主题、帖子内容或关键词…" />
    <span className="content-page-eyebrow">TRADING AGGREGATION / INDEPENDENT RESEARCH</span>
    <h1>交易者论坛</h1>
    <p className="muted">完成邮箱验证且账户状态正常后方可发帖或评论；平台曝光、投诉或风险指控必须经人工审核后发布。用户可举报不当内容，举报由管理员人工处理。</p>
    <div className="grid">
      <article className="card"><h3>社区规则</h3><ul>
        <li>禁止虚假信息、辱骂、人肉及泄露隐私。</li>
        <li>曝光内容须提供可核查证据，并保护个人隐私。</li>
        <li>曝光内容由管理员人工审核后发布。</li>
        <li>不接受平台付费广告、付费排名或隐性推广。</li>
        <li>举报应基于具体内容和可核查理由，不得滥用举报功能。</li>
      </ul></article>
      <article className="card"><h3>账户状态</h3>
        {!signedIn && <><p className="muted">登录并完成邮箱验证后可以发帖、评论或举报内容。</p><Link className="btn" href="/login">登录 / 注册</Link></>}
        {signedIn && !verified && <p className="muted">当前账户尚未完成邮箱验证，请先检查注册邮箱。</p>}
        {signedIn && verified && !activeAccount && <p className="muted">当前账户状态不允许发帖或评论。如有疑问，请联系管理员。</p>}
        {signedIn && verified && activeAccount && <p className="muted">邮箱已验证且账户状态正常。帖子和评论提交后进入人工审核队列。</p>}
      </article>
    </div>
    {ready && signedIn && verified && activeAccount && <ForumPostForm />}
    {!ready && <div className="notice">论坛数据库暂时不可用。恢复后将显示已审核主题。</div>}
    <h2>最新已审核主题</h2>
    {ready && posts.length === 0 && <p className="muted">目前还没有公开主题。</p>}
    <section className="grid">
      {posts.map(post => <article className="card" key={post.id}>
        <span className="tag">{post.post_type === "exposure" ? "平台曝光" : post.post_type === "question" ? "问题求助" : "普通讨论"}</span>
        <h3>{post.title}</h3>
        <p>{post.body}</p>
        <small className="muted">{new Date(post.created_at).toLocaleString("zh-CN")}</small>
        <div className="forum-post-actions"><ContentReportButton targetType="post" targetId={post.id} /></div>
        <ForumComments postId={post.id} comments={commentsByPost[post.id] ?? []} canComment={signedIn && verified && activeAccount} />
      </article>)}
    </section>
  </main>;
}
