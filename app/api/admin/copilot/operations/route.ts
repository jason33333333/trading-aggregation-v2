import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const REPOSITORY = "jason33333333/trading-aggregation-v2";
type SnapshotSection = {
  totalCount?: unknown;
  statusCounts?: unknown;
  readError?: unknown;
};
type CopilotSnapshot = {
  news?: SnapshotSection;
  forum?: SnapshotSection;
  platforms?: SnapshotSection;
  academy?: SnapshotSection;
};
type WorkflowRun = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
};

function normalizeSection(section: SnapshotSection | undefined) {
  const total = section?.totalCount;
  const counts = section?.statusCounts;
  const statusCounts = counts && typeof counts === "object" && !Array.isArray(counts)
    ? Object.fromEntries(Object.entries(counts).filter(([, value]) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0
      ).slice(0, 20))
    : {};
  return {
    total: typeof total === "number" && Number.isFinite(total) && total >= 0 ? total : null,
    statusCounts,
    error: typeof section?.readError === "string" && section.readError.length > 0,
  };
}

export async function GET() {
  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    }

    const { data: profile, error: profileError } = await db.from("profiles")
      .select("role,account_status").eq("id", user.id).maybeSingle();
    if (profileError || !profile || profile.role !== "admin" || profile.account_status !== "active") {
      return NextResponse.json({ error: "仅限有效管理员查看运营状态。" }, { status: 403 });
    }

    const { data, error } = await db.rpc("get_admin_copilot_snapshot");
    const snapshot = data && typeof data === "object" ? data as CopilotSnapshot : null;
    const modules = snapshot && !error ? {
      news: normalizeSection(snapshot.news),
      forum: normalizeSection(snapshot.forum),
      platforms: normalizeSection(snapshot.platforms),
      academy: normalizeSection(snapshot.academy),
    } : null;

    let github: {
      available: boolean;
      runs: Array<Pick<WorkflowRun, "id" | "name" | "status" | "conclusion" | "html_url" | "created_at">>;
    } = { available: false, runs: [] };

    try {
      const response = await fetch(
        `https://api.github.com/repos/${REPOSITORY}/actions/runs?per_page=8`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Trading-Aggregation-Admin-Operations"
          },
          signal: AbortSignal.timeout(8000),
          cache: "no-store"
        }
      );
      if (response.ok) {
        const payload = await response.json() as { workflow_runs?: WorkflowRun[] };
        github = {
          available: true,
          runs: Array.isArray(payload.workflow_runs)
            ? payload.workflow_runs.slice(0, 8).map((run) => ({
                id: run.id,
                name: String(run.name || "GitHub Actions"),
                status: String(run.status || "unknown"),
                conclusion: run.conclusion ?? null,
                html_url: String(run.html_url || ""),
                created_at: String(run.created_at || "")
              }))
            : []
        };
      }
    } catch {
      // GitHub status is supplementary. A GitHub timeout must not hide database coverage.
    }

    return NextResponse.json({
      checkedAt: new Date().toISOString(),
      modules,
      databaseAvailable: Boolean(snapshot && !error),
      github
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin-copilot] operations status failed", error);
    return NextResponse.json({ error: "读取运营状态失败，请稍后重试。" }, { status: 500 });
  }
}
