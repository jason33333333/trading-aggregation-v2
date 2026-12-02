import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient } from "@/lib/supabase/server";

const REPOSITORY = "jason33333333/trading-aggregation-v2";

export async function POST(request: NextRequest) {
  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "请先登录。" }, { status: 401 });

    const { data: profile, error: profileError } = await db.from("profiles")
      .select("role,account_status").eq("id", user.id).maybeSingle();
    if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
      return NextResponse.json({ error: "仅限有效管理员将报告发送到 GitHub 协作队列。" }, { status: 403 });
    }

    const { env } = await getCloudflareContext({ async: true });
    const token = (env as unknown as { GITHUB_ISSUES_TOKEN?: string }).GITHUB_ISSUES_TOKEN;
    if (!token) return NextResponse.json({
      error: "GitHub 协作通道尚未配置。请确认 GitHub 仓库 Actions Secret GH_ISSUES_TOKEN 已配置；部署工作流会将其安全同步为 Cloudflare Worker Secret GITHUB_ISSUES_TOKEN。不要把 token 粘贴到聊天或代码中。"
    }, { status: 503 });

    const body = await request.json() as {
      report?: unknown; generatedAt?: unknown; coverage?: unknown;
    };
    if (typeof body.report !== "string" || !body.report.trim() || body.report.length > 12000) {
      return NextResponse.json({ error: "报告内容无效或超过长度限制。" }, { status: 400 });
    }

    const generatedAt = typeof body.generatedAt === "string" ? body.generatedAt.slice(0, 80) : "时间未提供";
    const coverage = body.coverage && typeof body.coverage === "object"
      ? JSON.stringify(body.coverage).slice(0, 2000) : "未提供";
    const issueBody = [
      "## 来源",
      "交易聚合管理员 AI 协作工作台生成的网站质量审查报告。",
      "",
      "## 生成时间",
      generatedAt,
      "",
      "## 数据覆盖",
      "```json",
      coverage,
      "```",
      "",
      "## AI 审查报告（未经人工核验）",
      body.report.trim(),
      "",
      "## 工程处理要求",
      "- 请 ChatGPT 工程协作者先独立检查证据和当前代码，再决定是否实施。",
      "- AI 报告是待核查线索，不是事实认定或发布授权。",
      "- 不得在此 issue 中粘贴密钥、个人隐私或未脱敏用户内容。",
      "- 完成后请在本 issue 留下实施、测试和部署证据。"
    ].join("\n");

    const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/issues`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "Trading-Aggregation-AI-Collaboration"
      },
      body: JSON.stringify({
        title: `[AI 网站审查] ${generatedAt}`,
        body: issueBody
      })
    });
    const result = await response.json() as { html_url?: string; number?: number; message?: string };
    if (!response.ok || !result.html_url) {
      console.error("[github-collaboration] issue creation failed", { status: response.status, message: result.message });
      return NextResponse.json({ error: "GitHub 未接受协作任务，请检查 token 权限或仓库设置。" }, { status: 502 });
    }
    return NextResponse.json({ issueUrl: result.html_url, issueNumber: result.number });
  } catch (error) {
    console.error("[github-collaboration] request failed", error);
    return NextResponse.json({ error: "发送 GitHub 协作任务失败，请稍后重试。" }, { status: 500 });
  }
}
