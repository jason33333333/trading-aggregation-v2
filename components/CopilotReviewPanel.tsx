"use client";

import { useEffect, useState } from "react";

type Coverage = { news?: { returned: number; limit: number; error: boolean }; pendingForumPosts?: { returned: number; limit: number; error: boolean }; platforms?: { returned: number; limit: number; error: boolean }; academyArticles?: { returned: number; limit: number; error: boolean } };
type HistoryItem = { id: number; createdAt: string; report: string; scope: string; coverage?: Coverage | null };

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

  async function sendToGitHub() {\n    if (!report || githubBusy) return;\n    setGithubBusy(true);\n    setGithubResult("");\n    try {\n      const response = await fetch("/api/admin/copilot/github-issue", {\n        method: "POST", headers: { "Content-Type": "application/json" },\n        body: JSON.stringify({ report, generatedAt, coverage })\n      });\n      const data = await response.json();\n      if (!response.ok) throw new Error(data.error || "发送失败");\n      setGithubResult("已创建 GitHub 协作任务 #" + data.issueNumber + "：" + data.issueUrl);\n    } catch (e) {\n      setGithubResult(e instanceof Error ? e.message : "发送失败");\n    } finally { setGithubBusy(false); }\n  }\n\n  async function generate() {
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
      <p className="muted">从网站数据库读取有限字段，交由 AI 生成审查建议。此操作只读，不会发布内容、修改业务数据或部署代码；管理员生成的报告会写入审计历史。</p>
      <button className="btn" type="button" onClick={() => void generate()} disabled={busy}>
        {busy ? "正在读取并分析…" : "立即生成审查报告"}
      </button>
      {error && <p className="notice" role="alert">{error}</p>}
      {historyNotice && <p className="muted" role="status">{historyNotice}</p>}
      {generatedAt && <p className="muted">生成时间：{new Date(generatedAt).toLocaleString("zh-CN")}</p>}
      {coverage && <div className="card" aria-label="本次审查数据覆盖范围"><strong>本次数据覆盖范围</strong><ul><li>资讯：{coverage.news?.returned ?? "—"}/{coverage.news?.limit ?? "—"} 条{coverage.news?.error ? "（读取异常）" : ""}</li><li>待审论坛帖子：{coverage.pendingForumPosts?.returned ?? "—"}/{coverage.pendingForumPosts?.limit ?? "—"} 条{coverage.pendingForumPosts?.error ? "（读取异常）" : ""}</li><li>平台档案：{coverage.platforms?.returned ?? "—"}/{coverage.platforms?.limit ?? "—"} 条{coverage.platforms?.error ? "（读取异常）" : ""}</li><li>学院课程：{coverage.academyArticles?.returned ?? "—"}/{coverage.academyArticles?.limit ?? "—"} 条{coverage.academyArticles?.error ? "（读取异常）" : ""}</li></ul><p className="muted">以上为本次实际返回记录数，不代表数据库总量；达到上限时仅审查有限样本。</p></div>}
      {report && <><article className="notice" style={{ whiteSpace: "pre-wrap" }}>{report}</article><div className="actions"><button className="btn secondary" type="button" onClick={() => void sendToGitHub()} disabled={githubBusy}>{githubBusy ? "正在发送到 GitHub…" : "发送给 ChatGPT 工程协作者（GitHub）"}</button></div>{githubResult && <p className="muted" role="status">{githubResult}</p>}</>}
      <h3>最近报告历史</h3>
      {!history.length && <p className="muted">{historyNotice || "暂无已保存的报告。"}</p>}
      <div className="grid">
        {history.map((item) => (
          <details className="card" key={item.id}>
            <summary>{new Date(item.createdAt).toLocaleString("zh-CN")} · AI 网站质量报告</summary>
            {item.scope && <p className="muted">{item.scope}</p>}
            {item.coverage && <p className="muted">数据覆盖：资讯 {item.coverage.news?.returned ?? "—"}、待审帖子 {item.coverage.pendingForumPosts?.returned ?? "—"}、平台 {item.coverage.platforms?.returned ?? "—"}、课程 {item.coverage.academyArticles?.returned ?? "—"}</p>}
            <div style={{ whiteSpace: "pre-wrap" }}>{item.report}</div>
          </details>
        ))}
      </div>
    </section>
  );
}
