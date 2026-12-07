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

export function HumanVerification({onToken}:{onToken:(token:string)=>void}) {
  const container=useRef<HTMLDivElement>(null);
  const widgetId=useRef<string|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState("");
  const siteKey=process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  const renderWidget=useCallback(()=>{
    if(!loaded||!siteKey||!container.current||!window.turnstile||widgetId.current)return;
    setError("");
    widgetId.current=window.turnstile.render(container.current,{
      sitekey:siteKey,
      action:"auth",
      callback:(token:string)=>{onToken(token);setError("");},
      "expired-callback":()=>{onToken("");setError("验证已过期，请重新验证。");},
      "error-callback":()=>{onToken("");setError("真人验证暂时失败，请重试。");return true;},
      theme:"auto",
      language:"zh-cn",
    });
  },[loaded,siteKey,onToken]);

  useEffect(()=>{renderWidget();return()=>{if(widgetId.current&&window.turnstile){window.turnstile.remove(widgetId.current);widgetId.current=null;}};},[renderWidget]);

  if(!siteKey)return <p className="auth-message" role="alert">真人验证尚未配置，注册和登录已安全暂停。请先配置 Cloudflare Turnstile 公钥和私钥。</p>;
  return <>
    <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onLoad={()=>setLoaded(true)} onError={()=>setError("验证组件加载失败，请检查网络后重试。")}/>
    <div className="auth-human-check">
      <span>真人验证 / Human verification</span>
      <div ref={container} />
      {error&&<small role="alert">{error}</small>}
    </div>
  </>;
}
