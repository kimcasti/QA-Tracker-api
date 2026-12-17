import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import planAccess from './plan-access';

function createStrapiMock(roleCode: string, organization: Record<string, unknown>) {
  const projectOrganization = { documentId: 'org-1', ...organization };

  return {
    documents(uid: string) {
      if (uid === 'api::organization-membership.organization-membership') {
        return {
          findMany: async () => [
            {
              documentId: 'membership-1',
              isActive: true,
              organization: { documentId: 'org-1' },
              organizationRole: { code: roleCode },
            },
          ],
        };
      }

      if (uid === 'api::project.project') {
        return {
          findFirst: async () => ({ documentId: 'project-1', organization: projectOrganization }),
        };
      }

      if (uid === 'api::organization.organization') {
        return {
          findOne: async () => projectOrganization,
          update: async () => projectOrganization,
        };
      }

      throw new Error(`Unexpected documents uid: ${uid}`);
    },
  };
}

async function withStrapi<T>(mock: unknown, run: () => Promise<T>) {
  const previous = (globalThis as any).strapi;
  (globalThis as any).strapi = mock;

  try {
    return await run();
  } finally {
    (globalThis as any).strapi = previous;
  }
}

const futureReset = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString();
const growthOrganization = {
  plan: 'growth',
  planStatus: 'active',
  aiUsageThisMonth: 0,
  aiResetAt: futureReset,
  exportUsageThisMonth: 0,
  usageResetAt: futureReset,
};

function assertRoleNotAllowed(error: unknown) {
  assert.ok(error instanceof errors.PolicyError);
  assert.equal((error as any).details.code, 'ROLE_NOT_ALLOWED');
  return true;
}

test('plan-access rejects the viewer role for AI and exports before checking the plan', async () => {
  // A starter plan would answer PLAN_FEATURE_UNAVAILABLE: the role must win.
  const starter = { plan: 'starter', planStatus: 'active' };

  await withStrapi(createStrapiMock('viewer', starter), async () => {
    await assert.rejects(() => planAccess.authorizeAi(1, 'project-1'), assertRoleNotAllowed);
    await assert.rejects(() => planAccess.authorizeExport(1, 'project-1'), assertRoleNotAllowed);
    await assert.rejects(() => planAccess.consumeAiUsage(1, 'project-1'), assertRoleNotAllowed);
    await assert.rejects(() => planAccess.consumeExportUsage(1, 'project-1'), assertRoleNotAllowed);
  });
});

test('plan-access lets the manager use AI and exports', async () => {
  await withStrapi(createStrapiMock('manager', growthOrganization), async () => {
    const ai = await planAccess.authorizeAi(1, 'project-1');
    const exportAccess = await planAccess.authorizeExport(1, 'project-1');

    assert.equal(ai.allowed, true);
    assert.equal(exportAccess.allowed, true);
  });
});

test('plan-access lets the viewer authorize a report (reading is not an action)', async () => {
  await withStrapi(createStrapiMock('viewer', growthOrganization), async () => {
    const result = await planAccess.authorizeReport(1, 'project-1', 'qaStatusSummary');

    assert.equal(result.allowed, true);
  });
});

test('plan-access exposes plan codes for AI and exports', async () => {
  await withStrapi(createStrapiMock('manager', { plan: 'starter', planStatus: 'active' }), async () => {
    await assert.rejects(
      () => planAccess.authorizeAi(1, 'project-1'),
      (error: unknown) => {
        assert.ok(error instanceof errors.PolicyError);
        assert.equal((error as any).details.code, 'PLAN_FEATURE_UNAVAILABLE');
        return true;
      },
    );
  });

  await withStrapi(
    createStrapiMock('owner', { ...growthOrganization, aiUsageThisMonth: 100000, exportUsageThisMonth: 100000 }),
    async () => {
      await assert.rejects(
        () => planAccess.authorizeAi(1, 'project-1'),
        (error: unknown) => {
          assert.equal((error as any).details?.code, 'AI_LIMIT_REACHED');
          assert.match((error as Error).message, /límite mensual de IA/);
          return true;
        },
      );
      await assert.rejects(
        () => planAccess.authorizeExport(1, 'project-1'),
        (error: unknown) => {
          assert.equal((error as any).details?.code, 'EXPORT_LIMIT_REACHED');
          assert.match((error as Error).message, /límite mensual de exportaciones/);
          return true;
        },
      );
    },
  );
});

// Proyecto archivado = solo lectura: la IA con proyecto consume cupo y guarda resultados.
function createArchivedStrapiMock(roleCode: string, organization: Record<string, unknown>) {
  const mock = createStrapiMock(roleCode, organization) as any;
  const documents = mock.documents.bind(mock);
  mock.documents = (uid: string) => uid === 'api::project.project'
    ? { findFirst: async () => ({ documentId: 'project-1', archivedAt: '2026-01-01T00:00:00.000Z', organization: { documentId: 'org-1', ...organization } }) }
    : documents(uid);
  return mock;
}

test('plan-access rechaza la IA en un proyecto archivado con PROJECT_ARCHIVED, pero deja exportar y ver reportes', async () => {
  await withStrapi(createArchivedStrapiMock('manager', growthOrganization), async () => {
    await assert.rejects(() => planAccess.authorizeAi(1, 'project-1'), (error: any) => {
      assert.equal(error.status, 409);
      assert.equal(error.details.code, 'PROJECT_ARCHIVED');
      return true;
    });
    assert.equal((await planAccess.authorizeExport(1, 'project-1')).allowed, true);
    assert.equal((await planAccess.authorizeReport(1, 'project-1', 'qaStatusSummary')).allowed, true);
  });
});

test('plan-access da prioridad al rol: un viewer recibe ROLE_NOT_ALLOWED aunque el proyecto esté archivado', async () => {
  await withStrapi(createArchivedStrapiMock('viewer', growthOrganization), async () => {
    await assert.rejects(() => planAccess.authorizeAi(1, 'project-1'), assertRoleNotAllowed);
  });
});
