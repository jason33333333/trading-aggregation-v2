import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function runApproval(formData: FormData) {
  "use server";
  const taskId = String(formData.get("task_id") || "");
  if (!/^[0-9a-f-]{36}$/i.test(taskId)) redirect("/admin/agent-operations?result=invalid");
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || profile.role !== "admin" || profile.account_status !== "active") redirect("/forum");
  const { error } = await db.rpc("approve_agent_operation_task", { p_task_id: taskId });
  revalidatePath("/admin/agent-operations");
  redirect("/admin/agent-operations?result=" + (error ? "error" : "success"));
}

async function cancelTask(formData: FormData) {
  "use server";
  const taskId = String(formData.get("task_id") || "");
  if (!/^[0-9a-f-]{36}$/i.test(taskId)) redirect("/admin/agent-operations?result=invalid");
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/forum");
  const { error } = await db.rpc("cancel_agent_operation_task", { p_task_id: taskId });
  revalidatePath("/admin/agent-operations");
  redirect("/admin/agent-operations?result=" + (error ? "error" : "success"));
}

export const dynamic = "force-dynamic";

export default async function AgentOperationsPage({
  searchParams
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const { result } = await searchParams;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/forum");

  const [{ data: tasks, error: taskError }, { data: handlers, error: handlerError }] = await Promise.all([
    db.from("agent_operation_task_summaries")
      .select("id,agent_key,action,target_type,target_id,risk_level,status,policy_reason,requires_approval,retryable,attempt_count,max_attempts,next_attempt_at,error_code,approved_at,created_at,updated_at,completed_at")
      .order("created_at", { ascending: false }).limit(100),
    db.from("agent_operation_handler_summaries")
      .select("action,enabled,requires_approval,description")
  ]);
  const handlerByAction = new Map((handlers ?? []).map((item) => [item.action, item]));

  return (
    <main className="container">
      <div className="admin-heading">
        <div><span className="section-kicker">AGENT OPERATIONS</span><h1>Agent 操作队列</h1>
          <p className="muted">查看任务状态、处理待审批任务。只有已部署且启用的处理器才可能执行；审批本身不代表任务已执行。</p>
        </div>
        <a className="btn secondary" href="/admin">返回管理后台</a>
      </div>
      {result === "success" && <div className="notice" role="status">操作已提交。</div>}
      {result === "error" && <div className="notice" role="alert">操作失败。请检查任务状态、处理器状态及管理员权限。</div>}
      {result === "invalid" && <div className="notice" role="alert">任务编号无效。</div>}
      {taskError && <div className="notice" role="alert">无法读取任务摘要：{taskError.message}</div>}
      {handlerError && <div className="notice" role="alert">无法读取处理器状态：{handlerError.message}</div>}
      <p className="muted">最近任务：{tasks?.length ?? 0} 条（最多显示 100 条）。</p>
      <section className="grid">
        {(tasks ?? []).map((task) => {
          const handler = handlerByAction.get(task.action);
          const handlerEnabled = handler?.enabled === true;
          const canApprove = task.status === "awaiting_approval" && task.requires_approval && handlerEnabled && handler?.requires_approval === true;
          const canCancel = ["awaiting_approval", "approved", "pending"].includes(task.status);
          return (
            <article className="card" key={task.id}>
              <div className="tag">{task.status} · {task.risk_level}</div>
              <h3>{task.action}</h3>
              <p>{task.policy_reason || "未提供策略说明"}</p>
              <p className="muted">目标：{task.target_type || "—"} / {task.target_id || "—"}</p>
              <p className="muted">Agent：{task.agent_key} · 尝试：{task.attempt_count}/{task.max_attempts}</p>
              <p className="muted">处理器：{handlerEnabled ? "已启用" : "未注册或已禁用"}</p>
              {handler?.description && <p className="muted">{handler.description}</p>}
              {task.error_code && <p className="notice">错误代码：{task.error_code}</p>}
              {task.status === "awaiting_approval" && !handlerEnabled && (
                <p className="notice">当前没有启用的业务处理器。不能批准执行；先实现并启用处理器。</p>
              )}
              {task.status === "approved" && !handlerEnabled && (
                <p className="notice">已记录审批，但没有启用处理器，因此不会执行。</p>
              )}
              <small className="muted">创建：{new Date(task.created_at).toLocaleString("zh-CN")}</small>
              <div className="actions">
                {canApprove && <form action={runApproval}>
                  <input type="hidden" name="task_id" value={task.id} />
                  <button className="btn" type="submit">批准任务</button>
                </form>}
                {canCancel && <form action={cancelTask}>
                  <input type="hidden" name="task_id" value={task.id} />
                  <button className="btn secondary" type="submit">取消任务</button>
                </form>}
              </div>
            </article>
          );
        })}
      </section>
    </main>
  );
}
