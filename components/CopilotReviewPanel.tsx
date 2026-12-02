"use client";

import { useState } from "react";

export function CopilotReviewPanel() {
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generatedAt, setGeneratedAt] = useState("");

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
    } catch (e) {
      setError(e instanceof Error ? e.message : "网络错误，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-live="polite">
      <h2>生成本轮 AI 网站质量报告</h2>
      <p className="muted">从网站数据库读取有限字段，交由 AI 生成审查建议。此操作只读，不会发布内容、修改数据库或部署代码。</p>
      <button className="btn" type="button" onClick={() => void generate()} disabled={busy}>
        {busy ? "正在读取并分析…" : "立即生成审查报告"}
      </button>
      {error && <p className="notice" role="alert">{error}</p>}
      {generatedAt && <p className="muted">生成时间：{new Date(generatedAt).toLocaleString("zh-CN")}</p>}
      {report && <article className="notice" style={{ whiteSpace: "pre-wrap" }}>{report}</article>}
    </section>
  );
}
