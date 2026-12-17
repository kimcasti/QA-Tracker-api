import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createTestCaseController } from './test-case';
import { fixture, context } from '../../../utils/tenant-test-fixture';

function createCtx(data: Record<string, unknown>, userId = 8) {
  return {
    state: {
      user: {
        id: userId,
      },
    },
    request: {
      body: {
        data,
      },
    },
    params: {},
    body: undefined as unknown,
  };
}

test('test-case create requires a functionality linked to the selected project', async () => {
  let limitCheckCount = 0;

  const controller = createTestCaseController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::functionality.functionality') {
          return {
            findFirst: async () => null,
          };
        }

        if (uid === 'api::test-case.test-case') {
          return {
            create: async () => ({ documentId: 'tc-1' }),
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
      service() {
        throw new Error('service() should not be called in this test');
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getOrganizationDocumentIdFromPayload: async () => 'org-1',
      assertOrganizationLimitAvailable: async () => {
        limitCheckCount += 1;
      },
    },
  });

  const ctx = createCtx({
    title: 'Caso login',
    project: 'proj-1',
    functionality: 'AUTH-99',
  });

  await assert.rejects(() => controller.create(ctx as any), (error: unknown) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.equal((error as Error).message, 'Test case functionality is required.');
    return true;
  });

  assert.equal(limitCheckCount, 0);
});

test('test-case create stops when the plan limit is reached', async () => {
  let createdPayload: Record<string, unknown> | null = null;

  const controller = createTestCaseController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::functionality.functionality') {
          return {
            findFirst: async ({ filters }: Record<string, any>) =>
              filters?.documentId === 'func-1' ? { documentId: 'func-1' } : null,
          };
        }

        if (uid === 'api::test-case.test-case') {
          return {
            create: async (input: Record<string, unknown>) => {
              createdPayload = input;
              return { documentId: 'tc-2' };
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
      service() {
        throw new Error('service() should not be called in this test');
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getOrganizationDocumentIdFromPayload: async () => 'org-1',
      assertOrganizationLimitAvailable: async () => {
        throw new errors.ForbiddenError('Test case limit reached.');
      },
    },
  });

  const ctx = createCtx({
    title: 'Caso login',
    project: 'proj-1',
    functionality: 'func-1',
  });

  await assert.rejects(() => controller.create(ctx as any), (error: unknown) => {
    assert.ok(error instanceof errors.ForbiddenError);
    assert.equal((error as Error).message, 'Test case limit reached.');
    return true;
  });

  assert.equal(createdPayload, null);
});

test('test-case create resolves functionality by code and persists normalized payload', async () => {
  let createdPayload: Record<string, any> | null = null;

  const controller = createTestCaseController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::functionality.functionality') {
          return {
            findFirst: async ({ filters }: Record<string, any>) => {
              if (filters?.documentId === 'AUTH-01') {
                return null;
              }

              if (filters?.code === 'AUTH-01') {
                return { documentId: 'func-auth-01' };
              }

              return null;
            },
          };
        }

        if (uid === 'api::test-case.test-case') {
          return {
            create: async (input: Record<string, unknown>) => {
              createdPayload = input;
              return { documentId: 'tc-3', title: 'Caso login' };
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
      service() {
        throw new Error('service() should not be called in this test');
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getOrganizationDocumentIdFromPayload: async () => null,
      assertOrganizationLimitAvailable: async () => ({ effectivePlan: 'starter' }),
    },
  });

  const ctx = createCtx({
    title: 'Caso login',
    description: 'Valida acceso',
    project: { documentId: 'proj-1' },
    functionality: 'AUTH-01',
    priority: 'high',
    automationStatus: 'automated',
    automationType: 'ui',
    automationTool: 'playwright',
    automationReference: 'tests/auth/login.spec.ts',
    automationOwner: 'Equipo QA',
    lastAutomationStatus: 'passed',
    lastAutomationRunAt: '2026-06-17T15:00:00.000Z',
  });

  await controller.create(ctx as any);

  assert.deepEqual(createdPayload?.data, {
    title: 'Caso login',
    description: 'Valida acceso',
    preconditions: '',
    testSteps: '',
    expectedResult: '',
    testType: 'functional',
    priority: 'high',
    isAutomated: true,
    automationStatus: 'automated',
    automationType: 'ui',
    automationTool: 'playwright',
    automationReference: 'tests/auth/login.spec.ts',
    automationOwner: 'Equipo QA',
    lastAutomationStatus: 'passed',
    lastAutomationRunAt: '2026-06-17T15:00:00.000Z',
    sortOrder: 0,
    organization: 'org-1',
    project: 'proj-1',
    functionality: 'func-auth-01',
  });
  assert.deepEqual(ctx.body, {
    data: { documentId: 'tc-3', title: 'Caso login' },
  });
});

