// Brief de wireframes: lo genera el designer (y los roles de gestion) con el cobro de IA hecho con
// WIREFRAME_CREATE_ROLES; developer y viewer reciben ROLE_NOT_ALLOWED sin llamar al proveedor.
import test from 'node:test';
import assert from 'node:assert/strict';
import createAiService from './ai';
import { WIREFRAME_CREATE_ROLES } from '../../../utils/access';

function setup(t: any, role: string) {
  const keys = ['GEMINI_API_KEY', 'VITE_GEMINI_API_KEY', 'GROQ_API_KEY', 'VITE_GROQ_API_KEY'];
  const old = keys.map(key => process.env[key]);
  keys.forEach(key => delete process.env[key]);
  process.env.GROQ_API_KEY = 'synthetic';
  const previous = (globalThis as any).strapi;
  t.after(() => {
    keys.forEach((key, index) => { if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index]; });
    (globalThis as any).strapi = previous;
  });
  const calls = { authorize: [] as unknown[][], consume: [] as unknown[][], provider: 0 };
  const project = { documentId: 'project1', name: 'Biblioteca', coreRequirements: ['Buscar libro'], organization: { documentId: 'org1' } };
  (globalThis as any).strapi = {
    documents: (uid: string) => ({
      findMany: async () => uid.includes('membership')
        ? [{ documentId: 'm', isActive: true, organization: { documentId: 'org1' }, organizationRole: { code: role } }]
        : [{ workspaceProjectDocumentIds: ['project1'] }],
      findOne: async () => project,
    }),
    db: { query: () => ({ findOne: async () => ({ email: 'fixture@example.invalid' }) }) },
    service: () => ({
      authorizeAi: async (...args: unknown[]) => { calls.authorize.push(args); },
      consumeAiUsage: async (...args: unknown[]) => { calls.consume.push(args); },
    }),
  };
  t.mock.method(globalThis, 'fetch', async () => {
    calls.provider++;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'brief' } }] }));
  });
  return calls;
}

const input: any = { projectId: 'project1', input: { name: 'x' } };

test('designer generates the brief and the quota is checked and charged with WIREFRAME_CREATE_ROLES', async t => {
  const calls = setup(t, 'designer');
  assert.equal(await createAiService().generateProjectWireframeBrief(7, input), 'brief');
  assert.deepEqual(calls.authorize, [[7, 'project1', WIREFRAME_CREATE_ROLES]]);
  assert.deepEqual(calls.consume, [[7, 'project1', 1, WIREFRAME_CREATE_ROLES]]);
});

test('a manager still generates the brief', async t => {
  const calls = setup(t, 'manager');
  assert.equal(await createAiService().generateProjectWireframeBrief(7, input), 'brief');
  assert.equal(calls.consume.length, 1);
});

for (const role of ['developer', 'viewer']) {
  test(`${role} cannot generate the brief: no provider call and no charge`, async t => {
    const calls = setup(t, role);
    await assert.rejects(createAiService().generateProjectWireframeBrief(7, input), (error: any) => {
      assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
      return true;
    });
    assert.equal(calls.provider, 0);
    assert.equal(calls.authorize.length, 0);
    assert.equal(calls.consume.length, 0);
  });
}
