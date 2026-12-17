import assert from 'node:assert/strict';
import test from 'node:test';
import createController from './project-comment';
import { fixture, context } from '../../../utils/tenant-test-fixture';

const UID = 'api::project-comment.project-comment';

async function run(method: 'update' | 'create', data: Record<string, unknown>) {
  const old = (globalThis as any).strapi;
  const f = fixture();
  const model = { uid: UID, kind: 'collectionType', info: { singularName: 'project-comment', pluralName: 'project-comments' }, attributes: {} };
  f.strapi.contentType = () => model;
  f.strapi.getModel = () => model;
  const documents = f.strapi.documents;
  let written: any = null;
  f.strapi.documents = (uid: string) => uid === UID ? {
    findOne: async () => ({ documentId: 'c1', content: 'Hola', author: { id: 1 }, project: { documentId: 'pA' } }),
    update: async ({ data }: any) => { written = data; return data; },
    create: async ({ data }: any) => { written = data; return data; },
  } : documents(uid);
  (globalThis as any).strapi = f.strapi;
  try {
    const ctx: any = context('c1', data);
    ctx.params = { documentId: 'c1' };
    await (createController({ strapi: f.strapi }) as any)[method](ctx);
    return written;
  } finally {
    (globalThis as any).strapi = old;
  }
}

test('editing the content sets editedAt on the server', async () => {
  const data = await run('update', { content: ' Hola mundo ' });
  assert.equal(data.content, 'Hola mundo');
  assert.ok(!Number.isNaN(Date.parse(data.editedAt)));
});

test('pinning or unpinning does not touch editedAt', async () => {
  for (const isPinned of [true, false]) {
    const data = await run('update', { isPinned });
    assert.deepEqual(data, { isPinned });
  }
});

test('saving the same content (after trimming) does not set editedAt', async () => {
  const data = await run('update', { content: '  Hola  ' });
  assert.equal('editedAt' in data, false);
});

test('a client-supplied editedAt is ignored on update and create', async () => {
  const forged = '2000-01-01T00:00:00.000Z';
  assert.equal('editedAt' in await run('update', { isPinned: true, editedAt: forged }), false);
  assert.notEqual((await run('update', { content: 'Otro', editedAt: forged })).editedAt, forged);
  assert.equal('editedAt' in await run('create', { content: 'Nuevo', project: 'pA', editedAt: forged }), false);
});
