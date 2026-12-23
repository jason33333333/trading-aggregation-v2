import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function reviewDraft(formData: FormData) {
  "use server";
  const draftId = String(formData.get("draft_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").slice(0, 2000);
  if (!/^[0-9a-f-]{36}$/i.test(draftId) || !["approved", "rejected"].includes(decision)) {
    redirect("/admin/agent-replies?result=invalid");
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
    redirect("/forum");
  }
  const { error } = await db.rpc("resolve_agent_reply_draft", {
    p_draft_id: draftId, p_decision: decision, p_resolution_note: note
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
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
    redirect("/forum");
  }

  const { data: drafts, error } = await db.from("agent_reply_drafts")
    .select("id,agent_key,target_type,target_id,draft_body,language,status,created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(100);

  return (
    <main className="container">
      <div className="admin-heading">
        <div>
          <span className="section-kicker">AGENT REPLY DRAFTS</span>
          <h1>AI 用户回复草稿</h1>
          <p className="muted">AI 只生成并保存草稿。管理员审核通过仅代表文字审核完成，不会发送、发布或写入论坛评论；需要由工作人员自行复制并决定后续操作。</p>
        </div>
        <a className="btn secondary" href="/admin">返回管理后台</a>
      </div>
      {result === "success" && <div className="notice" role="status">草稿审核结果已保存，审计记录已写入。没有发送任何消息。</div>}
      {result === "error" && <div className="notice" role="alert">保存失败。请检查管理员权限、数据库迁移状态及服务日志。</div>}
      {result === "invalid" && <div className="notice" role="alert">提交的草稿审核请求无效。</div>}
      {error && <div className="notice" role="alert">无法读取草稿队列，请稍后重试。</div>}
      <p className="muted">待审核草稿：{drafts?.length ?? 0} 条（最多显示 100 条）。</p>
      {!error && !drafts?.length && <div className="notice">当前没有待审核的 AI 回复草稿。</div>}
      <section className="grid">
        {(drafts ?? []).map(draft => (
          <article className="card" key={draft.id}>
            <div className="tag">{draft.target_type} · {draft.language}</div>
            <h3>回复对象：{draft.target_id}</h3>
            <p style={{ whiteSpace: "pre-wrap" }}>{draft.draft_body}</p>
            <small className="muted">Agent：{draft.agent_key} · 创建：{new Date(draft.created_at).toLocaleString("zh-CN")}</small>
            <form action={reviewDraft} className="form">
              <input type="hidden" name="draft_id" value={draft.id} />
              <label>管理员审核备注<textarea name="note" rows={2} maxLength={2000} /></label>
              <div className="actions">
                <button className="btn" name="decision" value="approved">审核通过（仅标记，不发送）</button>
                <button className="btn secondary" name="decision" value="rejected">驳回草稿</button>
              </div>
            </form>
          </article>
        ))}
      </section>
    </main>
  );
}