test('test-case reorder updates only the requested sort orders for the same functionality', async () => {
  const updates: Array<Record<string, any>> = [];
  const records = {
    'tc-1': {
      documentId: 'tc-1',
      sortOrder: 0,
      organization: { documentId: 'org-1' },
      project: { documentId: 'proj-1' },
      functionality: { documentId: 'func-1' },
    },
    'tc-2': {
      documentId: 'tc-2',
      sortOrder: 1,
      organization: { documentId: 'org-1' },
      project: { documentId: 'proj-1' },
      functionality: { documentId: 'func-1' },
    },
  };
  const controller = createTestCaseController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::organization-membership.organization-membership') {
          return { findMany: async () => [{
            organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' },
          }] };
        }
        // La política comprueba que el proyecto no esté archivado.
        if (uid === 'api::project.project') return { findOne: async () => ({ documentId: 'proj-1' }) };
        if (uid !== 'api::test-case.test-case') throw new Error(`Unexpected uid: ${uid}`);
        return {
          findOne: async ({ documentId }: { documentId: keyof typeof records }) => records[documentId],
          update: async (input: Record<string, any>) => {
            updates.push(input);
            return { documentId: input.documentId, ...input.data };
          },
        };
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getOrganizationDocumentIdFromPayload: async () => 'org-1',
    },
  });

  const ctx = createCtx({
    items: [
      { documentId: 'tc-1', sortOrder: 1 },
      { documentId: 'tc-2', sortOrder: 0 },
    ],
  });

  await controller.reorder(ctx as any);

  assert.deepEqual(
    updates.map(item => ({ documentId: item.documentId, data: item.data })),
    [
      {
        documentId: 'tc-1',
        data: { sortOrder: 1, organization: 'org-1', project: 'proj-1', functionality: 'func-1' },
      },
      {
        documentId: 'tc-2',
        data: { sortOrder: 0, organization: 'org-1', project: 'proj-1', functionality: 'func-1' },
      },
    ],
  );
});

test('test-case reorder rejects cases from different functionalities', async () => {
  const controller = createTestCaseController({
    strapi: {
      documents(uid: string) {
        if (uid !== 'api::test-case.test-case') throw new Error(`Unexpected uid: ${uid}`);
        return {
          findOne: async ({ documentId }: { documentId: string }) => ({
            documentId,
            organization: { documentId: 'org-1' },
            project: { documentId: 'proj-1' },
            functionality: { documentId: documentId === 'tc-1' ? 'func-1' : 'func-2' },
          }),
          update: async () => {
            throw new Error('update() should not be called for mixed functionalities');
          },
        };
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getOrganizationDocumentIdFromPayload: async () => 'org-1',
    },
  });

  const ctx = createCtx({
    items: [
      { documentId: 'tc-1', sortOrder: 1 },
      { documentId: 'tc-2', sortOrder: 0 },
    ],
  });

  await assert.rejects(() => controller.reorder(ctx as any), (error: unknown) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.equal(
      (error as Error).message,
      'All reordered test cases must belong to the same project, organization and functionality.',
    );
    return true;
  });
});

test('test-case delete removes the document using documentId', async () => {
  const deletedInputs: Array<Record<string, unknown>> = [];

  const controller = createTestCaseController({
    strapi: {
      documents(uid: string) {
        if (uid !== 'api::test-case.test-case') throw new Error(`Unexpected uid: ${uid}`);
        return {
          findOne: async ({ documentId }: { documentId: string }) => ({
            documentId,
            organization: { documentId: 'org-1' },
            project: { documentId: 'proj-1' },
            functionality: { documentId: 'func-1' },
          }),
          delete: async (input: Record<string, unknown>) => {
            deletedInputs.push(input);
            return { documentId: input.documentId };
          },
        };
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getOrganizationDocumentIdFromPayload: async () => 'org-1',
    },
  });

  const ctx = createCtx({});
  ctx.params = { id: 'tc-9' };

  await controller.delete(ctx as any);

  assert.deepEqual(deletedInputs, [{ documentId: 'tc-9' }]);
  assert.deepEqual(ctx.body, {
    data: { documentId: 'tc-9' },
  });
});

test('test-case PUT with a single field resolves the stored organization and saves only that field', async () => {
  const f = fixture();
  const stored: Record<string, any> = {
    documentId: 'own', sortOrder: 3,
    organization: { documentId: 'A' }, project: { documentId: 'pA', key: 'PA' }, functionality: { documentId: 'fn-1', code: 'F-1' },
  };
  const updates: Array<Record<string, any>> = [];
  const base = f.strapi.documents;
  f.strapi.documents = (uid: string) => uid === 'api::test-case.test-case'
    ? {
        // Like Strapi: a relation only comes back when the populate asks for it.
        findOne: async ({ populate }: any) => Object.fromEntries(Object.entries(stored).filter(([key]) => !['organization', 'project', 'functionality'].includes(key) || populate?.[key])),
        update: async (input: Record<string, any>) => { updates.push(input); return { documentId: 'own' }; },
      }
    : base(uid);
  const controller = createTestCaseController({ strapi: f.strapi });
  const ctx: any = { ...context('own', { title: 'Nuevo titulo' }), body: undefined };

  await controller.update(ctx);

  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].data, {
    title: 'Nuevo titulo', organization: 'A', project: 'pA', functionality: 'fn-1',
  });
});
