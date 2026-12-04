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
          <p className="muted">以 GitHub Issues 作为任务记录来源，集中查看任务状态、负责人、标签和最近更新时间。此面板只读，不会自动分派、关闭或修改任务。</p>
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
              {tasks.map((task) => (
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
                  <a href={task.url} target="_blank" rel="noreferrer">查看任务与处理记录 ↗</a>
                </article>
              ))}
            </div>
          )}
          <p className="muted">同步时间：{dateLabel(data.checkedAt)}。当前读取最近 30 条 Issue；Pull Request 不计入任务。Open 表示尚未关闭，不代表已有人接手；是否完成以 GitHub Issue 的关闭状态和记录为准。</p>
        </>
      )}
    </section>
  );
}
