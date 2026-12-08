import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFunctionalityEmpty } from './functionality-delete-guard';

import { reviewFixture } from './functionality-delete-test-fixture';

test('authoritative relation read ignores stale snapshot count, locks every physical parent before current links', async () => {
  const f = reviewFixture();
  await assert.rejects(() => f.run('api::functionality.functionality', 'delete', { documentId: 'feature' }), (e: any) => e.status === 409 && e.details.caseCount === 1);
  assert.equal(f.effects, 0);
  assert.deepEqual(f.reads.filter(r => r.locking).map(r => [r.table, r.ids]), [['parents', [10, 11]], ['links', [30, 31]], ['cases', [30, 31]]]);
  assert.ok(f.reads.every(r => r.active));
});
for (const relation of [undefined, { connect: [] }, { disconnect: [] }, {}, null, { set: [] }, { disconnect: ['feature'] }]) {
  test(`retained/removed relation ${JSON.stringify(relation)} locks all persisted parents without imposing validation`, async () => {
    const f = reviewFixture();
    await f.run('api::test-case.test-case', 'update', { documentId: 'case', data: relation === undefined ? {} : { functionality: relation } });
    assert.equal(f.effects, 1);
    assert.deepEqual(f.reads.filter(r => r.table === 'parents' && r.locking).flatMap(r => r.ids), [10,11]);
  });
}
test('legacy null parent write remains framework-owned', async () => {
  const f = reviewFixture(); f.tables.links = [];
  await f.run('api::test-case.test-case', 'update', { documentId: 'case', data: { title: 'historic' } });
  assert.equal(f.effects, 1);
});
for (const relation of ['other', 20, '20', { id: '20' }, { id: 20 }, { documentId: 'other' }, ['other'], { connect: 'other' }, { set: { documentId: 'other' } }, { connect: ['other'], disconnect: ['feature'] }]) {
  test(`old and candidate parents lock in deterministic order: ${JSON.stringify(relation)}`, async () => {
    const f = reviewFixture(); f.tables.parents.reverse();
    await f.run('api::test-case.test-case', 'update', { documentId: 'case', data: { functionality: relation } });
    assert.deepEqual(f.reads.filter(r => r.table === 'parents' && r.locking).flatMap(r => r.ids), [10,11,20]);
    assert.equal(f.effects, 1);
  });
}

test('numeric candidate absent from discovery snapshot cannot attach without a current parent lock', async () => {
  const f = reviewFixture();
  f.tables.parents = [];
  f.tables.links = [];
  f.onRead(async ({table, locking}) => {
    if (table === 'parents' && locking) f.tables.parents = [{ id: 20, doc: 'other' }, { id: 21, doc: 'other' }];
  });
  await assert.rejects(() => f.run('api::test-case.test-case', 'create', { data: { functionality: 20 } }));
  assert.equal(f.effects, 0);
});
test('parent deleted before current candidate lock rejects without a case write', async () => {
  const f = reviewFixture();
  f.onRead(async ({table, locking}) => { if (table === 'parents' && locking) f.tables.parents = []; });
  await assert.rejects(() => f.run('api::test-case.test-case', 'create', { data: { functionality: 'feature' } }));
  assert.equal(f.effects, 0);
});


test('retained effective parent changed after discovery fails closed before write', async () => {
  const f = reviewFixture();
  f.onRead(async ({table, locking}) => {
    if (table === 'parents' && locking) f.tables.links = [{ child: 30, parent: 20 }];
  });
  await assert.rejects(() => f.run('api::test-case.test-case', 'update', { documentId: 'case', data: { functionality: { connect: [] } } }), /cambió/);
  assert.equal(f.effects, 0);
});
for (const table of ['cases', 'links', 'parents']) {
  test(`case write ${table} query error does not reach persistence`, async () => {
    const f = reviewFixture(); f.setFault(table);
    await assert.rejects(() => f.run('api::test-case.test-case', 'update', { documentId: 'case', data: {} }), /synthetic/);
    assert.equal(f.effects, 0);
  });
}
test('framework validation failure is preserved unchanged after retained-parent locking', async () => {
  const f = reviewFixture(); const validation = Error('framework validation');
  await assert.rejects(() => f.run('api::test-case.test-case', 'update', { documentId: 'case', data: { functionality: null } }, async () => { throw validation; }), e => e === validation);
});

test('precheck uses its own short transaction and query failure fails closed', async () => {
  const f = reviewFixture(); f.setFault('links');
  await assert.rejects(() => assertFunctionalityEmpty(f.strapi, 'feature'), /synthetic/);
  assert.equal(f.effects, 0);
});
