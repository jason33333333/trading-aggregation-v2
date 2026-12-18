import { NextRequest, NextResponse } from "next/server";
import {
  COINEX_FUTURES_PERIOD,
  MEXC_FUTURES_INTERVAL,
  normalizeCoinExFuturesKlines,
  normalizeMexcFuturesKlines,
} from "@/lib/market-data/futures-fallbacks.mjs";

export const dynamic = "force-dynamic";

type Exchange = "bybit" | "okx" | "binance" | "binancef" | "coinbase";

const UPSTREAMS: Record<Exchange, string> = {
  bybit: "https://api.bybit.com",
  okx: "https://www.okx.com",
  binance: "https://data-api.binance.vision",
  binancef: "https://fapi.binance.com",
  coinbase: "https://api.exchange.coinbase.com",
};

const ALLOWED_PATHS: Record<Exchange, RegExp[]> = {
  bybit: [/^v5\/market\/(?:kline|instruments-info|tickers|orderbook)$/],
  okx: [/^api\/v5\/market\/(?:candles|history-candles|tickers|ticker|books)$/, /^api\/v5\/public\/instruments$/],
  binance: [/^api\/v3\/(?:klines|exchangeInfo|ticker\/24hr|ticker\/price)$/],
  binancef: [/^fapi\/v1\/(?:klines|exchangeInfo|ticker\/24hr|ticker\/price)$/],
  coinbase: [/^products(?:\/[A-Z0-9-]+)?(?:\/(?:candles|stats))?$/],
};

const ALLOWED_QUERY_KEYS = new Set([
  "category", "symbol", "interval", "limit", "start", "end", "startTime", "endTime",
  "from", "to", "after", "before", "bar", "instId", "instType", "uly", "type", "period", "granularity",
  "productType", "contractType", "pair", "timezone", "symbols",
]);

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function diagnosticPayload(value: unknown): string {
  let body = "";
  try { body = JSON.stringify(value ?? null); }
  catch { body = String(value); }
  return body.replace(/\s+/g, " ").slice(0, 220);
}

function okxInstId(symbol: string, futures: boolean): string | null {
  const quote = ["USDT", "USDC"].find((q) => symbol.endsWith(q) && symbol.length > q.length);
  if (!quote) return null;
  const base = symbol.slice(0, -quote.length);
  return base + "-" + quote + (futures ? "-SWAP" : "");
}

/**
 * Binance's public ticker endpoints are frequently geo-blocked at Cloudflare egress.
 * Return Binance-compatible ticker objects sourced from OKX, while explicitly marking
 * the fallback in a response header. Candle charts use the separately labelled OKX feed.
 */
