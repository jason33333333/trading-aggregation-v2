import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { BatchWorkspace } from "@/components/BatchWorkspace";

export default async function AdminBatchWorkspacePage() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");

  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  return (
    <main className="container">
      <div className="admin-heading">
        <div>
          <span className="section-kicker">AI BATCH WORKSPACE</span>
          <h1>AI 批量资料整理中心</h1>
          <p className="muted">批量上传、交叉整理、关键点提取、问题分析和协作编辑。所有结果可追溯到本批资料。</p>
        </div>
        <a className="btn secondary" href="/admin/copilot">返回 AI 管家</a>
      </div>
      <BatchWorkspace />
    </main>
  );
}
