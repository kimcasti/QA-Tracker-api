import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureEngineeringProjectAccess } from './automation-ingestion';

function setup(role: string) {
  (globalThis as any).strapi = {
    db: { query: () => ({ findOne: async () => ({ email: 'u@example.test' }) }) },
    documents: (uid: string) => ({
      findMany: async () => uid.includes('organization-membership')
        ? [{ documentId: 'm', isActive: true, organization: { documentId: 'A' }, organizationRole: { code: role } }] : [],
    }),
  };
}

test('automation runs need ENGINEERING_ROLES: developer and designer are rejected, engineers pass', async () => {
  const previous = (globalThis as any).strapi;
  try {
    for (const role of ['developer', 'designer', 'viewer', 'manager']) {
      setup(role);
      await assert.rejects(ensureEngineeringProjectAccess(1, { documentId: 'pA', organization: { documentId: 'A' } } as any),
        (error: any) => error.details?.code === 'ROLE_NOT_ALLOWED', role);
    }
    for (const role of ['owner', 'qa-lead', 'qa-engineer']) {
      setup(role);
      assert.deepEqual(await ensureEngineeringProjectAccess(1, { documentId: 'pA', organization: { documentId: 'A' } } as any), { organizationDocumentId: 'A' });
    }
  } finally { (globalThis as any).strapi = previous; }
});