async function okxTickerFallback(
  exchange: Exchange,
  path: string,
  search: URLSearchParams,
): Promise<NextResponse | null> {
  const futures = exchange === "binancef";
  if (exchange !== "binance" && !futures) return null;
  const is24h = path.endsWith("/ticker/24hr");
  const isPrice = path.endsWith("/ticker/price");
  if (!is24h && !isPrice) return null;

  let requested: string[] | null = null;
  const single = search.get("symbol");
  const batch = search.get("symbols");
  if (batch) {
    try {
      const parsed = JSON.parse(batch);
      if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === "string")) return null;
      requested = parsed.map((v: string) => v.toUpperCase());
    } catch {
      return null;
    }
  } else if (single) {
    requested = [single.toUpperCase()];
  }
  if (!requested?.length) return null;

  // Bybit's public ticker endpoint is an independent exchange route. Try its
  // primary and documented alternate hostname before OKX, which may be blocked
  // by the Cloudflare Worker egress region (HTTP 530).
  const providers = [
    { name: "Bybit", hosts: ["https://api.bybit.com", "https://api.bytick.com"] },
    // Bitget is an independent spot/USDT-futures market-data source. In
    // particular, it provides a real perpetual ticker for BinanceF fallback;
    // never substitute a spot quote for a futures contract.
    { name: "Bitget", hosts: ["https://api.bitget.com"] },
    // Independent genuine USDT-settled perpetual venues.
    { name: "Gate.io", hosts: ["https://api.gateio.ws", "https://fx-api.gateio.ws"] },
    { name: "KuCoin Futures", hosts: ["https://api-futures.kucoin.com"] },
    // Kraken is a spot-only fallback and is deliberately skipped for futures.
    { name: "Kraken", hosts: ["https://api.kraken.com"] },
    { name: "OKX", hosts: ["https://www.okx.com", "https://aws.okx.com"] },
  ];
  let lastDiagnostic = "no response";
  const fallbackDiagnostics: string[] = [];

  for (const provider of providers) {
    for (const host of provider.hosts) {
      try {
        const rows: any[] = [];
        for (const symbol of requested) {
          const quote = ["USDT", "USDC"].find((q) => symbol.endsWith(q) && symbol.length > q.length);
          if (!quote) continue;
          const base = symbol.slice(0, -quote.length);
          let item: any = null;

          if (provider.name === "Kraken") {
            // Kraken spot has no USDⓈ-M perpetual equivalent; never relabel
            // spot prices as futures. BTC is represented as XBT by Kraken.
            if (futures) continue;
            const krakenBase = base === "BTC" ? "XBT" : base;
            const url = new URL("/0/public/Ticker", host);
            url.searchParams.set("pair", krakenBase + quote);
            const response = await fetch(url, {
              headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
              signal: AbortSignal.timeout(9000),
              cache: "no-store",
            });
            const payload = await response.json().catch(() => null) as any;
            const item = payload?.error?.length === 0 && payload?.result
              ? Object.values(payload.result)[0] as any
              : null;
            if (!response.ok || !item) {
              lastDiagnostic = provider.name + ":" + new URL(host).hostname + ":" + krakenBase + quote + " HTTP_" + response.status + " " + String(payload?.error?.[0] ?? "no-data");
              throw new Error(lastDiagnostic);
            }
            const last = Number(item.c?.[0]);
            const open = Number(item.o);
            if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open) || open <= 0) continue;
            if (isPrice) {
              rows.push({ symbol, price: String(last) });
            } else {
              const now = Date.now();
              rows.push({
                symbol,
                priceChange: String(last - open),
                priceChangePercent: String(((last - open) / open) * 100),
                weightedAvgPrice: String(Number(item.p?.[1]) || last),
                prevClosePrice: String(open),
                lastPrice: String(last),
                lastQty: String(Number(item.c?.[1]) || 0),
                bidPrice: String(Number(item.b?.[0]) || last),
                bidQty: String(Number(item.b?.[1]) || 0),
                askPrice: String(Number(item.a?.[0]) || last),
                askQty: String(Number(item.a?.[1]) || 0),
                openPrice: String(open),
                highPrice: String(Number(item.h?.[1]) || last),
                lowPrice: String(Number(item.l?.[1]) || last),
                volume: String(Number(item.v?.[1]) || 0),
                quoteVolume: String((Number(item.v?.[1]) || 0) * last),
                openTime: now - 86400000,
                closeTime: now,
                firstId: 0,
                lastId: 0,
                count: Number(item.t?.[1]) || 1,
              });
            }
          } else if (provider.name === "Bitget") {
            // Unified V3 market tickers. Use the same explicit market category
            // as the instrument: USDT-FUTURES for BinanceF, SPOT for Binance.
            const url = new URL("/api/v3/market/tickers", host);
            url.searchParams.set("category", futures ? "USDT-FUTURES" : "SPOT");
            url.searchParams.set("symbol", symbol);
            const response = await fetch(url, {
              headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
              signal: AbortSignal.timeout(9000),
              cache: "no-store",
            });
            const payload = await response.json().catch(() => null) as any;
            if (!response.ok || payload?.code !== "00000" || !Array.isArray(payload?.data) || !payload.data.length) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + symbol + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json") + " body=" + diagnosticPayload(payload);
              throw new Error(lastDiagnostic);
            }
            item = payload.data.find((d: any) => String(d?.symbol).toUpperCase() === symbol) || payload.data[0];
            const last = Number(item.lastPrice ?? item.lastPr);
            const open = Number(item.openPrice24h ?? item.open24h ?? item.openUtc ?? item.lastPrice ?? item.lastPr);
            if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open) || open <= 0) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + symbol + ":invalid ticker numeric fields body=" + diagnosticPayload(payload);
              throw new Error(lastDiagnostic);
            }
            if (isPrice) {
              rows.push({ symbol, price: String(last) });
            } else {
              const now = Date.now();
              rows.push({
                symbol,
                priceChange: String(last - open),
                priceChangePercent: String(Number(item.price24hPcnt ?? 0) * 100 || ((last - open) / open) * 100),
                weightedAvgPrice: String(last),
                prevClosePrice: String(open),
                lastPrice: String(last),
                lastQty: "0",
                bidPrice: String(Number(item.bid1Price ?? item.bidPr) || last),
                bidQty: "0",
                askPrice: String(Number(item.ask1Price ?? item.askPr) || last),
                askQty: "0",
                openPrice: String(open),
                highPrice: String(Number(item.highPrice24h ?? item.high24h) || last),
                lowPrice: String(Number(item.lowPrice24h ?? item.low24h) || last),
                volume: String(Number(item.volume24h ?? item.baseVolume) || 0),
                quoteVolume: String(Number(item.turnover24h ?? item.quoteVolume) || 0),
                openTime: now - 86400000,
                closeTime: now,
                firstId: 0,
                lastId: 0,
                count: 1,
              });
            }
          } else if (provider.name === "Gate.io") {
            if (!futures || quote !== "USDT") continue;
            const url = new URL("/api/v4/futures/usdt/tickers", host);
            url.searchParams.set("contract", base + "_USDT");
            const response = await fetch(url, {
              headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
              signal: AbortSignal.timeout(9000), cache: "no-store",
            });
            const payload = await response.json().catch(() => null) as any;
            item = Array.isArray(payload) ? payload.find((d: any) => String(d?.contract).toUpperCase() === base + "_USDT") : null;
            if (!response.ok || !item) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + base + "_USDT HTTP_" + response.status + ":no ticker";
              throw new Error(lastDiagnostic);
            }
            const last = Number(item.last);
            const pct = Number(item.change_percentage);
            const change = Number(item.change_price);
            const open = Number.isFinite(change) ? last - change : Number.isFinite(pct) && pct > -100 ? last / (1 + pct / 100) : last;
            if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open) || open <= 0) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + base + "_USDT:invalid ticker numeric fields";
              throw new Error(lastDiagnostic);
            }
            if (isPrice) rows.push({ symbol, price: String(last) });
            else {
              const now = Date.now();
              rows.push({
                symbol, priceChange: String(last - open),
                priceChangePercent: String(Number.isFinite(pct) ? pct : ((last - open) / open) * 100),
                weightedAvgPrice: String(last), prevClosePrice: String(open), lastPrice: String(last),
                lastQty: "0", bidPrice: String(Number(item.highest_bid) || last), bidQty: "0",
                askPrice: String(Number(item.lowest_ask) || last), askQty: "0",
                openPrice: String(open), highPrice: String(Number(item.high_24h) || last),
                lowPrice: String(Number(item.low_24h) || last),
                volume: String(Number(item.volume_24h_base) || 0), quoteVolume: String(Number(item.volume_24h_quote) || 0),
                openTime: now - 86400000, closeTime: now, firstId: 0, lastId: 0, count: 1,
              });
            }
          } else if (provider.name === "KuCoin Futures") {
            if (!futures || quote !== "USDT") continue;
            const kucoinSymbol = (base === "BTC" ? "XBT" : base) + "USDTM";
            const url = new URL("/api/v1/ticker", host);
            url.searchParams.set("symbol", kucoinSymbol);
            const response = await fetch(url, {
              headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
              signal: AbortSignal.timeout(9000), cache: "no-store",
            });
            const payload = await response.json().catch(() => null) as any;
            item = payload?.code === "200000" ? payload.data : null;
            if (!response.ok || !item) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + kucoinSymbol + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json");
              throw new Error(lastDiagnostic);
            }
            const last = Number(item.price);
            if (!Number.isFinite(last) || last <= 0) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + kucoinSymbol + ":invalid ticker price";
              throw new Error(lastDiagnostic);
            }
            if (isPrice) rows.push({ symbol, price: String(last) });
            else {
              const now = Date.now();
              rows.push({
                symbol, priceChange: "0", priceChangePercent: "0", weightedAvgPrice: String(last),
                prevClosePrice: String(last), lastPrice: String(last), lastQty: String(Number(item.size) || 0),
                bidPrice: String(Number(item.bestBidPrice) || last), bidQty: String(Number(item.bestBidSize) || 0),
                askPrice: String(Number(item.bestAskPrice) || last), askQty: String(Number(item.bestAskSize) || 0),
                openPrice: String(last), highPrice: String(last), lowPrice: String(last),
                volume: "0", quoteVolume: "0", openTime: now - 86400000, closeTime: now,
                firstId: 0, lastId: 0, count: 1,
              });
            }
          } else if (provider.name === "Bybit") {
            const url = new URL("/v5/market/tickers", host);
            url.searchParams.set("category", futures ? "linear" : "spot");
            url.searchParams.set("symbol", symbol);
            const response = await fetch(url, {
              headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
              signal: AbortSignal.timeout(9000),
              cache: "no-store",
            });
            const payload = await response.json().catch(() => null) as any;
            if (!response.ok || payload?.retCode !== 0 || !Array.isArray(payload?.result?.list) || !payload.result.list.length) {
              lastDiagnostic = provider.name + ":" + new URL(host).hostname + ":" + symbol + " HTTP_" + response.status + " retCode_" + String(payload?.retCode ?? "no-json");
              throw new Error(lastDiagnostic);
            }
            item = payload.result.list[0];
            const last = Number(item.lastPrice);
            const open = Number(item.prevPrice24h || item.lastPrice);
            if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open) || open <= 0) continue;
            if (isPrice) {
              rows.push({ symbol, price: String(last) });
            } else {
              const now = Date.now();
              rows.push({
                symbol,
                priceChange: String(last - open),
                priceChangePercent: String(Number(item.price24hPcnt || 0) * 100),
                weightedAvgPrice: String(last),
                prevClosePrice: String(open),
                lastPrice: String(last),
                lastQty: "0",
                bidPrice: String(Number(item.bid1Price) || last),
                bidQty: "0",
                askPrice: String(Number(item.ask1Price) || last),
                askQty: "0",
                openPrice: String(open),
                highPrice: String(Number(item.highPrice24h) || last),
                lowPrice: String(Number(item.lowPrice24h) || last),
                volume: String(Number(item.volume24h) || 0),
                quoteVolume: String(Number(item.turnover24h) || 0),
                openTime: now - 86400000,
                closeTime: now,
                firstId: 0,
                lastId: 0,
                count: 1,
              });
            }
          } else {
            const instId = base + "-" + quote + (futures ? "-SWAP" : "");
            const url = host + "/api/v5/market/ticker?instId=" + encodeURIComponent(instId);
            const response = await fetch(url, {
              headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
              signal: AbortSignal.timeout(9000),
              cache: "no-store",
            });
            const payload = await response.json().catch(() => null) as any;
            if (!response.ok || payload?.code !== "0" || !Array.isArray(payload.data) || !payload.data.length) {
              lastDiagnostic = provider.name + ":" + new URL(host).hostname + ":" + instId + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json");
              throw new Error(lastDiagnostic);
            }
            item = payload.data[0];
            const last = Number(item.last);
            const open = Number(item.open24h || item.sodUtc0 || item.last);
            if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open) || open <= 0) continue;
            if (isPrice) {
              rows.push({ symbol, price: String(last) });
            } else {
              const now = Date.now();
              rows.push({
                symbol,
                priceChange: String(last - open),
                priceChangePercent: String(((last - open) / open) * 100),
                weightedAvgPrice: String(last),
                prevClosePrice: String(open),
                lastPrice: String(last),
                lastQty: "0",
                bidPrice: String(Number(item.bidPx) || last),
                bidQty: "0",
                askPrice: String(Number(item.askPx) || last),
                askQty: "0",
                openPrice: String(open),
                highPrice: String(Number(item.high24h) || last),
                lowPrice: String(Number(item.low24h) || last),
                volume: String(Number(item.volCcy24h || item.vol24h) || 0),
                quoteVolume: String(Number(item.volCcyQuote24h || item.volCcy24h) || 0),
                openTime: now - 86400000,
                closeTime: now,
                firstId: 0,
                lastId: 0,
                count: 1,
              });
            }
          }
        }
        if (!rows.length) {
          lastDiagnostic = provider.name + ":" + new URL(host).hostname + ":no matching instruments";
          fallbackDiagnostics.push(lastDiagnostic);
          continue;
        }
        const result = requested.length === 1 && single ? rows[0] : rows;
        return NextResponse.json(result, {
          headers: {
            "Cache-Control": "public, max-age=3, s-maxage=3",
            "X-Content-Type-Options": "nosniff",
            "X-Market-Data-Fallback": provider.name,
            ...(futures && provider.name === "Bitget" ? { "X-Market-Data-Source-Kind": "USDT-FUTURES-ticker" } : {}),
          },
        });
      } catch (error) {
        lastDiagnostic = error instanceof Error ? error.message.slice(0, 220) : "fetch-error";
        fallbackDiagnostics.push(lastDiagnostic);
      }
    }
  }
  console.warn("[chart-proxy] alternate ticker providers unavailable", { exchange, path, lastDiagnostic, diagnostics: fallbackDiagnostics });
  return jsonError("Alternate ticker providers unavailable [" + (fallbackDiagnostics.join(" | ") || lastDiagnostic) + "]", 502);
}


