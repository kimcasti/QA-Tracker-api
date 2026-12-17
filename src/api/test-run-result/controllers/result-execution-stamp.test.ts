import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, context } from '../../../utils/tenant-test-fixture';
import resultController from './test-run-result';

const RESULT_UID = 'api::test-run-result.test-run-result';
const FORGED = { executedAt: '2000-01-01T00:00:00.000Z', executedByName: 'Impostor' };

function setup(existingRows: any[] = []) {
  const f = fixture();
  const writes: any[] = [];
  const documents = f.strapi.documents;
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  f.strapi.db = {
    query: () => ({ findOne: async () => ({ username: 'ana', email: 'ana@example.test' }) }),
    metadata: { get: () => ({ tableName: 'runs', attributes: {} }) },
    transaction: async (callback: any) => callback({
      trx: () => ({ where: () => ({ forUpdate: () => ({ first: async () => ({ document_id: 'own' }) }) }) }),
    }),
  };
  f.strapi.documents = (uid: string) => ({
    ...documents(uid),
    findMany: async (args: any) => {
      if (uid === RESULT_UID) return existingRows;
      if (uid === 'api::functionality.functionality') return [{ documentId: 'f1', code: 'F1' }];
      if (uid === 'api::test-case.test-case') return [{ documentId: 't1', title: 'T1' }];
      if (uid === 'api::public-uat-session.public-uat-session') return [];
      return documents(uid).findMany(args);
    },
    findOne: async (args: any) => {
      const found = await documents(uid).findOne(args);
      if (uid === RESULT_UID && found) {
        return { ...found, result: 'passed', testRun: { documentId: 'own-run' } };
      }
      return found && uid === 'api::test-run.test-run' ? { ...found, testType: 'functional', status: 'draft' } : found;
    },
    update: async (args: any) => { writes.push({ op: 'update', uid, ...args }); return { documentId: args.documentId, ...args.data }; },
    create: async (args: any) => { writes.push({ op: 'create', uid, ...args }); return { documentId: 'new', ...args.data }; },
    delete: async () => ({}),
  });
  (globalThis as any).strapi = f.strapi;
  return { f, writes };
}

async function withStrapi(existingRows: any[], run: (s: ReturnType<typeof setup>) => Promise<void>) {
  const previous = (globalThis as any).strapi;
  try { await run(setup(existingRows)); } finally { (globalThis as any).strapi = previous; }
}

const base = { organization: 'A', project: 'pA' };
const resultWrites = (writes: any[]) => writes.filter(w => w.uid === RESULT_UID);

test('create with an executed result stamps now and the username', async () => {
  await withStrapi([], async ({ f, writes }) => {
    const before = Date.now();
    await resultController({ strapi: f.strapi }).create(context(undefined, { ...base, testRun: 'own-run', result: 'passed' }, 'POST'));
    const data = resultWrites(writes)[0].data;
    assert.equal(data.executedByName, 'ana');
    assert.ok(Date.parse(data.executedAt) >= before);
  });
});

test('create ignores forged stamp fields and does not stamp not_executed', async () => {
  await withStrapi([], async ({ f, writes }) => {
    await resultController({ strapi: f.strapi }).create(context(undefined, { ...base, testRun: 'own-run', result: 'not_executed', ...FORGED }, 'POST'));
    const data = resultWrites(writes)[0].data;
    assert.equal(data.executedAt, undefined);
    assert.equal(data.executedByName, undefined);
  });
  await withStrapi([], async ({ f, writes }) => {
    await resultController({ strapi: f.strapi }).create(context(undefined, { ...base, testRun: 'own-run', result: 'failed', ...FORGED }, 'POST'));
    const data = resultWrites(writes)[0].data;
    assert.equal(data.executedByName, 'ana');
    assert.notEqual(data.executedAt, FORGED.executedAt);
  });
});

