// Camino completo: politica de ruta (sobre la copia del contexto de Strapi) + controlador real +
// middleware de redaccion, con el contexto de Koa real. Un developer no recibe datos comerciales;
// un viewer recibe exactamente lo de siempre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import Koa from 'koa';
import qs from 'qs';
import { policy as strapiPolicy } from '@strapi/utils';
import tenantAccess from './tenant-access';
import sprint from '../api/sprint/controllers/sprint';
import collaboratorRedaction from '../middlewares/collaborator-redaction';
import { fixture } from '../utils/tenant-test-fixture';
import { schemaGetModel } from '../utils/collaborator-test-fixture';
import { PROJECT_READ_ROLES } from '../utils/access';

const commercial = { contractNumber: 'C-1', currency: 'COP', serviceBillingPhases: '[]', paymentTermsDays: 30 };

function koaContext(url: string) {
  const app = new Koa();
  Object.defineProperty(app.request, 'query', {
    configurable: false, enumerable: true,
    get(this: any) {
      const qstr = this.querystring;
      this._querycache = this._querycache || {};
      if (!this._querycache[qstr]) this._querycache[qstr] = qs.parse(qstr, { strictNullHandling: true, arrayLimit: 100, depth: 20 });
      return this._querycache[qstr];
    },
    set(this: any, obj: unknown) { this.querystring = qs.stringify(obj as any); },
  });
  const req = new IncomingMessage(new Socket());
  req.method = 'GET';
  req.url = url;
  const ctx: any = app.createContext(req, new ServerResponse(req));
  ctx.state.user = { id: 1 };
  return ctx;
}

async function run(role: string, url: string) {
  const f = fixture();
  f.memberships.length = 0;
  f.memberships.push({ documentId: 'm', isActive: true, organization: { documentId: 'A' }, organizationRole: { code: role } } as any);
  (f.strapi as any).getModel = schemaGetModel;
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  const stored = { documentId: 's1', name: 'Sprint', project: { documentId: 'pA', name: 'P', ...commercial, organization: { documentId: 'A', name: 'O', billingNotes: 'secreto' } } };
  f.strapi.service = () => ({ find: async () => ({ results: [structuredClone(stored)], pagination: {} }) });
  (globalThis as any).strapi = f.strapi;

  const ctx = koaContext(url);
  const controller: any = sprint({ strapi: f.strapi });
  controller.validateQuery = async () => {};
  controller.sanitizeQuery = async (c: any) => c.query;
  controller.sanitizeOutput = async (data: any) => data;
  controller.transformResponse = (data: any, meta: any) => ({ data, meta });
  const middleware = collaboratorRedaction();
  await middleware(ctx, async () => {
    const copy = strapiPolicy.createPolicyContext('koa', ctx);
    await tenantAccess(copy as any, { contentTypeUid: 'api::sprint.sprint', allowedRoles: PROJECT_READ_ROLES }, { strapi: f.strapi });
    ctx.body = await controller.find(ctx);
  });
  return { ctx, stored };
}

for (const role of ['developer', 'designer']) {
  test(`${role}: policy + controller + middleware return the sprint without commercial data`, async () => {
    const { ctx } = await run(role, '/api/sprints?populate[project][populate][organization]=true');
    assert.equal(ctx.state.collaboratorRedaction, true);
    const project = ctx.body.data[0].project;
    assert.equal(project.name, 'P');
    for (const key of Object.keys(commercial)) assert.equal(key in project, false, key);
    assert.equal(project.organization.name, 'O');
    assert.equal('billingNotes' in project.organization, false);
  });
}

test('developer: asking for a forbidden relation or filtering by commercial data never reaches the controller', async () => {
  await assert.rejects(run('developer', '/api/sprints?populate=bugs'), (error: any) => error.details?.code === 'ROLE_NOT_ALLOWED');
  await assert.rejects(run('developer', '/api/sprints?filters[project][contractNumber][$eq]=C-1'), (error: any) => error.details?.code === 'ROLE_NOT_ALLOWED');
  await assert.rejects(run('developer', '/api/sprints?sort=project.currency:asc'), (error: any) => error.details?.code === 'ROLE_NOT_ALLOWED');
});

for (const role of ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer']) {
  test(`${role}: the response is exactly what it was before (no mark, body untouched)`, async () => {
    const { ctx, stored } = await run(role, '/api/sprints?populate[project][populate][organization]=true');
    assert.equal(ctx.state.collaboratorRedaction, undefined);
    assert.deepEqual(ctx.body.data[0], stored);
  });
}
