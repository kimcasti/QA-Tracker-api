import { GROWTH_PLAN_PRICE_MONTHLY_COP } from './subscription';

// TRM (tasa representativa del mercado) oficial de Colombia, datos abiertos (Socrata, sin clave).
const TRM_URL = 'https://www.datos.gov.co/resource/32sa-8pi3.json';
const TIMEOUT_MS = 4000;
const MAX_CACHE_MS = 12 * 60 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_STALE_DAYS = 7;
const MIN_RATE = 500;
const MAX_RATE = 20000;

export type ExchangeRate = { rate: number; date: string };

type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

export type ExchangeRateDeps = {
  fetch?: FetchLike;
  now?: () => number;
  warn?: (message: string) => void;
};

const bogotaDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function bogotaDay(ms: number): string {
  return bogotaDayFormat.format(new Date(ms));
}

function dayDiff(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// Picks the row in force today (latest vigenciadesde <= today); a weekend row covers several days.
export function pickCurrentRate(payload: unknown, today: string): ExchangeRate | null {
  if (!Array.isArray(payload)) return null;
  let best: { day: string; value: unknown } | null = null;
  for (const row of payload) {
    const since = typeof row?.vigenciadesde === 'string' ? row.vigenciadesde.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || since > today) continue;
    if (!best || since > best.day) best = { day: since, value: row.valor };
  }
  if (!best) return null;
  const rate = typeof best.value === 'string' || typeof best.value === 'number' ? Number(best.value) : NaN;
  if (!Number.isFinite(rate) || rate < MIN_RATE || rate > MAX_RATE) return null;
  return { rate, date: best.day };
}

export function createExchangeRateProvider(deps: ExchangeRateDeps = {}) {
  const doFetch: FetchLike = deps.fetch ?? ((url, init) => (globalThis as any).fetch(url, init));
  const now = deps.now ?? Date.now;
  const warn =
    deps.warn ??
    ((message: string) => {
      const log = (globalThis as any).strapi?.log;
      if (log?.warn) log.warn(message);
    });

  // fetchedDay is the Bogota day of the fetch: the cache expires when that day changes.
  let current: (ExchangeRate & { fetchedAt: number; fetchedDay: string }) | null = null;
  let lastFailureAt: number | null = null;
  let inflight: Promise<void> | null = null;

  const isFresh = () =>
    Boolean(current) && now() - current!.fetchedAt < MAX_CACHE_MS && current!.fetchedDay === bogotaDay(now());

  function usable(): ExchangeRate | null {
    if (!current) return null;
    if (dayDiff(current.date, bogotaDay(now())) > MAX_STALE_DAYS) return null;
    return { rate: current.rate, date: current.date };
  }

  async function load() {
    try {
      const params = new URLSearchParams({ $order: 'vigenciadesde DESC', $limit: '5' });
      const response = await doFetch(`${TRM_URL}?${params.toString()}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('unexpected status');
      const picked = pickCurrentRate(await response.json(), bogotaDay(now()));
      if (!picked) throw new Error('no valid rate in response');
      current = { ...picked, fetchedAt: now(), fetchedDay: bogotaDay(now()) };
      lastFailureAt = null;
    } catch (error) {
      lastFailureAt = now();
      try {
        warn(`Exchange rate refresh failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      } catch {
        // logging must never break the caller
      }
    }
  }

  function refresh(): Promise<void> {
    if (inflight) return inflight;
    if (lastFailureAt !== null && now() - lastFailureAt < FAILURE_COOLDOWN_MS) return Promise.resolve();
    inflight = load().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return {
    // Waits for the network when the cache is not fresh (max ~4 s). Never throws.
    async getRate(): Promise<ExchangeRate | null> {
      if (!isFresh()) await refresh();
      return usable();
    },
    // Never waits for the network: returns what is cached and refreshes in the background.
    getRateNoWait(): ExchangeRate | null {
      if (!isFresh()) void refresh();
      return usable();
    },
  };
}

const defaultProvider = createExchangeRateProvider();
export const getExchangeRate = () => defaultProvider.getRate();
export const getExchangeRateNoWait = () => defaultProvider.getRateNoWait();

export type GrowthPricing = {
  priceMonthlyCop: number;
  priceMonthlyUsd: number | null;
  exchangeRate: number | null;
  exchangeRateDate: string | null;
};

export function getGrowthPricing(rate: ExchangeRate | null): GrowthPricing {
  const priceMonthlyCop = GROWTH_PLAN_PRICE_MONTHLY_COP;
  if (!rate) return { priceMonthlyCop, priceMonthlyUsd: null, exchangeRate: null, exchangeRateDate: null };
  return {
    priceMonthlyCop,
    priceMonthlyUsd: Math.round((priceMonthlyCop / rate.rate) * 100) / 100,
    exchangeRate: rate.rate,
    exchangeRateDate: rate.date,
  };
}
