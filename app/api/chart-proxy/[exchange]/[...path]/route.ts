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
  const diagnostics = attemptDiagnostics.join(" | ");
  console.error("[chart-proxy] all upstream attempts failed", { exchange, diagnostics });
  return jsonError(
    exchange === "bybit" && lastStatus === 403
      ? "Bybit market data is geo-restricted from the available upstream hosts"
      : `${exchange} market data is temporarily unavailable; upstream attempts: ${diagnostics || "no response"}`,
    exchange === "bybit" && lastStatus === 403 ? 403 : 502,
  );
}
