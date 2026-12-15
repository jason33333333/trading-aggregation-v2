import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const ALLOWED_SYMBOLS = new Set(["GC=F", "XAUUSD=X"]);
const TIMEFRAMES: Record<string, { interval: string; range: string; spacing: number }> = {
  "1m": { interval: "1m", range: "7d", spacing: 60 },
  "5m": { interval: "5m", range: "60d", spacing: 300 },
  "15m": { interval: "15m", range: "60d", spacing: 900 },
  "30m": { interval: "30m", range: "60d", spacing: 1800 },
  "1h": { interval: "60m", range: "60d", spacing: 3600 },
};

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, Map<number, number>>();

function exchangeOffset(timeZone: string, unixSeconds: number): number {
  // Reuse the expensive formatter and calculate the timezone offset only once
  // per six-hour bucket, rather than once for every returned candle.
  let formatter = offsetFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetFormatters.set(timeZone, formatter);
  }

  const bucket = Math.floor(unixSeconds / 21600);
  let zoneCache = offsetCache.get(timeZone);
  if (!zoneCache) {
    zoneCache = new Map<number, number>();
    offsetCache.set(timeZone, zoneCache);
  }
  const cached = zoneCache.get(bucket);
  if (cached !== undefined) return cached;

  try {
    const parts = formatter.formatToParts(new Date(unixSeconds * 1000));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const wallClock = Date.UTC(
      Number(values.year), Number(values.month) - 1, Number(values.day),
      Number(values.hour), Number(values.minute), Number(values.second),
    ) / 1000;
    const offset = wallClock - unixSeconds;
    zoneCache.set(bucket, offset);
    return offset;
  } catch {
    return 0;
  }
}

export async function GET(request: NextRequest) {
  const symbol = request.nextUrl.searchParams.get("symbol") || "";
  const timeframe = request.nextUrl.searchParams.get("tf") || "15m";

  // Gold futures are available from Yahoo as GC=F. Yahoo does not currently serve
  // the XAUUSD=X spot pair (its chart endpoint returns 404), so route spot gold to XAUS.
  if (!ALLOWED_SYMBOLS.has(symbol)) return error("Unsupported gold chart symbol", 403);
  const config = TIMEFRAMES[timeframe];
  if (!config) return error("Unsupported gold chart timeframe", 400);

  if (symbol === "XAUUSD=X") {
    const xausIntervals: Record<string, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1h" };
    const xausRanges: Record<string, string> = { "1m": "1d", "5m": "5d", "15m": "5d", "30m": "1mo", "1h": "3mo" };
    try {
      const url = new URL("https://xaus.com/api/v1/chart");
      url.searchParams.set("symbol", "xau");
      url.searchParams.set("range", xausRanges[timeframe]);
      url.searchParams.set("interval", xausIntervals[timeframe]);
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "TradingAggregation/1.0" },
        signal: AbortSignal.timeout(12000),
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || !Array.isArray(payload?.points)) {
        return error("XAUS XAU/USD spot history unavailable (HTTP " + response.status + ")", 502);
      }
      const bars = payload.points.flatMap((point: any) => {
        const t = Number(point.t);
        const open = Number(point.o);
        const high = Number(point.h);
        const low = Number(point.l);
        const close = Number(point.c);
        if (![t, open, high, low, close].every(Number.isFinite) || close <= 0 || high < low) return [];
        return [{ time: t, utcTime: t, open, high, low, close, volume: Number(point.v ?? 0) || 0 }];
      });
      if (!bars.length) return error("XAUS returned no complete XAU/USD spot candles", 502);
      const last = bars[bars.length - 1];
      return NextResponse.json({
        meta: {
          symbol: "XAUUSD=X", name: "Gold Spot (XAU/USD)", currency: "USD",
          exchange: "XAUS spot composite", type: "CURRENCY", precision: 2,
          price: last.close, tzOffset: 0, exchangeTz: "UTC", sessionOpen: null,
        },
        bars,
        source: "XAUS XAU/USD spot chart",
        sourceUpdatedAt: payload.updated_at || null,
        dataState: payload.data_state || null,
        timeframe,
      }, {
        headers: { "Cache-Control": "public, max-age=30, s-maxage=60", "X-Content-Type-Options": "nosniff" },
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.slice(0, 180) : "XAUS request failed";
      console.error("[xau-spot-proxy] upstream unavailable", { timeframe, message });
      return error("XAUS XAU/USD spot data temporarily unavailable: " + message, 502);
    }
  }

  const query = new URLSearchParams({ range: config.range, interval: config.interval, includePrePost: "false" });
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?${query.toString()}`;
  let lastError = "Yahoo Finance did not return market data";

  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const response = await fetch(`https://${host}${path}`, {
        headers: {
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; TradingAggregation/1.0)",
        },
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || !payload) {
        lastError = `Yahoo Finance HTTP ${response.status}`;
        continue;
      }

      const result = payload?.chart?.result?.[0];
      if (!result) {
        lastError = payload?.chart?.error?.description || "Yahoo Finance returned no chart result";
        continue;
      }

      const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
      const quote = result.indicators?.quote?.[0] || {};
      const timezone = result.meta?.exchangeTimezoneName || "America/Chicago";
      const bars: Array<{ time: number; utcTime: number; open: number; high: number; low: number; close: number; volume: number }> = [];
      for (let index = 0; index < timestamps.length; index += 1) {
        const open = quote.open?.[index];
        const high = quote.high?.[index];
        const low = quote.low?.[index];
        const close = quote.close?.[index];
        if (![open, high, low, close].every((value) => Number.isFinite(value))) continue;
        const utcTime = Number(timestamps[index]);
        bars.push({
          time: utcTime + exchangeOffset(timezone, utcTime),
          utcTime,
          open: Number(open),
          high: Number(high),
          low: Number(low),
          close: Number(close),
          volume: Number(quote.volume?.[index] || 0),
        });
      }

      if (!bars.length) {
        lastError = "Yahoo Finance returned metadata but no complete OHLC candles";
        continue;
      }

      const meta = result.meta || {};
      return NextResponse.json({
        meta: {
          symbol,
          name: meta.longName || meta.shortName || (symbol === "GC=F" ? "Gold Futures" : "Gold Spot"),
          currency: meta.currency || "USD",
          exchange: meta.fullExchangeName || meta.exchangeName || "COMEX",
          type: meta.instrumentType || (symbol === "GC=F" ? "FUTURE" : "CURRENCY"),
          precision: Number.isInteger(meta.priceHint) ? meta.priceHint : 2,
          price: Number.isFinite(meta.regularMarketPrice) ? meta.regularMarketPrice : bars[bars.length - 1].close,
          tzOffset: Number.isFinite(meta.gmtoffset) ? meta.gmtoffset : 0,
          exchangeTz: timezone,
          sessionOpen: null,
        },
        bars,
        source: "Yahoo Finance " + symbol,
        timeframe,
      }, {
        headers: {
          "Cache-Control": "public, max-age=15, s-maxage=15",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (cause) {
      lastError = cause instanceof Error ? cause.message.slice(0, 180) : "Yahoo Finance request failed";
    }
  }

  console.error("[yahoo-gold-proxy] upstream unavailable", { symbol, timeframe, message: lastError });
  return error("Yahoo Finance " + symbol + " data temporarily unavailable: " + lastError, 502);
}
