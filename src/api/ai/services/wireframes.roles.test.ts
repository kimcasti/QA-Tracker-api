// Roles colaboradores en wireframes: ambos listan; solo el designer (y los roles de gestion) genera
// uno nuevo, lo revisa y lo elimina; developer no; el cobro de IA usa WIREFRAME_CREATE_ROLES.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTenantAccessPolicy } from '../../../policies/tenant-access';
import { createWireframesService } from './wireframes';
import { authorizeWireframeProject } from './wireframe-scope';
import { WIREFRAME_CREATE_ROLES } from '../../../utils/access';

const requestId = '00000000-0000-4000-8000-000000000001';
const sourceId = '00000000-0000-4000-8000-000000000002';
const png = 'data:image/png;base64,iVBORw0KGgo=';

function fixture(role: string) {
  const f = { rows: [] as any[], writes: 0, authorizeCalls: [] as unknown[][], consumeCalls: [] as unknown[][], jobs: [] as Array<() => Promise<void>> };
  const project = { id: 1, documentId: 'project1', name: 'Reservas', aiWireframeBrief: 'Una reserva con aprobación', organization: { documentId: 'org1' } };
  const authorize = createTenantAccessPolicy({
    getUserMemberships: async () => [{ organization: { documentId: 'org1' }, organizationRole: { code: role } }],
    getAllowedOrganizationDocumentIds: () => ['org1'], getAllowedAccessRoleCodes: () => [role],
    getUserMembershipAccessError: async () => 'denied',
    getUserProjectAccessScope: async () => ({ restrictedOrganizationDocumentIds: [], unrestrictedOrganizationDocumentIds: ['org1'], allowedProjectDocumentIds: [] }),
    getOrganizationDocumentIdFromEntity: async () => 'org1', getProjectDocumentIdFromEntity: async () => 'project1',
    getOrganizationDocumentIdFromPayload: async () => null, getProjectDocumentIdFromPayload: async () => null,
  } as any);
  const match = (row: any, where: any) => Object.entries(where || {}).every(([key, value]) => value === null ? row[key] == null : row[key] === value);
  const repository: any = {
    findMany: async ({ where }: any) => structuredClone(f.rows.filter(row => match(row, where))),
    findOne: async ({ where }: any) => structuredClone(f.rows.find(row => match(row, where)) || null),
    create: async ({ data }: any) => { f.writes++; const row = { id: f.rows.length + 1, ...structuredClone(data) }; f.rows.push(row); return structuredClone(row); },
    updateMany: async ({ where, data }: any) => {
      const rows = f.rows.filter(row => match(row, where));
      for (const row of rows) { f.writes++; Object.assign(row, structuredClone(data)); }
      return { count: rows.length };
    },
  };
  const strapi: any = {
    documents: () => ({ findOne: async () => structuredClone(project) }),
    db: { query: () => repository, transaction: async (callback: any) => callback({}) },
    service: () => ({
      authorizeAi: async (...args: unknown[]) => { f.authorizeCalls.push(args); return true; },
      consumeAiUsage: async (...args: unknown[]) => { f.consumeCalls.push(args); },
    }),
  };
  const provider = () => ({
    generate: async (input: any) => {
      await input.beforeGenerate();
      await input.onProject('projects/123');
      const screens = [] as any[];
      for (let index = 1; index <= 5; index += 1) {
        const screen = { screenName: `projects/123/screens/s${index}`, title: `Pantalla ${index}`, imageDataUrl: png };
        await input.onScreen(screen);
        screens.push(screen);
      }
      return { projectName: 'projects/123', screens };
    },
  });
  return { f, project, options: { strapi, authorize, configured: () => true, provider, schedule: (job: () => Promise<void>) => { f.jobs.push(job); } } };
}

