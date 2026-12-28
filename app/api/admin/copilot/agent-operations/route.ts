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


function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeText(value: unknown, limit = 400): string {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit)
    : "";
}

function normalizeAnalysisReports(rows: unknown) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 10).flatMap((row: unknown) => {
    if (!isRecord(row) || typeof row.result_summary !== "string") return [];
    let parsed: unknown;
    try { parsed = JSON.parse(row.result_summary); } catch { return []; }
    if (!isRecord(parsed)) return [];
    const engine = parsed.analysis_engine;
    if (engine !== "cloudflare_ai" && engine !== "deterministic_fallback") return [];
    const statuses = new Set(["healthy", "watch", "critical", "insufficient_evidence"]);
    const overallStatus = typeof parsed.overall_status === "string" && statuses.has(parsed.overall_status)
      ? parsed.overall_status
      : "watch";
    const aiAssessedStatus = typeof parsed.ai_assessed_status === "string" && statuses.has(parsed.ai_assessed_status)
      ? parsed.ai_assessed_status
      : null;
    const severities = new Set(["low", "medium", "high", "critical"]);
    const findings = Array.isArray(parsed.findings) ? parsed.findings.slice(0, 5).flatMap((item: unknown) => {
      if (!isRecord(item) || typeof item.severity !== "string" || !severities.has(item.severity)) return [];
      const title = safeText(item.title, 120);
      const recommendation = safeText(item.recommendation, 400);
      if (!title || !recommendation) return [];
      const evidenceRefs = Array.isArray(item.evidence_event_refs)
        ? item.evidence_event_refs.slice(0, 5).flatMap((ref: unknown) => {
          if (!isRecord(ref)) return [];
          const eventType = safeText(ref.event_type, 120);
          if (!eventType) return [];
          return [{
            eventRef: safeText(ref.event_ref, 40),
            eventType,
            status: safeText(ref.status, 40),
            errorCode: safeText(ref.error_code, 100) || null
          }];
        })
        : Array.isArray(item.evidence_event_types)
          ? item.evidence_event_types.slice(0, 5).map((eventType: unknown) => ({
            eventType: safeText(eventType, 120),
            status: "legacy",
            errorCode: null
          })).filter((ref: { eventType: string }) => ref.eventType)
          : [];
      return [{ severity: item.severity, title, recommendation, evidenceRefs }];
    }) : [];
    const nextSteps = Array.isArray(parsed.next_steps)
      ? parsed.next_steps.slice(0, 5).map((value: unknown) => safeText(value, 240)).filter(Boolean)
      : [];
    const nextStepEvidenceRefs = Array.isArray(parsed.next_step_evidence_refs)
      ? parsed.next_step_evidence_refs.slice(0, 5).flatMap((item: unknown) => {
        if (!isRecord(item)) return [];
        const step = safeText(item.step, 240);
        if (!step || !Array.isArray(item.evidence_event_refs)) return [];
        const evidenceRefs = item.evidence_event_refs.slice(0, 5).flatMap((ref: unknown) => {
          if (!isRecord(ref)) return [];
          const eventRef = safeText(ref.event_ref, 40);
          const eventType = safeText(ref.event_type, 120);
          const status = safeText(ref.status, 40);
          if (!eventRef || !eventType || !status) return [];
          return [{ eventRef, eventType, status, errorCode: safeText(ref.error_code, 100) || null }];
        });
        return evidenceRefs.length ? [{ step, evidenceRefs }] : [];
      })
      : [];
    const moduleFreshness = Array.isArray(parsed.module_freshness)
      ? parsed.module_freshness.slice(0, 50).flatMap((item: unknown) => {
        if (!isRecord(item)) return [];
        const module = safeText(item.module, 60);
        const eventCount = Number(item.event_count);
        if (!module || !Number.isFinite(eventCount) || eventCount < 0) return [];
        const newestAge = item.newest_event_age_seconds;
        return [{
          module,
          eventCount: Math.min(10000, Math.trunc(eventCount)),
          newestEventAt: safeText(item.newest_event_at, 80) || null,
          oldestEventAt: safeText(item.oldest_event_at, 80) || null,
          newestEventAgeSeconds: typeof newestAge === "number" && Number.isFinite(newestAge) && newestAge >= 0
            ? Math.min(315360000, Math.trunc(newestAge)) : null
        }];
      })
      : [];
    const totalCount = parsed.total_count;
    const requestedLimit = parsed.requested_limit;
    const topErrorCodes = Array.isArray(parsed.top_error_codes)
      ? parsed.top_error_codes.slice(0, 5).flatMap((item: unknown) => {
        if (!isRecord(item)) return [];
        const code = safeText(item.code, 100);
        const count = Number(item.count);
        return code && Number.isFinite(count) ? [{ code, count: Math.max(0, Math.min(100000, Math.trunc(count))) }] : [];
      })
      : [];
    return [{
      id: safeText(row.id, 80),
      completedAt: safeText(row.completed_at, 80),
      analysisEngine: engine,
      aiStatus: safeText(parsed.ai_status, 60),
      model: safeText(parsed.model, 120),
      overallStatus,
      aiAssessedStatus,
      evidenceCount: Math.max(0, Math.min(10000, Number(parsed.evidence_count) || 0)),
      failureCount: Math.max(0, Math.min(10000, Number(parsed.failure_count) || 0)),
      summary: safeText(parsed.summary, 800),
      sampleCompleteness: ["complete", "truncated", "unknown"].includes(String(parsed.sample_completeness))
        ? String(parsed.sample_completeness) : "unknown",
      totalCount: typeof totalCount === "number" && Number.isFinite(totalCount) && totalCount >= 0
        ? Math.min(1000000000, Math.trunc(totalCount)) : null,
      requestedLimit: typeof requestedLimit === "number" && Number.isFinite(requestedLimit) && requestedLimit >= 0
        ? Math.min(50, Math.trunc(requestedLimit)) : null,
      moduleFreshness,
      findings,
      topErrorCodes,
      nextSteps,
      nextStepEvidenceRefs
    }];
  });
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
    const { data: reportData, error: reportError } = await auth.db.rpc(
      "get_admin_agent_operation_analysis_summaries",
      { p_limit: 10 }
    );
    if (reportError) {
      console.error("[agent-operations] AI report read failed", { code: reportError.code, message: reportError.message });
    }
    return NextResponse.json({
      checkedAt: new Date().toISOString(),
      tasks: Array.isArray(data) ? data : [],
      analysisReports: normalizeAnalysisReports(reportData),
      analysisError: reportError ? "AI 分析报告暂不可用；请检查管理员报告读取迁移。" : null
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
