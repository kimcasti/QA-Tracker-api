import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_ARCHIVED_MESSAGE,
  assertProjectLoadedWritable,
  assertProjectWritable,
  hasRunningAutomationJob,
  isProjectArchived,
  withOrganizationLock,
} from './project-archive';

const strapiWith = (project: any, calls: any[] = []) => ({
  documents: (uid: string) => ({ findOne: async (input: any) => { calls.push([uid, input]); return project; } }),
});

test('assertProjectWritable lanza 409 PROJECT_ARCHIVED con el mensaje acordado si el proyecto está archivado', async () => {
  await assert.rejects(assertProjectWritable(strapiWith({ archivedAt: '2026-01-01T00:00:00.000Z' }), 'p1'), (error: any) => {
    assert.equal(error.status, 409);
    assert.equal(error.message, 'Este proyecto está archivado. Recupéralo para hacer cambios.');
    assert.equal(error.message, PROJECT_ARCHIVED_MESSAGE);
    assert.deepEqual(error.details, { code: 'PROJECT_ARCHIVED' });
    return true;
  });
});

test('assertProjectWritable deja pasar un proyecto activo y consulta solo el campo archivedAt', async () => {
  const calls: any[] = [];
  await assertProjectWritable(strapiWith({ documentId: 'p1', archivedAt: null }, calls), 'p1');
  assert.deepEqual(calls, [['api::project.project', { documentId: 'p1', fields: ['archivedAt'] }]]);
});

test('con el mismo objeto de petición consulta cada proyecto una sola vez', async () => {
  const calls: any[] = [];
  const strapi = strapiWith({ archivedAt: null }, calls);
  const request = {};
  for (let index = 0; index < 100; index += 1) await assertProjectWritable(strapi, 'p1', request);
  await assertProjectWritable(strapi, 'p2', request);
  assert.equal(calls.length, 2);
  // Sin petición compartida no hay caché.
  await assertProjectWritable(strapi, 'p1');
  await assertProjectWritable(strapi, 'p1');
  assert.equal(calls.length, 4);
});

test('un proyecto archivado nunca se guarda como comprobado', async () => {
  const calls: any[] = [];
  const request = {};
  const strapi = strapiWith({ archivedAt: '2026-01-01T00:00:00.000Z' }, calls);
  await assert.rejects(assertProjectWritable(strapi, 'p1', request));
  await assert.rejects(assertProjectWritable(strapi, 'p1', request));
  assert.equal(calls.length, 2);
});

test('isProjectArchived y assertProjectLoadedWritable no hacen consultas', () => {
  assert.equal(isProjectArchived(null), false);
  assert.equal(isProjectArchived({ archivedAt: null }), false);
  assert.equal(isProjectArchived({ archivedAt: '2026-01-01T00:00:00.000Z' }), true);
  assert.doesNotThrow(() => assertProjectLoadedWritable({ archivedAt: null }));
  assert.throws(() => assertProjectLoadedWritable({ archivedAt: '2026-01-01T00:00:00.000Z' }), /archivado/);
});

test('hasRunningAutomationJob cuenta solo trabajos en cola o en ejecución del proyecto', async () => {
  let where: any;
  const strapi = { db: { query: () => ({ count: async (input: any) => { where = input.where; return 2; } }) } };
  assert.equal(await hasRunningAutomationJob(strapi, 'p1'), true);
  assert.deepEqual(where, { projectId: 'p1', state: { $in: ['pending', 'running'] } });
});

test('withOrganizationLock bloquea la fila de la organización antes de ejecutar y sin transacción ejecuta directo', async () => {
  const order: string[] = [];
  const strapi = {
    db: {
      metadata: { get: () => ({ tableName: 'organizations', attributes: { documentId: { columnName: 'document_id' } } }) },
      transaction: async (callback: any) => callback({
        trx: (table: string) => ({ where: (where: any) => ({ forUpdate: () => ({ first: async () => order.push(`lock ${table} ${JSON.stringify(where)}`) }) }) }),
      }),
    },
  };
  assert.equal(await withOrganizationLock(strapi, 'org-1', async () => { order.push('action'); return 'ok'; }), 'ok');
  assert.deepEqual(order, ['lock organizations {"document_id":"org-1"}', 'action']);
  assert.equal(await withOrganizationLock({}, 'org-1', async () => 'direct'), 'direct');
});
