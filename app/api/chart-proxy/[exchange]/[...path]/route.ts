import { NextRequest, NextResponse } from "next/server";

export const runtime = "edge";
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
  "productType", "contractType", "pair", "timezone",
]);

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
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

  try {
    const response = await fetch(upstreamUrl.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "TradingAggregation-MarketDataProxy/1.0",
      },
      signal: AbortSignal.timeout(9000),
      cache: "no-store",
    });
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("json")) {
      return jsonError("Market data provider returned a non-JSON response", 502);
    }

    const body = await response.text();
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
  } catch {
    return jsonError("Market data provider timed out or is temporarily unavailable", 502);
  }
}
