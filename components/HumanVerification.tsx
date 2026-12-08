"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

function explainError(code: string) {
  if (code.startsWith("110200")) return "当前网站域名未加入 Cloudflare 小组件的主机名列表。";
  if (code === "200500") return "浏览器无法加载 Cloudflare 验证框架，请检查网络是否拦截 challenges.cloudflare.com。";
  if (code === "400021") return "小组件区域与当前加载的验证脚本不匹配，请核对 Cloudflare 小组件区域。";
  if (code === "110100" || code === "110110" || code === "400020") return "Cloudflare 公钥无效或对应的小组件不存在，请核对 Sitekey。";
  if (code === "400070") return "Cloudflare Turnstile 小组件已停用。";
  if (code.startsWith("300") || code.startsWith("600")) return "Cloudflare 风险验证未能完成，可能与浏览器环境或网络有关。";
  return "验证服务暂时无法完成检查，请重试或更换网络。";
}

export function HumanVerification({ onToken, resetSignal = 0 }: { onToken: (token: string) => void; resetSignal?: number }) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const previousResetSignal = useRef(resetSignal);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  const renderWidget = useCallback(() => {
    if (!loaded || !siteKey || !container.current || !window.turnstile || widgetId.current) return;
    setError("");
    try {
      widgetId.current = window.turnstile.render(container.current, {
        sitekey: siteKey,
        action: "auth",
        callback: (token: string) => { onToken(token); setError(""); },
        "expired-callback": () => { onToken(""); setError("验证已过期，请重新验证。"); },
        "timeout-callback": () => { onToken(""); setError("验证等待超时，请重新尝试。"); },
        "error-callback": (errorCode: string | number) => {
          const code = String(errorCode || "unknown");
          onToken("");
          setError(`验证错误（${code}）：${explainError(code)}`);
          // Return false so Turnstile can log the code and keep its automatic retry behavior.
          return false;
        },
        theme: "auto",
        language: "zh-CN",
        retry: "auto",
        "retry-interval": 8000,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : "unknown";
      setError(`验证组件初始化失败：${detail}`);
    }
  }, [loaded, siteKey, onToken, attempt]);

  useEffect(() => {
    renderWidget();
    return () => {
      if (widgetId.current && window.turnstile) {
        window.turnstile.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, [renderWidget]);

  useEffect(() => {
    if (previousResetSignal.current === resetSignal) return;
    previousResetSignal.current = resetSignal;
    onToken("");
    setError("");

    // A mode switch must recreate the challenge, not merely reset a widget
    // that may have been rendered while its container was hidden.
    if (widgetId.current && window.turnstile) {
      window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    }
    renderWidget();
  }, [resetSignal, onToken, renderWidget]);

  function retry() {
    onToken("");
    setError("");
    if (widgetId.current && window.turnstile) {
      window.turnstile.reset(widgetId.current);
    } else {
      setAttempt((value) => value + 1);
    }
  }

  if (!siteKey) return <p className="auth-message" role="alert" data-turnstile-build="20261207-live-asset-r1" data-turnstile-sitekey-present="false">真人验证尚未配置，注册和登录已安全暂停。请先配置 Cloudflare Turnstile 公钥和私钥。</p>;

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={() => setLoaded(true)}
        onError={() => setError("Cloudflare 验证脚本加载失败，请检查网络是否能够访问 challenges.cloudflare.com。")}
      />
      <div className="auth-human-check" data-turnstile-build="20261207-live-asset-r1" data-turnstile-sitekey-present="true">
        <span>真人验证 / Human verification</span>
        <div ref={container} />
        {error && (
          <div role="alert" aria-live="polite">
            <small>{error}</small>
            <button type="button" onClick={retry} style={{ marginInlineStart: 8, textDecoration: "underline" }}>
              重新验证
            </button>
          </div>
        )}
      </div>
    </>
  );
}
