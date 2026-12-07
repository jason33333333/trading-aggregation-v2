"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type DocumentItem = { id: string; name: string; content: string; characters: number };
type Message = { role: "user" | "assistant"; content: string };
type SavedReport = { id: string; createdAt: string; fileNames: string[]; result: string };
const HISTORY_KEY = "trading-aggregation-batch-reports-v1";
const MAX_HISTORY = 20;

const ALLOWED = /\.(txt|md|csv|json|html?|xml|log|pdf|docx|xlsx|xls)$/i;
const MAX_FILES = 12;
const MAX_FILE_BYTES = 300 * 1024;
const MAX_TOTAL_BYTES = 1.5 * 1024 * 1024;

function stripHtml(value: string) {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .trim();
}

async function extractDocumentText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".html") || name.endsWith(".htm")) return stripHtml(await file.text());
  if (name.endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url).toString();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    if (pdf.numPages > 100) throw new Error(`“${file.name}”超过 100 页上限，请拆分后上传。`);
    const pages: string[] = [];
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const text = content.items.map((item) => "str" in item ? item.str : "").join(" ");
      pages.push(`[第 ${pageNo} 页]\\n${text}`);
    }
    return pages.join("\\n\\n");
  }
  if (name.endsWith(".docx")) {
    const mammoth = await import("mammoth/mammoth.browser");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return result.value;
  }
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    return workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      return `[工作表：${sheetName}]\\n${XLSX.utils.sheet_to_csv(sheet, { blankrows: false })}`;
    }).join("\\n\\n");
  }
  return await file.text();
}

function formatSize(bytes: number) {
  return bytes < 1024 ? bytes + " B" : (bytes / 1024).toFixed(1) + " KB";
}

