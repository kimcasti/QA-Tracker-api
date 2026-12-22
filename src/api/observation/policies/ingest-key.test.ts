import test from 'node:test';
import assert from 'node:assert/strict';
import { createIngestKeyPolicy } from './ingest-key';
import { createRateLimiter } from '../../../utils/rate-limit';

const KEY = `qao_${'a1'.repeat(24)}`;
const origins = () => ({ clientUrls: ['http://localhost:3000'], widgetOrigins: ['https://app.ejemplo.com'] });

function setup(source: any = { project: { documentId: 'p1' }, organization: { documentId: 'o1' } }) {
  const queries: any[] = [];
  const strapi = { documents: (uid: string) => ({ findFirst: async (query: any) => { queries.push([uid, query]); return query.filters.ingestKey.$eq === KEY ? source : null; } }) };
  const policy = createIngestKeyPolicy({ getOrigins: origins, allow: createRateLimiter({ max: 10, windowMs: 60_000 }), allowConfig: createRateLimiter({ max: 3, windowMs: 60_000 }) });
  const ctx = (headers: Record<string, string>, ip = '1.1.1.1'): any => ({ request: { headers, ip }, state: {} });
  return { strapi, policy, ctx, queries };
}

test('malformed or unknown keys are unauthorized (and malformed ones never hit the database)', async () => {
  const { strapi, policy, ctx, queries } = setup();
  for (const authorization of [undefined, 'Bearer', 'Bearer nope', `Bearer qao_${'g'.repeat(48)}`, `Basic ${KEY}`, `Bearer qao_${'a'.repeat(47)}`]) {
    await assert.rejects(() => policy(ctx({ ...(authorization ? { authorization } : {}), origin: 'https://app.ejemplo.com' }), {}, { strapi }), { name: 'UnauthorizedError' });
  }
  assert.equal(queries.length, 0);
  const unknown = `qao_${'b2'.repeat(24)}`;
  await assert.rejects(() => policy(ctx({ authorization: `Bearer ${unknown}`, origin: 'https://app.ejemplo.com' }), {}, { strapi }), { name: 'UnauthorizedError' });
});

test('a source without a project is unauthorized', async () => {
  const { strapi, policy, ctx } = setup({ project: null, organization: { documentId: 'o1' } });
  await assert.rejects(() => policy(ctx({ authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' }), {}, { strapi }), { name: 'UnauthorizedError' });
});

test('missing or disallowed Origin is forbidden', async () => {
  const { strapi, policy, ctx } = setup();
  for (const origin of [undefined, 'https://evil.example', 'null']) {
    await assert.rejects(() => policy(ctx({ authorization: `Bearer ${KEY}`, ...(origin ? { origin } : {}) }), {}, { strapi }), { name: 'ForbiddenError' });
  }
});

test('an allowed origin passes and the verified scope is stored in ctx.state', async () => {
  const { strapi, policy, ctx, queries } = setup();
  const c = ctx({ authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' });
  assert.equal(await policy(c, {}, { strapi }), true);
  assert.deepEqual(c.state.observationSource, { projectDocumentId: 'p1', organizationDocumentId: 'o1', origin: 'https://app.ejemplo.com', recordingEnabled: false, uatEnabled: false });
  assert.equal(queries[0][0], 'api::observation-source.observation-source');
});

test('the 11th request per minute for the same ip and key is rate limited', async () => {
  const { strapi, policy, ctx } = setup();
  const headers = { authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' };
  for (let i = 0; i < 10; i++) await policy(ctx(headers), {}, { strapi });
  await assert.rejects(() => policy(ctx(headers), {}, { strapi }), { name: 'RateLimitError' });
  await policy(ctx(headers, '2.2.2.2'), {}, { strapi });
});

test('recordingEnabled in ctx.state is true only when the source stores exactly true', async () => {
  for (const [stored, expected] of [[true, true], [false, false], [undefined, false], [null, false], ['true', false]] as const) {
    const { strapi, policy, ctx } = setup({ project: { documentId: 'p1' }, organization: { documentId: 'o1' }, recordingEnabled: stored });
    const c = ctx({ authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' });
    await policy(c, {}, { strapi });
    assert.equal(c.state.observationSource.recordingEnabled, expected);
  }
});

test('uatEnabled in ctx.state is true only when the source stores exactly true', async () => {
  for (const [stored, expected] of [[true, true], [false, false], [undefined, false], [null, false], ['true', false], [1, false]] as const) {
    const { strapi, policy, ctx } = setup({ project: { documentId: 'p1' }, organization: { documentId: 'o1' }, uatEnabled: stored });
    const c = ctx({ authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' });
    await policy(c, {}, { strapi });
    assert.equal(c.state.observationSource.uatEnabled, expected);
  }
});

test('config requests use their own bucket: neither exhausts the other and the 429 text is neutral', async () => {
  const { strapi, policy, ctx } = setup();
  const headers = { authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' };
  const cfg = { bucket: 'config' };
  for (let i = 0; i < 3; i++) await policy(ctx(headers), cfg, { strapi });
  await assert.rejects(() => policy(ctx(headers), cfg, { strapi }), (error: any) => error.name === 'RateLimitError' && !/observations/.test(error.message));
  // submit still has its full quota
  for (let i = 0; i < 10; i++) await policy(ctx(headers), {}, { strapi });
  await assert.rejects(() => policy(ctx(headers), {}, { strapi }), (error: any) => error.name === 'RateLimitError' && /observations/.test(error.message));
});

test('exhausting submit does not block config', async () => {
  const { strapi, policy, ctx } = setup();
  const headers = { authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' };
  for (let i = 0; i < 10; i++) await policy(ctx(headers), {}, { strapi });
  await assert.rejects(() => policy(ctx(headers), {}, { strapi }), { name: 'RateLimitError' });
  assert.equal(await policy(ctx(headers), { bucket: 'config' }, { strapi }), true);
});

test('un proyecto archivado deja de recibir observaciones con un mensaje neutro, pero la configuración se sigue sirviendo', async () => {
  const { strapi, policy, ctx, queries } = setup({ project: { documentId: 'p1', archivedAt: '2026-01-01T00:00:00.000Z' }, organization: { documentId: 'o1' } });
  const headers = { authorization: `Bearer ${KEY}`, origin: 'https://app.ejemplo.com' };
  const submit = ctx(headers);
  submit.request.method = 'POST';
  await assert.rejects(() => policy(submit, {}, { strapi }), (error: any) => {
    assert.equal(error.status, 409);
    assert.equal(error.message, 'Este formulario ya no recibe observaciones.');
    assert.equal(/archiv/i.test(error.message), false);
    assert.equal(submit.state.observationSource, undefined);
    return true;
  });
  const config = ctx(headers);
  config.request.method = 'GET';
  assert.equal(await policy(config, { bucket: 'config' }, { strapi }), true);
  assert.deepEqual(queries[0][1].populate.project.fields, ['documentId', 'archivedAt']);
});

test('un origen no permitido sigue recibiendo 403 aunque el proyecto esté archivado (no revela el estado)', async () => {
  const { strapi, policy, ctx } = setup({ project: { documentId: 'p1', archivedAt: '2026-01-01T00:00:00.000Z' }, organization: { documentId: 'o1' } });
  const submit = ctx({ authorization: `Bearer ${KEY}`, origin: 'https://evil.example' });
  submit.request.method = 'POST';
  await assert.rejects(() => policy(submit, {}, { strapi }), { name: 'ForbiddenError' });
});
