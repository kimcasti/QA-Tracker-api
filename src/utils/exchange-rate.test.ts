import test from 'node:test';
import assert from 'node:assert/strict';
import { createExchangeRateProvider, getGrowthPricing, pickCurrentRate } from './exchange-rate';

// 2026-12-16 12:00 in Bogota (UTC-5) = 17:00Z
const NOON = Date.parse('2026-12-16T17:00:00Z');
const row = (valor: unknown, desde: string) => ({ valor, unidad: 'COP', vigenciadesde: `${desde}T00:00:00.000`, vigenciahasta: `${desde}T00:00:00.000` });

function setup(responses: Array<unknown | Error>, start = NOON) {
  let t = start;
  const calls: Array<{ url: string; init: any }> = [];
  const warns: string[] = [];
  const provider = createExchangeRateProvider({
    now: () => t,
    warn: (m) => warns.push(m),
    fetch: async (url, init) => {
      calls.push({ url, init });
      const next = responses[Math.min(calls.length - 1, responses.length - 1)];
      if (next instanceof Error) throw next;
      return { ok: true, json: async () => next };
    },
  });
  return { provider, calls, warns, advance: (ms: number) => { t += ms; } };
}

test('picks the rate in force today, not tomorrow\'s', () => {
  const rate = pickCurrentRate([row('3600', '2026-12-17'), row('3505.18', '2026-12-16'), row('3400', '2026-12-15')], '2026-12-16');
  assert.deepEqual(rate, { rate: 3505.18, date: '2026-12-16' });
});

test('weekend row covers several days', () => {
  const rate = pickCurrentRate([row('3500', '2026-12-12'), row('3490', '2026-12-11')], '2026-12-14');
  assert.deepEqual(rate, { rate: 3500, date: '2026-12-12' });
});

test('rejects odd JSON and out-of-range values', () => {
  assert.equal(pickCurrentRate({ a: 1 }, '2026-12-16'), null);
  assert.equal(pickCurrentRate([null, {}, row('abc', '2026-12-16')], '2026-12-16'), null);
  assert.equal(pickCurrentRate([row('499', '2026-12-16')], '2026-12-16'), null);
  assert.equal(pickCurrentRate([row('20001', '2026-12-16')], '2026-12-16'), null);
  assert.equal(pickCurrentRate([row('Infinity', '2026-12-16')], '2026-12-16'), null);
  assert.equal(pickCurrentRate([row('3500', '2026-12-17')], '2026-12-16'), null);
});

test('request is safe: query params, timeout signal, no redirects, no identifying headers', async () => {
  const { provider, calls } = setup([[row('3505.18', '2026-12-16')]]);
  assert.deepEqual(await provider.getRate(), { rate: 3505.18, date: '2026-12-16' });
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://www.datos.gov.co/resource/32sa-8pi3.json');
  assert.equal(url.searchParams.get('$order'), 'vigenciadesde DESC');
  assert.equal(url.searchParams.get('$limit'), '5');
  assert.equal(calls[0].init.redirect, 'error');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[0].init.headers, undefined);
});

test('caches within the day and shares one in-flight request', async () => {
  const { provider, calls } = setup([[row('3505.18', '2026-12-16')]]);
  await Promise.all([provider.getRate(), provider.getRate(), provider.getRate()]);
  assert.equal(calls.length, 1);
  await provider.getRate();
  assert.equal(calls.length, 1);
});

test('cache expires after 12 hours and when the Bogota day changes', async () => {
  const a = setup([[row('3505.18', '2026-12-16')]]);
  await a.provider.getRate();
  a.advance(12 * 3600_000 + 1);
  await a.provider.getRate();
  assert.equal(a.calls.length, 2);

  // 22:00 Bogota, then 3 hours later (next day, <12h)
  const b = setup([[row('3505.18', '2026-12-16')], [row('3510', '2026-12-17')]], Date.parse('2026-12-17T03:00:00Z'));
  await b.provider.getRate();
  b.advance(3 * 3600_000);
  assert.deepEqual(await b.provider.getRate(), { rate: 3510, date: '2026-12-17' });
  assert.equal(b.calls.length, 2);
});

test('failure: no refetch for 10 minutes, warns once, returns null without cache', async () => {
  const { provider, calls, warns, advance } = setup([new Error('timeout'), [row('3505.18', '2026-12-16')]]);
  assert.equal(await provider.getRate(), null);
  assert.equal(await provider.getRate(), null);
  assert.equal(calls.length, 1);
  assert.equal(warns.length, 1);
  advance(10 * 60_000 + 1);
  assert.deepEqual(await provider.getRate(), { rate: 3505.18, date: '2026-12-16' });
  assert.equal(calls.length, 2);
});

test('non-ok response and weird payload count as failures', async () => {
  let t = NOON;
  const p = createExchangeRateProvider({ now: () => t, warn: () => {}, fetch: async () => ({ ok: false, json: async () => [] }) });
  assert.equal(await p.getRate(), null);
  const q = createExchangeRateProvider({ now: () => t, warn: () => {}, fetch: async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }) });
  assert.equal(await q.getRate(), null);
});

test('keeps an older rate up to 7 days when refresh fails, then null', async () => {
  const { provider, advance, warns } = setup([[row('3505.18', '2026-12-16')], new Error('down')]);
  await provider.getRate();
  advance(2 * 86_400_000);
  assert.deepEqual(await provider.getRate(), { rate: 3505.18, date: '2026-12-16' });
  assert.equal(warns.length, 1);
  advance(6 * 86_400_000);
  assert.equal(await provider.getRate(), null);
});

test('getRateNoWait never waits for the network and refreshes in the background', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let calls = 0;
  const provider = createExchangeRateProvider({
    now: () => NOON,
    warn: () => {},
    fetch: async () => {
      calls += 1;
      await gate;
      return { ok: true, json: async () => [row('3505.18', '2026-12-16')] };
    },
  });
  assert.equal(provider.getRateNoWait(), null);
  assert.equal(provider.getRateNoWait(), null);
  assert.equal(calls, 1);
  release();
  await provider.getRate();
  assert.deepEqual(provider.getRateNoWait(), { rate: 3505.18, date: '2026-12-16' });
  assert.equal(calls, 1);
});

test('getRateNoWait does not throw when fetch throws synchronously', () => {
  const provider = createExchangeRateProvider({
    now: () => NOON,
    warn: () => { throw new Error('log broke'); },
    fetch: (() => { throw new Error('boom'); }) as any,
  });
  assert.equal(provider.getRateNoWait(), null);
});

test('getGrowthPricing', () => {
  assert.deepEqual(getGrowthPricing({ rate: 3505.18, date: '2026-12-16' }), {
    priceMonthlyCop: 24900,
    priceMonthlyUsd: 7.1,
    exchangeRate: 3505.18,
    exchangeRateDate: '2026-12-16',
  });
  assert.deepEqual(getGrowthPricing(null), { priceMonthlyCop: 24900, priceMonthlyUsd: null, exchangeRate: null, exchangeRateDate: null });
});
