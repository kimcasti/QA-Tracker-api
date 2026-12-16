import test from 'node:test';
import assert from 'node:assert/strict';
import controller from './superadmin';

async function run(organizationPlan: string, status: string, requestedPlan = 'growth') {
  const previousStrapi = (globalThis as any).strapi;
  const writes: any[] = [];
  const audits: any[] = [];
  (globalThis as any).strapi = {
    documents: (uid: string) => ({
      findOne: async () => uid === 'api::billing-request.billing-request'
        ? { documentId: 'req-1', status: 'pending', requestedPlan, organization: { documentId: 'org-1', name: 'Org', plan: organizationPlan } }
        : null,
      update: async (input: any) => { writes.push({ uid, ...input }); return input; },
    }),
    db: { query: (uid: string) => ({ findOne: async () => ({ id: 9 }), create: async ({ data }: any) => { audits.push({ uid, data }); return data; } }) },
    service: () => ({ billingRequests: async () => ({ requests: [] }) }),
  };
  const ctx: any = { params: { documentId: 'req-1' }, state: { user: { id: 1 } }, request: { body: { data: { status } } } };
  try {
    const outcome = await controller.updateBillingRequest(ctx).then(() => null, (error: any) => error);
    return { outcome, writes, audits };
  } finally {
    (globalThis as any).strapi = previousStrapi;
  }
}

test('fulfilling a request with a lower organization plan is rejected without writes', async () => {
  const { outcome, writes, audits } = await run('starter', 'fulfilled');
  assert.equal(outcome.name, 'ValidationError');
  assert.equal(outcome.message, 'The organization plan does not match the requested plan. Apply the requested plan before fulfilling the request.');
  assert.deepEqual(outcome.details, { code: 'BILLING_REQUEST_PLAN_NOT_APPLIED', requestedPlan: 'growth', organizationPlan: 'starter' });
  assert.equal(writes.length, 0);
  assert.equal(audits.length, 0);
});

test('fulfilling a request with an equal organization plan updates it', async () => {
  const { outcome, writes } = await run('growth', 'fulfilled');
  assert.equal(outcome, null);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].data.status, 'fulfilled');
});

test('other statuses are not blocked by a lower organization plan', async () => {
  for (const status of ['pending', 'contacted', 'approved', 'rejected']) {
    const { outcome, writes } = await run('starter', status);
    assert.equal(outcome, null, status);
    assert.equal(writes.length, 1, status);
    assert.equal(writes[0].data.status, status);
  }
});

test('an allowed update still writes the audit log', async () => {
  const { audits } = await run('enterprise', 'fulfilled');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].data.action, 'billing-request.updated');
});
