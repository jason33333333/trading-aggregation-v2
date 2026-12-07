"use client";

import { useState } from "react";

export function NewsEditorialPreview({ newsId }: { newsId: string }) {
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");

  async function generate() {
    setLoading(true);
    setError("");
    setDraft("");
    try {
      const response = await fetch("/api/admin/news/editorial-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newsId }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "生成失败。");
      setDraft(String(payload.draft || ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成失败。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="notice" style={{ marginTop: "1rem" }}>
      <div className="actions">
        <strong>AI 双语编辑预览</strong>
        <button className="btn secondary" type="button" onClick={generate} disabled={loading}>
          {loading ? "正在生成…" : "生成中英文编辑稿"}
        </button>
      </div>
      <p className="muted">仅依据当前新闻记录的标题、摘要和来源信息生成初稿；不会写入数据库或发布。</p>
      {error && <p role="alert">{error}</p>}
      {draft && (
        <>
          <p><strong>AI 初稿 · 待独立核验 · 不可直接发布</strong></p>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "32rem", overflow: "auto" }}>{draft}</pre>
          <button className="btn secondary" type="button" onClick={() => navigator.clipboard?.writeText(draft)}>复制编辑稿</button>
        </>
      )}
    </div>
  );
}
