"use client";

import { useMemo, useState } from "react";

type DocumentItem = { name: string; text: string; size: number };
type ChatMessage = { role: "user" | "assistant"; content: string };

const ACCEPTED = ".txt,.md,.csv,.json,.log,.html,.htm";

export function BatchAiWorkspace() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [analysis, setAnalysis] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const totalChars = useMemo(() => documents.reduce((sum, doc) => sum + doc.text.length, 0), [documents]);

  async function addFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setError("");
    const incoming = Array.from(fileList);
    if (documents.length + incoming.length > 12) {
      setError("每批最多上传 12 个文件。");
      return;
    }
    const loaded: DocumentItem[] = [];
    for (const file of incoming) {
      const ext = file.name.toLowerCase().split(".").pop() || "";
      if (!["txt", "md", "csv", "json", "log", "html", "htm"].includes(ext)) {
        setError(file.name + "：当前版本暂不支持该格式，请先转成 TXT、MD、CSV、JSON 或 HTML。");
        continue;
      }
      if (file.size > 100 * 1024) {
        setError(file.name + "：单个文件不能超过 100 KB。");
        continue;
      }
      try {
        const text = await file.text();
        if (!text.trim()) {
          setError(file.name + "：文件没有可读取的文本内容。");
          continue;
        }
        loaded.push({ name: file.name, text: text.slice(0, 12000), size: file.size });
      } catch {
        setError(file.name + "：读取失败。");
      }
    }
    setDocuments((current) => [...current, ...loaded]);
  }

  async function requestAi(mode: "analyze" | "chat") {
    if (!documents.length || busy) return;
    if (mode === "chat" && !question.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/batch-workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          documents: documents.map(({ name, text }) => ({ name, text })),
          messages: messages.slice(-10),
          question: question.trim(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "请求失败。");
      if (mode === "analyze") {
        setAnalysis(data.answer);
        setMessages([{ role: "assistant", content: data.answer }]);
      } else {
        setMessages((current) => [...current, { role: "user", content: question.trim() }, { role: "assistant", content: data.answer }]);
        setQuestion("");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "请求失败。");
    } finally {
      setBusy(false);
    }
  }

  function removeDocument(index: number) {
    setDocuments((current) => current.filter((_, i) => i !== index));
    setAnalysis("");
    setMessages([]);
  }

  return (
    <div className="batch-workspace">
      <section className="card batch-upload">
        <div className="batch-section-heading">
          <div><span className="section-kicker">BATCH INTAKE</span><h2>一次上传，多份资料集中处理</h2></div>
          <span className="tag">{documents.length}/12 个文件</span>
        </div>
        <label className="batch-dropzone">
          <input type="file" multiple accept={ACCEPTED} onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ""; }} />
          <span className="batch-upload-icon">⇧</span>
          <strong>选择多个文件上传</strong>
          <small>支持 TXT、Markdown、CSV、JSON、日志和 HTML；单文件最多 100 KB，每批最多 12 个文件</small>
        </label>
        {documents.length > 0 && <div className="batch-file-list">
          {documents.map((doc, index) => <div className="batch-file-row" key={doc.name + index}>
            <span className="batch-file-icon">▤</span><span className="batch-file-name"><b>{doc.name}</b><small>{doc.text.length.toLocaleString()} 字符</small></span>
            <button type="button" className="btn secondary" onClick={() => removeDocument(index)}>移除</button>
          </div>)}
        </div>}
        <div className="batch-footnote">本批已读取 {totalChars.toLocaleString()} 个字符。当前版本在浏览器中读取文本，不会自动发布或修改网站内容。</div>
        <div className="actions"><button className="btn" type="button" disabled={!documents.length || busy} onClick={() => void requestAi("analyze")}>{busy ? "AI 正在整理…" : "AI 整理并提取关键点"}</button><button className="btn secondary" type="button" disabled={!documents.length} onClick={() => { setDocuments([]); setMessages([]); setAnalysis(""); setError(""); }}>清空本批</button></div>
      </section>

      {error && <div className="notice" role="alert">{error}</div>}
      {analysis && <section className="card batch-result">
        <div className="batch-section-heading"><div><span className="section-kicker">AI FINDINGS</span><h2>关键点与问题清单</h2></div><button className="btn secondary" type="button" onClick={() => navigator.clipboard?.writeText(analysis)}>复制报告</button></div>
        <pre className="batch-answer">{analysis}</pre>
      </section>}

      <section className="card batch-chat">
        <span className="section-kicker">AI DISCUSSION</span><h2>围绕资料继续沟通</h2>
        <p className="muted">可以追问某个数字、比较不同文件、要求补充证据清单，或让 AI 修改整理稿。</p>
        {messages.length > 0 && <div className="batch-chat-history">{messages.slice(-8).map((message, index) => <article className={message.role === "user" ? "batch-message user" : "batch-message"} key={index}><b>{message.role === "user" ? "你" : "AI 助理"}</b><pre>{message.content}</pre></article>)}</div>}
        <label className="batch-question-label">你的问题或编辑要求<textarea value={question} onChange={(event) => setQuestion(event.target.value)} rows={3} maxLength={3000} placeholder="例如：找出两份报告中数据矛盾的地方，并给出原文依据；把关键发现整理成中英文新闻稿草稿。" /></label>
        <button className="btn" type="button" disabled={!documents.length || !question.trim() || busy} onClick={() => void requestAi("chat")}>{busy ? "AI 正在处理…" : "发送给 AI"}</button>
      </section>
    </div>
  );
}
