// developer y designer en el calendario global: solo consulta. Listan eventos de varios proyectos
// de su organización (filtros, populate y orden de la vista) y no pueden crear, editar ni borrar desde ahí.
import test from 'node:test';
import assert from 'node:assert/strict';
import policy from '../policies/tenant-access';
import { fixture, context } from '../utils/tenant-test-fixture';
import { schemaGetModel } from '../utils/collaborator-test-fixture';
import { assertCollaboratorQuery } from '../utils/collaborator-query-guard';

function testPlanRoutes(): any[] {
  const old = (globalThis as any).strapi;
  const model = (uid: string) => ({ uid, kind: 'collectionType', info: { singularName: uid.split('.')[1], pluralName: `${uid.split('.')[1]}s` }, attributes: {} });
  (globalThis as any).strapi = { contentType: model, getModel: model, plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }) };
  try { return require('./test-plan/routes/test-plan').default.routes; } finally { (globalThis as any).strapi = old; }
}
const route = (method: string, withId = false) =>
  testPlanRoutes().find(item => item.method === method && item.path.includes('/:') === withId);
const config = (item: any) => item.config.policies[0].config;

function setup(role: string) {
  const f = fixture();
  f.memberships.length = 0;
  f.memberships.push({ documentId: 'mA', isActive: true, organization: { documentId: 'A' }, organizationRole: { code: role } } as any);
  (f.strapi as any).getModel = schemaGetModel;
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  (globalThis as any).strapi = f.strapi;
  return f;
}
const roleNotAllowed = (error: any) => { assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED'); return true; };

// La consulta que pide la vista global: eventos de varios proyectos y de un rango de fechas.
const globalQuery = () => ({
  populate: { project: { fields: ['name'] }, sprint: { fields: ['name'] } },
  sort: 'date:asc',
  filters: { date: { $gte: '2026-01-01', $lte: '2026-12-31' }, project: { documentId: { $in: ['pA', 'pA2'] } } },
});

for (const role of ['developer', 'designer']) {
  test(`${role} lists events of several projects and the organization scope is appended`, async () => {
    const f = setup(role);
    const ctx: any = context(undefined, {}, 'GET');
    ctx.query = globalQuery();
    assert.equal(await policy(ctx, config(route('GET')), f), true);
    const filters = JSON.stringify(ctx.query.filters);
    assert.ok(filters.includes('"$in":["pA","pA2"]'));
    assert.ok(filters.includes('"organization":{"documentId":{"$in":["A"]}}'));
  });

  test(`${role} cannot widen the global calendar query to unreadable relations`, () => {
    const f = setup(role);
    assert.doesNotThrow(() => assertCollaboratorQuery(f.strapi as any, 'api::test-plan.test-plan', globalQuery()));
    for (const query of [
      { populate: { project: { populate: 'meetingNotes' } } },
      { populate: 'project.bugs' },
      { filters: { project: { meetingNotes: { title: 'x' } } } },
      { sort: 'project.meetingNotes.title' },
    ]) {
      assert.throws(() => assertCollaboratorQuery(f.strapi as any, 'api::test-plan.test-plan', query), roleNotAllowed, JSON.stringify(query));
    }
  });

  test(`${role} cannot create, edit or delete events from the test-plan routes except the project create`, async () => {
    const f = setup(role);
    for (const method of ['PUT', 'DELETE']) {
      const ctx: any = context('own', {}, method);
      ctx.params = { id: 'own', documentId: 'own' };
      await assert.rejects(policy(ctx, config(route(method, true)), f), roleNotAllowed, method);
    }
  });
}
