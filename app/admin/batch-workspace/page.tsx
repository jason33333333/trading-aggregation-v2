import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { BatchAiWorkspace } from "@/components/BatchAiWorkspace";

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
        <div><span className="section-kicker">AI DOCUMENT WORKSPACE</span><h1>AI 批量整理与协作中心</h1>
          <p className="muted">一次上传多份资料，集中提取关键点、发现矛盾、列出待核实问题，再与 AI 持续沟通和编辑。</p>
        </div>
        <a className="btn secondary" href="/admin">返回管理控制台</a>
      </div>
      <div className="notice"><strong>当前版本说明</strong><p>目前支持文本类文件批量分析和本次页面会话内的 AI 对话。任务持久化、PDF/Word/Excel 原生解析、团队协作和批量导出仍在后续开发中。AI 只根据上传资料分析，不代表已完成外部事实核验。</p></div>
      <BatchAiWorkspace />
    </main>
  );
}
