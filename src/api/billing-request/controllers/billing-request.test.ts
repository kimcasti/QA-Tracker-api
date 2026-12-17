import test from 'node:test';
import assert from 'node:assert/strict';
import controller from './billing-request';

function setup(body: Record<string, unknown>) {
  const created: any[] = [];
  (globalThis as any).strapi = {
    log: { warn() {} },
    documents(uid: string) {
      if (uid === 'api::organization-membership.organization-membership') {
        return { findMany: async () => [{ documentId: 'm1', isActive: true, organization: { documentId: 'org-1' }, organizationRole: { code: 'admin' } }] };
      }
      if (uid === 'api::organization.organization') {
        return { findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active', name: 'Org' }) };
      }
      if (uid === 'api::billing-request.billing-request') {
        return { create: async ({ data }: any) => { created.push(data); return { documentId: 'br-1', status: 'pending' }; } };
      }
      return { create: async () => ({ documentId: 'ev-1' }), findMany: async () => [] };
    },
  };
  const ctx: any = { state: { user: { id: 7, email: 'a@b.c' } }, request: { body: { data: body } }, body: null };
  return { ctx, created };
}

test('growth: server sets COP and USD, ignoring body prices (old clients do not fail)', async () => {
  (globalThis as any).fetch = async () => ({
    ok: true,
    json: async () => [{ valor: '3505.18', vigenciadesde: '2000-01-01T00:00:00.000' }],
  });
  const { ctx, created } = setup({ requestedPlan: 'growth', priceMonthlyUsd: 0.01, priceMonthlyCop: 1 });
  await controller.requestUpgrade(ctx);
  assert.equal(created[0].priceMonthlyCop, 24900);
  assert.notEqual(created[0].priceMonthlyUsd, 0.01);
  assert.ok(created[0].priceMonthlyUsd === null || created[0].priceMonthlyUsd > 1);
});

test('growth with invalid body price does not fail', async () => {
  const { ctx, created } = setup({ requestedPlan: 'growth', priceMonthlyUsd: 'abc' });
  await controller.requestUpgrade(ctx);
  assert.equal(created[0].priceMonthlyCop, 24900);
});

test('enterprise: both prices null even if the body sends them', async () => {
  const { ctx, created } = setup({ requestedPlan: 'enterprise', priceMonthlyUsd: 5, priceMonthlyCop: 100 });
  await controller.requestUpgrade(ctx);
  assert.equal(created[0].priceMonthlyCop, null);
  assert.equal(created[0].priceMonthlyUsd, null);
});