test('update with a changed result stamps; forged fields are ignored', async () => {
  await withStrapi([], async ({ f, writes }) => {
    await resultController({ strapi: f.strapi }).update(context('own', { ...base, result: 'failed', ...FORGED }));
    const data = resultWrites(writes)[0].data;
    assert.equal(data.executedByName, 'ana');
    assert.notEqual(data.executedAt, FORGED.executedAt);
  });
});

test('update keeps the stamp when result is the same, absent, or only notes change', async () => {
  for (const payload of [{ result: 'passed' }, { notes: 'x' }, { orderIndex: 3 }, { evidenceImage: 'img' }, { notes: 'x', ...FORGED }]) {
    await withStrapi([], async ({ f, writes }) => {
      await resultController({ strapi: f.strapi }).update(context('own', { ...base, ...payload }));
      const data = resultWrites(writes)[0].data;
      assert.equal('executedAt' in data, false, JSON.stringify(payload));
      assert.equal('executedByName' in data, false, JSON.stringify(payload));
    });
  }
});

test('update back to not_executed clears both fields', async () => {
  await withStrapi([], async ({ f, writes }) => {
    await resultController({ strapi: f.strapi }).update(context('own', { ...base, result: 'not_executed' }));
    const data = resultWrites(writes)[0].data;
    assert.equal(data.executedAt, null);
    assert.equal(data.executedByName, null);
  });
});

test('batch sync stamps new rows, changed rows and clears reverted rows only', async () => {
  const existing = [
    { documentId: 'r-same', result: 'passed', functionality: { documentId: 'f1', code: 'F1' }, testCase: { documentId: 't1' } },
    { documentId: 'r-change', result: 'passed', functionality: { documentId: 'f1', code: 'F1' }, testCase: { documentId: 't2' } },
    { documentId: 'r-clear', result: 'failed', functionality: { documentId: 'f1', code: 'F1' }, testCase: { documentId: 't3' } },
  ];
  await withStrapi(existing, async ({ f, writes }) => {
    const docs = f.strapi.documents;
    f.strapi.documents = (uid: string) => ({
      ...docs(uid),
      findMany: async (args: any) => uid === 'api::test-case.test-case'
        ? ['t1', 't2', 't3', 't4'].map(documentId => ({ documentId, title: documentId }))
        : docs(uid).findMany(args),
    });
    await resultController({ strapi: f.strapi }).batchSync(context(undefined, {
      ...base,
      testRun: 'own',
      removeMissingResults: false,
      items: [
        { data: { functionality: 'f1', testCase: 't1', result: 'passed', notes: 'n' } },
        { data: { functionality: 'f1', testCase: 't2', result: 'failed', ...FORGED } },
        { data: { functionality: 'f1', testCase: 't3', result: 'not_executed' } },
        { data: { functionality: 'f1', testCase: 't4', result: 'blocked', ...FORGED } },
      ],
    }, 'POST'));
    const byId = (id: string) => resultWrites(writes).find(w => w.documentId === id)!.data;
    assert.equal('executedAt' in byId('r-same'), false);
    assert.equal(byId('r-change').executedByName, 'ana');
    assert.notEqual(byId('r-change').executedAt, FORGED.executedAt);
    assert.equal(byId('r-clear').executedAt, null);
    const created = resultWrites(writes).find(w => w.op === 'create')!.data;
    assert.equal(created.executedByName, 'ana');
    assert.notEqual(created.executedAt, FORGED.executedAt);
  });
});

test('batch sync uses the supplied automation actor name (ingestion)', async () => {
  const { syncBatchTestRunResults } = await import('../services/test-run-result');
  await withStrapi([], async ({ f, writes }) => {
    await syncBatchTestRunResults(1, {
      testRun: 'own', removeMissingResults: false,
      items: [{ data: { functionality: 'f1', testCase: 't1', result: 'passed' } }],
    }, { actorName: 'Automatización' });
    const created = resultWrites(writes).find(w => w.op === 'create')!.data;
    assert.equal(created.executedByName, 'Automatización');
  });
});