const roleNotAllowed = (error: any) => { assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED'); return true; };
const generateInput = { projectId: 'project1', confirmedExternalSend: true, requestId };
const revisionInput = { projectId: 'project1', confirmedExternalSend: true, requestId: sourceId, operation: 'revision', sourceVersionId: requestId };

for (const role of ['developer', 'designer']) {
  test(`${role} can list the project wireframes`, async () => {
    const { options } = fixture(role);
    assert.deepEqual(await createWireframesService(options).list(7, 'project1'), { configured: true, versions: [] });
  });

}

test('developer can neither revise nor delete a wireframe', async () => {
  const { f, options } = fixture('developer');
  const service = createWireframesService(options);
  await assert.rejects(service.generate(7, revisionInput), roleNotAllowed);
  await assert.rejects(service.remove(7, 'project1', requestId), roleNotAllowed);
  assert.equal(f.writes, 0);
  assert.equal(f.jobs.length, 0);
  assert.equal(f.authorizeCalls.length, 0);
});

test('designer revises the latest wireframe and the AI charge is made with WIREFRAME_CREATE_ROLES', async () => {
  const { f, options } = fixture('designer');
  const service = createWireframesService(options);
  await service.generate(7, generateInput);
  await f.jobs.shift()!();
  f.consumeCalls.length = 0;
  f.authorizeCalls.length = 0;
  const version = await service.generate(7, revisionInput);
  assert.equal(version.status, 'generating');
  assert.deepEqual(f.authorizeCalls, [[7, 'project1', WIREFRAME_CREATE_ROLES]]);
  await f.jobs.shift()!();
  assert.deepEqual(f.consumeCalls, [[7, 'project1', 1, WIREFRAME_CREATE_ROLES]]);
});

test('designer deletes a wireframe version', async () => {
  const { f, options } = fixture('designer');
  const service = createWireframesService(options);
  await service.generate(7, generateInput);
  await f.jobs.shift()!();
  await service.remove(7, 'project1', requestId);
  assert.equal((await service.list(7, 'project1')).versions.length, 0);
});

test('developer cannot generate a wireframe and nothing is written or charged', async () => {
  const { f, options } = fixture('developer');
  await assert.rejects(createWireframesService(options).generate(7, generateInput), roleNotAllowed);
  assert.equal(f.writes, 0);
  assert.equal(f.jobs.length, 0);
  assert.equal(f.authorizeCalls.length, 0);
});

test('designer generates a wireframe and the AI charge is made with WIREFRAME_CREATE_ROLES', async () => {
  const { f, options } = fixture('designer');
  const version = await createWireframesService(options).generate(7, generateInput);
  assert.equal(version.status, 'generating');
  assert.deepEqual(f.authorizeCalls[0], [7, 'project1', WIREFRAME_CREATE_ROLES]);
  assert.equal(f.jobs.length, 1);
  await f.jobs.shift()!();
  assert.deepEqual(f.consumeCalls, [[7, 'project1', 1, WIREFRAME_CREATE_ROLES]]);
  assert.equal(f.rows[0].status, 'completed');
});

test('a manager still revises and the revision keeps MANAGE_ROLES semantics', async () => {
  const { options } = fixture('manager');
  const service = createWireframesService(options);
  // Sin version previa la revision se rechaza por su propia regla, no por el rol.
  await assert.rejects(service.generate(7, revisionInput), (error: any) => {
    assert.notEqual(error.details?.code, 'ROLE_NOT_ALLOWED');
    return true;
  });
});

test('authorizeWireframeProject maps each mode to its role list', async () => {
  for (const [mode, expected] of [[false, { developer: true, designer: true, manager: true }],
    ['create', { developer: false, designer: true, manager: true }],
    [true, { developer: false, designer: false, manager: true }]] as const) {
    for (const [role, allowed] of Object.entries(expected)) {
      const { options } = fixture(role);
      const result = authorizeWireframeProject(options.strapi, 7, 'project1', mode as any, options.authorize);
      if (allowed) assert.equal((await result).documentId, 'project1', `${role} ${String(mode)}`);
      else await assert.rejects(result, roleNotAllowed, `${role} ${String(mode)}`);
    }
  }
});
