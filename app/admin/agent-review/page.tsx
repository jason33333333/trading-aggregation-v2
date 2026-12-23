import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function resolveFlag(formData: FormData) {
  "use server";
  const flagId = String(formData.get("flag_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").slice(0, 2000);
  if (!/^[0-9a-f-]{36}$/i.test(flagId) || !["resolved", "dismissed"].includes(decision)) {
    redirect("/admin/agent-review?result=invalid");
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
    redirect("/forum");
  }
  const { error } = await db.rpc("resolve_agent_moderation_flag", {
    p_flag_id: flagId, p_decision: decision, p_resolution_note: note
  });
  revalidatePath("/admin/agent-review");
  revalidatePath("/admin");
  redirect("/admin/agent-review?result=" + (error ? "error" : "success"));
}

export const dynamic = "force-dynamic";

export default async function AgentReviewPage({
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

  const { data: flags, error } = await db.from("agent_moderation_flags")
    .select("id,agent_key,target_type,target_id,reason_code,reason,evidence_urls,status,created_at")
    .in("status", ["pending", "in_review"])
    .order("created_at", { ascending: true })
    .limit(100);

  return (
    <main className="container">
      <div className="admin-heading">
        <div>
          <span className="section-kicker">AGENT HUMAN REVIEW</span>
          <h1>Agent 人工复核队列</h1>
          <p className="muted">AI 只能提交复核线索。只有管理员可以处理；处理不会自动发布、删除或修改原内容。</p>
        </div>
        <a className="btn secondary" href="/admin">返回管理后台</a>
      </div>
      {result === "success" && <div className="notice" role="status">复核结果已保存，管理员操作日志已写入。</div>}
      {result === "error" && <div className="notice" role="alert">保存失败。请检查管理员权限、数据库迁移状态及服务日志。</div>}
      {result === "invalid" && <div className="notice" role="alert">提交的复核请求无效。</div>}
      {error && <div className="notice" role="alert">无法读取复核队列，请稍后重试。</div>}
      <p className="muted">待处理：{flags?.length ?? 0} 条（最多显示 100 条）。</p>
      {!error && !flags?.length && <div className="notice">当前没有待处理的 Agent 复核事项。</div>}
      <section className="grid">
        {(flags ?? []).map(flag => (
          <article className="card" key={flag.id}>
            <div className="tag">{flag.target_type} · {flag.reason_code}</div>
            <h3>复核对象：{flag.target_id}</h3>
            <p>{flag.reason}</p>
            <small className="muted">Agent：{flag.agent_key} · 提交：{new Date(flag.created_at).toLocaleString("zh-CN")}</small>
            {Array.isArray(flag.evidence_urls) && flag.evidence_urls.length > 0 && (
              <div>
                <h4>证据链接</h4>
                <ul>{flag.evidence_urls.map((url: string) => (
                  <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>
                ))}</ul>
              </div>
            )}
            <form action={resolveFlag} className="form">
              <input type="hidden" name="flag_id" value={flag.id} />
              <label>管理员处理备注<textarea name="note" rows={2} maxLength={2000} /></label>
              <div className="actions">
                <button className="btn" name="decision" value="resolved">完成复核</button>
                <button className="btn secondary" name="decision" value="dismissed">驳回线索</button>
              </div>
            </form>
          </article>
        ))}
      </section>
    </main>
  );
}
