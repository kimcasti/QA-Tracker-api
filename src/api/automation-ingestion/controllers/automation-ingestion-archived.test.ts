import assert from 'node:assert/strict';
import { test } from 'node:test';
import ingestion from './automation-ingestion';

const membership = { documentId: 'm', isActive: true, organization: { documentId: 'org', status: 'active' }, organizationRole: { code: 'owner' } };

function install(archivedAt: string | null) {
  const writes: string[] = [];
  const project = { documentId: 'p1', key: 'P1', name: 'Portal', archivedAt, organization: { documentId: 'org' } };
  (globalThis as any).strapi = {
    documents: (uid: string) => ({
      findFirst: async () => project,
      findMany: async () => (uid.includes('membership') ? [membership] : []),
      findOne: async () => ({ documentId: 'run', organization: { documentId: 'org' }, project }),
      create: async () => { writes.push(`create:${uid}`); return { documentId: 'run-new', title: 'Run', status: 'draft' }; },
      update: async () => { writes.push(`update:${uid}`); return {}; },
    }),
    db: { query: () => ({ findMany: async () => [], findOne: async () => null, count: async () => 0 }) },
  };
  return writes;
}
const ctx = (data: Record<string, unknown>) => ({ state: { user: { id: 2 } }, request: { body: { data } }, body: undefined as any });
const archivedError = (error: any) => {
  assert.equal(error.status, 409);
  assert.equal(error.details.code, 'PROJECT_ARCHIVED');
  return true;
};

test('abrir una ejecución de automatización en un proyecto archivado se rechaza sin crear nada', async () => {
  const writes = install('2026-03-01T00:00:00.000Z');
  await assert.rejects(ingestion.openRun(ctx({ projectKey: 'P1' }) as any), archivedError);
  assert.deepEqual(writes, []);
});

test('publicar resultados de automatización en un proyecto archivado se rechaza sin escribir', async () => {
  const writes = install('2026-03-01T00:00:00.000Z');
  await assert.rejects(ingestion.publishResults(ctx({ testRunDocumentId: 'run', results: [] }) as any), archivedError);
  assert.deepEqual(writes, []);
});

test('en un proyecto activo abrir una ejecución sigue creando la ejecución', async () => {
  const writes = install(null);
  const context = ctx({ projectKey: 'P1' });
  await ingestion.openRun(context as any);
  assert.deepEqual(writes, ['create:api::test-run.test-run']);
});
