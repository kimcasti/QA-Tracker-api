// PUT /projects/:documentId/context: guarda solo el contexto del proyecto, para el designer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectController } from './project';

function harness(role: string, project: Record<string, any> = {}) {
  const state = { updates: [] as any[] };
  const projects: Record<string, any> = {
    p1: {
      documentId: 'p1', name: 'Portal', contractNumber: 'C-1', currency: 'USD', purpose: 'Antes', coreRequirements: ['a'],
      businessRules: 'Reglas', applicationType: null, designSystem: null, aiProjectInsightsContextHash: 'abcdef12',
      organization: { documentId: 'org1' }, archivedAt: null, ...project,
    },
    other: { documentId: 'other', organization: { documentId: 'org2' }, archivedAt: null },
  };
  const strapi: any = {
    getModel: () => ({ attributes: {} }),
    contentType: () => ({ kind: 'collectionType' }),
    db: { query: () => ({ findOne: async () => ({ email: 'user@example.test' }) }) },
    documents: (uid: string) => ({
      findMany: async () => uid.includes('organization-membership')
        ? [{ documentId: 'm1', isActive: true, organization: { documentId: 'org1' }, organizationRole: { code: role } }]
        : [{ workspaceProjectDocumentIds: ['p1'] }],
      findFirst: async () => null,
      findOne: async ({ documentId }: any) => structuredClone(projects[documentId] ?? null),
      update: async ({ documentId, data }: any) => {
        state.updates.push({ documentId, data });
        Object.assign(projects[documentId], data);
        return structuredClone(projects[documentId]);
      },
    }),
  };
  const controller = createProjectController({
    strapi,
    dependencies: { assertOrganizationFeatureAvailable: async () => ({}) as any },
  });
  const call = async (data: unknown, documentId = 'p1') => {
    const ctx: any = { state: { user: { id: 7 } }, params: { documentId }, query: {}, request: { method: 'PUT', body: { data } } };
    await controller.saveContext(ctx);
    return ctx.body;
  };
  return { state, call };
}

const isValidation = (error: any) => error.name === 'ValidationError';

test('designer saves every context field and only those are written', async () => {
  const { state, call } = harness('designer');
  const designSystem = { library: 'custom', version: ' 5.2 ', customLibrary: 'Mi librería' };
  const body = await call({
    purpose: 'Nuevo propósito', coreRequirements: ['r1', 'r2'], businessRules: 'Nuevas reglas', applicationType: 'web', designSystem,
  });
  const clean = { library: 'custom', version: '5.2', customLibrary: 'Mi librería' };
  assert.deepEqual(body, {
    data: {
      documentId: 'p1', purpose: 'Nuevo propósito', coreRequirements: ['r1', 'r2'], businessRules: 'Nuevas reglas',
      applicationType: 'web', designSystem: clean,
    },
  });
  assert.equal(state.updates.length, 1);
  assert.deepEqual(Object.keys(state.updates[0].data).sort(), ['applicationType', 'businessRules', 'coreRequirements', 'designSystem', 'purpose']);
});

test('only the present keys are saved', async () => {
  const { state, call } = harness('designer');
  const body = await call({ purpose: 'Solo propósito' });
  assert.deepEqual(state.updates, [{ documentId: 'p1', data: { purpose: 'Solo propósito' } }]);
  assert.equal(body.data.purpose, 'Solo propósito');
  assert.deepEqual(body.data.coreRequirements, ['a']);
});

test('each field can be saved on its own and nullable ones can be cleared', async () => {
  const { state, call } = harness('designer');
  await call({ coreRequirements: ['x'] });
  await call({ businessRules: null });
  await call({ applicationType: null });
  await call({ designSystem: null });
  assert.deepEqual(state.updates.map((u) => Object.keys(u.data)), [['coreRequirements'], ['businessRules'], ['applicationType'], ['designSystem']]);
  assert.deepEqual(state.updates[2].data, { applicationType: null });
  assert.deepEqual(state.updates[3].data, { designSystem: null });
});

test('context hashes and commercial data are never written or returned', async () => {
  const { state, call } = harness('designer');
  const body = await call({ purpose: 'P', applicationType: 'web' });
  assert.equal('aiProjectInsightsContextHash' in state.updates[0].data, false);
  assert.deepEqual(Object.keys(body.data).sort(), ['applicationType', 'businessRules', 'coreRequirements', 'designSystem', 'documentId', 'purpose']);
  assert.equal(JSON.stringify(body).includes('C-1'), false);
});

test('a manager (and an owner) can use the same endpoint', async () => {
  for (const role of ['manager', 'owner']) {
    const { call } = harness(role);
    assert.equal((await call({ purpose: 'P' })).data.documentId, 'p1');
  }
});

for (const role of ['developer', 'viewer']) {
  test(`${role} is rejected with ROLE_NOT_ALLOWED and nothing is written`, async () => {
    const { state, call } = harness(role);
    await assert.rejects(call({ purpose: 'P' }), (error: any) => {
      assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
      return true;
    });
    assert.equal(state.updates.length, 0);
  });
}

test('a project of another organization is rejected', async () => {
  const { state, call } = harness('designer');
  await assert.rejects(call({ purpose: 'P' }, 'other'), /Cross-organization/);
  assert.equal(state.updates.length, 0);
});

test('an archived project is rejected', async () => {
  const { state, call } = harness('designer', { archivedAt: '2026-01-01T00:00:00.000Z' });
  await assert.rejects(call({ purpose: 'P' }), /archiv/i);
  assert.equal(state.updates.length, 0);
});

test('an empty payload or a key outside the list is a ValidationError', async () => {
  const { state, call } = harness('designer');
  for (const data of [{}, undefined, [], 'x', { name: 'Otro' }, { purpose: 'P', contractNumber: 'X' }, { aiWireframeBrief: 'x' },
    { purpose: 'P', aiProjectInsightsContextHash: 'abcdef12' }, { environments: [] }]) {
    await assert.rejects(call(data), isValidation, JSON.stringify(data));
  }
  // `organization` la frena antes la política de tenant (Forbidden); en cualquier caso no se escribe.
  await assert.rejects(call({ organization: 'org2' }));
  assert.equal(state.updates.length, 0);
});

test('an invalid applicationType or design system is a ValidationError without writing', async () => {
  const { state, call } = harness('designer');
  await assert.rejects(call({ purpose: 'P', applicationType: 'nope' }), isValidation);
  await assert.rejects(call({ purpose: 'P', designSystem: { library: 'nope' } }), isValidation);
  assert.equal(state.updates.length, 0);
});
