// PUT /projects/:documentId/wireframe-brief: guarda solo el brief y su hash, para el designer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectController } from './project';

const HASH = 'a1b2c3d4e5f60718';

function harness(role: string, project: Record<string, any> = {}) {
  const state = { updates: [] as any[], featureChecks: 0 };
  const projects: Record<string, any> = {
    p1: { documentId: 'p1', name: 'Portal', aiWireframeBrief: 'viejo', organization: { documentId: 'org1' }, archivedAt: null, ...project },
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
    dependencies: { assertOrganizationFeatureAvailable: async () => { state.featureChecks += 1; return {} as any; } },
  });
  const call = async (data: unknown, documentId = 'p1') => {
    const ctx: any = { state: { user: { id: 7 } }, params: { documentId }, query: {}, request: { method: 'PUT', body: { data } } };
    await controller.saveWireframeBrief(ctx);
    return ctx.body;
  };
  return { state, call, projects };
}

test('designer saves the brief and only those two fields are updated', async () => {
  const { state, call } = harness('designer');
  const body = await call({ aiWireframeBrief: 'Nuevo brief', aiWireframeBriefContextHash: HASH });
  assert.deepEqual(body, { data: { documentId: 'p1', aiWireframeBrief: 'Nuevo brief', aiWireframeBriefContextHash: HASH } });
  assert.deepEqual(state.updates, [{ documentId: 'p1', data: { aiWireframeBrief: 'Nuevo brief', aiWireframeBriefContextHash: HASH } }]);
  assert.equal(state.featureChecks, 1);
});

test('designer can clear the brief and the hash is cleared with it', async () => {
  const { state, call } = harness('designer');
  const body = await call({ aiWireframeBrief: '', aiWireframeBriefContextHash: null });
  assert.deepEqual(body.data, { documentId: 'p1', aiWireframeBrief: '', aiWireframeBriefContextHash: '' });
  assert.equal(state.featureChecks, 0);
});

test('a manager (and an owner) can use the same endpoint', async () => {
  for (const role of ['manager', 'owner']) {
    const { call } = harness(role);
    assert.equal((await call({ aiWireframeBrief: 'x', aiWireframeBriefContextHash: HASH })).data.aiWireframeBrief, 'x');
  }
});

for (const role of ['developer', 'viewer']) {
  test(`${role} is rejected and nothing is written`, async () => {
    const { state, call } = harness(role);
    await assert.rejects(call({ aiWireframeBrief: 'x', aiWireframeBriefContextHash: HASH }), (error: any) => {
      assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
      return true;
    });
    assert.equal(state.updates.length, 0);
  });
}

test('a project of another organization is rejected', async () => {
  const { state, call } = harness('designer');
  await assert.rejects(call({ aiWireframeBrief: 'x' }, 'other'), /Cross-organization/);
  assert.equal(state.updates.length, 0);
});

test('an archived project is rejected', async () => {
  const { state, call } = harness('designer', { archivedAt: '2026-01-01T00:00:00.000Z' });
  await assert.rejects(call({ aiWireframeBrief: 'x', aiWireframeBriefContextHash: HASH }), /archiv/i);
  assert.equal(state.updates.length, 0);
});

test('any extra key is a ValidationError', async () => {
  const { state, call } = harness('designer');
  for (const extra of [{ name: 'Otro' }, { aiProjectInsights: 'x' }, { archivedAt: null }, { documentId: 'other' }]) {
    await assert.rejects(call({ aiWireframeBrief: 'x', aiWireframeBriefContextHash: HASH, ...extra }), (error: any) => error.name === 'ValidationError');
  }
  // Reasignar la organización lo frena antes la política de tenant.
  await assert.rejects(call({ aiWireframeBrief: 'x', organization: 'org2' }), (error: any) => ['ValidationError', 'ForbiddenError'].includes(error.name));
  await assert.rejects(call(undefined), (error: any) => error.name === 'ValidationError');
  await assert.rejects(call([]), (error: any) => error.name === 'ValidationError');
  assert.equal(state.updates.length, 0);
});

test('the brief accepts 30000 characters and rejects 30001 or a non-text value', async () => {
  const { state, call } = harness('designer');
  await call({ aiWireframeBrief: 'a'.repeat(30000), aiWireframeBriefContextHash: HASH });
  assert.equal(state.updates.length, 1);
  await assert.rejects(call({ aiWireframeBrief: 'a'.repeat(30001), aiWireframeBriefContextHash: HASH }), (error: any) => error.name === 'ValidationError');
  for (const value of [undefined, null, 5, ['x']]) {
    await assert.rejects(call({ aiWireframeBrief: value, aiWireframeBriefContextHash: HASH }), (error: any) => error.name === 'ValidationError');
  }
  assert.equal(state.updates.length, 1);
});

test('the hash must be short text or null', async () => {
  const { state, call } = harness('designer');
  for (const hash of [5, {}, 'h'.repeat(65)]) {
    await assert.rejects(call({ aiWireframeBrief: 'x', aiWireframeBriefContextHash: hash }), (error: any) => error.name === 'ValidationError');
  }
  assert.equal(state.updates.length, 0);
  await call({ aiWireframeBrief: 'x' });
  assert.equal(state.updates[0].data.aiWireframeBriefContextHash, '');
});
