// Roles colaboradores en bocetos: ambos listan; solo el designer (y los roles de gestion) genera;
// el designer tambien elimina, developer no; el cobro de IA usa WIREFRAME_CREATE_ROLES.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTenantAccessPolicy } from '../../../policies/tenant-access';
import { createWireframeSketchesService } from './wireframe-sketches';
import { WIREFRAME_CREATE_ROLES } from '../../../utils/access';

const requestId = '00000000-0000-4000-8000-000000000001';
const raw = { screens: [{ title: 'Login', blocks: [{ type: 'buttons', items: [{ label: 'Entrar', primary: true }] }] }] };

function fixture(role: string) {
  const f = { rows: [] as any[], aiCalls: 0, authorizeCalls: [] as unknown[][], consumeCalls: [] as unknown[][] };
  const project = { id: 1, documentId: 'project1', name: 'Reservas', aiWireframeBrief: 'Una reserva con aprobación', organization: { documentId: 'org1' } };
  const authorize = createTenantAccessPolicy({
    getUserMemberships: async () => [{ organization: { documentId: 'org1' }, organizationRole: { code: role } }],
    getAllowedOrganizationDocumentIds: () => ['org1'], getAllowedAccessRoleCodes: () => [role],
    getUserMembershipAccessError: async () => 'denied',
    getUserProjectAccessScope: async () => ({ restrictedOrganizationDocumentIds: [], unrestrictedOrganizationDocumentIds: ['org1'], allowedProjectDocumentIds: [] }),
    getOrganizationDocumentIdFromEntity: async () => 'org1', getProjectDocumentIdFromEntity: async () => 'project1',
    getOrganizationDocumentIdFromPayload: async () => null, getProjectDocumentIdFromPayload: async () => null,
  } as any);
  const match = (row: any, where: any) => Object.entries(where || {}).every(([key, value]) => row[key] === value);
  const repository: any = {
    findOne: async ({ where }: any) => structuredClone(f.rows.find(row => match(row, where)) || null),
    findMany: async ({ where }: any) => structuredClone(f.rows.filter(row => match(row, where))),
    create: async ({ data }: any) => { f.rows.push({ id: f.rows.length + 1, ...structuredClone(data) }); return structuredClone(f.rows[f.rows.length - 1]); },
    delete: async ({ where }: any) => { const index = f.rows.findIndex(row => match(row, where)); return index < 0 ? null : f.rows.splice(index, 1)[0]; },
  };
  const strapi: any = {
    documents: () => ({ findOne: async () => structuredClone(project) }),
    db: { query: () => repository },
    service: () => ({
      authorizeAi: async (...args: unknown[]) => { f.authorizeCalls.push(args); },
      consumeAiUsage: async (...args: unknown[]) => { f.consumeCalls.push(args); },
    }),
  };
  const requestJson = async () => { f.aiCalls++; return raw; };
  return { f, options: { strapi, authorize, requestJson } };
}

const roleNotAllowed = (error: any) => { assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED'); return true; };

for (const role of ['developer', 'designer']) {
  test(`${role} can list the project sketches`, async () => {
    const { options } = fixture(role);
    assert.deepEqual(await createWireframeSketchesService(options).list(7, 'project1'), { versions: [] });
  });

}

const savedSketch = { id: 1, requestKey: requestId, projectKey: 'project1', organizationKey: 'org1', generatedAt: new Date().toISOString(), spec: raw };

test('developer cannot delete a sketch', async () => {
  const { f, options } = fixture('developer');
  f.rows.push({ ...savedSketch });
  await assert.rejects(createWireframeSketchesService(options).remove(7, 'project1', requestId), roleNotAllowed);
  assert.equal(f.rows.length, 1);
});

test('designer deletes a sketch', async () => {
  const { f, options } = fixture('designer');
  f.rows.push({ ...savedSketch });
  await createWireframeSketchesService(options).remove(7, 'project1', requestId);
  assert.equal(f.rows.length, 0);
});

test('developer cannot generate a sketch: no AI call, no write, no charge', async () => {
  const { f, options } = fixture('developer');
  await assert.rejects(createWireframeSketchesService(options).generate(7, { projectId: 'project1', requestId }), roleNotAllowed);
  assert.equal(f.aiCalls, 0);
  assert.equal(f.rows.length, 0);
  assert.equal(f.consumeCalls.length, 0);
});

test('designer generates a sketch and AI authorization and charge use WIREFRAME_CREATE_ROLES', async () => {
  const { f, options } = fixture('designer');
  const version = await createWireframeSketchesService(options).generate(7, { projectId: 'project1', requestId });
  assert.equal(version.id, requestId);
  assert.equal(f.rows.length, 1);
  assert.deepEqual(f.authorizeCalls, [[7, 'project1', WIREFRAME_CREATE_ROLES]]);
  assert.deepEqual(f.consumeCalls, [[7, 'project1', 1, WIREFRAME_CREATE_ROLES]]);
});

test('a manager still generates and deletes sketches', async () => {
  const { f, options } = fixture('manager');
  const service = createWireframeSketchesService(options);
  await service.generate(7, { projectId: 'project1', requestId });
  await service.remove(7, 'project1', requestId);
  assert.equal(f.rows.length, 0);
});
