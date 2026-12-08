import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import factory from './functionality';
import router from '../routes/functionality';
import tenantAccess from '../../../policies/tenant-access';
import { fixture, context } from '../../../utils/tenant-test-fixture';
import { reviewFixture } from '../../../utils/functionality-delete-test-fixture';

const require = createRequire(import.meta.url);
const core = path.dirname(require.resolve('@strapi/core/package.json'));
const errorMiddleware = require(path.join(core, 'dist/middlewares/errors.js')).errors;

function setup(...values: any[]) {
  const count = values.length ? values[0] : 3;
  const f = fixture();
  const guard = reviewFixture();
  guard.tables.parents = [{ id: 10, doc: 'own' }];
  const valid = Number.isSafeInteger(count) && count >= 0;
  guard.tables.links = valid ? Array.from({ length: count }, (_, i) => ({ child: 30 + i, parent: 10 })) : [];
  guard.tables.cases = valid ? Array.from({ length: count }, (_, i) => ({ id: 30 + i, doc: `case-${i}` })) : [];
  const counts: any[] = [];
  f.strapi.db.metadata = guard.strapi.db.metadata;
  f.strapi.db.transaction = guard.strapi.db.transaction;
  f.strapi.db.getConnection = (table: string) => {
    const q = guard.strapi.db.getConnection(table);
    if (table === 'links') {
      const then = q.then;
      q.then = (resolve: any, reject: any) => {
        counts.push('current links');
        if (!valid) return (count instanceof Error ? Promise.reject(count) : Promise.resolve(count)).then(resolve, reject);
        return then(resolve, reject);
      };
    }
    return q;
  };
  let deletes = 0;
  f.strapi.service = () => ({ delete: async () => { deletes++; } });
  f.strapi.log = { error() {} };
  f.strapi.plugin = () => ({ service: () => ({ isLocalizedContentType: () => false }) });
  f.strapi.contentType = () => ({ uid: 'api::functionality.functionality', kind: 'collectionType', info: { singularName: 'functionality', pluralName: 'functionalities' }, attributes: {} });
  f.strapi.getModel = f.strapi.contentType;
  (globalThis as any).strapi = f.strapi;
  const controller = factory({ strapi: f.strapi });
  controller.validateQuery = async () => {};
  controller.sanitizeQuery = async () => ({});
  const ctx: any = context(undefined, {}, 'DELETE');
  ctx.params = { id: 'own' };
  ctx.app = { emit() {} };
  ctx.response = { _explicitStatus: true };
  const route = router.routes.find((item: any) => item.method === 'DELETE');
  async function run() {
    return errorMiddleware({}, { strapi: f.strapi })(ctx, async () => {
      for (const policy of route.config.policies) await tenantAccess(ctx, policy.config, { strapi: f.strapi });
      await controller.delete(ctx);
    });
  }
  return { ...f, ctx, controller, run, counts, get deletes() { return deletes; } };
}

test('configured core DELETE rejects linked cases with exact HTTP 409 contract and no delete', async () => {
  const f = setup(3);
  await f.run();
  assert.equal(f.ctx.status, 409);
  assert.deepEqual(f.ctx.body.error.details, {
    code: 'FUNCTIONALITY_HAS_TEST_CASES', caseCount: 3, functionalityDocumentId: 'own',
  });
  assert.match(f.ctx.body.error.message, /casos de prueba/);
  assert.deepEqual(f.counts, ['current links']);
  assert.equal(f.deletes, 0);
});

for (const id of ['foreign', 'viewer', 'restricted', 'missing']) {
  test(`DELETE ${id} does not count or disclose cases, including direct controller invocation`, async () => {
    const f = setup();
    if (id === 'restricted') f.memberships[1].organizationRole.code = 'manager';
    f.ctx.params = { documentId: id };
    await assert.rejects(() => f.controller.delete(f.ctx));
    assert.equal(f.counts.length, 0);
    assert.equal(f.deletes, 0);
  });
}
test('empty authorized functionality retains core 204 deletion', async () => {
  const f = setup(0);
  await f.run();
  assert.equal(f.ctx.status, 204);
  assert.equal(f.deletes, 1);
});
for (const count of [new Error('private database failure'), undefined, null, -1, 1.2, NaN, '0']) {
  test(`invalid or failed current relation read ${String(count)} fails closed`, async () => {
    const f = setup(count);
    await f.run();
    assert.notEqual(f.ctx.status, 204);
    assert.equal(f.deletes, 0);
  });
}
