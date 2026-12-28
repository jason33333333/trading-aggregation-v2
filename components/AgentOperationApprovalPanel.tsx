"use client";

import { useCallback, useEffect, useState } from "react";

type Task = {
  id: string;
  agent_key: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  risk_level: "low" | "medium" | "high";
  status: string;
  policy_reason: string;
  requires_approval: boolean;
  retryable: boolean;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string;
  lease_until: string | null;
  error_code: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

type AnalysisFinding = {
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  recommendation: string;
  evidenceRefs: Array<{ eventRef: string; eventType: string; status: string; errorCode: string | null }>;
};

type AnalysisReport = {
  id: string;
  completedAt: string;
  analysisEngine: "cloudflare_ai" | "deterministic_fallback";
  aiStatus: string;
  model: string;
  overallStatus: "healthy" | "watch" | "critical" | "insufficient_evidence";
  aiAssessedStatus: "healthy" | "watch" | "critical" | "insufficient_evidence" | null;
  evidenceCount: number;
  failureCount: number;
  summary: string;
  sampleCompleteness: "complete" | "truncated" | "unknown";
  totalCount: number | null;
  requestedLimit: number | null;
  moduleFreshness: Array<{
    module: string; eventCount: number; newestEventAt: string | null; oldestEventAt: string | null;
    newestEventAgeSeconds: number | null;
  }>;
  findings: AnalysisFinding[];
  topErrorCodes: Array<{ code: string; count: number }>;
  nextSteps: string[];
  nextStepEvidenceRefs: Array<{
    step: string;
    evidenceRefs: Array<{ eventRef: string; eventType: string; status: string; errorCode: string | null }>;
  }>;
};

type Payload = {
  checkedAt: string;
  tasks: Task[];
  analysisReports?: AnalysisReport[];
  analysisError?: string | null;
};

function dateLabel(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间不可用" : date.toLocaleString("zh-CN");
}

function analysisStatusLabel(status: AnalysisReport["overallStatus"]) {
  if (status === "critical") return "严重";
  if (status === "watch") return "需要关注";
  if (status === "insufficient_evidence") return "证据不足";
  return "未发现明确失败（仅限样本）";
}

function severityLabel(severity: AnalysisFinding["severity"]) {
  const labels: Record<AnalysisFinding["severity"], string> = {
    low: "低", medium: "中", high: "高", critical: "严重"
  };
  return labels[severity];
}

function statusLabel(status: string, requiresApproval: boolean) {
  const labels: Record<string, string> = {
    pending: requiresApproval ? "待审批" : "AI 自动审批 · 待执行",
    awaiting_approval: "待管理员人工审批",
    approved: "管理员已批准 · 待执行",
    in_progress: "执行中", completed: "已完成", failed: "失败", cancelled: "已取消"
  };
  return labels[status] || status;
}

export function AgentOperationApprovalPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/copilot/agent-operations", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "读取自主运维队列失败");
      setData(payload as Payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取自主运维队列失败");
    } finally {
      setBusy(false);
    }
  }, []);

  async function transition(taskId: string, action: "approve" | "cancel") {
    if (working) return;
    const prompt = action === "approve"
      ? "确认批准此任务？批准后，只有已启用的处理器才能执行；高影响操作仍不会自动放行。"
      : "确认取消此任务？";
    if (!window.confirm(prompt)) return;
    setWorking(taskId);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/copilot/agent-operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId, action })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "更新任务状态失败");
      setNotice(String(payload.notice || "任务状态已更新。"));
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "更新任务状态失败");
    } finally {
      setWorking(null);
    }
  }

  useEffect(() => { void refresh(); }, [refresh]);

  const tasks = data?.tasks || [];
  const awaiting = tasks.filter(task => task.status === "awaiting_approval");
  const active = tasks.filter(task => ["pending", "approved", "in_progress"].includes(task.status));

  return (
    <section className="card" aria-live="polite">
      <div className="admin-heading">
        <div>
          <h2>AI 自主运维 · 审批与执行队列</h2>
          <p className="muted">查看数据库中的真实运维任务。批准只解除审批门槛，不会扩展处理器权限；未注册或未启用的动作仍不会执行。</p>
        </div>
        <button className="btn secondary" type="button" onClick={() => void refresh()} disabled={busy}>
          {busy ? "正在刷新…" : "刷新队列"}
        </button>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!data && !error && <p className="muted">正在读取自主运维队列…</p>}
      {data && (
        <>
          <div className="grid">
            <article className="card"><p className="muted">最近 50 条任务</p><h3>{tasks.length}</h3></article>
            <article className="card"><p className="muted">等待人工审批</p><h3>{awaiting.length}</h3></article>
            <article className="card"><p className="muted">待执行 / 执行中</p><h3>{active.length}</h3></article>
          </div>
          <section className="card" aria-label="AI 运营分析报告">
            <div className="admin-heading">
              <div>
                <h3>AI 运营分析报告</h3>
                <p className="muted">只展示已完成的只读分析。模型建议经过证据匹配后才显示，不会自动执行建议。</p>
              </div>
            </div>
            {data.analysisError && <p className="notice" role="alert">{data.analysisError}</p>}
            {!(data.analysisReports || []).length ? (
              <p className="muted">暂无可展示的 AI 分析报告。完成下一轮分析任务后会自动出现在这里。</p>
            ) : (
              <div className="grid">
                {(data.analysisReports || []).map(report => (
                  <article className="card" key={report.id}>
                    <div className="admin-heading">
                      <strong>{analysisStatusLabel(report.overallStatus)}</strong>
                      <span className="tag">{report.analysisEngine === "cloudflare_ai" ? "Cloudflare AI" : "规则回退"}</span>
                    </div>
                    <p>{report.summary || "本次分析没有生成摘要。"}</p>
                    <small className="muted">
                      完成：{dateLabel(report.completedAt)} · 样本：{report.evidenceCount} 条 · 失败：{report.failureCount} 条
                    </small>
                    <small className="muted">
                      样本完整性：{report.sampleCompleteness === "truncated" ? `已截断（匹配总量 ${report.totalCount ?? "未知"} 条）` : report.sampleCompleteness === "unknown" ? "总量未知" : "完整覆盖当前查询范围"}
                      {report.requestedLimit !== null ? ` · 读取上限 ${report.requestedLimit} 条` : ""}
                    </small>
                    {!!report.moduleFreshness.length && (
                      <div>
                        <b>样本内模块新鲜度</b>
                        <ul>{report.moduleFreshness.map(item => (
                          <li key={item.module}>
                            {item.module}：{item.eventCount} 条 · 最新 {dateLabel(item.newestEventAt)}
                            {item.newestEventAgeSeconds !== null ? `（${Math.floor(item.newestEventAgeSeconds / 60)} 分钟前）` : ""}
                          </li>
                        ))}</ul>
                        <small className="muted">仅代表本次审计样本中出现的模块，不代表系统全部模块。</small>
                      </div>
                    )}
                    {report.model && <small className="muted">模型：{report.model}</small>}
                    {report.aiStatus && <small className="muted">AI 状态：{report.aiStatus}</small>}
                    {report.aiAssessedStatus && report.aiAssessedStatus !== report.overallStatus && (
                      <p className="notice">模型原始判断为“{analysisStatusLabel(report.aiAssessedStatus)}”，与证据校验后的状态不同；以证据校验状态为准。</p>
                    )}
                    <div>
                      <b>证据校验后的发现</b>
                      {!report.findings.length ? (
                        <p className="muted">没有保留缺乏证据支持的异常发现。</p>
                      ) : report.findings.map((finding, index) => (
                        <div key={index}>
                          <p><span className="tag">{severityLabel(finding.severity)}</span> <strong>{finding.title}</strong></p>
                          <p>{finding.recommendation}</p>
                          {!!finding.evidenceRefs.length && (
                            <small className="muted">
                              证据：{finding.evidenceRefs.map(ref => `${ref.eventRef ? ref.eventRef + " · " : ""}${ref.eventType}（${ref.status}${ref.errorCode ? ` / ${ref.errorCode}` : ""}）`).join("；")}
                            </small>
                          )}
                        </div>
                      ))}
                    </div>
                    {!!report.topErrorCodes.length && (
                      <p className="muted">错误码：{report.topErrorCodes.map(item => `${item.code} × ${item.count}`).join("；")}</p>
                    )}
                    {!!report.nextSteps.length && (
                      <div>
                        <b>建议检查（附失败事件证据）</b>
                        <ul>{report.nextSteps.map((step, index) => {
                          const linked = report.nextStepEvidenceRefs.find(item => item.step === step);
                          return (
                            <li key={index}>
                              {step}
                              {!!linked?.evidenceRefs.length && (
                                <small className="muted">证据：{linked.evidenceRefs.map(ref =>
                                  `${ref.eventRef} · ${ref.eventType}（${ref.status}${ref.errorCode ? ` / ${ref.errorCode}` : ""}）`
                                ).join("；")}</small>
                              )}
                            </li>
                          );
                        })}</ul>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
          {!tasks.length ? (
            <p className="notice">当前队列为空。定时 Worker 正常运行不等于 AI 已生成维护任务；任务生产器接入后，建议和审批请求会显示在这里。</p>
          ) : (
            <div className="grid">
              {tasks.map(task => (
                <article className="card" key={task.id}>
                  <div className="admin-heading">
                    <strong>{task.action}</strong>
                    <span className="tag">{statusLabel(task.status, task.requires_approval)}</span>
                  </div>
                  <p><b>Agent：</b>{task.agent_key}　<b>风险：</b>{task.risk_level}</p>
                  <p><b>审批方式：</b>{task.requires_approval ? "管理员人工审批" : "AI 自动审批（限白名单低风险操作）"}</p>
                  <p><b>策略判定：</b>{task.policy_reason}</p>
                  <p><b>目标：</b>{task.target_type || "—"} / {task.target_id || "—"}</p>
                  <p><b>尝试次数：</b>{task.attempt_count}/{task.max_attempts}　<b>可重试：</b>{task.retryable ? "是" : "否"}</p>
                  <small className="muted">创建：{dateLabel(task.created_at)} · 更新：{dateLabel(task.updated_at)}</small>
                  {task.approved_at && <small className="muted">批准：{dateLabel(task.approved_at)}</small>}
                  {task.lease_until && <small className="muted">执行租约截止：{dateLabel(task.lease_until)}</small>}
                  {task.error_code && <p className="notice">错误代码：{task.error_code}</p>}
                  {task.status === "awaiting_approval" && (
                    <div className="actions">
                      <button className="btn" type="button" onClick={() => void transition(task.id, "approve")} disabled={working !== null}>
                        {working === task.id ? "处理中…" : "批准执行"}
                      </button>
                      <button className="btn secondary" type="button" onClick={() => void transition(task.id, "cancel")} disabled={working !== null}>拒绝 / 取消</button>
                    </div>
                  )}
                  {["pending", "approved", "failed"].includes(task.status) && (
                    <div className="actions">
                      <button className="btn secondary" type="button" onClick={() => void transition(task.id, "cancel")} disabled={working !== null}>取消任务</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
          <p className="muted">数据来自 agent_operation_task_summaries，只包含任务元数据，不读取原始 payload。最近检查：{dateLabel(data.checkedAt)}。</p>
        </>
      )}
    </section>
  );
}
