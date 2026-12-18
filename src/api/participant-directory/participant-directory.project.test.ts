// GET /participant-directory/members?projectId=: miembros con acceso al proyecto, y nombres sin correos
// para los colaboradores.
import test from 'node:test';
import assert from 'node:assert/strict';
import directoryService from './services/participant-directory';
import controller from './controllers/participant-directory';

const org = { documentId: 'A' };
const people = [
  { id: 1, username: 'owner1', email: 'owner@example.test', role: 'owner' },
  { id: 2, username: 'asignado', email: 'm2@example.test', role: 'manager' },
  { id: 3, username: 'sinasignar', email: 'm3@example.test', role: 'manager' },
  { id: 4, username: 'viewer4', email: 'v4@example.test', role: 'viewer' },
  { id: 5, username: 'disenia@example.test', email: 'disenia@example.test', role: 'designer' },
  { id: 10, username: 'dev10', email: 'dev@example.test', role: 'developer' },
];

function setup(callerId: number, extraMemberships: any[] = []) {
  const caller = people.find(person => person.id === callerId)!;
  const membershipOf = (person: any) => ({ documentId: `m${person.id}`, isActive: true, user: { id: person.id, username: person.username, email: person.email },
    organization: org, organizationRole: { code: person.role, name: person.role } });
  (globalThis as any).strapi = {
    db: { query: () => ({ findOne: async ({ where }: any) => ({ email: people.find(person => person.id === where.id)?.email }) }) },
    documents: (uid: string) => ({
      findMany: async (query: any = {}) => {
        const filters = query.filters ?? {};
        if (uid.includes('organization-membership')) {
          return filters.user ? [membershipOf(caller), ...extraMemberships] : people.map(membershipOf);
        }
        if (uid.includes('organization-invitation')) {
          return filters.email === 'm2@example.test' ? [{ workspaceProjectDocumentIds: ['pA'] }] : [];
        }
        if (uid.includes('external-participant')) {
          return [{ documentId: 'e1', name: 'Cliente UAT', email: 'cliente@example.test', organization: org }];
        }
        return [];
      },
      findOne: async ({ documentId }: any) => ({ pA: { documentId: 'pA', organization: org }, pX: { documentId: 'pX', organization: { documentId: 'X' } } } as any)[documentId] ?? null,
    }),
    service: () => directoryService(),
  };
}

const names = (list: any[]) => list.map(member => member.fullName).sort();

for (const role of ['developer', 'designer']) {
  const callerId = role === 'developer' ? 10 : 5;

  test(`${role} con projectId ve a quien tiene acceso y no a managers o viewers sin asignación`, async () => {
    setup(callerId);
    const list = await (directoryService() as any).members(callerId, undefined, 'pA');
    assert.deepEqual(names(list), ['asignado', 'dev10', 'disenia', 'owner1']);
    assert.ok(list.every((member: any) => !member.isExternal && member.email === undefined));
  });

  test(`${role} con el proyecto de otra organización o inexistente es rechazado`, async () => {
    setup(callerId);
    await assert.rejects((directoryService() as any).members(callerId, undefined, 'pX'), /Cross-organization/);
    await assert.rejects((directoryService() as any).members(callerId, undefined, 'nope'), /not found/i);
  });

  test(`${role} sin projectId recibe todo el directorio de la organización, sin correos`, async () => {
    setup(callerId);
    const list = await (directoryService() as any).members(callerId);
    assert.deepEqual(names(list), ['Cliente UAT', 'asignado', 'dev10', 'disenia', 'owner1', 'sinasignar', 'viewer4']);
    assert.ok(list.filter((member: any) => !member.isExternal).every((member: any) => member.email === undefined));
    assert.equal(list.find((member: any) => member.isExternal).email, 'cliente@example.test');
  });

  test(`${role}: ningún campo de nombre de un miembro con cuenta contiene un correo`, async () => {
    setup(callerId);
    const list = await (directoryService() as any).members(callerId);
    const member = list.find((item: any) => item.id === '5');
    for (const field of ['username', 'realName', 'displayName', 'fullName']) assert.equal(member[field], 'disenia', field);
    assert.ok(list.filter((item: any) => !item.isExternal).every((item: any) =>
      ['username', 'realName', 'displayName', 'fullName'].every(field => !item[field].includes('@'))));
  });
}

test('quien no es colaborador (manager) conserva correos y nombres como hasta ahora, con y sin projectId', async () => {
  setup(2);
  const all = await (directoryService() as any).members(2);
  assert.equal(all.find((item: any) => item.id === '5').fullName, 'disenia@example.test');
  assert.equal(all.find((item: any) => item.id === '1').email, 'owner@example.test');
  const scoped = await (directoryService() as any).members(2, undefined, 'pA');
  assert.deepEqual(names(scoped), ['asignado', 'dev10', 'disenia@example.test', 'owner1']);
});

test('el controlador pasa projectId y rechaza un valor que no es texto', async () => {
  let received: unknown[] = [];
  (globalThis as any).strapi = { service: () => ({ members: async (...args: unknown[]) => { received = args; return []; } }) };
  const ctx: any = { state: { user: { id: 3 } }, query: { projectId: 'pA' } };
  await (controller as any).members(ctx);
  assert.deepEqual(received, [3, undefined, 'pA']);
  await (controller as any).members({ state: { user: { id: 3 } }, query: {} });
  assert.deepEqual(received, [3, undefined, undefined]);
  await assert.rejects((controller as any).members({ state: { user: { id: 3 } }, query: { projectId: ['a'] } }), /projectId/);
});
