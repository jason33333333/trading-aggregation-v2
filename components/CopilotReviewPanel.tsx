"use client";

import { useEffect, useState } from "react";

type HistoryItem = { id: number; createdAt: string; report: string; scope: string };

export function CopilotReviewPanel() {
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generatedAt, setGeneratedAt] = useState("");
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyNotice, setHistoryNotice] = useState("");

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
      {report && <article className="notice" style={{ whiteSpace: "pre-wrap" }}>{report}</article>}
      <h3>最近报告历史</h3>
      {!history.length && <p className="muted">{historyNotice || "暂无已保存的报告。"}</p>}
      <div className="grid">
        {history.map((item) => (
          <details className="card" key={item.id}>
            <summary>{new Date(item.createdAt).toLocaleString("zh-CN")} · AI 网站质量报告</summary>
            {item.scope && <p className="muted">{item.scope}</p>}
            <div style={{ whiteSpace: "pre-wrap" }}>{item.report}</div>
          </details>
        ))}
      </div>
    </section>
  );
}
