import { NextRequest, NextResponse } from "next/server";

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
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + symbol + " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json");
              throw new Error(lastDiagnostic);
            }
            item = payload.data.find((d: any) => String(d?.symbol).toUpperCase() === symbol) || payload.data[0];
            const last = Number(item.lastPrice ?? item.lastPr);
            const open = Number(item.openPrice24h ?? item.open24h ?? item.openUtc ?? item.lastPrice ?? item.lastPr);
            if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open) || open <= 0) {
              lastDiagnostic = provider.name + ":" + url.hostname + ":" + symbol + ":invalid ticker numeric fields";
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
const BITGET_INTERVAL: Record<string, string> = {
  "1m": "1m", "3m": "3m", "5m": "5m", "15m": "15m", "30m": "30m",
  "1h": "1H", "2h": "2H", "4h": "4H", "6h": "6H", "12h": "12H",
  "1d": "1D", "3d": "3D", "1w": "1W",
};
const INTERVAL_MS: Record<string, number> = {
  "1m": 60000, "3m": 180000, "5m": 300000, "15m": 900000, "30m": 1800000,
  "1h": 3600000, "2h": 7200000, "4h": 14400000, "6h": 21600000, "12h": 43200000,
  "1d": 86400000, "3d": 259200000, "1w": 604800000,
};

async function bitgetCandlesFallback(search: URLSearchParams): Promise<NextResponse | null> {
  const symbol = (search.get("symbol") || "").toUpperCase();
  const interval = search.get("interval") || "15m";
  const bitgetInterval = BITGET_INTERVAL[interval];
  const barMs = INTERVAL_MS[interval];
  if (!symbol.endsWith("USDT") || symbol.length <= 4 || !bitgetInterval || !barMs) return null;
  const requestedLimit = Number(search.get("limit") || "200");
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 1000)
    : 200;
  const url = new URL("https://api.bitget.com/api/v3/market/candles");
  url.searchParams.set("category", "USDT-FUTURES");
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("interval", bitgetInterval);
  url.searchParams.set("limit", String(limit));
  const diagnostics: string[] = [];
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "TradingAggregation-MarketDataProxy/1.0" },
      signal: AbortSignal.timeout(9000),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null) as any;
    if (!response.ok || payload?.code !== "00000" || !Array.isArray(payload?.data) || payload.data.length === 0) {
      diagnostics.push("Bitget-candles:" + url.hostname + ":" + symbol + ":" + bitgetInterval +
        " HTTP_" + response.status + " code_" + String(payload?.code ?? "no-json"));
      console.warn("[chart-proxy] bitget candles fallback unavailable", { diagnostics });
      return null;
    }
    // V3 rows are [timestamp, open, high, low, close, volume, turnover]
    // and arrive newest-first. Normalize to Binance's ascending 12-field rows.
    const rows: any[] = [];
    for (const c of payload.data as any[]) {
      const openTime = Number(c?.[0]);
      const open = Number(c?.[1]);
      const high = Number(c?.[2]);
      const low = Number(c?.[3]);
      const close = Number(c?.[4]);
      const volume = Number(c?.[5]);
      if (![openTime, open, high, low, close, volume].every(Number.isFinite)) continue;
      if (openTime <= 0 || open <= 0 || close <= 0 || high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
      rows.push([
        openTime, open, high, low, close, volume, openTime + barMs - 1,
        Number(c?.[6]) || 0, 0, 0, 0, 0,
      ]);
    }
    rows.sort((a, b) => Number(a[0]) - Number(b[0]));
    if (!rows.length) {
      console.warn("[chart-proxy] bitget candles fallback returned no valid rows", { symbol, interval });
      return null;
    }
    return NextResponse.json(rows, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3, s-maxage=3",
        "X-Content-Type-Options": "nosniff",
        "X-Market-Data-Fallback": "Bitget",
        "X-Market-Data-Source-Kind": "USDT-FUTURES-candles",
      },
    });
  } catch (error) {
    diagnostics.push("Bitget-candles:" + (error instanceof Error ? error.message.slice(0, 160) : "fetch-error"));
    console.warn("[chart-proxy] bitget candles fallback error", { diagnostics });
    return null;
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
      if (exchange === "bybit" && (isGeoBlock || response.status === 451 || response.status >= 500 || !contentType.toLowerCase().includes("json"))) {
        continue;
      }
      // OKX has two documented REST hosts. Retry regional edge denials and
      // transient upstream failures against the alternate official hostname.
      if (exchange === "okx" && (!contentType.toLowerCase().includes("json") || response.status === 403 || response.status === 451 || response.status >= 500)) {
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
  if ((exchange === "binance" || exchange === "binancef") && (lastStatus === 403 || lastStatus === 451 || lastStatus >= 500)) {
    const fallback = await okxTickerFallback(exchange, path, request.nextUrl.searchParams);
    if (fallback) return fallback;
    if (exchange === "binancef" && path === "fapi/v1/klines") {
      const candles = await bitgetCandlesFallback(request.nextUrl.searchParams);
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
