"use client";

import { useState } from "react";

type Message = { role: "user" | "assistant"; content: string };

const welcome: Message = {
  role: "assistant",
  content: "你好！我是交易聚合 AI 助理。你可以问我交易基础、平台尽职调查、监管信息和金融新闻解读。请注意：我的回答不等于实时核验或投资建议。"
};

export function SiteAssistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([welcome]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    const question = input.trim();
    if (!question || busy) return;
    const next = [...messages, { role: "user" as const, content: question }];
    setMessages(next);
    setInput("");
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.slice(-12) })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "请求失败");
      setMessages([...next, { role: "assistant", content: data.answer }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "网络错误，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="site-assistant">
      {open && <section className="assistant-panel" aria-label="交易聚合 AI 助理">
        <header className="assistant-head">
          <div><strong>交易聚合 AI 助理</strong><small>AI Beta · 信息辅助，不构成投资建议</small></div>
          <button type="button" onClick={() => setOpen(false)} aria-label="关闭助理">×</button>
        </header>
        <div className="assistant-messages" aria-live="polite">
          {messages.map((m, i) => <div className={`assistant-message ${m.role}`} key={i}>{m.content}</div>)}
          {busy && <div className="assistant-message assistant">正在思考…</div>}
        </div>
        {error && <p className="assistant-error" role="alert">{error}</p>}
        <form className="assistant-compose" onSubmit={e => { e.preventDefault(); void send(); }}>
          <textarea value={input} onChange={e => setInput(e.target.value)} maxLength={2000} rows={2} placeholder="输入你想了解的问题…" disabled={busy} />
          <button className="btn" type="submit" disabled={busy || !input.trim()}>发送</button>
        </form>
      </section>}
      <button className="assistant-launcher" type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        {open ? "关闭 AI 助理" : "AI 助理"}
      </button>
    </aside>
  );
}
