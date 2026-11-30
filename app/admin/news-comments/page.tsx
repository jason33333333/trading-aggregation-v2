import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function moderateComment(formData: FormData) {
  "use server";
  const id = String(formData.get("comment_id") || "");
  const status = String(formData.get("status") || "");
  if (!id || !["approved", "rejected", "hidden"].includes(status)) redirect("/admin/news-comments?result=invalid");

  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/forum");

  const { data, error } = await db.from("news_comments")
    .update({ status, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id).eq("status", "pending").select("id").maybeSingle();
  if (error) {
    console.error("[comment moderation] update failed", { id, code: error.code, message: error.message });
    redirect("/admin/news-comments?result=error");
  }
  if (!data) redirect("/admin/news-comments?result=already_processed");
  revalidatePath("/admin/news-comments");
  revalidatePath("/news");
  redirect("/admin/news-comments?result=success");
}

export default async function AdminNewsCommentsPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const { result } = await searchParams;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/forum");

  const { data: comments, error } = await db.from("news_comments")
    .select("id,body,created_at,news_item_id,author_id,news_items(title,canonical_url,source_name_snapshot)")
    .eq("status", "pending").order("created_at", { ascending: true }).limit(100);
  const messages: Record<string,string> = {
    success: "评论审核状态已更新。",
    error: "更新失败，请检查数据库权限。",
    already_processed: "该评论已被其他管理员处理，请刷新。",
    invalid: "审核请求无效。",
  };

  return <main className="container">
    <h1>新闻评论审核</h1>
    <p className="muted">会员评论先进入待审核队列；只有审核通过的评论才会公开显示。</p>
    {result && <div className="notice" role="status">{messages[result] || "操作已处理。"}</div>}
    {error ? <div className="notice">无法读取评论队列：{error.message}</div> : !comments?.length ? <div className="notice">当前没有待审核评论。</div> :
      <section className="grid">{comments.map((comment: any) => {
        const news = Array.isArray(comment.news_items) ? comment.news_items[0] : comment.news_items;
        return <article className="card" key={comment.id}>
          <p>{comment.body}</p>
          <p className="muted">提交时间：{new Date(comment.created_at).toLocaleString("zh-CN")}</p>
          <p className="muted">对应资讯：{news?.title || "资讯已不可用"} · {news?.source_name_snapshot || ""}</p>
          {news?.canonical_url && <p><a href={news.canonical_url} target="_blank" rel="noreferrer">查看原文</a></p>}
          <form action={moderateComment} className="actions">
            <input type="hidden" name="comment_id" value={comment.id}/>
            <button className="btn" name="status" value="approved">审核通过</button>
            <button className="btn secondary" name="status" value="rejected">驳回</button>
            <button className="btn secondary" name="status" value="hidden">隐藏</button>
          </form>
        </article>;
      })}</section>}
  </main>;
}
