import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Database } from '@strapi/database';
const require = createRequire(import.meta.url);
const cm = path.dirname(require.resolve('@strapi/content-manager/package.json'));
const documentManager = require(path.join(cm, 'dist/server/services/document-manager.js'));
const core = path.dirname(require.resolve('@strapi/core/package.json'));
const { mapRelation } = require(path.join(core, 'dist/services/document-service/transform/relations/utils/map-relation.js'));

test('installed Strapi relation normalizer supports empty operations and scalar/array long and short hands', async () => {
  for (const value of [{ connect: [] }, { disconnect: [] }, { set: [] }, null]) {
    assert.deepEqual(await mapRelation((item: any) => item, value), value);
  }
  for (const value of ['feature', ['feature'], { documentId: 'feature' }, { connect: 'feature' }, { set: { documentId: 'feature' } }, '10', { id: 10 }]) {
    const result = await mapRelation((item: any) => item, value);
    assert.equal((result.set ?? result.connect).length, 1);
  }
});


import { reviewFixture } from './functionality-delete-test-fixture';

function setup(count = 2) {
  const f = reviewFixture();
  f.tables.parents = [{ id: 10, doc: 'feature' }];
  f.tables.cases = Array.from({ length: count }, (_, i) => ({ id: 30 + i, doc: `case-${i}` }));
  f.tables.links = Array.from({ length: count }, (_, i) => ({ child: 30 + i, parent: 10 }));
  return { ...f, events: f.reads, run: f.run, get effects() { return f.effects; } };
}

test('document-service deletion (core/admin/bulk item) rejects before effects under parent lock', async () => {
  const f = setup();
  await assert.rejects(() => f.run('api::functionality.functionality', 'delete', { documentId: 'feature' }), (error: any) => {
    assert.equal(error.status, 409);
    assert.equal(error.details.caseCount, 2);
    return true;
  });
  assert.deepEqual(f.events.filter(r => r.locking).map(r => r.table), ['parents', 'links', 'cases']);
  assert.equal(f.effects, 0);
});

for (const action of ['create', 'update', 'clone']) {
  test(`case ${action} locks referenced functionality before persistence, even with omitted project`, async () => {
    const f = setup(0);
    await f.run('api::test-case.test-case', action, { documentId: action === 'create' ? undefined : 'case', data: { functionality: 'feature' } });
    assert.deepEqual(f.events.filter(r => r.table === 'parents' && r.locking).map(r => r.ids), [[10]]);
    assert.equal(f.effects, 1);
  });
}

for (const relation of [10, { id: 10 }, { documentId: 'feature' }, { connect: ['feature'] }, { set: [{ documentId: 'feature' }] }]) {
  test(`case relation syntax ${JSON.stringify(relation)} uses shared parent lock`, async () => {
    const f = setup(0);
    await f.run('api::test-case.test-case', 'create', { data: { functionality: relation } });
    assert.deepEqual(f.events.filter(r => r.table === 'parents' && r.locking).map(r => r.ids), [[10]]);
    assert.equal(f.effects, 1);
  });
}
for (const relation of [null, { disconnect: ['feature'] }, { set: [] }, { connect: ['feature', 'feature'] }]) {
  test(`relation ${JSON.stringify(relation)} delegates validation to Strapi after locking`, async () => {
    const f = setup(0);
    await f.run('api::test-case.test-case', 'create', { data: { functionality: relation } });
    assert.equal(f.effects, 1);
  });
}

test('installed Strapi admin single and bulk delete reach shared guard', async () => {
  const f = setup();
  const docs = f.strapi.documents;
  f.strapi.documents = Object.assign((uid: string) => ({ ...docs(uid), delete: (params: any) => f.run(uid, 'delete', params) }), { use: docs.use });
  f.strapi.getModel = () => ({ attributes: {} });
  f.strapi.plugin = () => ({ service: () => () => ({ populateDeep() { return this; }, countRelations() { return this; }, build: async () => ({}) }) });
  (globalThis as any).strapi = f.strapi;
  const manager = documentManager({ strapi: f.strapi });
  await assert.rejects(() => manager.delete('feature', 'api::functionality.functionality'), (e: any) => e.status === 409);
  await assert.rejects(() => manager.deleteMany(['feature'], 'api::functionality.functionality'), (e: any) => e.status === 409);
  assert.equal(f.effects, 0);
});

test('empty document delete keeps installed Strapi transaction context through next', async () => {
  const f = setup(0);
  f.trx.commit = async () => {};
  f.trx.rollback = async () => {};
  f.strapi.db.connection = { transaction: async () => f.trx };
  f.strapi.db.transaction = Database.prototype.transaction;
  f.strapi.db.inTransaction = Database.prototype.inTransaction;
  const result = await f.run('api::functionality.functionality', 'delete', { documentId: 'feature' }, async () => {
    assert.equal(f.strapi.db.inTransaction(), true);
    return 'deleted';
  });
  assert.equal(result, 'deleted');
  assert.equal(f.strapi.db.inTransaction(), false);
});

for (const fault of ['links', 'parents', 'transaction']) {
  test(`document deletion ${fault} failure has zero effects`, async () => {
    const f = setup();
    if (fault === 'transaction') f.strapi.db.transaction = async () => { throw Error('synthetic transaction failure'); };
    else f.setFault(fault);
    await assert.rejects(() => f.run('api::functionality.functionality', 'delete', { documentId: 'feature' }), /synthetic/);
    assert.equal(f.effects, 0);
  });
}
