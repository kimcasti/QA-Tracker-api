import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { reviewFixture } from './functionality-delete-test-fixture';

const require = createRequire(import.meta.url);
const core = path.dirname(require.resolve('@strapi/core/package.json'));
const database = path.dirname(require.resolve('@strapi/database/package.json'));
const { transformData } = require(path.join(core, 'dist/services/document-service/transform/data.js'));
const NumberField = require(path.join(database, 'dist/fields/number.js'));
const caseUid = 'api::test-case.test-case';
const parentUid = 'api::functionality.functionality';

async function mappedRelation(value: any) {
  const models: any = {
    [caseUid]: { ...require('../api/test-case/content-types/test-case/schema.json'), uid: caseUid },
    [parentUid]: { ...require('../api/functionality/content-types/functionality/schema.json'), uid: parentUid },
  };
  (globalThis as any).strapi = {
    getModel: (uid: string) => models[uid],
    plugin: () => ({ service: (name: string) => name === 'content-types'
      ? { isLocalizedContentType: () => false } : { getDefaultLocale: async () => 'en' } }),
    db: { query: () => ({ findMany: async ({ where }: any) => where.documentId.$in.map((documentId: string) => ({
      id: documentId === '20feature' ? 40 : documentId === '020' ? 41 : 42, documentId, locale: null,
    })) }) },
  };
  return (await transformData({ functionality: value }, { uid: caseUid })).functionality;
}

test('installed full DocumentService transform preserves physical scalar numeric strings before numeric field mapping', async () => {
  for (const value of ['20', '020', { id: '020' }]) {
    const relation = await mappedRelation(value);
    assert.deepEqual(relation, { set: [{ id: typeof value === 'string' ? value : value.id }] });
    assert.equal(new NumberField({}).toDB(relation.set[0].id), 20);
  }
  for (const documentId of ['20feature', '020']) {
    const relation = await mappedRelation({ documentId });
    assert.equal(relation.set[0].id, documentId === '20feature' ? 40 : 41);
  }
  assert.deepEqual(await mappedRelation('.2e2'), { set: [{ id: 42 }] });
  // Installed 5.39 has its own parseInt predicate: this is NOT a supported scalar
  // documentId form end-to-end. Guard must not coerce the literal or mutate input.
  assert.deepEqual(await mappedRelation('20feature'), { set: [{ id: '20feature' }] });
  assert.throws(() => new NumberField({}).toDB('20feature'), /valid Number/);
});


for (const distinct of [false, true]) {
  test(`CURRENT logical case count across physical variants: ${distinct ? 'two documents' : 'one document'}`, async () => {
    const f = reviewFixture();
    if (distinct) f.tables.cases[1].doc = 'other-case';
    await assert.rejects(() => f.run(parentUid, 'delete', { documentId: 'feature' }), (error: any) => {
      assert.equal(error.status, 409);
      assert.equal(error.details.caseCount, distinct ? 2 : 1);
      return true;
    });
    assert.deepEqual(f.reads.filter(r => r.locking).map(r => [r.table, r.ids]), [
      ['parents', [10, 11]], ['links', [30, 31]], ['cases', [30, 31]],
    ]);
    assert.ok(f.reads.every(r => r.active));
    assert.equal(f.effects, 0);
  });
}
test('child document resolution is CURRENT, not a snapshot read', async () => {
  const f = reviewFixture();
  f.onRead(async ({table, locking}) => {
    if (table === 'cases' && locking) f.tables.cases[1].doc = 'new-current-case';
  });
  await assert.rejects(() => f.run(parentUid, 'delete', { documentId: 'feature' }), (error: any) => error.status === 409 && error.details.caseCount === 2);
  assert.ok(f.reads.some(r => r.table === 'cases' && r.locking));
});
for (const corruption of ['unresolved-child', 'null-document', 'blank-document', 'non-string-document', 'case-query-error']) {
  test(`logical case count fails closed for ${corruption}`, async () => {
    const f = reviewFixture();
    if (corruption === 'unresolved-child') f.tables.cases.pop();
    if (corruption === 'null-document') f.tables.cases[1].doc = null;
    if (corruption === 'blank-document') f.tables.cases[1].doc = '';
    if (corruption === 'non-string-document') f.tables.cases[1].doc = 42;
    if (corruption === 'case-query-error') f.setFault('cases');
    await assert.rejects(() => f.run(parentUid, 'delete', { documentId: 'feature' }), (error: any) => {
      assert.notEqual(error.status, 409, 'must not report a fabricated dependency count');
      return true;
    });
    assert.equal(f.effects, 0);
  });
}

for (const value of ['20', '020', { id: '020' }, { connect: ['020'] }, { set: { id: '020' } }, '20feature', '.2e2', { documentId: '20feature' }, { documentId: '020' }]) {
  test(`lock mapped physical IDs or literal documentIds without changing input: ${JSON.stringify(value)}`, async () => {
    const f = reviewFixture();
    f.tables.parents.push({ id: 40, doc: '20feature' }, { id: 41, doc: '020' }, { id: 42, doc: '.2e2' });
    const literal = JSON.stringify(value);
    const documentId = typeof value === 'object' && 'documentId' in value ? value.documentId : value === '20feature' || value === '.2e2' ? value : undefined;
    const expected = documentId === '20feature' ? 40 : documentId === '020' ? 41 : documentId === '.2e2' ? 42 : 20;
    let entered = false;
    await f.run(caseUid, 'create', { data: { functionality: value } }, async () => {
      entered = true;
      assert.deepEqual(f.reads.filter(r => r.table === 'parents' && r.locking).flatMap(r => r.ids), [expected]);
    });
    assert.equal(entered, true);
    assert.equal(JSON.stringify(value), literal);
  });
}