/**
 * Binance USDⓈ-M futures klines are region-blocked at some Worker egress
 * locations. Fall back only to Bitget USDT-FUTURES candles, never spot.
 */
function candleSymbol(search: URLSearchParams): string {
  const direct = (search.get("symbol") || "").toUpperCase();
  if (direct) return direct;
  return (search.get("instId") || "").toUpperCase().replace(/-SWAP$/, "").replace(/-/g, "");
}
function candleInterval(search: URLSearchParams): string {
  const raw = (search.get("interval") || search.get("bar") || "15m").toUpperCase();
  const bybitMinutes: Record<string, string> = {
    "1": "1m", "3": "3m", "5": "5m", "15": "15m", "30": "30m",
    "60": "1h", "120": "2h", "240": "4h", "360": "6h", "720": "12h",
    "D": "1d", "W": "1w",
  };
  return bybitMinutes[raw] || raw.toLowerCase();
}
function validOhlc(open: number, high: number, low: number, close: number): boolean {
  return [open, high, low, close].every(Number.isFinite) &&
    open > 0 && close > 0 && high >= Math.max(open, close) && low <= Math.min(open, close) && high >= low;
}
function formattedCandleResponse(rows: number[][], barMs: number, format: "binance" | "bybit" | "okx", search: URLSearchParams): NextResponse {
  rows.sort((a, b) => a[0] - b[0]);
  const descending = [...rows].reverse();
  if (format === "bybit") {
    const list = descending.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[6]].map(String));
    return NextResponse.json({
      retCode: 0, retMsg: "OK",
      result: { category: search.get("category") || "spot", symbol: candleSymbol(search), list },
      retExtInfo: {}, time: Date.now(),
    }, { headers: { "Cache-Control": "public, max-age=3, s-maxage=3", "X-Content-Type-Options": "nosniff" } });
  }
  if (format === "okx") {
    const data = descending.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[5], r[6], "1"].map(String));
    return NextResponse.json({ code: "0", msg: "", data }, {
      headers: { "Cache-Control": "public, max-age=3, s-maxage=3", "X-Content-Type-Options": "nosniff" },
    });
  }
  return NextResponse.json(rows.map((r) => [
    r[0], r[1], r[2], r[3], r[4], r[5], r[0] + barMs - 1, r[6], 0, 0, 0, 0,
  ]), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3, s-maxage=3", "X-Content-Type-Options": "nosniff" },
  });
}
const BITGET_INTERVAL: Record<string, string> = {
  "1m": "1m", "3m": "3m", "5m": "5m", "15m": "15m", "30m": "30m",
  "1h": "1H", "2h": "2H", "4h": "4H", "6h": "6H", "12h": "12H", "1d": "1D", "3d": "3D", "1w": "1W",
};
const GATE_INTERVAL: Record<string, string> = {
  "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1h", "4h": "4h", "8h": "8h", "1d": "1d", "1w": "7d",
};
const KUCOIN_GRANULARITY: Record<string, number> = {
  "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600,
  "2h": 7200, "4h": 14400, "8h": 28800, "12h": 43200, "1d": 86400, "1w": 604800,
};
const INTERVAL_MS: Record<string, number> = {
  "1m": 60000, "3m": 180000, "5m": 300000, "15m": 900000, "30m": 1800000,
  "1h": 3600000, "2h": 7200000, "4h": 14400000, "6h": 21600000, "8h": 28800000,
  "12h": 43200000, "1d": 86400000, "3d": 259200000, "1w": 604800000,
};
type FuturesCandleCacheEntry = { rows: number[][]; provider: string; expiresAt: number };
// Worker-isolate cache: adjacent chart requests can reuse a verified perpetual
// candle response even when their requested limits differ (e.g. 1000 then 3).
// This is opportunistic only; correctness never depends on isolate reuse.
const futuresCandleCache = new Map<string, FuturesCandleCacheEntry>();
const FUTURES_CANDLE_CACHE_TTL_MS = 20_000;
function rememberFuturesCandles(key: string, rows: number[][], provider: string) {
  const sorted = rows.map((row) => [...row]).sort((a, b) => a[0] - b[0]);
  futuresCandleCache.delete(key);
  futuresCandleCache.set(key, { rows: sorted, provider, expiresAt: Date.now() + FUTURES_CANDLE_CACHE_TTL_MS });
  while (futuresCandleCache.size > 64) {
    const oldest = futuresCandleCache.keys().next().value;
    if (oldest === undefined) break;
    futuresCandleCache.delete(oldest);
  }
}
async function usdtFuturesCandlesFallback(search: URLSearchParams, format: "binance" | "bybit" | "okx"): Promise<NextResponse | null> {
  const symbol = candleSymbol(search);
  const interval = candleInterval(search);
  const barMs = INTERVAL_MS[interval];
  if (!symbol.endsWith("USDT") || symbol.length <= 4 || !barMs) return null;
  const requestedLimit = Number(search.get("limit") || "200");
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 1000) : 200;
  const cacheKey = symbol + ":" + interval;
  const cached = futuresCandleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.rows.length >= limit) {
    const result = formattedCandleResponse(cached.rows.slice(-limit), barMs, format, search);
    result.headers.set("X-Market-Data-Fallback", cached.provider);
    result.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
    result.headers.set("X-Market-Data-Cache", "HIT");
    return result;
  }
  if (cached && cached.expiresAt <= Date.now()) futuresCandleCache.delete(cacheKey);
  const diagnostics: string[] = [];

  const bitgetInterval = BITGET_INTERVAL[interval];
  if (bitgetInterval) {
    const url = new URL("https://api.bitget.com/api/v3/market/candles");
    url.searchParams.set("category", "USDT-FUTURES");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", bitgetInterval);
    url.searchParams.set("limit", String(limit));
    try {
      const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" }, signal: AbortSignal.timeout(5000), cache: "no-store" });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.code !== "00000" || !Array.isArray(payload?.data) || !payload.data.length) {
        diagnostics.push("Bitget:" + url.hostname + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json"));
      } else {
        const rows: number[][] = [];
        for (const c of payload.data as any[]) {
          const ts = Number(c?.[0]), o = Number(c?.[1]), h = Number(c?.[2]), l = Number(c?.[3]), cl = Number(c?.[4]), vol = Number(c?.[5]);
          if (!Number.isFinite(ts) || ts <= 0 || !validOhlc(o, h, l, cl) || !Number.isFinite(vol) || vol < 0) continue;
          rows.push([ts, o, h, l, cl, vol, Number(c?.[6]) || 0]);
        }
        if (rows.length) {
          rememberFuturesCandles(cacheKey, rows, "Bitget");
          const result = formattedCandleResponse(rows.slice(-limit), barMs, format, search);
          result.headers.set("X-Market-Data-Fallback", "Bitget");
          result.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
          return result;
        }
        diagnostics.push("Bitget:" + url.hostname + ":no valid OHLCV rows");
      }
    } catch (e) { diagnostics.push("Bitget:" + (e instanceof Error ? e.message.slice(0, 150) : "fetch-error")); }
  }

  // Independent USDT-perpetual sources are attempted together after Bitget.
  // This keeps fallback latency bounded while avoiding any spot-market substitution.
  const coinexPeriod = COINEX_FUTURES_PERIOD[interval];
  const mexcInterval = MEXC_FUTURES_INTERVAL[interval];
  const independentResults = await Promise.all([
    (async () => {
      if (!coinexPeriod) return null;
      const url = new URL("https://api.coinex.com/v2/futures/kline");
      url.searchParams.set("market", symbol);
      url.searchParams.set("period", coinexPeriod);
      url.searchParams.set("limit", String(Math.min(limit, 1000)));
      try {
        const response = await fetch(url, {
          headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
          signal: AbortSignal.timeout(5000),
          cache: "no-store",
        });
        const payload = await response.json().catch(() => null) as any;
        if (!response.ok || Number(payload?.code) !== 0 || !Array.isArray(payload?.data)) {
          diagnostics.push("CoinEx-Futures:" + url.hostname + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json"));
          return null;
        }
        const rows = normalizeCoinExFuturesKlines(payload);
        if (!rows.length) {
          diagnostics.push("CoinEx-Futures:" + url.hostname + ":no valid OHLCV rows");
          return null;
        }
        return { provider: "CoinEx Futures", rows };
      } catch (e) {
        diagnostics.push("CoinEx-Futures:" + (e instanceof Error ? e.message.slice(0, 150) : "fetch-error"));
        return null;
      }
    })(),
    (async () => {
      if (!mexcInterval) return null;
      const mexcSymbol = symbol.replace(/USDT$/, "_USDT");
      const url = new URL("https://contract.mexc.com/api/v1/contract/kline/" + mexcSymbol);
      url.searchParams.set("interval", mexcInterval);
      const end = Math.floor(Date.now() / 1000);
      url.searchParams.set("end", String(end));
      url.searchParams.set("start", String(end - Math.ceil(Math.min(limit, 1000) * barMs / 1000)));
      try {
        const response = await fetch(url, {
          headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
          signal: AbortSignal.timeout(5000),
          cache: "no-store",
        });
        const payload = await response.json().catch(() => null) as any;
        if (!response.ok || payload?.success !== true || Number(payload?.code) !== 0) {
          diagnostics.push("MEXC-Futures:" + url.hostname + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json"));
          return null;
        }
        const rows = normalizeMexcFuturesKlines(payload);
        if (!rows.length) {
          diagnostics.push("MEXC-Futures:" + url.hostname + ":no valid OHLCV rows");
          return null;
        }
        return { provider: "MEXC Futures", rows };
      } catch (e) {
        diagnostics.push("MEXC-Futures:" + (e instanceof Error ? e.message.slice(0, 150) : "fetch-error"));
        return null;
      }
    })(),
  ]);
  for (const candidate of independentResults) {
    if (!candidate?.rows.length) continue;
    rememberFuturesCandles(cacheKey, candidate.rows, candidate.provider);
    const result = formattedCandleResponse(candidate.rows.slice(-limit), barMs, format, search);
    result.headers.set("X-Market-Data-Fallback", candidate.provider);
    result.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
    return result;
  }

  // OKX USDT-margined perpetual candles are another genuine contract source.
  const okxBar = interval === "1h" ? "1H" : interval === "2h" ? "2H" : interval === "4h" ? "4H"
    : interval === "6h" ? "6H" : interval === "12h" ? "12H" : interval === "1d" ? "1D"
    : interval === "3d" ? "3D" : interval === "1w" ? "1W" : interval;
  for (const host of ["https://www.okx.com", "https://aws.okx.com"]) {
    const instId = symbol.replace(/USDT$/, "-USDT-SWAP");
    const url = new URL("/api/v5/market/candles", host);
    url.searchParams.set("instId", instId);
    url.searchParams.set("bar", okxBar);
    url.searchParams.set("limit", String(Math.min(limit, 300)));
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
        signal: AbortSignal.timeout(5000), cache: "no-store",
      });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.code !== "0" || !Array.isArray(payload?.data) || !payload.data.length) {
        diagnostics.push("OKX:" + url.hostname + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json"));
        continue;
      }
      const rows: number[][] = [];
      for (const c of payload.data as any[]) {
        const ts = Number(c?.[0]), o = Number(c?.[1]), h = Number(c?.[2]), l = Number(c?.[3]), cl = Number(c?.[4]);
        const baseVolume = Number(c?.[6]) || Number(c?.[5]) || 0;
        const quoteVolume = Number(c?.[7]) || baseVolume * cl;
        if (!Number.isFinite(ts) || ts <= 0 || !validOhlc(o, h, l, cl) ||
            !Number.isFinite(baseVolume) || baseVolume < 0 || !Number.isFinite(quoteVolume) || quoteVolume < 0) continue;
        rows.push([ts, o, h, l, cl, baseVolume, quoteVolume]);
      }
      if (rows.length) {
        rememberFuturesCandles(cacheKey, rows, "OKX");
        const result = formattedCandleResponse(rows.slice(-limit), barMs, format, search);
        result.headers.set("X-Market-Data-Fallback", "OKX");
        result.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
        return result;
      }
      diagnostics.push("OKX:" + url.hostname + ":no valid OHLC rows");
    } catch (e) {
      diagnostics.push("OKX:" + url.hostname + ":" + (e instanceof Error ? e.message.slice(0, 150) : "fetch-error"));
    }
  }

  const gateInterval = GATE_INTERVAL[interval];
  if (gateInterval) {
    for (const host of ["https://api.gateio.ws", "https://fx-api.gateio.ws"]) {
      const url = new URL("/api/v4/futures/usdt/candlesticks", host);
      url.searchParams.set("contract", symbol.replace(/USDT$/, "_USDT"));
      url.searchParams.set("interval", gateInterval);
      url.searchParams.set("limit", String(Math.min(limit, 1000)));
      try {
        const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" }, signal: AbortSignal.timeout(5000), cache: "no-store" });
        const payload = await response.json().catch(() => null) as any;
        if (!response.ok || !Array.isArray(payload) || !payload.length) {
          diagnostics.push("Gate.io:" + url.hostname + " HTTP_" + response.status + ":no candles");
          continue;
        }
        const rows: number[][] = [];
        for (const c of payload as any[]) {
          const ts = Number(c?.t) * 1000, o = Number(c?.o), h = Number(c?.h), l = Number(c?.l), cl = Number(c?.c);
          const quoteVolume = Number(c?.sum) || 0;
          const baseVolume = quoteVolume > 0 && cl > 0 ? quoteVolume / cl : 0;
          if (!Number.isFinite(ts) || ts <= 0 || !validOhlc(o, h, l, cl)) continue;
          rows.push([ts, o, h, l, cl, baseVolume, quoteVolume]);
        }
        if (rows.length) {
          rememberFuturesCandles(cacheKey, rows, "Gate.io");
          const result = formattedCandleResponse(rows.slice(-limit), barMs, format, search);
          result.headers.set("X-Market-Data-Fallback", "Gate.io");
          result.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
          return result;
        }
        diagnostics.push("Gate.io:" + url.hostname + ":no valid OHLC rows");
      } catch (e) { diagnostics.push("Gate.io:" + url.hostname + ":" + (e instanceof Error ? e.message.slice(0, 150) : "fetch-error")); }
    }
  }

  const granularity = KUCOIN_GRANULARITY[interval];
  if (granularity) {
    const kucoinSymbol = (symbol.startsWith("BTC") ? "XBT" + symbol.slice(3) : symbol) + "M";
    const end = Date.now();
    const url = new URL("https://api-futures.kucoin.com/api/v1/kline/query");
    url.searchParams.set("symbol", kucoinSymbol);
    url.searchParams.set("granularity", String(granularity));
    url.searchParams.set("from", String(end - Math.min(limit, 500) * barMs));
    url.searchParams.set("to", String(end));
    try {
      const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" }, signal: AbortSignal.timeout(5000), cache: "no-store" });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.code !== "200000" || !Array.isArray(payload?.data) || !payload.data.length) {
        diagnostics.push("KuCoin-Futures:" + url.hostname + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json"));
      } else {
        const rows: number[][] = [];
        for (const c of payload.data as any[]) {
          const ts = Number(c?.[0]), o = Number(c?.[1]), h = Number(c?.[2]), l = Number(c?.[3]), cl = Number(c?.[4]);
          const quoteVolume = Number(c?.[6]) || 0;
          const baseVolume = quoteVolume > 0 && cl > 0 ? quoteVolume / cl : Number(c?.[5]) || 0;
          if (!Number.isFinite(ts) || ts <= 0 || !validOhlc(o, h, l, cl) || !Number.isFinite(baseVolume) || baseVolume < 0) continue;
          rows.push([ts, o, h, l, cl, baseVolume, quoteVolume]);
        }
        if (rows.length) {
          rememberFuturesCandles(cacheKey, rows, "KuCoin Futures");
          const result = formattedCandleResponse(rows.slice(-limit), barMs, format, search);
          result.headers.set("X-Market-Data-Fallback", "KuCoin Futures");
          result.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
          return result;
        }
        diagnostics.push("KuCoin-Futures:" + url.hostname + ":no valid OHLC rows");
      }
    } catch (e) { diagnostics.push("KuCoin-Futures:" + (e instanceof Error ? e.message.slice(0, 150) : "fetch-error")); }
  }

  console.warn("[chart-proxy] all USDT-FUTURES candle fallbacks unavailable", { symbol, interval, diagnostics });
  const failure = jsonError("USDT-FUTURES candle fallbacks unavailable [" + (diagnostics.join(" | ") || "no compatible provider") + "]", 502);
  failure.headers.set("X-Market-Data-Diagnostics", diagnostics.join(" | ").slice(0, 1200));
  failure.headers.set("X-Market-Data-Source-Kind", "USDT-FUTURES-candles");
  return failure;
}
const KRAKEN_INTERVAL: Record<string, number> = {
  "1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240, "1d": 1440, "1w": 10080,
};
async function krakenSpotCandlesFallback(search: URLSearchParams, format: "binance" | "bybit" | "okx"): Promise<NextResponse | null> {
  const symbol = candleSymbol(search);
  const interval = candleInterval(search);
  const minutes = KRAKEN_INTERVAL[interval];
  const barMs = INTERVAL_MS[interval];
  if (!symbol.endsWith("USDT") || symbol.length <= 4 || !minutes || !barMs) return null;
  const requestedLimit = Number(search.get("limit") || "200");
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 720) : 200;
  const base = symbol.slice(0, -4);
  const krakenBase = base === "BTC" ? "XBT" : base;
  const url = new URL("https://api.kraken.com/0/public/OHLC");
  url.searchParams.set("pair", krakenBase + "USDT");
  url.searchParams.set("interval", String(minutes));
  try {
    const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" }, signal: AbortSignal.timeout(9000), cache: "no-store" });
    const payload = await response.json().catch(() => null) as any;
    const pair = payload?.result ? Object.entries(payload.result).find(([key, value]) => key !== "last" && Array.isArray(value))?.[1] as any[] : null;
    if (!response.ok || payload?.error?.length || !Array.isArray(pair) || !pair.length) {
      return jsonError("Kraken SPOT candle fallback unavailable [HTTP_" + response.status + " " + String(payload?.error?.[0] || "no candles") + "]", 502);
    }
    const rows: number[][] = [];
    for (const c of pair.slice(-limit)) {
      const ts = Number(c?.[0]) * 1000, o = Number(c?.[1]), h = Number(c?.[2]), l = Number(c?.[3]), cl = Number(c?.[4]), vol = Number(c?.[6]);
      if (!Number.isFinite(ts) || ts <= 0 || !validOhlc(o, h, l, cl) || !Number.isFinite(vol) || vol < 0) continue;
      rows.push([ts, o, h, l, cl, vol, vol * cl]);
    }
    if (!rows.length) return jsonError("Kraken SPOT candle fallback returned no valid OHLCV rows", 502);
    const result = formattedCandleResponse(rows, barMs, format, search);
    result.headers.set("X-Market-Data-Fallback", "Kraken");
    result.headers.set("X-Market-Data-Source-Kind", "SPOT-candles");
    return result;
  } catch (e) {
    return jsonError("Kraken SPOT candle fallback failed [" + (e instanceof Error ? e.message.slice(0, 160) : "fetch-error") + "]", 502);
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ exchange: string; path: string[] }> },
) {
  const { exchange: rawExchange, path: segments } = await context.params;
  const exchange = rawExchange.toLowerCase() as Exchange;

  if (!(exchange in UPSTREAMS) || !Array.isArray(segments) || segments.length === 0) {
    return jsonError("Unsupported market data route", 404);
  }
  if (segments.some((part) => !/^[A-Za-z0-9._-]+$/.test(part))) {
    return jsonError("Invalid market data path", 400);
  }

  const path = segments.join("/");
  if (!ALLOWED_PATHS[exchange].some((pattern) => pattern.test(path))) {
    return jsonError("Market data endpoint is not allowed", 403);
  }

  const upstreamUrl = new URL(path, UPSTREAMS[exchange] + "/");
  for (const [key, value] of request.nextUrl.searchParams) {
    if (!ALLOWED_QUERY_KEYS.has(key) || value.length > 80) {
      return jsonError("Unsupported market data query parameter", 400);
    }
    upstreamUrl.searchParams.append(key, value);
  }

  // Bybit may geo-block api.bybit.com at its CDN edge. Try its documented
  // alternate host only for Bybit; never accept a caller-supplied upstream URL.
  const upstreamHosts = exchange === "bybit"
    ? ["https://api.bybit.com", "https://api.bytick.com"]
    : exchange === "okx"
      ? ["https://www.okx.com", "https://aws.okx.com"]
      : exchange === "binance"
        ? ["https://data-api.binance.vision", "https://api.binance.com"]
        : exchange === "binancef"
          ? ["https://fapi.binance.com", "https://fapi1.binance.com", "https://fapi2.binance.com", "https://fapi3.binance.com", "https://fapi4.binance.com"]
          : [UPSTREAMS[exchange]];

  let lastStatus = 502;
  const attemptDiagnostics: string[] = [];
  for (const host of upstreamHosts) {
    const target = new URL(path, host + "/");
    target.search = upstreamUrl.search;
    try {
      const response = await fetch(target.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "TradingAggregation-MarketDataProxy/1.0",
        },
        signal: AbortSignal.timeout(9000),
        cache: "no-store",
      });
      const contentType = response.headers.get("content-type") || "";
      const body = await response.text();
      lastStatus = response.status;
      attemptDiagnostics.push(`${new URL(host).hostname}:HTTP_${response.status}:${contentType.split(";")[0] || "no-content-type"}`);

      // CloudFront country blocks may be returned as JSON or HTML. Detect the
      // actual block signature in the body, not only the Content-Type header.
      const normalizedBody = body.toLowerCase();
      const isGeoBlock = response.status === 403 && (
        normalizedBody.includes("configured to block access from your country") ||
        normalizedBody.includes("request blocked") ||
        normalizedBody.includes("country restriction") ||
        !contentType.toLowerCase().includes("json")
      );
      if (exchange === "bybit" && (isGeoBlock || response.status === 403 || response.status === 451 || response.status >= 500 || !contentType.toLowerCase().includes("json"))) {
        continue;
      }
      // OKX has two documented REST hosts. Retry regional edge denials and
      // transient upstream failures against the alternate official hostname.
      if (exchange === "okx" && (!contentType.toLowerCase().includes("json") || response.status === 403 || response.status === 429 || response.status === 451 || response.status >= 500)) {
        continue;
      }
      // Binance spot and USDⓈ-M futures have multiple documented official
      // API hosts. Retry those hosts when a regional edge blocks or errors.
      const isNonJson = !contentType.toLowerCase().includes("json");
      if (exchange === "binance" && (isNonJson || response.status === 403 || response.status === 451 || response.status >= 500)) {
        continue;
      }
      if (exchange === "binancef" && (isNonJson || response.status === 403 || response.status === 451 || response.status >= 500)) {
        continue;
      }
      if (isNonJson) {
        return jsonError("Market data provider returned a non-JSON response", 502);
      }
      if (body.length > 2_000_000) {
        return jsonError("Market data response exceeded the size limit", 502);
      }
      return new NextResponse(body, {
        status: response.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": response.ok ? "public, max-age=3, s-maxage=3" : "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      lastStatus = 502;
      const errorName = error instanceof Error ? error.name : "UnknownError";
      const errorMessage = error instanceof Error ? error.message.slice(0, 160) : "Unknown upstream fetch failure";
      attemptDiagnostics.push(`${new URL(host).hostname}:${errorName}:${errorMessage}`);
      console.warn("[chart-proxy] upstream attempt failed", {
        exchange,
        host: new URL(host).hostname,
        errorName,
        errorMessage,
      });
      // Continue to the next explicitly configured official provider host.
    }
  }
  const shouldFallback = lastStatus === 403 || lastStatus === 429 || lastStatus === 451 || lastStatus >= 500;
  if (shouldFallback && (exchange === "binance" || exchange === "binancef")) {
    const fallback = await okxTickerFallback(exchange, path, request.nextUrl.searchParams);
    if (fallback) return fallback;
  }
  if (shouldFallback) {
    const params = request.nextUrl.searchParams;
    const bybitCategory = params.get("category");
    const okxInstId = (params.get("instId") || "").toUpperCase();
    const isSpotKline = (exchange === "binance" && path === "api/v3/klines") ||
      (exchange === "bybit" && path === "v5/market/kline" && bybitCategory === "spot") ||
      (exchange === "okx" && path === "api/v5/market/candles" && !okxInstId.endsWith("-SWAP"));
    const isFuturesKline = (exchange === "binancef" && path === "fapi/v1/klines") ||
      (exchange === "bybit" && path === "v5/market/kline" && bybitCategory === "linear") ||
      (exchange === "okx" && path === "api/v5/market/candles" && okxInstId.endsWith("-SWAP"));
    if (isSpotKline) {
      const format = exchange === "bybit" ? "bybit" : exchange === "okx" ? "okx" : "binance";
      const candles = await krakenSpotCandlesFallback(params, format);
      if (candles) return candles;
    }
    if (isFuturesKline) {
      const format = exchange === "bybit" ? "bybit" : exchange === "okx" ? "okx" : "binance";
      const candles = await usdtFuturesCandlesFallback(params, format);
      if (candles) return candles;
    }
  }
  const diagnostics = attemptDiagnostics.join(" | ");
  console.error("[chart-proxy] all upstream attempts failed", { exchange, diagnostics });
  return jsonError(
    exchange === "bybit" && lastStatus === 403
      ? "Bybit market data is geo-restricted from the available upstream hosts"
      : `${exchange} market data is temporarily unavailable; upstream attempts: ${diagnostics || "no response"}`,
    exchange === "bybit" && lastStatus === 403 ? 403 : 502,
  );
}
