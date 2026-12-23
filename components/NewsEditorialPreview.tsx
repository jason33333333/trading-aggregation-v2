"use client";

import { useEffect, useState } from "react";

type SavedDraft = { text: string; savedAt: string };
type ServerVersions = {
  zh?: { id?: string; revision?: number };
  en?: { id?: string; revision?: number };
  fact_check_status?: string;
  risk_level?: string;
};

function storageKey(newsId: string) {
  return `trading-aggregation:news-editorial-draft:${newsId}`;
}

export function NewsEditorialPreview({ newsId, initialDraft = "", initialVersions = null }: { newsId: string; initialDraft?: string; initialVersions?: ServerVersions | null }) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [ready, setReady] = useState(false);
  const [serverVersions, setServerVersions] = useState<ServerVersions | null>(initialVersions);
  const [serverSaveWarning, setServerSaveWarning] = useState("");
  const [hasLocalEdits, setHasLocalEdits] = useState(false);

  useEffect(() => {
    if (initialDraft) setDraft(initialDraft);
    if (initialVersions) setServerVersions(initialVersions);
    try {
      const raw = window.localStorage.getItem(storageKey(newsId));
      if (raw) {
        const saved = JSON.parse(raw) as SavedDraft;
        if (typeof saved.text === "string") {
          setDraft(saved.text);
          setHasLocalEdits(saved.text !== initialDraft);
        }
        if (typeof saved.savedAt === "string") setSavedAt(saved.savedAt);
      }
    } catch {
      setError("无法读取本地草稿；浏览器存储可能已禁用。");
    } finally {
      setReady(true);
    }
  }, [newsId, initialDraft, initialVersions]);

  async function generate() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/news/editorial-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newsId }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "生成失败。");
      const nextDraft = String(payload.draft || "");
      if (!nextDraft) throw new Error("AI 未返回有效编辑稿。");
      setDraft(nextDraft);
      setSavedAt("");
      setHasLocalEdits(false);
      setServerVersions(payload.saved === true ? (payload.savedVersions as ServerVersions) : null);
      setServerSaveWarning(String(payload.saveWarning || ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成失败。");
    } finally {
      setLoading(false);
    }
  }

  async function saveServer() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/news/editorial-save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newsId, draft }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "服务器保存失败。");
      setServerVersions(payload.savedVersions as ServerVersions);
      setServerSaveWarning("");
      setHasLocalEdits(false);
      const timestamp = String(payload.savedAt || new Date().toISOString());
      setSavedAt(timestamp);
      try {
        window.localStorage.setItem(storageKey(newsId), JSON.stringify({ text: draft, savedAt: timestamp }));
      } catch {
        // The authoritative version is already stored on the server.
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "服务器保存失败。");
      setServerSaveWarning("服务器保存未确认；当前修改仍只在本机，请下载或保存本机备份。");
    } finally {
      setSaving(false);
    }
  }

  function saveLocal() {
    try {
      const timestamp = new Date().toISOString();
      window.localStorage.setItem(storageKey(newsId), JSON.stringify({ text: draft, savedAt: timestamp }));
      setSavedAt(timestamp);
      setError("");
    } catch {
      setError("本地保存失败；请复制或下载草稿备份。");
    }
  }

  function downloadDraft() {
    const blob = new Blob([draft], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `news-editorial-${newsId}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function clearLocal() {
    try {
      window.localStorage.removeItem(storageKey(newsId));
      setSavedAt("");
      setError("");
    } catch {
      setError("无法清除本机草稿。");
    }
  }

  return (
    <div className="notice" style={{ marginTop: "1rem" }}>
      <div className="actions">
        <strong>AI 双语编辑工作区</strong>
        <button className="btn secondary" type="button" onClick={generate} disabled={loading || saving}>
          {loading ? "正在生成…" : "重新生成并保存服务器版本"}
        </button>
      </div>
      <p className="muted">仅依据当前新闻记录的标题、摘要和来源信息生成初稿；生成稿和人工修改稿均保存为服务器版本，但不会发布。所有版本都必须人工核验。</p>
      {error && <p role="alert">{error}</p>}
      {ready && draft && (
        <>
          <label htmlFor={`news-draft-${newsId}`}>双语稿件预览（可编辑）</label>
          <textarea
            id={`news-draft-${newsId}`}
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setHasLocalEdits(true); }}
            rows={18}
            maxLength={20000}
            style={{ width: "100%", fontFamily: "inherit", marginTop: ".5rem" }}
          />
          <div className="actions">
            <button className="btn" type="button" onClick={saveServer} disabled={saving || loading || !hasLocalEdits}>
              {saving ? "正在保存到服务器…" : "保存人工修改到服务器"}
            </button>
            <button className="btn secondary" type="button" onClick={saveLocal}>保存本机备份</button>
            <button className="btn secondary" type="button" onClick={downloadDraft}>下载 Markdown</button>
            <button className="btn secondary" type="button" onClick={() => navigator.clipboard?.writeText(draft)}>复制全文</button>
            <button className="btn secondary" type="button" onClick={clearLocal}>清除本机备份</button>
          </div>
          <p className="muted">
            {serverVersions
              ? `服务器草稿已保存：中文 v${serverVersions.zh?.revision ?? "?"} / English v${serverVersions.en?.revision ?? "?"}；状态：${serverVersions.fact_check_status ?? "needs_human_review"}；风险：${serverVersions.risk_level ?? "medium"}。`
              : serverSaveWarning || "当前尚无已确认的服务器保存版本。"}
          </p>
          {hasLocalEdits && <p className="notice" role="status">当前文本有未同步修改。保存到服务器后会生成新的双语版本记录；旧版本保留，且仍需人工核验。</p>}
          <p className="muted">
            {savedAt ? `最近本机备份 / 保存时间：${new Date(savedAt).toLocaleString()}` : "尚未创建本机备份。"}
            {" "}本机备份仅保存在当前浏览器；服务器保存版本可供有权限的管理员查看。
          </p>
          <p><strong>编辑状态：AI 初稿 / 人工编辑中 / 待独立核验；不可直接视为事实已核实或自动发布。</strong></p>
        </>
      )}
    </div>
  );
}
