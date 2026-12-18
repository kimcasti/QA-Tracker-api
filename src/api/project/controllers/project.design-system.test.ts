// PUT /projects/:documentId/design-system: guarda solo el sistema de diseño, para el designer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectController } from './project';

function harness(role: string, project: Record<string, any> = {}) {
  const state = { updates: [] as any[] };
  const projects: Record<string, any> = {
    p1: { documentId: 'p1', name: 'Portal', designSystem: null, organization: { documentId: 'org1' }, archivedAt: null, ...project },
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
    await controller.saveDesignSystem(ctx);
    return ctx.body;
  };
  return { state, call };
}

test('designer saves the design system and only that field is updated', async () => {
  const { state, call } = harness('designer');
  const body = await call({ designSystem: { library: 'custom', version: ' 5.2 ', customLibrary: 'Mi librería' } });
  assert.deepEqual(body, { data: { documentId: 'p1', designSystem: { library: 'custom', version: '5.2', customLibrary: 'Mi librería' } } });
  assert.deepEqual(state.updates, [{ documentId: 'p1', data: { designSystem: { library: 'custom', version: '5.2', customLibrary: 'Mi librería' } } }]);
});

test('designer can clear the design system with null', async () => {
  const { state, call } = harness('designer', { designSystem: { library: 'custom', version: null, customLibrary: 'X' } });
  const body = await call({ designSystem: null });
  assert.deepEqual(body.data, { documentId: 'p1', designSystem: null });
  assert.equal(state.updates.length, 1);
});

test('a manager (and an owner) can use the same endpoint', async () => {
  for (const role of ['manager', 'owner']) {
    const { call } = harness(role);
    assert.equal((await call({ designSystem: null })).data.documentId, 'p1');
  }
});

for (const role of ['developer', 'viewer']) {
  test(`${role} is rejected with 403 and nothing is written`, async () => {
    const { state, call } = harness(role);
    await assert.rejects(call({ designSystem: null }), (error: any) => {
      assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
      return true;
    });
    assert.equal(state.updates.length, 0);
  });
}

test('a project of another organization is rejected', async () => {
  const { state, call } = harness('designer');
  await assert.rejects(call({ designSystem: null }, 'other'), /Cross-organization/);
  assert.equal(state.updates.length, 0);
});

test('an archived project is rejected', async () => {
  const { state, call } = harness('designer', { archivedAt: '2026-01-01T00:00:00.000Z' });
  await assert.rejects(call({ designSystem: null }), /archiv/i);
  assert.equal(state.updates.length, 0);
});

test('any extra or missing key is a ValidationError', async () => {
  const { state, call } = harness('designer');
  const valid = { library: 'custom', customLibrary: 'X' };
  for (const data of [{ designSystem: valid, name: 'Otro' }, { designSystem: valid, aiWireframeBrief: 'x' }, { name: 'Otro' }, {}, undefined, []]) {
    await assert.rejects(call(data), (error: any) => error.name === 'ValidationError', JSON.stringify(data));
  }
  assert.equal(state.updates.length, 0);
});

test('an invalid design system uses the same validation as the project update', async () => {
  const { state, call } = harness('designer');
  const invalid = [
    'antd', { library: 'nope' }, { library: 'custom' }, { library: 'custom', customLibrary: '<script>' },
    { library: 'custom', customLibrary: 'X', extra: 1 }, { library: 'custom', customLibrary: 'X', version: '!!' }, [],
  ];
  for (const designSystem of invalid) {
    await assert.rejects(call({ designSystem }), (error: any) => error.name === 'ValidationError', JSON.stringify(designSystem));
  }
  assert.equal(state.updates.length, 0);
});
