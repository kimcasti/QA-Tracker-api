// Reproduce el camino real de un listado: contexto de Koa real, analizador qs de Strapi
// (middlewares/query.js), politica de ruta ejecutada sobre `createPolicyContext` de @strapi/utils
// (copia superficial: Object.assign({ is, type }, ctx)) y `controller.find(ctx)` con el contexto REAL.
// `ctx.query` es un acceso delegado en el prototipo hacia `ctx.request.query`, asi que lo que la
// politica asigna en su copia nunca llega al controlador: el alcance de organizacion lo aplica
// `findTenantScoped` dentro del controlador, despues de sanear la consulta del cliente.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import Koa from 'koa';
import qs from 'qs';
import { policy as strapiPolicy } from '@strapi/utils';
import tenantAccess from './tenant-access';
import sprint from '../api/sprint/controllers/sprint';
import { fixture } from '../utils/tenant-test-fixture';

function createStrapiLikeKoaContext(url: string) {
  const app = new Koa();
  // Igual que addQsParser de @strapi/core.
  Object.defineProperty(app.request, 'query', {
    configurable: false,
    enumerable: true,
    get(this: any) {
      const qstr = this.querystring;
      this._querycache = this._querycache || {};
      if (!this._querycache[qstr]) {
        this._querycache[qstr] = qs.parse(qstr, { strictNullHandling: true, arrayLimit: 100, depth: 20 });
      }
      return this._querycache[qstr];
    },
    set(this: any, obj: unknown) {
      this.querystring = qs.stringify(obj as any);
    },
  });
  const req = new IncomingMessage(new Socket());
  req.method = 'GET';
  req.url = url;
  const res = new ServerResponse(req);
  const ctx: any = app.createContext(req, res);
  ctx.state.user = { id: 1 };
  return ctx;
}

async function runRoute(url: string, mutate?: (f: ReturnType<typeof fixture>) => void) {
  const f = fixture();
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  mutate?.(f);
  let query: any;
  f.strapi.service = () => ({ find: async (input: any) => { query = input; return { results: [], pagination: {} }; } });
  (globalThis as any).strapi = f.strapi;

  const ctx = createStrapiLikeKoaContext(url);
  // 1) Politica de ruta sobre la copia que crea Strapi (no debe fallar para un usuario valido).
  const policyContext = strapiPolicy.createPolicyContext('koa', ctx);
  await tenantAccess(policyContext as any,
    { contentTypeUid: 'api::sprint.sprint', allowedRoles: ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer'] },
    { strapi: f.strapi });
  // 2) Controlador con el contexto real. Se simulan solo los saneadores del nucleo.
  const controller: any = sprint({ strapi: f.strapi });
  controller.validateQuery = async () => {};
  controller.sanitizeQuery = async (c: any) => c.query;
  controller.sanitizeOutput = async (data: any) => data;
  controller.transformResponse = (data: any, meta: any) => ({ data, meta });
  const response = await controller.find(ctx);
  return { query, response };
}

test('sprint listing reaches the service limited to the user organizations', async () => {
  const { query } = await runRoute('/api/sprints');
  assert.deepEqual(query.filters.organization.documentId.$in, ['A', 'B']);
});

test('sprint listing keeps client filters, sort and pagination while scoping', async () => {
  const { query, response } = await runRoute(
    '/api/sprints?filters[name][$contains]=x&sort=name:asc&pagination[page]=2&pagination[pageSize]=5');
  assert.deepEqual(query.filters.organization.documentId.$in, ['A', 'B']);
  assert.deepEqual(query.filters.name, { $contains: 'x' });
  assert.equal(query.sort, 'name:asc');
  assert.deepEqual(query.pagination, { page: '2', pageSize: '5' });
  assert.ok(response.meta.pagination);
});

test('a client filter on organization cannot replace the tenant scope', async () => {
  const { query } = await runRoute('/api/sprints?filters[organization][documentId][$in][0]=X');
  const conditions = query.filters.$and as any[];
  assert.deepEqual(conditions[conditions.length - 1].organization.documentId.$in, ['A', 'B']);
});

test('restricted project roles also receive the project restriction', async () => {
  const { query } = await runRoute('/api/sprints');
  // Fixture: organizacion A sin restriccion (owner), B restringida a sus proyectos asignados (viewer).
  assert.deepEqual(query.filters.$or, [
    { organization: { documentId: { $in: ['A'] } } },
    { organization: { documentId: { $in: ['B'] } }, project: { documentId: { $in: ['pB'] } } },
  ]);
});

test('listing without a valid membership is rejected and never queries', async () => {
  const f = fixture();
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  let called = false;
  f.strapi.service = () => ({ find: async () => { called = true; return { results: [], pagination: {} }; } });
  f.memberships.length = 0;
  (globalThis as any).strapi = f.strapi;
  const controller: any = sprint({ strapi: f.strapi });
  controller.validateQuery = async () => {};
  controller.sanitizeQuery = async (c: any) => c.query;
  await assert.rejects(controller.find(createStrapiLikeKoaContext('/api/sprints')));
  assert.equal(called, false);
});
