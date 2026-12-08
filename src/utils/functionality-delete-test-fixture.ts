import { installTestCaseProjectLock } from './test-case-project-lock';
export function reviewFixture() {
  const tables: Record<string, any[]> = {
    parents: [{ id: 10, doc: 'feature' }, { id: 11, doc: 'feature' }, { id: 20, doc: 'other' }],
    cases: [{ id: 30, doc: 'case' }, { id: 31, doc: 'case' }],
    links: [{ child: 30, parent: 10 }, { child: 31, parent: 11 }],
  };
  const matches = (value: any, stored: any) => typeof stored === 'number' ? Number(value) === stored : value === stored;
  const reads: any[] = [];
  let active = false;
  let middleware: any;
  let effects = 0;
  let fault = '';
  let beforeRead: (event: any) => Promise<void> = async () => {};
  const trx: any = (table: string) => {
    const filters: ((row: any) => boolean)[] = [];
    const orders: string[] = [];
    let locking = false;
    let transaction = trx;
    const q: any = {
      where(value: any) { filters.push(row => Object.entries(value).every(([key, v]) => row[key] === v)); return q; },
      whereIn(key: string, values: any[]) { filters.push(row => values.some(value => matches(value, row[key]))); return q; },
      orWhereIn(key: string, values: any[]) {
        const previous = filters.splice(0);
        filters.push(row => previous.every(fn => fn(row)) || values.some(value => matches(value, row[key])));
        return q;
      },
      select() { return q; },
      transacting(value: any) { transaction = value; return q; },
      orderBy(key: string) { orders.push(key); return q; },
      forUpdate() { locking = true; return q; },
      first() { return q.then((rows: any[]) => rows[0]); },
      then(resolve: any, reject: any) {
        return Promise.resolve().then(async () => {
          await beforeRead({ table, locking, transaction });
          if (fault === table) throw Error('synthetic query failure');
          const rows = tables[table].filter(row => filters.every(fn => fn(row))).sort((a,b) => {
            for (const key of orders) { if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1; } return 0;
          });
          reads.push({ table, locking, ids: rows.map(row => row.id ?? row.child), active });
          return rows.map(row => ({ ...row }));
        }).then(resolve, reject);
      },
    };
    return q;
  };
  const metadata: any = {
    'api::functionality.functionality': { tableName: 'parents', attributes: { documentId: { columnName: 'doc' } } },
    'api::test-case.test-case': { tableName: 'cases', attributes: { documentId: { columnName: 'doc' }, functionality: {
      joinTable: { name: 'links', joinColumn: { name: 'child', referencedColumn: 'id' }, inverseJoinColumn: { name: 'parent', referencedColumn: 'id' } },
    } } },
  };
  const strapi: any = {
    documents: Object.assign(() => ({ count: async () => 0, findOne: async () => ({ functionality: { documentId: 'feature' } }) }), { use(fn: any) { middleware = fn; } }),
    db: { getConnection: (table: string) => trx(table), metadata: { get: (uid: string) => metadata[uid] },
      query: () => ({ findOne: async () => ({ id: 10, documentId: 'feature' }) }),
      transaction: async (fn: any) => { const old = active; active = true; try { return await fn({ trx }); } finally { active = old; } },
    },
  };
  installTestCaseProjectLock(strapi);
  return { strapi, tables, reads, trx, setFault(value: string) { fault = value; },
    onRead(fn: (event: any) => Promise<void>) { beforeRead = fn; },
    run: (uid: string, action: string, params: any, next: () => Promise<any> = async () => { effects++; return 'written'; }) => middleware({ uid, action, params }, next),
    get effects() { return effects; } };
}
