import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function requireStaff() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }
  return { db, user };
}

async function moderateComment(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const commentId = String(formData.get("comment_id") || "").trim();
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").trim().slice(0, 2000);

  if (!/^[0-9a-f-]{36}$/i.test(commentId) || !["approved", "hidden"].includes(decision)) {
    redirect("/admin/forum-comments?result=invalid");
  }

  const { data: updated, error } = await db.from("forum_comments")
    .update({
      status: decision,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", commentId)
    .eq("status", "pending")
    .select("id,post_id")
    .maybeSingle();

  if (error) {
    console.error("[forum comment moderation] update failed", { code: error.code });
    redirect("/admin/forum-comments?result=update_error");
  }
  if (!updated) redirect("/admin/forum-comments?result=stale");

  const { error: auditError } = await db.from("moderation_actions").insert({
    moderator_id: user.id,
    target_type: "comment",
    target_id: commentId,
    action: decision === "approved" ? "approve" : "hide",
    reason: note,
  });
  if (auditError) {
    console.error("[forum comment moderation] audit insert failed", { code: auditError.code });
    redirect("/admin/forum-comments?result=audit_warning");
  }

  revalidatePath("/admin/forum-comments");
  revalidatePath("/admin");
  revalidatePath("/forum");
  redirect("/admin/forum-comments?result=" + decision);
}

export default async function ForumCommentModerationPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const { db } = await requireStaff();
  const { result } = await searchParams;
  const { data: comments, error } = await db.from("forum_comments")
    .select("id,post_id,author_id,body,created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(100);

  const postIds = [...new Set((comments ?? []).map(comment => comment.post_id))];
  const { data: posts } = postIds.length
    ? await db.from("forum_posts").select("id,title,status").in("id", postIds)
    : { data: [] };
  const postById = new Map((posts ?? []).map(post => [post.id, post]));
  const messages: Record<string, string> = {
    approved: "评论已通过审核并公开。",
    hidden: "评论已隐藏，不会公开。",
    stale: "该评论已被其他管理员处理，请刷新队列。",
    invalid: "审核请求无效。",
    update_error: "评论状态更新失败，请检查权限和数据库日志。",
    audit_warning: "评论状态已更新，但补充审核日志写入失败；请检查管理员日志。",
  };

  return <main className="container content-page">
    <div className="admin-heading">
      <div>
        <span className="section-kicker">FORUM COMMENT MODERATION</span>
        <h1>论坛评论审核</h1>
        <p className="muted">新评论默认待审核。只有通过审核的评论才会出现在公开主题中；隐藏操作不会删除原始记录。</p>
      </div>
      <a className="btn secondary" href="/admin">返回管理后台</a>
    </div>
    {result && messages[result] && <div className="notice" role="status">{messages[result]}</div>}
    {error && <div className="notice" role="alert">评论队列读取失败：{error.message}</div>}
    <p className="muted">待审核评论：{(comments ?? []).length} 条（最多显示 100 条）。</p>
    {!error && (!comments || comments.length === 0) && <div className="notice">当前没有待审核评论。</div>}
    <section className="grid">
      {(comments ?? []).map(comment => {
        const post = postById.get(comment.post_id);
        return <article className="card" key={comment.id}>
          <span className="tag">待审核评论</span>
          <h2>{post?.title || "所属主题不可读取"}</h2>
          <p className="muted">主题状态：{post?.status || "未知"} · 作者 ID：{comment.author_id}</p>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{comment.body}</p>
          <small className="muted">提交时间：{new Date(comment.created_at).toLocaleString("zh-CN")}</small>
          <form action={moderateComment} className="form">
            <input type="hidden" name="comment_id" value={comment.id} />
            <label>审核备注<textarea name="note" rows={2} maxLength={2000} placeholder="记录审核理由（可选）" /></label>
            <div className="actions">
              <button className="btn" name="decision" value="approved">通过并公开</button>
              <button className="btn secondary" name="decision" value="hidden">隐藏</button>
            </div>
          </form>
        </article>;
      })}
    </section>
  </main>;
}
