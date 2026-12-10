"use client";

import { useEffect, useMemo, useState } from "react";

type Instrument = { symbol: string; label: string; market: string };

const QUICK_INSTRUMENTS: Instrument[] = [
  { symbol: "YAHOO:XAUUSD=X", label: "黄金现货 XAU/USD", market: "贵金属 · 现货" },
  { symbol: "YAHOO:GC=F", label: "黄金期货 GC=F", market: "贵金属 · 期货" },
  { symbol: "YAHOO:EURUSD=X", label: "欧元/美元", market: "外汇" },
  { symbol: "BINANCE:BTCUSDT", label: "比特币 BTC/USDT", market: "加密货币" },
  { symbol: "BINANCE:ETHUSDT", label: "以太坊 ETH/USDT", market: "加密货币" },
  { symbol: "YAHOO:AAPL", label: "苹果 AAPL", market: "美股" },
  { symbol: "YAHOO:NVDA", label: "英伟达 NVDA", market: "美股" },
  { symbol: "YAHOO:TSLA", label: "特斯拉 TSLA", market: "美股" },
  { symbol: "YAHOO:^GSPC", label: "标普500指数", market: "指数" },
];

const DEFAULT_WATCHLIST = [
  "YAHOO:GC=F",
  "YAHOO:EURUSD=X",
  "BINANCE:BTCUSDT",
  "BINANCE:ETHUSDT",
  "YAHOO:AAPL",
  "YAHOO:NVDA",
];

const TIMEFRAMES = [
  { value: "1", label: "1分钟" },
  { value: "5", label: "5分钟" },
  { value: "15", label: "15分钟" },
  { value: "60", label: "1小时" },
  { value: "240", label: "4小时" },
];

const STORAGE_KEY = "ta-wickline-watchlist-v1";

function displayName(symbol: string) {
  return QUICK_INSTRUMENTS.find((item) => item.symbol === symbol)?.label ?? symbol;
}

function validSymbol(value: string) {
  return /^(BINANCE|BINANCEF|COINBASE|BYBIT|OKX|YAHOO):[A-Za-z0-9.^=_-]{1,32}$/.test(value);
}

export function ChartWorkspace() {
  const [symbol, setSymbol] = useState("YAHOO:GC=F");
  const [timeframe, setTimeframe] = useState("15");
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [customSymbol, setCustomSymbol] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const safe = parsed.filter((item): item is string => typeof item === "string" && validSymbol(item));
          if (safe.length) setWatchlist(Array.from(new Set(safe)).slice(0, 30));
        }
      }
    } catch {
      // Ignore unavailable or malformed local browser storage.
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(watchlist));
    } catch {
      // The chart remains usable when browser storage is disabled.
    }
  }, [watchlist]);

  const chartSrc = useMemo(
    () => `/wickline/index.html#s=${encodeURIComponent(symbol)}&tf=${timeframe}`,
    [symbol, timeframe],
  );

  function addSymbol(value: string) {
    const normalized = value.trim().toUpperCase();
    if (!validSymbol(normalized)) {
      setMessage("格式不正确。请使用数据源前缀，例如 YAHOO:XAUUSD=X、YAHOO:EURUSD=X 或 BINANCE:BTCUSDT。");
      return;
    }
    setWatchlist((current) => current.includes(normalized) ? current : [...current, normalized].slice(-30));
    setSymbol(normalized);
    setMessage("已加入本机自选列表。");
    setCustomSymbol("");
  }

  function removeSymbol(value: string) {
    setWatchlist((current) => current.filter((item) => item !== value));
  }

  const buttonStyle = (active: boolean): React.CSSProperties => ({
    border: active ? "1px solid var(--accent, #d6a84f)" : "1px solid var(--border, #354052)",
    background: active ? "rgba(214,168,79,.14)" : "var(--surface, #171d27)",
    color: "inherit",
    borderRadius: 8,
    padding: "8px 11px",
    cursor: "pointer",
    fontSize: 13,
    whiteSpace: "nowrap",
  });

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="card" style={{ padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <strong>常用品种快捷入口</strong>
            <p className="muted" style={{ margin: "5px 0 0", fontSize: 13 }}>点击品种即可切换下方图表</p>
          </div>
          <span className="muted" style={{ fontSize: 12 }}>当前：{displayName(symbol)} · {symbol}</span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          {QUICK_INSTRUMENTS.map((item) => (
            <button key={item.symbol} type="button" style={buttonStyle(symbol === item.symbol)}
              onClick={() => { setSymbol(item.symbol); setMessage(""); }}>
              <span style={{ display: "block", fontWeight: 600 }}>{item.label}</span>
              <span style={{ display: "block", opacity: .65, fontSize: 11, marginTop: 2 }}>{item.market}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card" style={{ padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <strong>我的自选</strong>
          <span className="muted" style={{ fontSize: 12 }}>保存在当前浏览器，不会上传账户或服务器</span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          {watchlist.map((item) => (
            <span key={item} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "1px solid var(--border, #354052)", borderRadius: 8, padding: "5px 8px" }}>
              <button type="button" onClick={() => { setSymbol(item); setMessage(""); }}
                style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", fontSize: 12 }}>
                {displayName(item)}
              </button>
              <button type="button" aria-label={`移除 ${item}`} onClick={() => removeSymbol(item)}
                style={{ border: 0, background: "transparent", color: "inherit", opacity: .6, cursor: "pointer" }}>×</button>
            </span>
          ))}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); addSymbol(customSymbol); }}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          <input value={customSymbol} onChange={(event) => setCustomSymbol(event.target.value)}
            aria-label="输入品种代码" placeholder="添加代码，如 YAHOO:XAUUSD=X 或 BINANCE:SOLUSDT"
            style={{ flex: "1 1 260px", minWidth: 0, border: "1px solid var(--border, #354052)", borderRadius: 8, padding: "9px 11px", background: "var(--surface, #171d27)", color: "inherit" }} />
          <button className="btn secondary" type="submit">添加到自选</button>
        </form>
        {message && <p role="status" className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>{message}</p>}
      </section>

      <section className="card" style={{ padding: 0, overflow: "hidden" }} aria-label="Wickline 行情图表">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "12px 14px", borderBottom: "1px solid var(--border, #354052)" }}>
          <div><strong>图表周期</strong><span className="muted" style={{ marginLeft: 10, fontSize: 12 }}>{symbol}</span></div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {TIMEFRAMES.map((item) => (
              <button key={item.value} type="button" style={buttonStyle(timeframe === item.value)}
                onClick={() => setTimeframe(item.value)}>{item.label}</button>
            ))}
          </div>
        </div>
        <iframe key={chartSrc} title="Wickline 多市场行情图表" src={chartSrc}
          loading="eager" allow="clipboard-write; fullscreen" allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          style={{ display: "block", width: "100%", height: "min(82vh, 980px)", minHeight: 680, border: 0, background: "#101318" }} />
      </section>
    </div>
  );
}
