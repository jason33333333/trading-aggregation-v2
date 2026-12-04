"use client";

import { useEffect, useState } from "react";

type ModuleStatus = {
  total: number | null;
  statusCounts: Record<string, number>;
  error: boolean;
};
type OperationsData = {
  checkedAt: string;
  databaseAvailable: boolean;
  modules: {
    news: ModuleStatus;
    forum: ModuleStatus;
    platforms: ModuleStatus;
    academy: ModuleStatus;
  } | null;
  github: {
    available: boolean;
    runs: Array<{
      id: number;
      name: string;
      status: string;
      conclusion: string | null;
      html_url: string;
      created_at: string;
    }>;
  };
};

const moduleLabels = [
  ["news", "资讯库"],
  ["forum", "论坛"],
  ["platforms", "平台档案"],
  ["academy", "知识学院"]
] as const;

function workflowLabel(status: string, conclusion: string | null) {
  if (status !== "completed") return status === "in_progress" ? "运行中" : status === "queued" ? "排队中" : status;
  if (conclusion === "success") return "成功";
  if (conclusion === "failure") return "失败";
  if (conclusion === "cancelled") return "已取消";
  return conclusion || "已完成";
}

function workflowClass(status: string, conclusion: string | null) {
  if (status === "completed" && conclusion === "success") return "tag";
  if (status === "completed" && conclusion === "failure") return "tag danger";
  return "tag muted";
}

export function OperationsStatusPanel() {
  const [data, setData] = useState<OperationsData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/copilot/operations", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "读取运营状态失败");
      setData(payload as OperationsData);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取运营状态失败");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  return (
    <section className="card" aria-live="polite">
      <div className="admin-heading">
        <div>
          <h2>自主巡检 · 只读状态面板</h2>
          <p className="muted">查看数据库内容覆盖和最近 GitHub 自动化运行记录。此面板只读取状态，不会修改数据、审核内容或触发部署。</p>
        </div>
        <button className="btn secondary" type="button" onClick={() => void refresh()} disabled={busy}>
          {busy ? "正在检查…" : "刷新状态"}
        </button>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      {!data && !error && <p className="muted">正在读取巡检数据…</p>}
      {data && (
        <>
          <p className="muted">检查时间：{new Date(data.checkedAt).toLocaleString("zh-CN")}</p>
          <h3>内容库覆盖</h3>
          {!data.databaseAvailable || !data.modules ? (
            <p className="notice">数据库只读快照暂不可用。本面板不会把读取失败解释成内容库为空。</p>
          ) : (
            <div className="grid">
              {moduleLabels.map(([key, label]) => {
                const item = data.modules?.[key];
                return (
                  <article className="card" key={key}>
                    <p className="muted">{label}</p>
                    <h3>{item?.error ? "读取异常" : item?.total ?? "未知"}</h3>
                    {item?.error
                      ? <small className="muted">该模块查询返回异常，需要管理员核查</small>
                      : <small className="muted">{item?.total === 0 ? "当前无记录" : "数据库记录总量"}</small>}
                    {item && Object.keys(item.statusCounts).length > 0 && (
                      <p className="muted">{Object.entries(item.statusCounts).map(([name, count]) => name + " " + count).join(" · ")}</p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          <h3>最近 GitHub 自动化</h3>
          {!data.github.available ? (
            <p className="muted">暂时无法读取 GitHub Actions 状态；数据库巡检结果仍可单独查看。</p>
          ) : data.github.runs.length === 0 ? (
            <p className="muted">GitHub 暂无可显示的自动化运行记录。</p>
          ) : (
            <div className="grid">
              {data.github.runs.map((run) => (
                <article className="card" key={run.id}>
                  <div className="admin-heading">
                    <strong>{run.name}</strong>
                    <span className={workflowClass(run.status, run.conclusion)}>{workflowLabel(run.status, run.conclusion)}</span>
                  </div>
                  <small className="muted">{new Date(run.created_at).toLocaleString("zh-CN")}</small>
                  {run.html_url && <a href={run.html_url} target="_blank" rel="noreferrer">查看运行详情 ↗</a>}
                </article>
              ))}
            </div>
          )}
          <p className="muted">说明：GitHub 状态是仓库自动化记录，不等同于生产网站端到端健康检查；内容数量也不代表内容质量或真实性。</p>
        </>
      )}
    </section>
  );
}
