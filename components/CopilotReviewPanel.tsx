"use client";

import { useEffect, useState } from "react";

type ModuleCoverage = {
  total: number | null;
  returned: number;
  limit: number;
  statusCounts?: Record<string, number>;
  error: boolean;
};
type Coverage = {
  news?: ModuleCoverage;
  forum?: ModuleCoverage;
  platforms?: ModuleCoverage;
  academyArticles?: ModuleCoverage;
};
type HistoryItem = { id: number; createdAt: string; report: string; scope: string; coverage?: Coverage | null };

function countSummary(item?: ModuleCoverage) {
  if (!item) return "尚无覆盖数据";
  const total = item.total === null ? "未知" : String(item.total);
  return `总量 ${total} · 本次读取 ${item.returned}/${item.limit}${item.error ? " · 读取异常" : ""}`;
}

function statusSummary(counts?: Record<string, number>) {
  if (!counts || !Object.keys(counts).length) return "无状态记录";
  return Object.entries(counts).map(([status, count]) => `${status}: ${count}`).join(" · ");
}

export function CopilotReviewPanel() {
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generatedAt, setGeneratedAt] = useState("");
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyNotice, setHistoryNotice] = useState("");
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubResult, setGithubResult] = useState("");

  async function loadHistory() {
    try {
      const response = await fetch("/api/admin/copilot");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "历史记录暂不可用");
      setHistory(data.history || []);
      setHistoryNotice("");
    } catch (e) {
      setHistoryNotice(e instanceof Error ? e.message : "历史记录暂不可用");
    }
  }

  useEffect(() => { void loadHistory(); }, []);

  async function sendToGitHub() {
    if (!report || githubBusy) return;
    setGithubBusy(true);
    setGithubResult("");
    try {
      const response = await fetch("/api/admin/copilot/github-issue", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report, generatedAt, coverage })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "发送失败");
      setGithubResult("已创建 GitHub 协作任务 #" + data.issueNumber + "：" + data.issueUrl);
    } catch (e) {
      setGithubResult(e instanceof Error ? e.message : "发送失败");
    } finally { setGithubBusy(false); }
  }

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError("");
    setReport("");
    try {
      const response = await fetch("/api/admin/copilot", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "审查请求失败");
      setReport(data.report || "");
      setGeneratedAt(data.generatedAt || "");
      setCoverage(data.coverage || null);
      if (data.historyWarning) setHistoryNotice(data.historyWarning);
      else if (data.historySaved) setHistoryNotice("报告已保存到管理员审计历史。");
      await loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "网络错误，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-live="polite">
      <h2>生成本轮 AI 网站质量报告</h2>
      <p className="muted">读取数据库总量、状态分布和有限样本，由 AI 生成审查建议。此操作只读，不会发布内容、修改业务数据或部署代码。</p>
      <button className="btn" type="button" onClick={() => void generate()} disabled={busy}>
        {busy ? "正在读取并分析…" : "立即生成审查报告"}
      </button>
      {error && <p className="notice" role="alert">{error}</p>}
      {historyNotice && <p className="muted" role="status">{historyNotice}</p>}
      {generatedAt && <p className="muted">生成时间：{new Date(generatedAt).toLocaleString("zh-CN")}</p>}
      {coverage && (
        <div className="card" aria-label="本次审查数据覆盖范围">
          <strong>本次数据覆盖范围</strong>
          <ul>
            <li>资讯：{countSummary(coverage.news)}</li>
            <li>论坛：{countSummary(coverage.forum)}</li>
            <li>平台档案：{countSummary(coverage.platforms)}</li>
            <li>学院课程：{countSummary(coverage.academyArticles)}</li>
          </ul>
          <p className="muted">论坛状态分布：{statusSummary(coverage.forum?.statusCounts)}</p>
          <p className="muted">资讯状态分布：{statusSummary(coverage.news?.statusCounts)}</p>
          <p className="muted">平台发布状态：{statusSummary(coverage.platforms?.statusCounts)}</p>
          <p className="muted">学院发布状态：{statusSummary(coverage.academyArticles?.statusCounts)}</p>
          <p className="muted">总量是数据库计数；读取数是本次提供给 AI 的有限样本，二者不可混为一谈。</p>
        </div>
      )}
      {report && (
        <>
          <article className="notice" style={{ whiteSpace: "pre-wrap" }}>{report}</article>
          <div className="actions">
            <button className="btn secondary" type="button" onClick={() => void sendToGitHub()} disabled={githubBusy}>
              {githubBusy ? "正在发送到 GitHub…" : "发送给 ChatGPT 工程协作者（GitHub）"}
            </button>
          </div>
          {githubResult && <p className="muted" role="status">{githubResult}</p>}
        </>
      )}
      <h3>最近报告历史</h3>
      {!history.length && <p className="muted">{historyNotice || "暂无已保存的报告。"}</p>}
      <div className="grid">
        {history.map((item) => (
          <details className="card" key={item.id}>
            <summary>{new Date(item.createdAt).toLocaleString("zh-CN")} · AI 网站质量报告</summary>
            {item.scope && <p className="muted">{item.scope}</p>}
            {item.coverage && (
              <p className="muted">
                数据覆盖：资讯（{countSummary(item.coverage.news)}）；论坛（{countSummary(item.coverage.forum)}）；
                平台（{countSummary(item.coverage.platforms)}）；学院（{countSummary(item.coverage.academyArticles)}）
              </p>
            )}
            <div style={{ whiteSpace: "pre-wrap" }}>{item.report}</div>
          </details>
        ))}
      </div>
    </section>
  );
}
