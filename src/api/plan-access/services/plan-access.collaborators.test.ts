// developer y designer en plan-access: ni IA ni exportaciones ni informes, salvo que quien llama
// pase WIREFRAME_CREATE_ROLES (solo la generacion de wireframes y bocetos), que admite al designer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import planAccess from './plan-access';
import { WIREFRAME_CREATE_ROLES } from '../../../utils/access';

const futureReset = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString();
const organization = {
  documentId: 'org-1', plan: 'growth', planStatus: 'active', aiUsageThisMonth: 0, aiResetAt: futureReset,
  exportUsageThisMonth: 0, usageResetAt: futureReset,
};

function createStrapiMock(roleCode: string) {
  const updates: any[] = [];
  const mock: any = {
    updates,
    db: { query: () => ({ count: async () => 0 }) },
    documents(uid: string) {
      if (uid === 'api::organization-membership.organization-membership') {
        return { findMany: async () => [{ documentId: 'm1', isActive: true, organization: { documentId: 'org-1' }, organizationRole: { code: roleCode } }] };
      }
      if (uid === 'api::project.project') return { findFirst: async () => ({ documentId: 'project-1', organization }) };
      if (uid === 'api::organization.organization') {
        return { findOne: async () => organization, update: async ({ data }: any) => { updates.push(data); return organization; } };
      }
      if (uid === 'api::organization-usage.organization-usage') {
        return { findFirst: async () => null, create: async ({ data }: any) => data, update: async ({ data }: any) => data };
      }
      throw new Error(`Unexpected documents uid: ${uid}`);
    },
  };
  return mock;
}

async function withStrapi<T>(mock: unknown, run: () => Promise<T>) {
  const previous = (globalThis as any).strapi;
  (globalThis as any).strapi = mock;
  try { return await run(); } finally { (globalThis as any).strapi = previous; }
}

const roleNotAllowed = (error: unknown) => {
  assert.ok(error instanceof errors.PolicyError);
  assert.equal((error as any).details.code, 'ROLE_NOT_ALLOWED');
  return true;
};

for (const role of ['developer', 'designer']) {
  test(`${role} gets ROLE_NOT_ALLOWED for generic AI, exports and reports`, async () => {
    await withStrapi(createStrapiMock(role), async () => {
      await assert.rejects(() => planAccess.authorizeAi(1, 'project-1'), roleNotAllowed);
      await assert.rejects(() => planAccess.consumeAiUsage(1, 'project-1'), roleNotAllowed);
      await assert.rejects(() => planAccess.authorizeExport(1, 'project-1'), roleNotAllowed);
      await assert.rejects(() => planAccess.consumeExportUsage(1, 'project-1'), roleNotAllowed);
      await assert.rejects(() => planAccess.authorizeReport(1, 'project-1', 'qaStatusSummary'), roleNotAllowed);
    });
  });
}

test('designer can authorize and consume AI when the caller passes WIREFRAME_CREATE_ROLES', async () => {
  const mock = createStrapiMock('designer');
  await withStrapi(mock, async () => {
    assert.equal((await planAccess.authorizeAi(1, 'project-1', WIREFRAME_CREATE_ROLES)).allowed, true);
    const usage = await planAccess.consumeAiUsage(1, 'project-1', 1, WIREFRAME_CREATE_ROLES);
    assert.equal(usage.usedThisMonth, 1);
  });
  assert.equal(mock.updates.some((data: any) => data.aiUsageThisMonth === 1), true);
});

test('developer is still rejected when the caller passes WIREFRAME_CREATE_ROLES', async () => {
  await withStrapi(createStrapiMock('developer'), async () => {
    await assert.rejects(() => planAccess.authorizeAi(1, 'project-1', WIREFRAME_CREATE_ROLES), roleNotAllowed);
    await assert.rejects(() => planAccess.consumeAiUsage(1, 'project-1', 1, WIREFRAME_CREATE_ROLES), roleNotAllowed);
  });
});

test('the default roles are unchanged: managers pass, viewers are rejected', async () => {
  await withStrapi(createStrapiMock('manager'), async () => {
    assert.equal((await planAccess.authorizeAi(1, 'project-1')).allowed, true);
  });
  await withStrapi(createStrapiMock('viewer'), async () => {
    await assert.rejects(() => planAccess.authorizeAi(1, 'project-1', WIREFRAME_CREATE_ROLES), roleNotAllowed);
    await assert.rejects(() => planAccess.authorizeAi(1, 'project-1'), roleNotAllowed);
    assert.equal((await planAccess.authorizeReport(1, 'project-1', 'qaStatusSummary')).allowed, true);
  });
});

test('the HTTP controller never forwards a role list: it cannot be widened from the request', async () => {
  const controller = (await import('../controllers/plan-access')).default as any;
  let received: unknown[] = [];
  const previous = (globalThis as any).strapi;
  (globalThis as any).strapi = { service: () => ({ authorizeAi: async (...args: unknown[]) => { received = args; return {}; } }) };
  try {
    await controller.authorizeAi({ state: { user: { id: 1 } }, request: { body: { data: { projectId: 'p', allowedRoles: ['viewer'] } } } });
  } finally { (globalThis as any).strapi = previous; }
  assert.deepEqual(received, [1, 'p']);
});
