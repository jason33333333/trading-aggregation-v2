"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { HumanVerification } from "@/components/HumanVerification";
import { recordAuditEvent } from "@/lib/audit/client";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [humanToken,setHumanToken]=useState("");
  const [challengeVersion,setChallengeVersion]=useState(0);
  const receiveToken=useCallback((token:string)=>setHumanToken(token),[]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if(!humanToken)throw new Error("请先完成真人验证。");
      const captchaToken=humanToken;
      setHumanToken("");
      setChallengeVersion(v=>v+1);
      const supabase = createClient();
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email, password,
          options: { emailRedirectTo: window.location.origin + "/auth/callback", captchaToken }
        });
        if (error) throw error;
        setMessage("注册申请已提交。请检查邮箱并完成验证；邮箱验证完成后即可参与社区发帖。");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
        if (error) throw error;
        await recordAuditEvent({ eventType: "auth.login", module: "auth", action: "login", status: "success" }, data.session?.access_token ?? null);
        await recordAuditEvent({ eventType: "auth.login", module: "auth", action: "login", status: "success" });
        setMessage("登录成功，正在进入交易聚合…");
        router.push("/");
        router.refresh();
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "操作失败，请检查账户信息后重试。");
    } finally {
      setBusy(false);
    }
  }

  function changeMode(next:"login"|"signup"){
    setMode(next);setMessage("");setHumanToken("");setChallengeVersion(v=>v+1);
  }

  return (
    <main className="auth-page">
      <section className="auth-intro">
        <span className="section-kicker">YOUR RESEARCH DESK</span>
        <h1>让每一次判断，<br /><em>都有可靠依据。</em></h1>
        <p>登录交易聚合，参与交易者社区，持续关注平台资料、官方资讯与学习内容。</p>
        <div className="auth-points"><span>✓ 独立平台信息</span><span>✓ 来源可追溯</span><span>✓ 风险意识优先</span></div>
      </section>
      <section className="auth-card">
        <div className="auth-card-heading"><span className="brand-mark">交</span><div><b>{mode === "login" ? "欢迎回来" : "创建账户"}</b><small>TRADING AGGREGATION ACCOUNT</small></div></div>
        <div className="auth-tabs">
          <button type="button" className={mode === "login" ? "active" : ""} onClick={() => changeMode("login")}>登录</button>
          <button type="button" className={mode === "signup" ? "active" : ""} onClick={() => changeMode("signup")}>注册</button>
        </div>
        <form className="auth-form" onSubmit={submit}>
          <label>邮箱地址<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" /></label>
          <label>密码<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={8} value={password} onChange={e => setPassword(e.target.value)} placeholder="至少 8 位字符" /></label>
          <HumanVerification resetSignal={challengeVersion} onToken={receiveToken}/>
          <button className="auth-submit" disabled={busy||!humanToken}>{busy ? "正在处理…" : mode === "login" ? "验证并登录" : "验证并创建账户"} <span>→</span></button>
          {message && <p className="auth-message" role="status">{message}</p>}
        </form>
        <div className="auth-note"><b>账户安全提示</b><p>登录和注册均需通过 Cloudflare 真人验证。注册后仍需完成邮箱验证。请勿在论坛、评论或任何公开内容中发布密码、验证码及账户密钥。</p></div>
      </section>
    </main>
  );
}
