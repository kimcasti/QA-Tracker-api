import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSprintUnused, describeSprintUsage, SPRINT_USAGES } from './sprint-delete-guard';

// Tiny in-memory knex: sprints plus one join table and one owner table per usage.
function fixture(usage: Record<string, number>, options: { orphanLink?: string } = {}) {
  const tables: Record<string, any[]> = { sprints: [{ id: 1, doc: 'sprint-1' }, { id: 2, doc: 'sprint-2' }] };
  const metadata: Record<string, any> = {
    'api::sprint.sprint': { tableName: 'sprints', attributes: { documentId: { columnName: 'doc' } } },
  };
  const reads: Array<{ table: string; locking: boolean }> = [];
  for (const [index, entry] of SPRINT_USAGES.entries()) {
    const owners = `owners_${index}`;
    const links = `links_${index}`;
    tables[owners] = [];
    tables[links] = [];
    for (let n = 0; n < (usage[entry.key] ?? 0); n++) {
      const id = index * 100 + n + 1;
      if (options.orphanLink !== entry.key) tables[owners].push({ id, doc: `${entry.key}-${n}` });
      tables[links].push({ owner: id, sprint: 1 });
    }
    // Rows attached to another sprint must never count.
    tables[links].push({ owner: 999, sprint: 2 });
    tables[owners].push({ id: 999, doc: 'elsewhere' });
    metadata[entry.uid] = {
      tableName: owners,
      attributes: {
        documentId: { columnName: 'doc' },
        sprint: { joinTable: { name: links, joinColumn: { name: 'owner', referencedColumn: 'id' }, inverseJoinColumn: { name: 'sprint', referencedColumn: 'id' } } },
      },
    };
  }
  const trx = Symbol('trx');
  const getConnection = (table: string) => {
    const filters: Array<(row: any) => boolean> = [];
    let locking = false;
    const q: any = {
      transacting: (value: unknown) => { assert.equal(value, trx); return q; },
      where: (value: any) => { filters.push(row => Object.entries(value).every(([k, v]) => row[k] === v)); return q; },
      whereIn: (key: string, values: any[]) => { filters.push(row => values.includes(row[key])); return q; },
      orderBy: () => q,
      forUpdate: () => { locking = true; return q; },
      then: (resolve: any, reject: any) => Promise.resolve().then(() => {
        reads.push({ table, locking });
        return tables[table].filter(row => filters.every(fn => fn(row))).map(row => ({ ...row }));
      }).then(resolve, reject),
    };
    return q;
  };
  const strapi: any = { db: { getConnection, metadata: { get: (uid: string) => metadata[uid] }, transaction: async (fn: any) => fn({ trx }) } };
  return { strapi, reads };
}

const rejection = async (promise: Promise<unknown>) => promise.then(() => null, error => error);

test('an unused sprint can be deleted', async () => {
  const { strapi, reads } = fixture({});
  await assertSprintUnused(strapi, 'sprint-1');
  assert.ok(reads.some(read => read.table === 'sprints' && read.locking), 'the sprint row is locked first');
  assert.ok(reads.filter(read => read.table.startsWith('links_')).every(read => read.locking), 'relation rows are read with locks');
});

test('a sprint in use is rejected with a Spanish message, a code and the counts', async () => {
  const { strapi } = fixture({ functionalityCount: 3, executionCount: 1 });
  const error: any = await rejection(assertSprintUnused(strapi, 'sprint-1'));
  assert.equal(error.status, 409);
  assert.equal(error.message, 'No se puede eliminar el sprint: lo usan 3 funcionalidades y 1 ejecución.');
  assert.deepEqual(error.details, {
    code: 'SPRINT_IN_USE', functionalityCount: 3, executionCount: 1, cycleCount: 0, planEventCount: 0, bugCount: 0,
    sprintDocumentId: 'sprint-1',
  });
});

test('every kind of usage blocks the delete on its own', async () => {
  for (const usage of SPRINT_USAGES) {
    const { strapi } = fixture({ [usage.key]: 1 });
    const error: any = await rejection(assertSprintUnused(strapi, 'sprint-1'));
    assert.equal(error?.details?.[usage.key], 1, usage.key);
    assert.equal(error.message, `No se puede eliminar el sprint: lo usa 1 ${usage.one}.`);
  }
});

test('the message uses singular, plural and list forms', () => {
  const counts = { functionalityCount: 0, executionCount: 0, cycleCount: 0, planEventCount: 0, bugCount: 0 };
  assert.equal(describeSprintUsage({ ...counts, bugCount: 2 }), 'No se puede eliminar el sprint: lo usan 2 bugs.');
  assert.equal(
    describeSprintUsage({ ...counts, functionalityCount: 1, cycleCount: 2, planEventCount: 1 }),
    'No se puede eliminar el sprint: lo usan 1 funcionalidad, 2 ciclos y 1 evento del plan.',
  );
});

test('a dangling relation row fails closed instead of counting as unused', async () => {
  const { strapi } = fixture({ bugCount: 1 }, { orphanLink: 'bugCount' });
  const error: any = await rejection(assertSprintUnused(strapi, 'sprint-1'));
  assert.ok(error, 'must reject');
  assert.notEqual(error.status, 409);
});
