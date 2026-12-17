import assert from 'node:assert/strict';
import { test } from 'node:test';
import controller from './jira-integration';

// Configurar el destino, crear un ticket y comentar escriben en el proyecto: se rechazan si está archivado.
async function scenario(archivedAt: string | null, action: () => Promise<void>) {
  const previousEnv = { ...process.env }, previousFetch = global.fetch, previousStrapi = (globalThis as any).strapi;
  const writes: string[] = [];
  const fetched: string[] = [];
  (globalThis as any).strapi = {
    documents: (uid: string) => ({
      findFirst: async () => ({ documentId: 'project', archivedAt, organization: { documentId: 'org' } }),
      findMany: async () => [{ isActive: true, organization: { documentId: 'org', status: 'active' }, organizationRole: { code: 'owner' } }],
      findOne: async () => null,
    }),
    db: { query: () => ({ findOne: async () => null, create: async () => { writes.push('create'); return {}; }, update: async () => { writes.push('update'); return {}; } }) },
  };
  Object.assign(process.env, { JIRA_ENABLE_WRITES: 'true', JIRA_SITE_URL: 'https://example.atlassian.net', JIRA_EMAIL: 'a@example.test', JIRA_API_TOKEN: 'secret', JIRA_QA_USER_ID: '2' });
  global.fetch = (async (url: any) => { fetched.push(String(url)); return new Response('{}', { status: 200 }); }) as typeof fetch;
  try { await action(); return { writes, fetched }; }
  finally {
    global.fetch = previousFetch; (globalThis as any).strapi = previousStrapi;
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
  }
}

const ctx = (body: any = {}) => ({
  state: { user: { id: 2 } }, params: { projectKey: 'PROJECT', issueKey: 'ABC-1' },
  request: { body: { data: { projectId: '1', issueTypeId: '2', ...body }, ...body } }, body: undefined as any,
});
const archivedError = (error: any) => {
  assert.equal(error.status, 409);
  assert.equal(error.details.code, 'PROJECT_ARCHIVED');
  return true;
};

for (const [name, run] of [
  ['configure', () => controller.configure(ctx() as any)],
  ['createIssue', () => controller.createIssue(ctx({ title: 'Fallo' }) as any)],
  ['commentIssue', () => controller.commentIssue(ctx({ testRunId: 'run1', sendId: '3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f', comment: 'x' }) as any)],
] as const) {
  test(`jira ${name} se rechaza en un proyecto archivado sin escribir ni llamar a Jira`, async () => {
    const { writes, fetched } = await scenario('2026-03-01T00:00:00.000Z', async () => { await assert.rejects(run(), archivedError); });
    assert.deepEqual(writes, []);
    assert.deepEqual(fetched, []);
  });
}

test('jira status (lectura) sigue funcionando en un proyecto archivado', async () => {
  await scenario('2026-03-01T00:00:00.000Z', async () => {
    const context = ctx();
    await controller.status(context as any);
    assert.equal(context.body.data.destination, null);
  });
});
