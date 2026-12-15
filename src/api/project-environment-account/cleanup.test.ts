import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProjectAccountCleanupMiddleware,
  deleteOrphanedAccounts,
  registerEnvironmentAccountCleanup,
} from './cleanup';

function createStrapi(options: { failFindMany?: boolean } = {}) {
  const rows = [
    { documentId: 'a1', projectDocumentId: 'p1', environmentId: 'env-one-1' },
    { documentId: 'a2', projectDocumentId: 'p1', environmentId: 'env-two-1' },
    { documentId: 'b1', projectDocumentId: 'p2', environmentId: 'env-one-1' },
  ];
  const deleted: string[] = [];
  const errorLogs: string[] = [];
  const registered: any[] = [];
  const strapi: any = {
    log: { error: (message: string) => errorLogs.push(message) },
    documents: Object.assign(
      (uid: string) => {
        assert.equal(uid, 'api::project-environment-account.project-environment-account');
        return {
          findMany: async ({ filters }: any) => {
            if (options.failFindMany) throw new Error('db down with secret=abc');
            return rows.filter(row => row.projectDocumentId === filters.projectDocumentId.$eq);
          },
          delete: async ({ documentId }: any) => { deleted.push(documentId); return {}; },
        };
      },
      { use: (middleware: any) => registered.push(middleware) },
    ),
  };

  return { strapi, deleted, errorLogs, registered };
}

test('orphan cleanup deletes only the accounts of removed environments of that project', async () => {
  const { strapi, deleted } = createStrapi();

  await deleteOrphanedAccounts(strapi, 'p1', ['env-one-1']);

  assert.deepEqual(deleted, ['a2']);
});

test('the middleware deletes the project accounts after a project delete', async () => {
  const { strapi, deleted } = createStrapi();
  const order: string[] = [];
  const middleware = createProjectAccountCleanupMiddleware(strapi);

  const result = await middleware(
    { uid: 'api::project.project', action: 'delete', params: { documentId: 'p1' } },
    async () => { order.push(`next:${deleted.length}`); return { documentId: 'p1', entries: [{}] }; },
  );

  assert.deepEqual(order, ['next:0']);
  assert.deepEqual(deleted, ['a1', 'a2']);
  assert.deepEqual(result, { documentId: 'p1', entries: [{}] });
});

test('the middleware ignores other uids and actions', async () => {
  const { strapi, deleted } = createStrapi();
  const middleware = createProjectAccountCleanupMiddleware(strapi);

  for (const context of [
    { uid: 'api::project.project', action: 'update', params: { documentId: 'p1' } },
    { uid: 'api::project.project', action: 'create', params: {} },
    { uid: 'api::bug.bug', action: 'delete', params: { documentId: 'p1' } },
  ]) {
    assert.equal(await middleware(context, async () => 'result'), 'result');
  }

  assert.deepEqual(deleted, []);
});

test('the middleware does not clean up when the delete itself fails or removed nothing', async () => {
  const { strapi, deleted } = createStrapi();
  const middleware = createProjectAccountCleanupMiddleware(strapi);
  const context = { uid: 'api::project.project', action: 'delete', params: { documentId: 'p1' } };

  await assert.rejects(() => middleware(context, async () => { throw new Error('delete failed'); }), /delete failed/);
  await middleware(context, async () => ({ documentId: 'p1', entries: [] }));

  assert.deepEqual(deleted, []);
});

test('a cleanup failure is logged without details and does not fail the project delete', async () => {
  const { strapi, errorLogs } = createStrapi({ failFindMany: true });
  const middleware = createProjectAccountCleanupMiddleware(strapi);

  const result = await middleware(
    { uid: 'api::project.project', action: 'delete', params: { documentId: 'p1' } },
    async () => ({ documentId: 'p1', entries: [{}] }),
  );

  assert.deepEqual(result, { documentId: 'p1', entries: [{}] });
  assert.equal(errorLogs.length, 1);
  assert.equal(errorLogs[0].includes('secret'), false);
});

test('registerEnvironmentAccountCleanup installs one document middleware', () => {
  const { strapi, registered } = createStrapi();

  registerEnvironmentAccountCleanup(strapi);

  assert.equal(registered.length, 1);
  assert.equal(typeof registered[0], 'function');
});
