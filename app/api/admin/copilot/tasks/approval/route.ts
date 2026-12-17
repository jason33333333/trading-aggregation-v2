import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient } from "@/lib/supabase/server";
import { recordServerAuditEvent } from "@/lib/audit/server";

const REPOSITORY = "jason33333333/trading-aggregation-v2";
const GITHUB_API = "https://api.github.com";
const MAX_PLAN_LENGTH = 10000;

type GitHubIssue = {
  number: number;
  title?: string;
  state?: string;
  pull_request?: unknown;
};

type GitHubComment = { id: number; body?: string | null };

function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function githubHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "Trading-Aggregation-Admin-Plan-Approval"
  };
}

async function digest(value: string) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function POST(request: NextRequest) {
  try {
    if (!sameOrigin(request)) {
      return NextResponse.json({ error: "请求来源校验失败，请从管理后台重新操作。" }, { status: 403 });
    }

    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    }

    const { data: profile, error: profileError } = await db.from("profiles")
      .select("role,account_status").eq("id", user.id).maybeSingle();
    if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
      return NextResponse.json({ error: "仅限有效管理员批准工程计划。" }, { status: 403 });
    }

    const body = await request.json() as {
      issueNumber?: unknown;
      plan?: unknown;
      generatedAt?: unknown;
    };
    const issueNumber = Number(body.issueNumber);
    if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) {
      return NextResponse.json({ error: "任务编号无效。" }, { status: 400 });
    }
    if (typeof body.plan !== "string" || !body.plan.trim() || body.plan.length > MAX_PLAN_LENGTH) {
      return NextResponse.json({ error: "计划内容无效或超过长度限制，请重新生成计划。" }, { status: 400 });
    }
    if (typeof body.generatedAt !== "string" || body.generatedAt.length > 80
      || !Number.isFinite(Date.parse(body.generatedAt))) {
      return NextResponse.json({ error: "计划生成时间无效，请重新生成计划。" }, { status: 400 });
    }

    const { env } = await getCloudflareContext({ async: true });
    const token = (env as unknown as { GITHUB_ISSUES_TOKEN?: string }).GITHUB_ISSUES_TOKEN;
    if (!token) {
      return NextResponse.json({ error: "GitHub 审计通道尚未配置，未记录任何批准。" }, { status: 503 });
    }

    const headers = githubHeaders(token);
    const options = { headers, signal: AbortSignal.timeout(10000), cache: "no-store" as RequestCache };
    const issueResponse = await fetch(`${GITHUB_API}/repos/${REPOSITORY}/issues/${issueNumber}`, options);
    if (issueResponse.status === 404) {
      return NextResponse.json({ error: "找不到该工程任务。" }, { status: 404 });
    }
    if (!issueResponse.ok) {
      return NextResponse.json({ error: "无法核实 GitHub 任务状态，未记录批准。" }, { status: 502 });
    }
    const issue = await issueResponse.json() as GitHubIssue;
    if (issue.pull_request) {
      return NextResponse.json({ error: "该编号是 Pull Request，不是工程任务。" }, { status: 400 });
    }
    if (issue.state !== "open") {
      return NextResponse.json({ error: "任务已关闭，不能批准进入实施阶段。" }, { status: 409 });
    }

    const plan = body.plan.trim();
    const generatedAt = body.generatedAt;
    const planDigest = await digest(plan);
    const marker = `<!-- trading-aggregation:plan-approval:v1 issue=${issueNumber} sha256=${planDigest} -->`;
    const commentsResponse = await fetch(
      `${GITHUB_API}/repos/${REPOSITORY}/issues/${issueNumber}/comments?per_page=100&sort=created&direction=desc`,
      options
    );
    if (!commentsResponse.ok) {
      return NextResponse.json({ error: "无法检查已有审批记录，未创建重复记录。" }, { status: 502 });
    }
    const comments = await commentsResponse.json() as GitHubComment[];
    const existing = Array.isArray(comments)
      ? comments.find((comment) => typeof comment.body === "string" && comment.body.includes(marker))
      : undefined;
    if (existing) {
      return NextResponse.json({
        issueNumber,
        commentId: existing.id,
        planDigest,
        alreadyRecorded: true,
        recorded: true,
        notice: "相同计划的审批记录已存在；未重复写入。"
      });
    }

    const commentBody = [
      marker,
      "## 工程计划审批记录",
      "",
      "**结果：管理员已批准进入隔离分支实施阶段。**",
      "",
      "- 批准人账户 ID：" + user.id,
      "- 批准时间：" + new Date().toISOString(),
      "- 计划生成时间：" + generatedAt,
      "- 计划 SHA-256：" + planDigest,
      "",
      "### 批准范围",
      "- 允许后续工程协作者基于下方计划，在独立隔离分支开展代码检查、有限代码修改和自动化测试，并提交 Pull Request 供审查。",
      "- **不授权**直接推送 main、合并 PR、生产部署、生产数据库结构/数据/权限变更、公开内容发布、平台评级或监管结论变更。",
      "- 超出上述范围的操作必须另行取得明确人工批准。",
      "- 本记录只登记审批，不会启动代码执行、创建分支、修改文件或触发部署。",
      "",
      "### 本次批准的计划原文",
      "",
      plan
    ].join("\n");

    const approvalCorrelationId = crypto.randomUUID();
    await recordServerAuditEvent(db, {
      eventType: "admin.plan.approval.started",
      actorId: user.id, actorType: "admin", module: "admin_copilot",
      action: "approve_plan", targetType: "github_issue", targetId: String(issueNumber),
      status: "started", correlationId: approvalCorrelationId,
      metadata: { plan_sha256: planDigest }
    });
    const createResponse = await fetch(
      `${GITHUB_API}/repos/${REPOSITORY}/issues/${issueNumber}/comments`,
      {
        ...options,
        method: "POST",
        body: JSON.stringify({ body: commentBody })
      }
    );
    const created = await createResponse.json() as GitHubComment & { html_url?: string; message?: string };
    if (!createResponse.ok || typeof created.id !== "number") {
      await recordServerAuditEvent(db, {
        eventType: "admin.plan.approval.failure",
        actorId: user.id, actorType: "admin", module: "admin_copilot",
        action: "approve_plan", targetType: "github_issue", targetId: String(issueNumber),
        status: "failure", correlationId: approvalCorrelationId, errorCode: "GITHUB_APPROVAL_WRITE_FAILED"
      });
      console.error("[admin-copilot] plan approval write failed", {
        status: createResponse.status,
        message: created.message
      });
      return NextResponse.json({ error: "GitHub 未接受审批记录，未确认批准成功。" }, { status: 502 });
    }

    await recordServerAuditEvent(db, {
      eventType: "admin.plan.approval.success",
      actorId: user.id, actorType: "admin", module: "admin_copilot",
      action: "approve_plan", targetType: "github_issue", targetId: String(issueNumber),
      status: "success", correlationId: approvalCorrelationId,
      metadata: { plan_sha256: planDigest, github_comment_id: created.id }
    });
    return NextResponse.json({
      issueNumber,
      commentId: created.id,
      commentUrl: created.html_url || "",
      planDigest,
      alreadyRecorded: false,
      recorded: true,
      notice: "审批已写入 GitHub。专用工作流将核验记录并仅创建隔离分支；不会执行代码、合并或部署。",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin-copilot] plan approval failed", error);
    return NextResponse.json({ error: "记录工程计划审批失败，请稍后重试。" }, { status: 500 });
  }
}
