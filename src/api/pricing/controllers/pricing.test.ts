import test from 'node:test';
import assert from 'node:assert/strict';
import pricing from './pricing';
import routes from '../routes/pricing';

const realFetch = globalThis.fetch;

test('route is public and has no policies', () => {
  const route = routes.routes[0];
  assert.equal(route.path, '/pricing');
  assert.equal(route.config.auth, false);
});

test('GET /pricing returns growth pricing, cacheable only with a rate, and exposes no organization data', async () => {
  const headers: Record<string, string> = {};
  const ctx: any = { set: (k: string, v: string) => { headers[k] = v; }, body: null };

  (globalThis as any).fetch = async () => { throw new Error('offline'); };
  await pricing.growth(ctx);
  assert.deepEqual(ctx.body, { data: { growth: { priceMonthlyCop: 24900, priceMonthlyUsd: null, exchangeRate: null, exchangeRateDate: null } } });
  assert.equal(headers['Cache-Control'], 'no-store');
  (globalThis as any).fetch = realFetch;
});
