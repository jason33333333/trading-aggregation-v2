import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function requireAdmin() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return { db, response: NextResponse.json({ error: "请先登录。" }, { status: 401 }) };
  const { data: profile, error } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (error || !profile || profile.role !== "admin" || profile.account_status !== "active") {
    return { db, response: NextResponse.json({ error: "仅限有效管理员查看或审批自主运维任务。" }, { status: 403 }) };
  }
  return { db, user, response: null };
}

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;
    const { data, error } = await auth.db.from("agent_operation_task_summaries")
      .select("id,agent_key,action,target_type,target_id,risk_level,status,policy_reason,requires_approval,retryable,attempt_count,max_attempts,next_attempt_at,lease_until,error_code,approved_by,approved_at,created_at,updated_at,completed_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) {
      console.error("[agent-operations] summary read failed", { code: error.code, message: error.message });
      return NextResponse.json({ error: "读取自主运维任务失败；请确认队列只读视图迁移已部署。" }, { status: 503 });
    }
    return NextResponse.json({
      checkedAt: new Date().toISOString(),
      tasks: Array.isArray(data) ? data : []
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[agent-operations] list failed", error);
    return NextResponse.json({ error: "读取自主运维任务失败。" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!sameOrigin(request)) {
      return NextResponse.json({ error: "请求来源校验失败，请从管理后台重新操作。" }, { status: 403 });
    }
    const auth = await requireAdmin();
    if (auth.response) return auth.response;
    const body = await request.json() as { taskId?: unknown; action?: unknown };
    const taskId = typeof body.taskId === "string" ? body.taskId : "";
    const action = body.action;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
      return NextResponse.json({ error: "任务编号无效。" }, { status: 400 });
    }
    if (action !== "approve" && action !== "cancel") {
      return NextResponse.json({ error: "仅支持批准或取消任务。" }, { status: 400 });
    }
    const rpcName = action === "approve" ? "approve_agent_operation_task" : "cancel_agent_operation_task";
    const { data, error } = await auth.db.rpc(rpcName, { p_task_id: taskId });
    if (error || data !== true) {
      console.error("[agent-operations] transition failed", { action, code: error?.code, message: error?.message });
      return NextResponse.json({
        error: action === "approve"
          ? "审批未成功。任务可能已被处理、已取消，或当前状态不允许批准。"
          : "取消未成功。任务可能已开始执行或已进入终态。"
      }, { status: 409 });
    }
    return NextResponse.json({
      ok: true,
      taskId,
      action,
      notice: action === "approve"
        ? "审批已记录。任务只会由已启用且匹配的 Worker 处理器执行。"
        : "任务已取消，Worker 不会再领取该任务。"
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[agent-operations] transition failed", error);
    return NextResponse.json({ error: "自主运维任务状态更新失败。" }, { status: 500 });
  }
}
