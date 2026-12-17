"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { recordAuditEvent } from "@/lib/audit/client";

type AccountState = {
  loading: boolean;
  email: string | null;
  role: string | null;
  active: boolean;
};

const roleLabels: Record<string, string> = {
  admin: "管理员",
  moderator: "版主",
  user: "普通会员",
};

const navItems = [
  { href: "/platforms", label: "平台目录" },
  { href: "/charts", label: "行情图表" },
  { href: "/news", label: "金融资讯" },
  { href: "/academy", label: "知识学院" },
  { href: "/forum", label: "交易者社区" },
];

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const [account, setAccount] = useState<AccountState>({
    loading: true, email: null, role: null, active: false,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    let alive = true;

    async function syncAccount() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!alive) return;
      if (!user) {
        setAccount({ loading: false, email: null, role: null, active: false });
        return;
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("role,account_status")
        .eq("id", user.id)
        .maybeSingle();
      if (!alive) return;
      setAccount({
        loading: false,
        email: user.email ?? null,
        role: profile?.role ?? "user",
        active: profile?.account_status === "active",
      });
    }

    void syncAccount();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      Promise.resolve().then(() => { void syncAccount(); });
    });
    return () => {
      alive = false;
      subscription.unsubscribe();
    };
  }, [pathname]);

  async function signOut() {
    setSigningOut(true);
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.auth.signOut();
    if (!error) {
      await recordAuditEvent({ eventType: "auth.logout", module: "auth", action: "logout", status: "success" }, session?.access_token ?? null);
    }
    setSigningOut(false);
    if (!error) {
      setAccount({ loading: false, email: null, role: null, active: false });
      setMenuOpen(false);
      router.push("/");
      router.refresh();
    }
  }

  const isStaff = account.active && (account.role === "admin" || account.role === "moderator");
  const isAdmin = account.active && account.role === "admin";
  const initials = account.email?.slice(0, 1).toUpperCase() ?? "U";

  return (
    <header className="site-header">
      <div className="header-inner">
        <Link className="brand-lockup" href="/" aria-label="交易聚合首页">
          <span className="brand-mark">交</span>
          <span className="brand-copy"><strong>交易聚合</strong><small>TRADING AGGREGATION</small></span>
        </Link>

        <button className="mobile-menu-toggle" type="button" aria-expanded={menuOpen}
          aria-label={menuOpen ? "收起导航" : "展开导航"} onClick={() => setMenuOpen(v => !v)}>
          <span></span><span></span><span></span>
        </button>

        <nav className={`primary-nav ${menuOpen ? "is-open" : ""}`} aria-label="主导航">
          {navItems.map(item => (
            <Link key={item.href} href={item.href}
              className={pathname === item.href || pathname.startsWith(item.href + "/") ? "active" : ""}
              onClick={() => setMenuOpen(false)}>{item.label}</Link>
          ))}
          {isStaff && <Link className={pathname.startsWith("/admin") ? "active staff-nav-link" : "staff-nav-link"}
            href="/admin" onClick={() => setMenuOpen(false)}>管理控制台</Link>}
        </nav>

        <div className="account-area">
          {account.loading ? (
            <span className="account-loading">正在确认账户…</span>
          ) : account.email ? (
            <div className="account-menu">
              <span className="account-avatar">{initials}</span>
              <span className="account-details">
                <strong>{roleLabels[account.role ?? "user"] ?? "网站用户"}</strong>
                <small>{account.email}</small>
              </span>
              {isAdmin && <Link className="account-console" href="/admin">管理后台</Link>}
              {isStaff && !isAdmin && <Link className="account-console" href="/admin">审核工作台</Link>}
              <button className="account-signout" type="button" onClick={() => void signOut()} disabled={signingOut}>
                {signingOut ? "退出中…" : "退出"}
              </button>
            </div>
          ) : (
            <Link className="account-login" href="/login">登录 / 注册 <span>→</span></Link>
          )}
        </div>
      </div>
      <div className="header-subline"><span>独立信息平台</span><i></i><span>证据优先</span><i></i><span>不接受平台付费排名</span></div>
    </header>
  );
}
