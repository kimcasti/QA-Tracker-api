import { AsyncLocalStorage } from 'node:async_hooks';
import factory from '../api/test-run/controllers/test-run';
import { fixture, context } from './tenant-test-fixture';

export const empty = () => ({ schemaVersion: 1, revision: 0, state: 'active', conclusionsHtml: '', functionalityStates: {}, notes: [] } as any);
export const note = () => ({ id: 'note-1', functionalityId: 'FUN-1', type: 'Bug', title: 'Saved finding', contentHtml: '<p>Evidence</p>', createdAt: '2026-12-08T12:00:00.000Z', updatedAt: '2026-12-08T12:00:00.000Z' });
export function setup() {
  const f = fixture() as any;
  const run = { ...f.entities.own, testType: 'exploratory', status: 'draft', selectedFunctionalities: ['FUN-1'], results: [{ documentId: 'historical' }] } as any;
  f.entities.own = run;
  const functionality = { documentId: 'functionality-1', code: 'FUN-1', project: f.projects.pA, organization: { documentId: 'A' } };
  const writes: any[] = [], locks: any[] = [];
  const transactions = new AsyncLocalStorage<{ release?: () => void }>();
  let tail = Promise.resolve();
  const original = f.strapi.documents;
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  f.strapi.documents = (uid: string) => ({ ...original(uid),
    findMany: async (input: any) => uid.includes('functionality') ? [functionality] : original(uid).findMany(input),
    update: async (input: any) => { writes.push({ uid, ...input, tx: Boolean(transactions.getStore()) }); Object.assign(run, input.data); return structuredClone(run); },
  });
  f.strapi.db.metadata = { get: () => ({ tableName: 'test_runs', attributes: { exploratoryNotebook: { columnName: 'exploratory_notebook' } } }) };
  f.strapi.db.inTransaction = () => Boolean(transactions.getStore());
  f.strapi.db.transaction = async (callback: any) => {
    const state: { release?: () => void } = {};
    return transactions.run(state, async () => {
      try {
        return await callback({ trx: () => ({ where: (where: any) => ({ forUpdate: () => ({ first: async () => {
          const previous = tail;
          tail = new Promise<void>(resolve => { state.release = resolve; });
          await previous;
          locks.push(where);
          return structuredClone({ ...run, exploratory_notebook: run.exploratoryNotebook });
        } }) }) }) });
      } finally { state.release?.(); }
    });
  };
  (globalThis as any).strapi = f.strapi;
  return { ...f, run, functionality, writes, locks, controller: factory({ strapi: f.strapi }) as any, ctx: context('own', { notebook: { ...empty(), notes: [note()] }, expectedRevision: 0 }) as any };
}
