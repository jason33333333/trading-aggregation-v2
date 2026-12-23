import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { CopilotReviewPanel } from "@/components/CopilotReviewPanel";
import { OperationsStatusPanel } from "@/components/OperationsStatusPanel";
import { CopilotTaskCenter } from "@/components/CopilotTaskCenter";
import { AgentOperationApprovalPanel } from "@/components/AgentOperationApprovalPanel";

export default async function AdminCopilotPage() {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect("/login");

  const { data: profile } = await db.from("profiles")
    .select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") {
    redirect("/forum");
  }

  const [news, pendingPosts, activeProfiles] = await Promise.all([
    db.from("news_items").select("id", { count: "exact", head: true }),
    db.from("forum_posts").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("profiles").select("id", { count: "exact", head: true }).eq("account_status", "active"),
  ]);

  const metrics = [
    { label: "资讯库记录", value: news.count, error: news.error?.message },
    { label: "待审核论坛帖子", value: pendingPosts.count, error: pendingPosts.error?.message },
    { label: "活跃账户", value: activeProfiles.count, error: activeProfiles.error?.message },
  ];

  const tasks = [
    ...(news.error ? [] : news.count === 0
      ? [{ priority: "高", title: "建立资讯内容与来源计划", detail: "资讯库当前为空且未发现读取异常。先确认目标资讯来源、采集范围、去重规则与审核标准，再逐步建立可追溯的内容库。", href: "/admin/news", action: "查看资讯审查台" }]
      : [{ priority: "高", title: "核验资讯采集与发布质量", detail: "抽查来源、原文链接、重复内容及自动发布资格。高风险指控必须人工审核。", href: "/admin/news", action: "打开资讯审查台" }]),
    ...(pendingPosts.error || !pendingPosts.count ? [] : [
      { priority: "高", title: "清理论坛待审核队列", detail: "重点核对曝光类帖子的证据、隐私保护和措辞，不将未经证实的指控当作事实。", href: "/admin", action: "打开内容审核" }
    ]),
    { priority: "中", title: "完善平台档案证据标准", detail: "每项监管、点差、滑点和用户投诉信息应标注来源、核验时间及证据状态；缺失数据明确标为未知。", href: "/platforms", action: "查看平台目录" },
    { priority: "中", title: "完善交易知识学院", detail: "按基础概念、风险管理、市场机制、分析方法和策略研究建立循序渐进的课程结构。", href: "/academy", action: "查看学习学院" },
  ];

  return (
    <main className="container">
      <h1>AI 协作工作台</h1>
      <p><a className="btn secondary" href="/admin/batch-workspace">打开 AI 批量资料整理中心 →</a></p>
      <p className="muted">管理员专用的质量检查与工程协作入口。AI 基于有限的只读数据快照生成报告；管理员可将报告提交到 GitHub 任务队列，由工程协作者在隔离分支中处理。此功能不会直接修改业务数据、发布内容或绕过代码审查。</p>
      <section className="grid">
        {metrics.map((item) => (
          <article className="card" key={item.label}>
            <p className="muted">{item.label}</p>
            <h2>{item.error ? "暂不可读" : item.value ?? "—"}</h2>
            {item.error && <small className="muted">读取失败：{item.error}</small>}
          </article>
        ))}
      </section>
      <OperationsStatusPanel />
      {profile.role === "admin" && <AgentOperationApprovalPanel />}
      <CopilotTaskCenter />
      <CopilotReviewPanel />
      <h2>本轮改进任务</h2>
      {!pendingPosts.error && !pendingPosts.count && <p className="notice">论坛待审核队列当前为 0 条，无需清理待审核帖子。</p>}
      {tasks.length === 0 && <p className="muted">当前没有需要处理的改进任务。</p>}
      <section className="grid">
        {tasks.map((task) => (
          <article className="card" key={task.title}>
            <span className="tag">优先级：{task.priority}</span>
            <h3>{task.title}</h3>
            <p>{task.detail}</p>
            <a className="btn secondary" href={task.href}>{task.action} →</a>
          </article>
        ))}
      </section>
      <div className="notice">
        <strong>安全边界</strong>
        <p>AI 建议不能直接改变生产数据。公开发布、平台风险定性、审核结论、数据库变更和代码部署仍需授权人员确认，并保留来源与操作记录。</p>
      </div>
    </main>
  );
}
