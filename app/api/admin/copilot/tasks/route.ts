import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const REPOSITORY = "jason33333333/trading-aggregation-v2";


type GitHubComment = {
  id: number;
  body?: string | null;
  created_at: string;
  updated_at?: string;
  user?: { login?: string | null };
};

function githubHeaders() {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Trading-Aggregation-Admin-Task-Center"
  };
}

type GitHubIssue = {
  number: number;
  title: string;
  html_url: string;
  state: "open" | "closed";
  state_reason?: string | null;
  created_at: string;
  updated_at: string;
  closed_at?: string | null;
  labels?: Array<string | { name?: string; color?: string }>;
  assignees?: Array<{ login?: string }>;
  pull_request?: unknown;
};

export async function GET(request: Request) {
  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    }

    const { data: profile, error: profileError } = await db.from("profiles")
      .select("role,account_status").eq("id", user.id).maybeSingle();
    if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
      return NextResponse.json({ error: "仅限有效管理员查看工程任务。" }, { status: 403 });
    }

    const url = new URL(request.url);
    const issueParam = url.searchParams.get("issue");
    if (issueParam !== null) {
      const issueNumber = Number(issueParam);
      if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) {
        return NextResponse.json({ error: "任务编号无效。" }, { status: 400 });
      }
      const options = {
        headers: githubHeaders(),
        signal: AbortSignal.timeout(8000),
        cache: "no-store" as RequestCache
      };
      const [issueResponse, commentsResponse] = await Promise.all([
        fetch(`https://api.github.com/repos/${REPOSITORY}/issues/${issueNumber}`, options),
        fetch(`https://api.github.com/repos/${REPOSITORY}/issues/${issueNumber}/comments?per_page=20&sort=created&direction=desc`, options)
      ]);
      if (issueResponse.status === 404) {
        return NextResponse.json({ error: "找不到该工程任务。" }, { status: 404 });
      }
      if (!issueResponse.ok || !commentsResponse.ok) {
        return NextResponse.json({ error: "暂时无法读取任务详情或处理记录。" }, { status: 502 });
      }
      const issue = await issueResponse.json() as GitHubIssue & { body?: string | null };
      if (issue.pull_request) {
        return NextResponse.json({ error: "该编号是 Pull Request，不是工程任务。" }, { status: 400 });
      }
      const comments = await commentsResponse.json() as GitHubComment[];
      return NextResponse.json({
        issue: {
          number: issue.number,
          title: String(issue.title || "未命名任务").slice(0, 240),
          body: String(issue.body || "").slice(0, 12000),
          state: issue.state === "closed" ? "closed" : "open",
          url: String(issue.html_url || "")
        },
        comments: Array.isArray(comments) ? comments.slice(-20).reverse().map((comment) => ({
          id: comment.id,
          author: String(comment.user?.login || "未知用户").slice(0, 80),
          createdAt: comment.created_at,
          body: String(comment.body || "").slice(0, 4000)
        })) : []
      }, { headers: { "Cache-Control": "no-store" } });
    }

    const response = await fetch(
      `https://api.github.com/repos/${REPOSITORY}/issues?state=all&per_page=30&sort=updated&direction=desc`,
      {
        headers: githubHeaders(),
        signal: AbortSignal.timeout(8000),
        cache: "no-store"
      }
    );
    if (!response.ok) {
      return NextResponse.json({
        error: response.status === 403 || response.status === 429
          ? "GitHub 暂时限制了任务读取频率，请稍后刷新。"
          : "暂时无法读取 GitHub 工程任务。"
      }, { status: 502 });
    }

    const payload = await response.json() as GitHubIssue[];
    const tasks = Array.isArray(payload)
      ? payload.filter((item) => !item.pull_request).map((item) => ({
          number: item.number,
          title: String(item.title || "未命名任务").slice(0, 240),
          url: String(item.html_url || ""),
          state: item.state === "closed" ? "closed" : "open",
          stateReason: item.state_reason ?? null,
          createdAt: item.created_at,
          updatedAt: item.updated_at,
          closedAt: item.closed_at ?? null,
          labels: Array.isArray(item.labels)
            ? item.labels.map((label) => typeof label === "string" ? label : String(label.name || "")).filter(Boolean).slice(0, 8)
            : [],
          assignees: Array.isArray(item.assignees)
            ? item.assignees.map((assignee) => String(assignee.login || "")).filter(Boolean).slice(0, 5)
            : []
        }))
      : [];

    return NextResponse.json({
      checkedAt: new Date().toISOString(),
      source: "GitHub Issues",
      tasks
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin-copilot] task list failed", error);
    return NextResponse.json({ error: "读取工程任务失败，请稍后重试。" }, { status: 500 });
  }
}
