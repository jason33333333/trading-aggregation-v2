import test from "node:test";
import assert from "node:assert/strict";
import {
  COINEX_FUTURES_PERIOD,
  MEXC_FUTURES_INTERVAL,
  normalizeCoinExFuturesKlines,
  normalizeMexcFuturesKlines,
} from "../lib/market-data/futures-fallbacks.mjs";

test("MEXC futures candles normalize seconds, quote turnover and chronological order", () => {
  const rows = normalizeMexcFuturesKlines({
    success: true,
    code: 0,
    data: {
      time: [200, 100],
      open: [3, 1],
      high: [5, 3],
      low: [2, 1],
      close: [4, 2],
      vol: [10, 5],
      amount: [40, 10],
    },
  });
  assert.deepEqual(rows, [
    [100000, 1, 3, 1, 2, 5, 10],
    [200000, 3, 5, 2, 4, 10, 40],
  ]);
});

test("MEXC rejects malformed and invalid OHLC rows", () => {
  const rows = normalizeMexcFuturesKlines({
    success: true,
    code: 0,
    data: {
      time: [100, 200],
      open: [10, 10],
      high: [9, 12],
      low: [8, 8],
      close: [9, 11],
      amount: [90, 110],
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0][0], 200000);
});

test("CoinEx V2 futures candles preserve realistic epoch-millisecond timestamps and volumes", () => {
  const rows = normalizeCoinExFuturesKlines({
    code: 0,
    data: [
      { created_at: 1700000120000, open: "3", high: "5", low: "2", close: "4", volume: "10", value: "40" },
      { created_at: 1700000060000, open: "1", high: "3", low: "1", close: "2", volume: "5", value: "10" },
    ],
  });
  assert.deepEqual(rows, [
    [1700000060000, 1, 3, 1, 2, 5, 10],
    [1700000120000, 3, 5, 2, 4, 10, 40],
  ]);
});

test("CoinEx rejects invalid OHLC rows and non-success responses", () => {
  assert.deepEqual(normalizeCoinExFuturesKlines({ code: 1, data: [] }), []);
  assert.deepEqual(normalizeCoinExFuturesKlines({
    code: 0,
    data: [{ created_at: 100000, open: "10", high: "9", low: "8", close: "9", volume: "1", value: "9" }],
  }), []);
});

test("MEXC and CoinEx interval mappings use official contract periods", () => {
  assert.equal(MEXC_FUTURES_INTERVAL["15m"], "Min15");
  assert.equal(MEXC_FUTURES_INTERVAL["1h"], "Min60");
  assert.equal(COINEX_FUTURES_PERIOD["15m"], "15min");
  assert.equal(COINEX_FUTURES_PERIOD["1h"], "1hour");
  assert.equal(COINEX_FUTURES_PERIOD["3d"], "3day");
});
