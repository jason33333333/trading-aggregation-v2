"use client";

import { useEffect, useState } from "react";

type ModuleCoverage = {
  total?: number;
  returned: number;
  limit: number;
  error: boolean;
  statusCounts?: Record<string, number>;
};
type Coverage = {
  news?: ModuleCoverage;
  forum?: ModuleCoverage;
  platforms?: ModuleCoverage;
  academy?: ModuleCoverage;
};
type HistoryItem = { id: number; createdAt: string; report: string; scope: string; coverage?: Coverage | null };

function coverageText(label: string, item?: ModuleCoverage) {
  if (!item) return label + "：—";
  const total = typeof item.total === "number" ? item.total : "旧报告未记录";
  const statusText = item.statusCounts && Object.keys(item.statusCounts).length
    ? "；状态：" + Object.entries(item.statusCounts).map(([key, value]) => key + " " + value).join("、")
    : "";
  return label + "：总量 " + total + "，样本 " + item.returned + "/" + item.limit
    + (item.error ? "（读取异常）" : item.total === 0 ? "（当前为空）" : "") + statusText;
}

function ReportMarkdown({ content }: { content: string }) {
  return (
    <div className="report-markdown">
      {content.split(/\r?\n/).map((rawLine, index) => {
        const line = rawLine.replace(/^\\(?=[#* -])/, "");
        if (!line.trim()) return <div key={index} aria-hidden="true" className="report-spacer" />;
        if (line.startsWith("## ")) return <h3 key={index}>{line.slice(3)}</h3>;
        if (line.startsWith("# ")) return <h2 key={index}>{line.slice(2)}</h2>;
        if (/^[-*]\s/.test(line)) return <p key={index} className="report-list-item">• {line.slice(2)}</p>;
        if (/^\d+\.\s/.test(line)) return <p key={index} className="report-list-item">{line}</p>;
        return <p key={index}>{line}</p>;
      })}
    </div>
  );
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
  const [githubResult, setGithubResult] = useState<{ message: string; url?: string } | null>(null);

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
      setGithubResult({\n        message: data.reusedExisting\n          ? "已更新现有 GitHub 协作任务 #" + data.issueNumber\n          : "已创建 GitHub 协作任务 #" + data.issueNumber,\n        url: data.issueUrl\n      });
    } catch (e) {
      setGithubResult({ message: e instanceof Error ? e.message : "发送失败" });
    } finally { setGithubBusy(false); }
  }

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError("");
    setReport("");
    setCoverage(null);
    setGithubResult("");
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
      <p className="muted">统计四个模块的数据库总量与状态分布，并抽取有限样本供 AI 审查。此操作只读，不会发布内容、修改业务数据或部署代码；管理员生成的报告会写入审计历史。</p>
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
            <li>{coverageText("资讯", coverage.news)}</li>
            <li>{coverageText("论坛（全部状态）", coverage.forum)}</li>
            <li>{coverageText("平台档案", coverage.platforms)}</li>
            <li>{coverageText("学院课程", coverage.academy)}</li>
          </ul>
          <p className="muted">总量是数据库统计值；样本数是本轮交给 AI 检查的记录数。达到上限时不会检查全部内容。0 条且无读取异常表示查询结果为空，不等于连接故障。</p>
        </div>
      )}
      {report && (
        <>
          <article className="notice"><ReportMarkdown content={report} /></article>
          <div className="actions">
            <button className="btn secondary" type="button" onClick={() => void sendToGitHub()} disabled={githubBusy}>
              {githubBusy ? "正在发送到 GitHub…" : "发送给 ChatGPT 工程协作者（GitHub）"}
            </button>
          </div>
          {githubResult && (\n            <p className="muted" role="status">\n              {githubResult.message}\n              {githubResult.url && <>：<a href={githubResult.url} target="_blank" rel="noreferrer">打开 GitHub 任务</a></>}\n            </p>\n          )}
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
              <ul>
                <li>{coverageText("资讯", item.coverage.news)}</li>
                <li>{coverageText("论坛（全部状态）", item.coverage.forum)}</li>
                <li>{coverageText("平台档案", item.coverage.platforms)}</li>
                <li>{coverageText("学院课程", item.coverage.academy)}</li>
              </ul>
            )}
            <ReportMarkdown content={item.report} />
          </details>
        ))}
      </div>
    </section>
  );
}
