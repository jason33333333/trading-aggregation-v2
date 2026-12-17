export const MEXC_FUTURES_INTERVAL = Object.freeze({
  "1m": "Min1",
  "5m": "Min5",
  "15m": "Min15",
  "30m": "Min30",
  "1h": "Min60",
  "4h": "Hour4",
  "1d": "Day1",
  "1w": "Week1",
});

export const COINEX_FUTURES_PERIOD = Object.freeze({
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "30m": "30min",
  "1h": "1hour",
  "2h": "2hour",
  "4h": "4hour",
  "6h": "6hour",
  "12h": "12hour",
  "1d": "1day",
  "3d": "3day",
  "1w": "1week",
});

function validOhlc(open, high, low, close) {
  return [open, high, low, close].every(Number.isFinite) &&
    open > 0 && high > 0 && low > 0 && close > 0 &&
    high >= Math.max(open, close, low) &&
    low <= Math.min(open, close, high);
}

/**
 * Normalize the official MEXC USDT-perpetual kline response.
 * MEXC timestamps are seconds; vol is contract count and amount is quote
 * turnover, so base volume is derived from quote turnover / close price.
 */
export function normalizeMexcFuturesKlines(payload) {
  if (payload?.success !== true || Number(payload?.code) !== 0) return [];
  const data = payload.data;
  if (!data || !Array.isArray(data.time) || !Array.isArray(data.open) ||
      !Array.isArray(data.high) || !Array.isArray(data.low) ||
      !Array.isArray(data.close)) return [];
  const length = Math.min(data.time.length, data.open.length, data.high.length,
    data.low.length, data.close.length);
  const rows = [];
  for (let i = 0; i < length; i++) {
    const timestamp = Number(data.time[i]) * 1000;
    const open = Number(data.open[i]);
    const high = Number(data.high[i]);
    const low = Number(data.low[i]);
    const close = Number(data.close[i]);
    const amount = Number(data.amount?.[i]) || 0;
    const baseVolume = amount > 0 && close > 0 ? amount / close : 0;
    if (!Number.isFinite(timestamp) || timestamp <= 0 ||
        !validOhlc(open, high, low, close) ||
        !Number.isFinite(baseVolume) || baseVolume < 0) continue;
    rows.push([timestamp, open, high, low, close, baseVolume, amount]);
  }
  return rows.sort((a, b) => a[0] - b[0]);
}

/**
 * Normalize the official CoinEx V2 USDT-futures kline response.
 * CoinEx returns millisecond timestamps, base volume and quote value.
 */
export function normalizeCoinExFuturesKlines(payload) {
  if (Number(payload?.code) !== 0 || !Array.isArray(payload?.data)) return [];
  const rows = [];
  for (const candle of payload.data) {
    let timestamp = Number(candle?.created_at);
    if (timestamp > 0 && timestamp < 1e12) timestamp *= 1000;
    const open = Number(candle?.open);
    const high = Number(candle?.high);
    const low = Number(candle?.low);
    const close = Number(candle?.close);
    const baseVolume = Number(candle?.volume) || 0;
    const quoteVolume = Number(candle?.value) || (baseVolume * close);
    if (!Number.isFinite(timestamp) || timestamp <= 0 ||
        !validOhlc(open, high, low, close) ||
        !Number.isFinite(baseVolume) || baseVolume < 0 ||
        !Number.isFinite(quoteVolume) || quoteVolume < 0) continue;
    rows.push([timestamp, open, high, low, close, baseVolume, quoteVolume]);
  }
  return rows.sort((a, b) => a[0] - b[0]);
}
