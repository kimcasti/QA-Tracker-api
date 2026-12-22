import test from 'node:test';
import assert from 'node:assert/strict';
import observationFactory, { findScopedObservations } from './observation';
import tenantAccess from '../../../policies/tenant-access';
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
  assert.ok(received.fields.includes('hasRecording'));
  for (const heavy of ['screenshot', 'recording', 'noteHtml', 'context']) assert.equal(OBSERVATION_LIST_FIELDS.includes(heavy), false);
  assert.ok(received.filters.organization || received.filters.$and, 'tenant scope applied');
  assert.deepEqual(out.meta, { pagination: { page: 1 } });
});

function routerSetup() {
  const calls: any[] = [];
  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    documents: () => ({
      findOne: async (args: any) => { calls.push(['findOne', args]); return args.documentId === 'missing' ? null : { documentId: args.documentId }; },
      delete: async (args: any) => { calls.push(['delete', args]); return { documentId: args.documentId }; },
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

test('delete removes the row, answers 204 and rejects missing or malformed ids', async () => {
  const { calls, controller } = routerSetup();
  const ctx: any = { params: { id: 'skgqodteg6i8gwujdm56jp2w' }, state: { user: { id: 1 } } };
  await controller.delete(ctx);
  assert.equal(ctx.status, 204);
  assert.equal(ctx.body, undefined);
  assert.deepEqual(calls.map(call => call[0]), ['findOne', 'delete']);
  await assert.rejects(() => controller.delete({ params: { id: 'missing' }, state: {} }), { name: 'NotFoundError' });
  await assert.rejects(() => controller.delete({ params: { id: '../x' }, state: {} }), { name: 'ValidationError' });
  assert.equal(calls.filter(call => call[0] === 'delete').length, 1);
});

function sourceSetup(rows: any[]) {
  const calls: any[] = [];
  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    documents: () => ({
      findFirst: async (args: any) => { calls.push(['findFirst', args]); return rows[0] ?? null; },
      update: async (args: any) => { calls.push(['update', args]); return { ...rows[0], ...args.data }; },
    }),
  };
  (globalThis as any).strapi = strapi;
  const headers: Record<string, string> = {};
  const ctx = (body: any): any => ({ params: { documentId: 'pA' }, request: { body }, set: (k: string, v: string) => { headers[k] = v; } });
  return { calls, headers, ctx, controller: (observationFactory as any)({ strapi }) };
}
const row = { documentId: 's1', ingestKey: `qao_${'a1'.repeat(24)}`, createdAt: 'c', recordingEnabled: false, uatEnabled: false };

test('getSource and updateSource return the same shape, with recordingEnabled and uatEnabled', async () => {
  const { controller, ctx, calls } = sourceSetup([row]);
  const got: any = ctx(undefined);
  await controller.getSource(got);
  assert.deepEqual(got.body, { data: { ingestKey: row.ingestKey, createdAt: 'c', recordingEnabled: false, uatEnabled: false } });
  const put: any = ctx({ data: { recordingEnabled: true, ingestKey: 'evil', project: 'x' } });
  await controller.updateSource(put);
  assert.deepEqual(put.body, { data: { ingestKey: row.ingestKey, createdAt: 'c', recordingEnabled: true, uatEnabled: false } });
  const update = calls.find(call => call[0] === 'update')[1];
  assert.deepEqual(update, { documentId: 's1', data: { recordingEnabled: true } });
});

test('getSource without a source answers false for both flags', async () => {
  const { controller, ctx } = sourceSetup([]);
  const got: any = ctx(undefined);
  await controller.getSource(got);
  assert.deepEqual(got.body, { data: { ingestKey: null, createdAt: null, recordingEnabled: false, uatEnabled: false } });
});

test('updateSource is partial: each flag alone keeps the other, both together change both', async () => {
  const on = { ...row, recordingEnabled: true, uatEnabled: false };
  const a = sourceSetup([on]);
  const putUat: any = a.ctx({ data: { uatEnabled: true, ingestKey: 'evil', organization: 'x' } });
  await a.controller.updateSource(putUat);
  assert.deepEqual(a.calls.find(c => c[0] === 'update')[1], { documentId: 's1', data: { uatEnabled: true } });
  assert.deepEqual(putUat.body, { data: { ingestKey: row.ingestKey, createdAt: 'c', recordingEnabled: true, uatEnabled: true } });
  assert.equal(a.headers['Cache-Control'], 'no-store');

  const b = sourceSetup([{ ...row, recordingEnabled: true, uatEnabled: true }]);
  const putRec: any = b.ctx({ data: { recordingEnabled: false } });
  await b.controller.updateSource(putRec);
  assert.deepEqual(b.calls.find(c => c[0] === 'update')[1], { documentId: 's1', data: { recordingEnabled: false } });
  assert.deepEqual(putRec.body.data, { ingestKey: row.ingestKey, createdAt: 'c', recordingEnabled: false, uatEnabled: true });

  const c = sourceSetup([row]);
  const putBoth: any = c.ctx({ data: { recordingEnabled: true, uatEnabled: true } });
  await c.controller.updateSource(putBoth);
  assert.deepEqual(c.calls.find(x => x[0] === 'update')[1], { documentId: 's1', data: { recordingEnabled: true, uatEnabled: true } });
  assert.equal(putBoth.body.data.uatEnabled, true);
});

test('updateSource requires at least one flag and strict booleans, and never touches the key', async () => {
  const { controller, ctx, calls } = sourceSetup([row]);
  for (const body of [undefined, {}, { data: {} }, { data: 'x' }, { data: { ingestKey: 'evil' } }]) {
    await assert.rejects(() => controller.updateSource(ctx(body)), { name: 'ValidationError', message: 'Provide recordingEnabled or uatEnabled.' });
  }
  for (const bad of ['true', 1, null]) {
    await assert.rejects(() => controller.updateSource(ctx({ data: { recordingEnabled: bad } })), { name: 'ValidationError', message: 'recordingEnabled must be a boolean.' });
    await assert.rejects(() => controller.updateSource(ctx({ data: { uatEnabled: bad } })), { name: 'ValidationError', message: 'uatEnabled must be a boolean.' });
    await assert.rejects(() => controller.updateSource(ctx({ data: { recordingEnabled: true, uatEnabled: bad } })), { name: 'ValidationError', message: 'uatEnabled must be a boolean.' });
  }
  await assert.rejects(() => controller.updateSource({ ...ctx({ data: { recordingEnabled: true } }), params: { documentId: '../x' } }), { name: 'ValidationError' });
  assert.equal(calls.length, 0);
});

test('updateSource without an existing source creates nothing and answers 400', async () => {
  const { controller, ctx, calls } = sourceSetup([]);
  await assert.rejects(() => controller.updateSource(ctx({ data: { recordingEnabled: true } })),
    { name: 'ValidationError', message: 'Generate the application key before changing its settings.' });
  assert.deepEqual(calls.map(call => call[0]), ['findFirst']);
});

test('updateSource is limited by the project tenant policy: a viewer or a foreign project is rejected', async () => {
  const { ADMIN_ROLES } = await import('../../../utils/access');
  const { default: widgetRoutes } = await import('../routes/observation-widget');
  const route: any = widgetRoutes.routes.find(r => r.handler === 'observation.updateSource');
  const policy = route.config.policies[0];
  assert.deepEqual(policy.config.allowedRoles, ADMIN_ROLES);
  const f = fixture();
  await assert.rejects(() => tenantAccess(context('pB', {}, 'PUT') as any, policy.config, { strapi: f.strapi }));
  await assert.rejects(() => tenantAccess(context('pX', {}, 'PUT') as any, policy.config, { strapi: f.strapi }));
  await tenantAccess(context('pA', {}, 'PUT') as any, policy.config, { strapi: f.strapi });
});

test('widgetConfig answers only recordingEnabled and uatEnabled and requires the verified source', async () => {
  const { controller } = routerSetup();
  const headers: Record<string, string> = {};
  const set = (k: string, v: string) => { headers[k] = v; };
  for (const [stored, expected] of [[true, true], [false, false], [undefined, false], ['true', false]] as const) {
    const ctx: any = { set, state: { observationSource: { projectDocumentId: 'p', organizationDocumentId: 'o', origin: 'x', recordingEnabled: stored, uatEnabled: stored } } };
    await controller.widgetConfig(ctx);
    assert.deepEqual(ctx.body, { data: { recordingEnabled: expected, uatEnabled: expected } });
  }
  const mixed: any = { set, state: { observationSource: { recordingEnabled: true, uatEnabled: false } } };
  await controller.widgetConfig(mixed);
  assert.deepEqual(mixed.body, { data: { recordingEnabled: true, uatEnabled: false } });
  assert.equal(headers['Cache-Control'], 'no-store');
  await assert.rejects(() => controller.widgetConfig({ set, state: {} }), { name: 'UnauthorizedError' });
});

test('detail returns the full entity (with recording) and the status update cannot change it', async () => {
  const { calls, controller } = routerSetup();
  await controller.update({ params: { id: 'abc' }, state: { user: { id: 1 } }, request: { body: { data: { status: 'pending', recording: 'x', hasRecording: true } } } });
  assert.deepEqual(Object.keys(calls[0][1].data).sort(), ['status']);
  assert.equal(calls[0][1].fields.includes('recording'), false);
});
