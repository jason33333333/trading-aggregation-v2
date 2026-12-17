export const MEXC_FUTURES_INTERVAL: Readonly<Record<string, string>>;
export const COINEX_FUTURES_PERIOD: Readonly<Record<string, string>>;
export function normalizeMexcFuturesKlines(payload: unknown): number[][];
export function normalizeCoinExFuturesKlines(payload: unknown): number[][];
