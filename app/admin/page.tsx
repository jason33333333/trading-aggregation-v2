import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function moderatePost(formData: FormData) {
  "use server";

  const postId = String(formData.get("post_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").slice(0, 2000);

  if (!postId || !["approved", "rejected", "hidden"].includes(decision)) {
    redirect("/admin?moderation=invalid");
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) redirect("/login");

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role,account_status")
    .eq("id", user.id)
    .maybeSingle();

  if (
    profileError ||
    !profile ||
    !["admin", "moderator"].includes(profile.role) ||
    profile.account_status !== "active"
  ) {
    redirect("/forum");
  }

  let result = "error";

  try {
    // Request the updated row so we can distinguish a real update from
    // a successful request that matched zero pending rows.
    const { data: updatedPost, error: updateError } = await supabase
      .from("forum_posts")
      .update({
        status: decision,
        moderator_note: note,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", postId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (updateError) {
      console.error("[admin moderation] forum_posts update failed", {
        postId,
        decision,
        message: updateError.message,
        code: updateError.code,
      });
      result = "update_error";
    } else if (!updatedPost) {
      result = "not_pending";
    } else {
      const { error: auditError } = await supabase
        .from("moderation_actions")
        .insert({
          moderator_id: user.id,
          target_type: "post",
          target_id: postId,
          action:
            decision === "approved"
              ? "approve"
              : decision === "rejected"
                ? "reject"
                : "hide",
          reason: note,
        });

      if (auditError) {
        // The moderation decision has already been saved. Report the audit
        // issue separately rather than showing a misleading server crash.
        console.error("[admin moderation] audit insert failed", {
          postId,
          message: auditError.message,
          code: auditError.code,
        });
        result = "audit_warning";
      } else {
        result = "success";
      }
    }
  } catch (error) {
    console.error("[admin moderation] unexpected failure", error);
    result = "error";
  }

  revalidatePath("/admin");
  revalidatePath("/forum");
  redirect(`/admin?moderation=${result}`);
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ moderation?: string }>;
}) {
  const { moderation } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role,account_status")
    .eq("id", user.id)
    .maybeSingle();

  if (
    !profile ||
    !["admin", "moderator"].includes(profile.role) ||
    profile.account_status !== "active"
  ) {
    redirect("/forum");
  }

  const { data: posts, error } = await supabase
    .from("forum_posts")
    .select("id,title,body,post_type,evidence_urls,created_at,author_id")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(100);

  if (error) {
    console.error("[admin moderation] queue read failed", error);
    throw new Error("无法读取审核队列，请稍后重试。");
  }

  let feedback: { text: string; className: string } | null = null;
  switch (moderation) {
    case "success":
      feedback = { text: "审核操作成功，帖子状态已更新。", className: "notice" };
      break;
    case "not_pending":
      feedback = { text: "该帖子已不在待审核状态，可能已被其他管理员处理；请刷新队列确认。", className: "notice" };
      break;
    case "audit_warning":
      feedback = { text: "帖子状态已更新，但审核日志写入失败。请检查管理员日志。", className: "notice" };
      break;
    case "update_error":
    case "error":
      feedback = { text: "审核操作未完成。请检查 Workers 日志中的 admin moderation 错误详情。", className: "notice" };
      break;
    case "invalid":
      feedback = { text: "审核请求无效，请重新操作。", className: "notice" };
      break;
  }

  return (
    <main className="container">
      <div className="admin-heading">
        <div><span className="section-kicker">ADMINISTRATION</span><h1>管理控制台</h1><p className="muted">内容审核、资讯质量、社区管理与 AI 运营工作台。</p></div>
        <span className="tag">授权人员专用</span>
      </div>
      <section className="admin-console-grid">
        <a className="admin-console-card" href="/admin/platforms"><span className="admin-console-icon">◎</span><span><b>全球交易平台档案</b><small>平台资料、官方来源证据与核验发布</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-classification"><span className="admin-console-icon">⌗</span><span><b>AI 市场分类审核</b><small>并排核对官网采集证据、AI 监管线索与市场分类</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-regulatory"><span className="admin-console-icon">⌖</span><span><b>监管登记核验</b><small>按法律实体、司法辖区和官方登记编号逐条核验</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-regulatory-candidates"><span className="admin-console-icon">▣</span><span><b>监管发现候选复核</b><small>逐条接受、标记重复或驳回监管来源候选，不自动发布</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-coverage"><span className="admin-console-icon">▤</span><span><b>平台资料完整度</b><small>按监管、费用、滑点及出入金证据查缺补漏</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-research-runs"><span className="admin-console-icon">⌕</span><span><b>平台官网资料采集记录</b><small>每日扫描量、待核验证据新增量与失败详情</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-monitoring"><span className="admin-console-icon">⌁</span><span><b>平台证据变更监测</b><small>来源可用性、跳转变化与人工复核队列</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/operations"><span className="admin-console-icon">◷</span><span><b>内容运营调度中心</b><small>各板块更新频率、最近活动与采集运行记录</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/batch-workspace"><span className="admin-console-icon">▦</span><span><b>AI 批量资料整理</b><small>批量上传、关键点提取与协作编辑</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/copilot"><span className="admin-console-icon">✦</span><span><b>AI 协作工作台</b><small>网站质量报告与改进任务</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/news"><span className="admin-console-icon">◉</span><span><b>资讯审核</b><small>新闻筛选、风险评分与人工复核</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/agent-review"><span className="admin-console-icon">⚑</span><span><b>Agent 人工复核队列</b><small>处理 AI 提交的论坛、平台和证据复核线索</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/agent-replies"><span className="admin-console-icon">✉</span><span><b>Agent 回复草稿审核</b><small>审核 AI 生成的论坛回复草稿，不自动发送</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/agent-replies"><span className="admin-console-icon">✉</span><span><b>Agent 回复草稿审核</b><small>审核 AI 生成的用户回复草稿，不自动发送</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/news-comments"><span className="admin-console-icon">▤</span><span><b>评论审核</b><small>会员评论队列与发布管理</small></span><i>↗</i></a>
        <a className="admin-console-card" href="/admin/platform-reviews"><span className="admin-console-icon">★</span><span><b>平台用户评价审核</b><small>邮箱验证用户提交的评价，审核通过后才公开</small></span><i>↗</i></a>
        <a className="admin-console-card" href="#forum-moderation-queue"><span className="admin-console-icon">◎</span><span><b>论坛内容审核</b><small>帖子、曝光材料与社区秩序</small></span><i>↗</i></a>
      </section>
      {feedback && <div className={feedback.className} role="status">{feedback.text}</div>}
      <p className="muted">
        待审核帖子：{posts?.length ?? 0}。曝光类内容必须核对证据、隐私与措辞后再决定是否公开。
      </p>
      {!posts?.length && <div className="notice">当前没有待审核帖子。</div>}
      <section className="grid" id="forum-moderation-queue">
        {(posts ?? []).map((post) => (
          <article className="card" key={post.id}>
            <span className="tag">
              {post.post_type === "exposure"
                ? "平台曝光"
                : post.post_type === "question"
                  ? "问题求助"
                  : "普通讨论"}
            </span>
            <h3>{post.title}</h3>
            <p>{post.body}</p>
            {Array.isArray(post.evidence_urls) && post.evidence_urls.length > 0 && (
              <>
                <h4>提交的证据链接</h4>
                <ul>
                  {post.evidence_urls.map((url: string, i: number) => (
                    <li key={i}>
                      <a href={url} target="_blank" rel="noreferrer">{url}</a>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <small className="muted">
              提交时间：{new Date(post.created_at).toLocaleString("zh-CN")}
            </small>
            <form action={moderatePost} className="form">
              <input type="hidden" name="post_id" value={post.id} />
              <label>
                审核备注
                <textarea name="note" rows={2} maxLength={2000} />
              </label>
              <div className="actions">
                <button className="btn" name="decision" value="approved">通过发布</button>
                <button className="btn secondary" name="decision" value="rejected">驳回</button>
                <button className="btn secondary" name="decision" value="hidden">隐藏</button>
              </div>
            </form>
          </article>
        ))}
      </section>
    </main>
  );
}
