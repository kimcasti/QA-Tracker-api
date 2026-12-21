// Unidades de entrega y catalogo de actividades: solo owner y qa-lead las gestionan (ADMIN_ROLES);
// la lectura sigue abierta a READ_ROLES. Politica y rutas reales; solo la persistencia esta simulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import tenantAccess from '../policies/tenant-access';
import { ADMIN_ROLES, READ_ROLES } from '../utils/access';
import { fixture, context } from '../utils/tenant-test-fixture';
import deliveryUnitRoutes from './delivery-unit/routes/delivery-unit';
import deliveryActivityTemplateRoutes from './delivery-activity-template/routes/delivery-activity-template';

type Route = { method: string; path: string; handler: string; config?: { policies?: any[] } };

function loadRoutes(definition: any): Route[] {
  return definition.routes as Route[];
}

// Los routers del nucleo piden el modelo al cargarse; basta una forma minima.
const previous = (globalThis as any).strapi;
const model = (uid: string) => {
  const name = uid.split('.')[1];
  return { uid, kind: 'collectionType', info: { singularName: name, pluralName: `${name}s` }, attributes: {} };
};
(globalThis as any).strapi = {
  contentType: model, getModel: model,
  plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }),
  config: { get: () => undefined },
};
const targets = [
  { uid: 'api::delivery-unit.delivery-unit', routes: loadRoutes(deliveryUnitRoutes) },
  { uid: 'api::delivery-activity-template.delivery-activity-template', routes: loadRoutes(deliveryActivityTemplateRoutes) },
];
(globalThis as any).strapi = previous;

const roleOf = (route: Route) => route.config!.policies![0].config.allowedRoles as string[];
const WRITES = ['create', 'update', 'delete'];

function memberships(code: string) {
  const f = fixture();
  f.memberships.length = 0;
  f.memberships.push({ documentId: 'mA', isActive: true, organization: { documentId: 'A' }, organizationRole: { code } } as any);
  return f;
}

for (const { uid, routes } of targets) {
  const name = uid.split('.')[1];
  const byAction = (action: string) => routes.find(route => route.handler === `${uid}.${action}`)!;

  test(`${name}: writes use ADMIN_ROLES and reads keep READ_ROLES`, () => {
    for (const action of WRITES) assert.deepEqual(roleOf(byAction(action)), ADMIN_ROLES, action);
    for (const action of ['find', 'findOne']) assert.deepEqual(roleOf(byAction(action)), READ_ROLES, action);
  });

  test(`${name}: owner and qa-lead can write through the real policy`, async () => {
    for (const role of ['owner', 'qa-lead']) {
      for (const action of WRITES) {
        const route = byAction(action);
        const config = route.config!.policies![0].config;
        const ctx = context(action === 'create' ? undefined : 'own', action === 'create' ? { project: 'pA', organization: 'A' } : {}, route.method);
        assert.equal(await tenantAccess(ctx as any, config, memberships(role)), true, `${role} ${action}`);
      }
    }
  });

  test(`${name}: qa-engineer and manager get ROLE_NOT_ALLOWED on create, update and delete`, async () => {
    for (const role of ['qa-engineer', 'manager', 'viewer']) {
      for (const action of WRITES) {
        const route = byAction(action);
        const config = route.config!.policies![0].config;
        const ctx = context(action === 'create' ? undefined : 'own', action === 'create' ? { project: 'pA', organization: 'A' } : {}, route.method);
        await assert.rejects(tenantAccess(ctx as any, config, memberships(role)), (error: any) => {
          assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED', `${role} ${action}`);
          return true;
        });
      }
    }
  });

  test(`${name}: every READ_ROLES role can still read`, async () => {
    for (const role of READ_ROLES) {
      const f = memberships(role);
      if (role === 'viewer' || role === 'manager') {
        // Estos roles solo ven los proyectos asignados: en la fixture la asignacion es a pB.
        f.memberships[0].organization = { documentId: 'B' } as any;
        f.entities.own = { documentId: 'own', organization: { documentId: 'B' }, project: { documentId: 'pB' } };
      }
      const config = byAction('findOne').config!.policies![0].config;
      assert.equal(await tenantAccess(context('own', {}, 'GET') as any, config, f), true, role);
    }
  });
}
