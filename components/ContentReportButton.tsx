"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

const reasons = [
  "虚假或误导信息",
  "骚扰、辱骂或仇恨内容",
  "泄露个人隐私",
  "广告或垃圾内容",
  "涉嫌侵权",
  "其他",
];

export function ContentReportButton({
  targetType,
  targetId,
}: {
  targetType: "post" | "comment" | "platform" | "review";
  targetId: string;
}) {
  const db = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(reasons[0]);
  const [details, setDetails] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function openReport() {
    setNotice("");
    if (!userId) {
      const { data, error } = await db.auth.getUser();
      if (error) {
        setNotice("暂时无法确认账户状态，请稍后重试。");
        return;
      }
      setUserId(data.user?.id ?? null);
      setVerified(!!data.user?.email_confirmed_at);
      if (!data.user) {
        setNotice("请先登录并完成邮箱验证后再提交举报。");
        setOpen(true);
        return;
      }
      if (!data.user.email_confirmed_at) {
        setNotice("当前账户尚未完成邮箱验证，请先验证邮箱。");
        setOpen(true);
        return;
      }
    }
    setOpen(value => !value);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId || !verified) {
      setNotice("请先登录并完成邮箱验证。");
      return;
    }
    setBusy(true);
    setNotice("");
    const existing = await db.from("content_reports")
      .select("id")
      .eq("reporter_id", userId)
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .in("status", ["pending", "reviewing"])
      .limit(1);
    if (existing.error) {
      setBusy(false);
      setNotice("暂时无法检查重复举报，请稍后重试。");
      return;
    }
    if (existing.data?.length) {
      setBusy(false);
      setNotice("你已提交过该内容的待处理举报，无需重复提交。");
      return;
    }
    const { error } = await db.from("content_reports").insert({
      reporter_id: userId,
      target_type: targetType,
      target_id: targetId,
      reason,
      details: details.trim() || null,
      status: "pending",
    });
    setBusy(false);
    if (error) {
      setNotice("举报提交失败。请确认账户已验证，稍后再试。");
      return;
    }
    setDetails("");
    setOpen(false);
    setNotice("举报已提交，管理员将核查相关内容。");
  }

  return <div className="content-report">
    <button type="button" className="btn secondary content-report-trigger" onClick={openReport} aria-expanded={open}>
      举报内容
    </button>
    {open && <form className="content-report-form" onSubmit={submit}>
      {!userId && <p className="muted">请先<Link href="/login">登录</Link>并完成邮箱验证。</p>}
      {userId && !verified && <p className="muted">当前账户尚未完成邮箱验证。</p>}
      <label>举报原因
        <select value={reason} onChange={event => setReason(event.target.value)} disabled={busy}>
          {reasons.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label>补充说明（选填）
        <textarea value={details} onChange={event => setDetails(event.target.value)} rows={3} maxLength={2000} placeholder="请提供可核查的信息，不要填写无关个人敏感信息。" disabled={busy || !userId || !verified}/>
      </label>
      <div className="actions">
        <button className="btn" type="submit" disabled={busy || !userId || !verified}>{busy ? "提交中…" : "提交举报"}</button>
        <button className="btn secondary" type="button" onClick={() => setOpen(false)} disabled={busy}>取消</button>
      </div>
    </form>}
    {notice && <p className="muted content-report-notice" role="status">{notice}</p>}
  </div>;
}
