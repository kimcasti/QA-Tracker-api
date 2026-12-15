// Listados con consulta propia: el alcance de organizacion debe sumarse sin perder los
// `fields`/`populate` que cada controlador fija ni los filtros, orden y paginacion del cliente.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, context } from '../utils/tenant-test-fixture';

async function run(name: string, handler: string, clientQuery: Record<string, unknown>) {
  const f = fixture();
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  let query: any;
  f.strapi.service = () => ({ find: async (input: any) => { query = input; return { results: [], pagination: {} }; } });
  (globalThis as any).strapi = f.strapi;
  const { default: factory } = await import(`../api/${name}/controllers/${name}.ts`);
  const controller = factory({ strapi: f.strapi });
  controller.validateQuery = async () => {};
  controller.sanitizeQuery = async (ctx: any) => ctx.query;
  controller.sanitizeOutput = async (data: any) => data;
  controller.transformResponse = (data: any) => data;
  const ctx: any = context(undefined, {}, 'GET');
  ctx.query = clientQuery;
  await controller[handler](ctx);
  return query;
}

const clientQuery = () => ({
  filters: { title: { $contains: 'needle' } },
  sort: ['title:asc'],
  pagination: { page: 2, pageSize: 5 },
});

for (const [name, handler] of [['test-case', 'find'], ['test-run', 'listSummary'], ['test-cycle', 'listSummary']] as const) {
  test(`${name}.${handler} adds tenant scope and keeps client filters, sort and pagination`, async () => {
    const query = await run(name, handler, clientQuery());
    assert.deepEqual(query.filters.organization.documentId.$in, ['A', 'B']);
    assert.deepEqual(query.filters.title, { $contains: 'needle' });
    assert.deepEqual(query.sort, ['title:asc']);
    assert.deepEqual(query.pagination, { page: 2, pageSize: 5 });
  });

  test(`${name}.${handler} keeps its own populate and cannot be widened by the client`, async () => {
    const query = await run(name, handler, { populate: '*', fields: ['everything'] });
    assert.ok(query.populate && typeof query.populate === 'object');
    assert.notEqual(query.populate, '*');
    if (handler === 'listSummary') assert.notDeepEqual(query.fields, ['everything']);
  });

  test(`${name}.${handler} applies the project restriction for restricted roles`, async () => {
    const query = await run(name, handler, {});
    assert.deepEqual(query.filters.$or, [
      { organization: { documentId: { $in: ['A'] } } },
      { organization: { documentId: { $in: ['B'] } }, project: { documentId: { $in: ['pB'] } } },
    ]);
  });
}
