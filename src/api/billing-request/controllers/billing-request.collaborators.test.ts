import test from 'node:test';
import assert from 'node:assert/strict';
import controller from './billing-request';

function setup(role: string) {
  const created: any[] = [];
  (globalThis as any).strapi = {
    log: { warn() {} },
    documents(uid: string) {
      if (uid === 'api::organization-membership.organization-membership') {
        return { findMany: async () => [{ documentId: 'm1', isActive: true, organization: { documentId: 'org-1' }, organizationRole: { code: role } }] };
      }
      if (uid === 'api::organization.organization') return { findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active', name: 'Org' }) };
      if (uid === 'api::billing-request.billing-request') return { create: async ({ data }: any) => { created.push(data); return { documentId: 'br-1', status: 'pending' }; } };
      return { create: async () => ({ documentId: 'ev-1' }), findMany: async () => [] };
    },
  };
  const ctx: any = { state: { user: { id: 7, email: 'a@b.c' } }, request: { body: { data: { requestedPlan: 'enterprise' } } }, body: null };
  return { ctx, created };
}

for (const role of ['developer', 'designer']) {
  test(`${role} cannot request a plan upgrade`, async () => {
    const { ctx, created } = setup(role);
    await assert.rejects(controller.requestUpgrade(ctx), (error: any) => {
      assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
      return true;
    });
    assert.equal(created.length, 0);
  });
}

test('the other roles keep requesting upgrades exactly as before', async () => {
  for (const role of ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer', 'admin']) {
    const { ctx, created } = setup(role);
    await controller.requestUpgrade(ctx);
    assert.equal(created.length, 1, role);
  }
});
