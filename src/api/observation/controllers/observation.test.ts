import test from 'node:test';
import assert from 'node:assert/strict';
import observationFactory, { findScopedObservations } from './observation';
import { fixture, context } from '../../../utils/tenant-test-fixture';
import { OBSERVATION_LIST_FIELDS } from '../../../utils/observation';

test('list always forces light fields, scopes to the tenant after sanitizing, and never populates', async () => {
  const f = fixture();
  let received: any;
  const strapi: any = { ...f.strapi, service: () => ({ find: async (query: any) => { received = query; return { results: [], pagination: { page: 1 } }; } }) };
  const ctx: any = context(undefined, {}, 'GET');
  ctx.query = { fields: ['screenshot', 'noteHtml', 'context'], populate: '*', filters: { project: { documentId: { $eq: 'pA' } } } };
  const controller = {
    validateQuery: async () => {},
    sanitizeQuery: async (c: any) => c.query,
    sanitizeOutput: async (r: any) => r,
    transformResponse: (data: any, meta: any) => ({ data, meta }),
  };
  const out = await findScopedObservations(controller, ctx, strapi);
  assert.deepEqual(received.fields, OBSERVATION_LIST_FIELDS);
  assert.deepEqual(received.populate, {});
  for (const heavy of ['screenshot', 'noteHtml', 'context']) assert.equal(OBSERVATION_LIST_FIELDS.includes(heavy), false);
  assert.ok(received.filters.organization || received.filters.$and, 'tenant scope applied');
  assert.deepEqual(out.meta, { pagination: { page: 1 } });
});

function routerSetup() {
  const calls: any[] = [];
  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    documents: () => ({
      findOne: async (args: any) => { calls.push(['findOne', args]); return { documentId: args.documentId }; },
      update: async (args: any) => { calls.push(['update', args]); return { documentId: args.documentId }; },
    }),
  };
  (globalThis as any).strapi = strapi;
  return { calls, controller: (observationFactory as any)({ strapi }) };
}

test('findOne resolves the core router param ctx.params.id', async () => {
  const { calls, controller } = routerSetup();
  const ctx: any = { params: { id: 'skgqodteg6i8gwujdm56jp2w' }, state: { user: { id: 1 } } };
  await controller.findOne(ctx);
  assert.equal(calls[0][1].documentId, 'skgqodteg6i8gwujdm56jp2w');
  assert.equal(ctx.body.data.documentId, 'skgqodteg6i8gwujdm56jp2w');
});

test('update resolves the core router param ctx.params.id', async () => {
  const { calls, controller } = routerSetup();
  const ctx: any = { params: { id: 'skgqodteg6i8gwujdm56jp2w' }, state: { user: { id: 1 } }, request: { body: { data: { status: 'pending' } } } };
  await controller.update(ctx);
  assert.equal(calls[0][0], 'update');
  assert.equal(calls[0][1].documentId, 'skgqodteg6i8gwujdm56jp2w');
});

test('findOne and update reject a missing or malformed id with ValidationError', async () => {
  const { calls, controller } = routerSetup();
  for (const params of [{ id: '../x' }, { id: '' }, {}]) {
    const base: any = { params, state: { user: { id: 1 } }, request: { body: { data: { status: 'pending' } } } };
    await assert.rejects(() => controller.findOne({ ...base }), { name: 'ValidationError' });
    await assert.rejects(() => controller.update({ ...base }), { name: 'ValidationError' });
  }
  assert.equal(calls.length, 0);
});
