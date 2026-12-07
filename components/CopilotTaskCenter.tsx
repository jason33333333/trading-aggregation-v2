"use client";

import { useEffect, useMemo, useState } from "react";

type Task = {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  stateReason: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  labels: string[];
  assignees: string[];
};
type TaskResponse = { checkedAt: string; tasks: Task[] };
type Plan = { plan: string; generatedAt: string; notice: string; repositoryCommit: string; filesReviewed: Array<{ path: string; truncated: boolean }> };
type TaskDetail = {
  issue: { number: number; title: string; body: string; state: "open" | "closed"; url: string };
  comments: Array<{ id: number; author: string; createdAt: string; body: string }>;
};
type Filter = "all" | "open" | "closed";

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间未知" : date.toLocaleString("zh-CN");
}

export function CopilotTaskCenter() {
  const [data, setData] = useState<TaskResponse | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, TaskDetail>>({});
  const [detailBusy, setDetailBusy] = useState<number | null>(null);
  const [detailError, setDetailError] = useState("");
  const [plans, setPlans] = useState<Record<number, Plan>>({});
  const [planBusy, setPlanBusy] = useState<number | null>(null);
  const [planErrors, setPlanErrors] = useState<Record<number, string>>({});
  const [approvalBusy, setApprovalBusy] = useState<number | null>(null);
  const [approvals, setApprovals] = useState<Record<number, { notice: string; commentUrl: string }>>({});
  const [approvalErrors, setApprovalErrors] = useState<Record<number, string>>({});

  async function refresh() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/copilot/tasks", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "读取任务失败");
      setData(payload as TaskResponse);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取任务失败");
    } finally {
      setBusy(false);
    }
  }

  async function toggleDetails(issueNumber: number) {
    if (expanded === issueNumber) {
      setExpanded(null);
      return;
    }
    setExpanded(issueNumber);
    setDetailError("");
    if (details[issueNumber]) return;
    setDetailBusy(issueNumber);
    try {
      const response = await fetch(`/api/admin/copilot/tasks?issue=${issueNumber}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "读取任务详情失败");
      setDetails((current) => ({ ...current, [issueNumber]: payload as TaskDetail }));
    } catch (reason) {
      setDetailError(reason instanceof Error ? reason.message : "读取任务详情失败");
    } finally {
      setDetailBusy(null);
    }
  }

  async function approvePlan(issueNumber: number) {
    const plan = plans[issueNumber];
    if (!plan || approvalBusy !== null) return;
    setApprovalBusy(issueNumber);
    setApprovalErrors((current) => ({ ...current, [issueNumber]: "" }));
    try {
      const response = await fetch("/api/admin/copilot/tasks/approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issueNumber, plan: plan.plan, generatedAt: plan.generatedAt })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "记录审批失败");
      setApprovals((current) => ({
        ...current,
        [issueNumber]: {
          notice: String(payload.notice || "审批记录已写入 GitHub。"),
          commentUrl: String(payload.commentUrl || "")
        }
      }));
    } catch (reason) {
      setApprovalErrors((current) => ({
        ...current,
        [issueNumber]: reason instanceof Error ? reason.message : "记录审批失败"
      }));
    } finally {
      setApprovalBusy(null);
    }
  }

  async function generatePlan(issueNumber: number) {
    if (planBusy !== null) return;
    setPlanBusy(issueNumber);
    setPlanErrors((current) => ({ ...current, [issueNumber]: "" }));
    try {
      const response = await fetch("/api/admin/copilot/tasks/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issueNumber })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "生成执行计划失败");
      setPlans((current) => ({
        ...current,
        [issueNumber]: {
          plan: String(payload.plan || ""),
          generatedAt: String(payload.generatedAt || ""),
          notice: String(payload.notice || "仅供审阅，尚未执行。"),
          repositoryCommit: String(payload.repositoryCommit || ""),
          filesReviewed: Array.isArray(payload.filesReviewed) ? payload.filesReviewed : []
        }
      }));
    } catch (reason) {
      setPlanErrors((current) => ({
        ...current,
        [issueNumber]: reason instanceof Error ? reason.message : "生成执行计划失败"
      }));
    } finally {
      setPlanBusy(null);
    }
  }

  useEffect(() => { void refresh(); }, []);

  const tasks = useMemo(() => (data?.tasks || []).filter((task) =>
    filter === "all" || task.state === filter
  ), [data, filter]);
  const openCount = data?.tasks.filter((task) => task.state === "open").length ?? 0;
  const closedCount = data?.tasks.filter((task) => task.state === "closed").length ?? 0;

  return (
    <section className="card" aria-live="polite">
      <div className="admin-heading">
        <div>
          <h2>AI 工程任务中心</h2>
          <p className="muted">以 GitHub Issues 作为任务记录来源，查看任务状态、负责人、标签、任务说明及处理评论。任务详情按需读取；本面板不自动分派、关闭或修改任务。</p>
        </div>
        <button className="btn secondary" type="button" onClick={() => void refresh()} disabled={busy}>
          {busy ? "正在同步…" : "刷新任务"}
        </button>
      </div>

      {error && <p className="notice" role="alert">{error}</p>}
      {!data && !error && <p className="muted">正在读取工程任务…</p>}

      {data && (
        <>
          <div className="grid">
            <article className="card">
              <p className="muted">任务总数（最近 30 条）</p>
              <h3>{data.tasks.length}</h3>
            </article>
            <article className="card">
              <p className="muted">待处理 / 进行中（Open）</p>
              <h3>{openCount}</h3>
            </article>
            <article className="card">
              <p className="muted">已关闭（Closed）</p>
              <h3>{closedCount}</h3>
            </article>
          </div>

          <div className="actions" aria-label="任务状态筛选">
            <button className={filter === "all" ? "btn" : "btn secondary"} type="button" onClick={() => setFilter("all")}>全部</button>
            <button className={filter === "open" ? "btn" : "btn secondary"} type="button" onClick={() => setFilter("open")}>待处理 / 进行中</button>
            <button className={filter === "closed" ? "btn" : "btn secondary"} type="button" onClick={() => setFilter("closed")}>已关闭</button>
          </div>

          {!tasks.length ? (
            <p className="muted">当前筛选条件下没有工程任务。可先在上方 AI 质量报告中生成报告，再提交到 GitHub 协作队列。</p>
          ) : (
            <div className="grid">
              {tasks.map((task) => {
                const detail = details[task.number];
                const isExpanded = expanded === task.number;
                return (
                  <article className="card" key={task.number}>
                    <div className="admin-heading">
                      <strong>#{task.number} · {task.title}</strong>
                      <span className={task.state === "open" ? "tag" : "tag muted"}>
                        {task.state === "open" ? "开放" : task.stateReason === "completed" ? "已完成" : "已关闭"}
                      </span>
                    </div>
                    <p className="muted">负责人：{task.assignees.length ? task.assignees.join("、") : "尚未分配"}</p>
                    {task.labels.length > 0 && (
                      <div className="actions">
                        {task.labels.map((label) => <span className="tag muted" key={label}>{label}</span>)}
                      </div>
                    )}
                    <small className="muted">创建：{dateLabel(task.createdAt)}</small>
                    <small className="muted">最近更新：{dateLabel(task.updatedAt)}</small>
                    <div className="actions">
                      <button className="btn secondary" type="button" onClick={() => void toggleDetails(task.number)}>
                        {isExpanded ? "收起任务详情" : "查看任务说明与处理记录"}
                      </button>
                      <button className="btn" type="button" onClick={() => void generatePlan(task.number)} disabled={planBusy !== null}>
                        {planBusy === task.number ? "正在读取代码并分析…" : plans[task.number] ? "重新读取代码并分析" : "AI 读取代码并生成计划"}
                      </button>
                      <a href={task.url} target="_blank" rel="noreferrer">在 GitHub 打开 ↗</a>
                    </div>
                    {planErrors[task.number] && <p className="notice" role="alert">{planErrors[task.number]}</p>}
                    {plans[task.number] && (
                      <div className="card">
                        <div className="admin-heading">
                          <h4>AI 工程执行计划（已读取仓库代码，仅规划）</h4>
                          <small className="muted">{dateLabel(plans[task.number].generatedAt)}</small>
                        </div>
                        <div className="task-body">{plans[task.number].plan}</div>
                        <p className="notice">{plans[task.number].notice}</p>
                        {plans[task.number].repositoryCommit && <p className="muted">代码快照：<code>{plans[task.number].repositoryCommit.slice(0, 12)}</code> · <a href={`https://github.com/jason33333333/trading-aggregation-v2/commit/${plans[task.number].repositoryCommit}`} target="_blank" rel="noreferrer">查看 commit ↗</a></p>}
                        {plans[task.number].filesReviewed.length > 0 && <div className="muted"><strong>本次读取的文件白名单：</strong><ul>{plans[task.number].filesReviewed.map((file) => <li key={file.path}><code>{file.path}</code>{file.truncated ? "（已截取）" : ""}</li>)}</ul></div>}
                        <div className="actions">
                          <button
                            className="btn"
                            type="button"
                            onClick={() => void approvePlan(task.number)}
                            disabled={approvalBusy !== null || Boolean(approvals[task.number])}
                          >
                            {approvalBusy === task.number ? "正在记录审批…" : approvals[task.number] ? "已记录隔离分支审批" : "批准此计划进入隔离分支实施"}
                          </button>
                          {approvals[task.number]?.commentUrl && (
                            <a href={approvals[task.number].commentUrl} target="_blank" rel="noreferrer">查看审批审计记录 ↗</a>
                          )}
                        </div>
                        {approvalErrors[task.number] && <p className="notice" role="alert">{approvalErrors[task.number]}</p>}
                        {approvals[task.number] && <p className="notice">{approvals[task.number].notice} 此授权仅覆盖隔离分支内的代码检查、有限修改、自动化测试及提交 PR；不包含合并、部署或任何生产数据/权限/公开内容变更。</p>}
                      </div>
                    )}
                    {isExpanded && (
                      <div className="card">
                        {detailBusy === task.number && <p className="muted">正在读取任务详情…</p>}
                        {detailError && <p className="notice" role="alert">{detailError}</p>}
                        {detail && (
                          <>
                            <h4>任务说明</h4>
                            <div className="task-body">{detail.issue.body || "任务没有填写说明。"}</div>
                            <h4>处理记录（最近 20 条评论）</h4>
                            {!detail.comments.length ? (
                              <p className="muted">暂时没有评论记录。</p>
                            ) : detail.comments.map((comment) => (
                              <div className="card" key={comment.id}>
                                <div className="admin-heading">
                                  <strong>{comment.author}</strong>
                                  <small className="muted">{dateLabel(comment.createdAt)}</small>
                                </div>
                                <div className="task-body">{comment.body || "（空评论）"}</div>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          <p className="muted">同步时间：{dateLabel(data.checkedAt)}。当前读取最近 30 条 Issue；Pull Request 不计入任务。Open 表示尚未关闭，不代表已有人接手；任务说明和评论按需从 GitHub 读取。</p>
        </>
      )}
      <style jsx>{`
        .task-body { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; max-height: 420px; overflow: auto; }
      `}</style>
    </section>
  );
}