export function BatchWorkspace() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [result, setResult] = useState("");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<SavedReport[]>([]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setHistory(parsed.filter((item): item is SavedReport => Boolean(item && typeof item.id === "string" && typeof item.createdAt === "string" && Array.isArray(item.fileNames) && typeof item.result === "string")).slice(0, MAX_HISTORY));
      }
    } catch {
      setNotice("本地历史记录无法读取；当前批次仍可正常使用。");
    }
  }, []);

  function persistHistory(next: SavedReport[]) {
    setHistory(next);
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(0, MAX_HISTORY)));
    } catch {
      setError("浏览器本地存储空间不足，历史记录未保存。请先删除旧记录或导出报告。");
    }
  }

  function saveCurrentReport() {
    if (!result) return;
    const item: SavedReport = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      fileNames: documents.map((doc) => doc.name),
      result
    };
    persistHistory([item, ...history].slice(0, MAX_HISTORY));
    setNotice("整理报告已保存到当前浏览器的本地历史记录。原始文件内容不会保存。");
  }

  function restoreReport(item: SavedReport) {
    setResult(item.result);
    setMessages([{ role: "assistant", content: item.result }]);
    setNotice(`已恢复报告：${item.fileNames.join("、")}。历史记录只包含报告，不包含原始文件。`);
  }

  function deleteReport(id: string) {
    persistHistory(history.filter((item) => item.id !== id));
  }

  const totalChars = useMemo(() => documents.reduce((sum, item) => sum + item.characters, 0), [documents]);

  async function addFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setError("");
    setNotice("");
    setUploadBusy(true);
    try {
      const incoming = Array.from(fileList);
      if (documents.length + incoming.length > MAX_FILES) {
        throw new Error(`每批最多 ${MAX_FILES} 份资料。`);
      }
      const currentBytes = documents.reduce((sum, item) => sum + new Blob([item.content]).size, 0);
      const incomingBytes = incoming.reduce((sum, file) => sum + file.size, 0);
      if (currentBytes + incomingBytes > MAX_TOTAL_BYTES) {
        throw new Error("本批文件总大小不能超过 1.5 MB。");
      }
      const parsed = await Promise.all(incoming.map(async (file, index) => {
        if (!ALLOWED.test(file.name)) throw new Error(`暂不支持“${file.name}”。请使用 TXT、MD、CSV、JSON、HTML、XML、LOG、PDF、DOCX 或 XLSX 文件。`);
        if (file.size > MAX_FILE_BYTES) throw new Error(`“${file.name}”超过单文件 300 KB 上限。`);
        let content = await extractDocumentText(file);
        if (/\.html?$/i.test(file.name)) content = stripHtml(content);
        if (!content.trim()) throw new Error(`“${file.name}”没有可读取的文本。`);
        if (content.length > 120_000) throw new Error(`“${file.name}”文本超过 120,000 字符上限。`);
        return {
          id: file.name + "-" + file.lastModified + "-" + index,
          name: file.name,
          content,
          characters: content.length
        };
      }));
      setDocuments((current) => [...current, ...parsed]);
      setResult("");
      setMessages([]);
      setNotice(`已加入 ${parsed.length} 份资料。资料暂存在当前页面，尚未上传到网站数据库。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取文件失败。");
    } finally {
      setUploadBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function removeDocument(id: string) {
    setDocuments((current) => current.filter((item) => item.id !== id));
    setResult("");
    setMessages([]);
  }

  async function callAi(action: "analyze" | "chat", prompt?: string) {
    if (!documents.length || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/batch-workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          documents: documents.map(({ name, content }) => ({ name, content })),
          question: prompt || "",
          history: messages.slice(-8)
        })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "AI 处理失败。");
      const answer = String(payload.response || "");
      if (action === "analyze") {
        setResult(answer);
        setMessages([{ role: "assistant", content: answer }]);
      } else {
        setMessages((current) => [...current, { role: "user", content: prompt || "" }, { role: "assistant", content: answer }]);
      }
      setNotice(`AI 已处理 ${payload.documentCount} 份资料，共 ${Number(payload.totalCharacters || 0).toLocaleString("zh-CN")} 个字符。结果未自动发布。`);
      setQuestion("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "AI 处理失败。");
    } finally {
      setBusy(false);
    }
  }

  function downloadResult() {
    if (!result) return;
    const blob = new Blob([result], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "交易聚合-AI批量整理报告.md";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="batch-workspace">
      <section className="card batch-upload-card">
        <div className="batch-section-heading">
          <div><span className="section-kicker">BATCH INTAKE</span><h2>一次加入整批资料</h2></div>
          <span className="tag">{documents.length}/{MAX_FILES} 份</span>
        </div>
        <button className="batch-dropzone" type="button" onClick={() => inputRef.current?.click()} disabled={uploadBusy}>
          <span className="batch-upload-icon">⇧</span>
          <strong>{uploadBusy ? "正在读取文件…" : "选择多个文件，一次加入"}</strong>
          <small>支持 TXT、MD、CSV、JSON、HTML、XML、LOG、PDF、DOCX、XLSX · 单文件 300 KB · 每批最多 12 份</small>
        </button>
        <input ref={inputRef} type="file" multiple accept=".txt,.md,.csv,.json,.html,.htm,.xml,.log,.pdf,.docx,.xlsx,.xls" hidden onChange={(event) => void addFiles(event.target.files)} />
        <div className="batch-stats">
          <span>资料份数 <b>{documents.length}</b></span>
          <span>总字符数 <b>{totalChars.toLocaleString("zh-CN")}</b></span>
          <span>处理模式 <b>AI 综合分析</b></span>
        </div>
        {documents.length > 0 && (
          <div className="batch-file-list">
            {documents.map((doc) => (
              <div className="batch-file-row" key={doc.id}>
                <span className="batch-file-type">{doc.name.split(".").pop()?.toUpperCase() || "FILE"}</span>
                <span className="batch-file-name"><b>{doc.name}</b><small>{doc.characters.toLocaleString("zh-CN")} 字符</small></span>
                <button type="button" className="batch-remove" onClick={() => removeDocument(doc.id)} aria-label={`移除 ${doc.name}`}>移除</button>
              </div>
            ))}
          </div>
        )}
        <div className="batch-actions">
          <button className="btn" type="button" disabled={!documents.length || busy} onClick={() => void callAi("analyze")}>
            {busy ? "AI 正在整理…" : "开始批量整理与提取关键点"}
          </button>
          <button className="btn secondary" type="button" disabled={!documents.length || busy} onClick={() => { setDocuments([]); setMessages([]); setResult(""); setNotice("当前批次已清空。"); }}>
            清空本批
          </button>
        </div>
        <p className="muted batch-privacy">PDF、Word（DOCX）和 Excel（XLSX/XLS）在浏览器本地提取文本；扫描版 PDF 若没有文字层，暂时无法识别，需后续接入 OCR。资料在当前页面临时处理，不写入业务数据库、不公开发布；刷新页面后本批资料会清空。</p>
      </section>

      {error && <p className="notice" role="alert">{error}</p>}
      {notice && <p className="muted" role="status">{notice}</p>}

      <section className="card batch-result-card">
        <div className="batch-section-heading">
          <div><span className="section-kicker">KEY FINDINGS</span><h2>关键点与整理成果</h2></div>
          {result && <div className="batch-result-actions"><button type="button" className="btn secondary" onClick={saveCurrentReport}>保存到本地历史</button><button type="button" className="btn secondary" onClick={downloadResult}>导出 Markdown</button></div>}
        </div>
        {result ? <div className="batch-result-editor-wrap"><p className="muted batch-editor-hint">AI 初稿可直接在下方修改；导出时将保存你最后编辑的版本。</p><textarea className="batch-result-editor" aria-label="可编辑的 AI 整理成果" value={result} onChange={(event) => setResult(event.target.value)} rows={24} /></div> : <div className="batch-empty"><b>等待 AI 整理</b><p>AI 将提取关键事实、跨文件关联、重复信息、矛盾点、风险与待核实问题。</p></div>}
      </section>

      <section className="card batch-history-card">
        <div className="batch-section-heading"><div><span className="section-kicker">LOCAL HISTORY</span><h2>本地整理历史</h2></div><span className="tag">{history.length}/{MAX_HISTORY}</span></div>
        <p className="muted batch-privacy">历史记录仅保存在当前浏览器，不上传服务器；只保存报告正文和文件名，不保存原始文件。清除浏览器数据会删除这些记录。</p>
        {history.length === 0 ? <div className="batch-empty"><b>暂无已保存报告</b><p>整理完成后点击“保存到本地历史”，即可在以后恢复编辑。</p></div> : <div className="batch-history-list">{history.map((item) => <article className="batch-history-row" key={item.id}><div className="batch-history-info"><b>{item.fileNames.join("、")}</b><small>{new Date(item.createdAt).toLocaleString("zh-CN")}</small></div><button type="button" className="btn secondary" onClick={() => restoreReport(item)}>恢复</button><button type="button" className="batch-remove" onClick={() => deleteReport(item.id)}>删除</button></article>)}</div>}
      </section>

      <section className="card batch-chat-card">
        <div className="batch-section-heading"><div><span className="section-kicker">AI DISCUSSION</span><h2>与 AI 沟通解决</h2></div></div>
        <div className="batch-chat-log">
          {messages.length === 0 ? <div className="batch-empty"><b>围绕资料持续讨论</b><p>先完成批量整理，再追问某个关键点、要求比较资料或修改草稿。</p></div> : messages.slice(-10).map((message, index) => (
            <article className={message.role === "user" ? "batch-message user" : "batch-message assistant"} key={index}>
              <small>{message.role === "user" ? "你的问题" : "AI 助手"}</small><p>{message.content}</p>
            </article>
          ))}
        </div>
        <form className="batch-question-form" onSubmit={(event) => { event.preventDefault(); void callAi("chat", question.trim()); }}>
          <textarea value={question} onChange={(event) => setQuestion(event.target.value)} rows={3} maxLength={4000} placeholder="例如：这几份资料的核心矛盾是什么？请找出依据并提出解决方案。" />
          <button className="btn" type="submit" disabled={!documents.length || !question.trim() || busy}>{busy ? "正在思考…" : "发送给 AI"}</button>
        </form>
        <p className="muted batch-privacy">AI 结论会标注资料依据和待核实事项；涉及监管、法律责任、欺诈指控、隐私或重大市场影响的内容必须人工复核。</p>
      </section>
    </div>
  );
}
