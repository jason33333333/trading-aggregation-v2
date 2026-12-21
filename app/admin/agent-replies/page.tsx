import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function reviewDraft(formData: FormData) {
  "use server";
  const draftId = String(formData.get("draft_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").slice(0, 2000);
  if (!/^[0-9a-f-]{36}$/i.test(draftId) || !["approved_ready", "rejected"].includes(decision)) {
    redirect("/admin/agent-replies?result=invalid");
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }
  const { error } = await db.rpc("resolve_agent_reply_draft", {
    p_draft_id: draftId, p_decision: decision, p_reviewer_note: note
  });
  revalidatePath("/admin/agent-replies");
  revalidatePath("/admin");
  redirect("/admin/agent-replies?result=" + (error ? "error" : "success"));
}

export const dynamic = "force-dynamic";

export default async function AgentReplyDraftsPage({
  searchParams
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const { result } = await searchParams;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  const { data: drafts, error } = await db.from("agent_reply_drafts")
    .select("id,agent_key,target_type,target_id,recipient_user_id,language,subject,body,context_summary,source_urls,created_at")
    .eq("status", "pending_review")
    .order("created_at", { ascending: true })
    .limit(100);

  return (
    <main className="container">
      <div className="admin-heading">
        <div><span className="section-kicker">AGENT REPLY DRAFTS</span><h1>Agent 回复草稿审核</h1>
          <p className="muted">AI 只能生成草稿。审核通过仅表示内容获准进入后续发送流程，不会自动发邮件、站内信或公开发布。</p>
        </div>
        <a className="btn secondary" href="/admin">返回管理后台</a>
      </div>
      {result === "success" && <div className="notice" role="status">草稿审核结果已保存。</div>}
      {result === "error" && <div className="notice" role="alert">保存失败。请检查权限、数据库迁移状态及服务日志。</div>}
      {result === "invalid" && <div className="notice" role="alert">提交的审核请求无效。</div>}
      {error && <div className="notice" role="alert">无法读取回复草稿：{error.message}</div>}
      <p className="muted">待审核草稿：{drafts?.length ?? 0} 条（最多显示 100 条）。</p>
      {!error && !drafts?.length && <div className="notice">当前没有待审核回复草稿。</div>}
      <section className="grid">
        {(drafts ?? []).map((draft) => (
          <article className="card" key={draft.id}>
            <div className="tag">{draft.target_type} · {draft.language}</div>
            <h3>{draft.subject}</h3>
            <p style={{ whiteSpace: "pre-wrap" }}>{draft.body}</p>
            <small className="muted">目标：{draft.target_id} · 收件用户：{draft.recipient_user_id}</small>
            <p className="muted">Agent：{draft.agent_key} · 提交：{new Date(draft.created_at).toLocaleString("zh-CN")}</p>
            {draft.context_summary && <p><b>上下文摘要：</b>{draft.context_summary}</p>}
            {Array.isArray(draft.source_urls) && draft.source_urls.length > 0 && (
              <ul>{draft.source_urls.map((url: string) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>
            )}
            <form action={reviewDraft} className="form">
              <input type="hidden" name="draft_id" value={draft.id} />
              <label>审核备注<textarea name="note" rows={2} maxLength={2000} /></label>
              <div className="actions">
                <button className="btn" name="decision" value="approved_ready">批准草稿</button>
                <button className="btn secondary" name="decision" value="rejected">驳回草稿</button>
              </div>
            </form>
          </article>
        ))}
      </section>
    </main>
  );
}
