import test from 'node:test';
import assert from 'node:assert/strict';
import { Database } from '@strapi/database';
import { reviewFixture } from './functionality-delete-test-fixture';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}

// No SQL or sockets: installed Strapi transaction context, synthetic held row lock.
function fixture() {
  const f = reviewFixture();
  f.tables.parents = [{ id: 10, doc: 'feature' }];
  f.tables.cases = [];
  f.tables.links = [];
  let tail = Promise.resolve();
  const started = deferred();
  const release = deferred();
  const unlocks = new Map<any, () => void>();
  f.strapi.db.transaction = Database.prototype.transaction;
  f.strapi.db.inTransaction = Database.prototype.inTransaction;
  f.strapi.db.connection = { transaction: async () => {
    const trx: any = () => {};
    trx.commit = async () => unlocks.get(trx)?.();
    trx.rollback = async () => unlocks.get(trx)?.();
    return trx;
  } };
  f.onRead(async ({ table, locking, transaction }) => {
    if (table !== 'parents' || !locking || unlocks.has(transaction)) return;
    const previous = tail;
    const done = deferred();
    tail = done.promise;
    await previous;
    unlocks.set(transaction, done.resolve);
  });
  const create = (pause: boolean) => f.run('api::test-case.test-case', 'create', { data: { functionality: 'feature' } }, async () => {
    assert.equal(f.strapi.db.inTransaction(), true);
    if (pause) { started.resolve(); await release.promise; }
    f.tables.cases.push({ id: 30, doc: 'case' });
    f.tables.links.push({ child: 30, parent: 10 });
  });
  const remove = (pause: boolean) => f.run('api::functionality.functionality', 'delete', { documentId: 'feature' }, async () => {
    assert.equal(f.strapi.db.inTransaction(), true);
    if (pause) { started.resolve(); await release.promise; }
    f.tables.parents = [];
  });
  return { create, remove, started, release, get count() { return f.tables.links.length; }, get parent() { return f.tables.parents[0] ?? null; } };
}

test('case creation holding parent lock commits first: waiting delete recounts and rejects', async () => {
  const f = fixture();
  const creating = f.create(true);
  await f.started.promise;
  const deleting = assert.rejects(() => f.remove(false), (error: any) => error.status === 409 && error.details.caseCount === 1);
  f.release.resolve();
  await Promise.all([creating, deleting]);
  assert.equal(f.count, 1);
  assert.ok(f.parent);
});

test('delete holding parent lock commits first: waiting case creation cannot attach to missing parent', async () => {
  const f = fixture();
  const deleting = f.remove(true);
  await f.started.promise;
  const creating = assert.rejects(() => f.create(false), /Funcionalidad no encontrada/);
  f.release.resolve();
  await Promise.all([deleting, creating]);
  assert.equal(f.count, 0);
  assert.equal(f.parent, null);
});
