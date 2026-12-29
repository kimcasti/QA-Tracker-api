// Matriz de rutas de los roles colaboradores (developer y designer). Recorre TODOS los archivos de
// rutas: si alguien abre una ruta nueva a estos roles (o crea una ruta autenticada sin revisarla),
// la prueba falla y obliga a decidirlo a proposito.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  COLLABORATOR_ROLES,
  ENVIRONMENT_ACCOUNT_REVEAL_ROLES,
  EVENT_CREATE_ROLES,
  MANAGE_ROLES,
  MEETING_NOTE_CREATE_ROLES,
  PROJECT_READ_ROLES,
  PROJECT_WRITE_ROLES,
  WIREFRAME_CREATE_ROLES,
} from '../utils/access';

type RouteInfo = { file: string; method: string; path: string; handler: string; auth: unknown; policies: any[] };

function routeFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return /[\\/]routes[\\/][^\\/]+\.ts$/.test(path) && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

function loadRoutes(): RouteInfo[] {
  const previous = (globalThis as any).strapi;
  const model = (uid: string) => {
    const name = uid.split('.')[1];
    return { uid, kind: 'collectionType', info: { singularName: name, pluralName: `${name}s` }, attributes: {} };
  };
  // Los routers del nucleo piden el modelo al cargarse; basta una forma minima.
  (globalThis as any).strapi = {
    contentType: model, getModel: model,
    plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }),
    config: { get: () => undefined },
  };
  try {
    return routeFiles(resolve('src/api')).flatMap(file => {
      const definition = require(file).default;
      return (definition.routes as any[]).map(route => ({
        file, method: route.method, path: route.path, handler: route.handler,
        auth: route.config?.auth, policies: route.config?.policies ?? [],
      }));
    });
  } finally {
    (globalThis as any).strapi = previous;
  }
}

const routes = loadRoutes();
const policyName = (policy: any) => (typeof policy === 'string' ? policy : policy.name);
const policyRoles = (route: RouteInfo): string[] | null => {
  const withRoles = route.policies.filter(policy => typeof policy !== 'string' && policy.config?.allowedRoles);
  return withRoles.length ? withRoles.flatMap(policy => policy.config.allowedRoles) : null;
};

// Rutas cuya autorizacion por rol vive en la ruta (politica con `allowedRoles`).
const roleGated = routes.filter(route => policyRoles(route));
// El resto de rutas de usuario: la autorizacion vive en el controlador o en el servicio.
const NON_USER_POLICIES = new Set(['global::is-superadmin', 'global::automation-token', 'api::observation.ingest-key']);
const controllerGated = routes.filter(route => !policyRoles(route) &&
  !route.policies.some(policy => NON_USER_POLICIES.has(policyName(policy))) &&
  !(route.auth === false && route.policies.length === 0));

test('the route walker really sees the API', () => {
  assert.ok(routes.length > 200, `only ${routes.length} routes were loaded`);
  assert.ok(roleGated.length > 100);
});

test('every tenant-access policy declares a non-empty allowedRoles list', () => {
  for (const route of routes) {
    for (const policy of route.policies) {
      if (policyName(policy) !== 'global::tenant-access') continue;
      assert.ok(Array.isArray(policy.config?.allowedRoles) && policy.config.allowedRoles.length > 0,
        `${route.method} ${route.path} (${route.handler}) would let every role through`);
    }
  }
});

// Fuente de verdad: unico conjunto de rutas con rol en la ruta abiertas a developer y designer.
const COLLABORATOR_ROUTES = [
  'GET api::project.project.find',
  'GET api::project.project.findOne',
  'GET project-canvas.find',
  'GET api::project-module.project-module.find',
  'GET api::project-module.project-module.findOne',
  'GET api::functionality.functionality.find',
  'GET api::functionality.functionality.findOne',
  'GET api::test-case.test-case.find',
  'GET api::test-case.test-case.findOne',
  'GET api::sprint.sprint.find',
  'GET api::sprint.sprint.findOne',
  'GET api::test-plan.test-plan.find',
  'GET api::test-plan.test-plan.findOne',
  'POST api::test-plan.test-plan.create',
  // Minutas (ver y crear), cuentas de prueba (ver y revelar) y contactos externos (solo ver).
  'GET api::meeting-note.meeting-note.find',
  'GET api::meeting-note.meeting-note.findOne',
  'POST api::meeting-note.meeting-note.create',
  'GET project-environment-account.list',
  'POST project-environment-account.reveal',
  'GET api::external-participant.external-participant.find',
  'GET api::external-participant.external-participant.findOne',
];

// Las unicas escrituras (POST) abiertas a los colaboradores, y la lista dedicada de cada una.
const COLLABORATOR_WRITES: Record<string, string[]> = {
  'POST api::test-plan.test-plan.create': EVENT_CREATE_ROLES,
  'POST api::meeting-note.meeting-note.create': MEETING_NOTE_CREATE_ROLES,
  'POST project-environment-account.reveal': ENVIRONMENT_ACCOUNT_REVEAL_ROLES,
};

// Rutas con rol en la ruta abiertas SOLO al designer, con la lista exacta de cada una: guardar el
// brief, el sistema de diseño y el contexto; crear y editar proyectos y sus cuentas de prueba.
const DESIGNER_ROUTE_ROLES: Record<string, string[]> = {
  'PUT project.saveWireframeBrief': WIREFRAME_CREATE_ROLES,
  'PUT project.saveDesignSystem': WIREFRAME_CREATE_ROLES,
  'PUT project.saveContext': WIREFRAME_CREATE_ROLES,
  'POST api::project.project.create': PROJECT_WRITE_ROLES,
  'PUT api::project.project.update': PROJECT_WRITE_ROLES,
  'PUT project-environment-account.replace': PROJECT_WRITE_ROLES,
};
const DESIGNER_ONLY_ROUTES = Object.keys(DESIGNER_ROUTE_ROLES);

test('developer and designer appear in exactly the expected role-gated routes', () => {
  for (const role of COLLABORATOR_ROLES) {
    const found = roleGated
      .filter(route => policyRoles(route)!.includes(role))
      .map(route => `${route.method} ${route.handler}`)
      .sort();
    const expected = role === 'designer' ? [...COLLABORATOR_ROUTES, ...DESIGNER_ONLY_ROUTES] : COLLABORATOR_ROUTES;
    assert.deepEqual(found, [...expected].sort(), `unexpected route access for ${role}`);
  }
});

test('collaborators only reach routes through the dedicated lists, never through the historical ones', () => {
  for (const route of roleGated) {
    const roles = policyRoles(route)!;
    const hasCollaborator = roles.some(role => (COLLABORATOR_ROLES as string[]).includes(role));
    if (!hasCollaborator) continue;
    const text = JSON.stringify(roles);
    const key = `${route.method} ${route.handler}`;
    const dedicated = DESIGNER_ROUTE_ROLES[key]
      ?? COLLABORATOR_WRITES[key] ?? (route.method === 'POST' ? EVENT_CREATE_ROLES : PROJECT_READ_ROLES);
    assert.equal(text, JSON.stringify(dedicated), `${route.method} ${route.handler}`);
  }
});

test('writes, deletes and reorders stay out of reach of the collaborators', () => {
  for (const route of roleGated) {
    const isRead = route.method === 'GET';
    const isAllowedWrite = `${route.method} ${route.handler}` in COLLABORATOR_WRITES;
    if (isRead || isAllowedWrite) continue;
    const designerOnly = DESIGNER_ONLY_ROUTES.includes(`${route.method} ${route.handler}`);
    for (const role of COLLABORATOR_ROLES) {
      assert.equal(policyRoles(route)!.includes(role), designerOnly && role === 'designer', `${route.method} ${route.handler} allows ${role}`);
    }
  }
});

test('minutas: update y delete siguen en MANAGE_ROLES; cuentas: replace en PROJECT_WRITE_ROLES; viewer no revela ni crea minutas', () => {
  const find = (handler: string) => roleGated.find(route => route.handler === handler)!;
  assert.deepEqual(policyRoles(find('api::meeting-note.meeting-note.update')), MANAGE_ROLES);
  assert.deepEqual(policyRoles(find('api::meeting-note.meeting-note.delete')), MANAGE_ROLES);
  assert.deepEqual(policyRoles(find('project-environment-account.replace')), ['owner', 'qa-lead', 'designer']);
  for (const handler of ['api::meeting-note.meeting-note.create', 'project-environment-account.reveal']) {
    assert.equal(policyRoles(find(handler))!.includes('viewer'), false, handler);
  }
  for (const route of roleGated.filter(item => item.handler.startsWith('api::external-participant.external-participant.') && item.method !== 'GET')) {
    for (const role of COLLABORATOR_ROLES) assert.equal(policyRoles(route)!.includes(role), false, `${route.method} ${route.handler}`);
  }
});

test('test plan update and delete keep MANAGE_ROLES and the story map and canvas write stay restricted', () => {
  const find = (handler: string, method?: string) => roleGated.find(route =>
    route.handler === handler && (!method || route.method === method))!;
  assert.deepEqual(policyRoles(find('api::test-plan.test-plan.update')), MANAGE_ROLES);
  assert.deepEqual(policyRoles(find('api::test-plan.test-plan.delete')), MANAGE_ROLES);
  assert.deepEqual(policyRoles(find('project-canvas.update')), MANAGE_ROLES);
  for (const route of roleGated.filter(item => item.path.includes('story-map'))) {
    for (const role of COLLABORATOR_ROLES) assert.equal(policyRoles(route)!.includes(role), false, route.handler);
  }
});

// Rutas de usuario sin rol en la ruta (las publicas, sin sesion ni politicas, quedan fuera). Cada una se resuelve en el controlador o el servicio:
//  - IA y plan-access: MANAGE_ROLES (authorizeAi/consumeAiUsage/authorizeExport), salvo generar
//    wireframes y bocetos (generar, revisar, eliminar y crear el brief: designer), y los informes (colaboradores excluidos).
//  - automatizacion: ENGINEERING_ROLES; Jira: ENGINEERING_ROLES o ADMIN_ROLES.
//  - equipo: ADMIN/OWNER, y `current` rechaza a los colaboradores; facturacion igual.
//  - disponibilidad (/test-plan-availability): EVENT_CREATE_ROLES en el controlador; developer y designer solo ven franjas ocupadas.
//  - jira-account y jira-oauth guardan solo credenciales personales del usuario; me.* y
//    participant-directory son del propio usuario o de su organizacion.
const CONTROLLER_GATED = [
  'GET /ai/project/wireframes', 'POST /ai/project/wireframes',
  'GET /ai/project/wireframe-sketches', 'POST /ai/project/wireframe-sketches',
  'DELETE /ai/project/wireframes/:versionId', 'DELETE /ai/project/wireframe-sketches/:versionId',
  'POST /ai/execution-evidence/interpret', 'GET /ai/provider-status', 'POST /ai/test-cases/generate',
  'POST /ai/meeting-notes/improve', 'POST /ai/execution-functionalities/recommend',
  'POST /ai/qa-strategy/candidates/analyze', 'POST /ai/project/analyze', 'POST /ai/project/wireframe-brief',
  'POST /ai/delivery-units/summary', 'POST /ai/reports/technical-analysis',
  'POST /ai/exploratory-conclusion/generate',
  'GET /automation-projects/:projectKey/catalog-connections', 'POST /automation-projects/:projectKey/catalog-requests',
  'GET /automation-projects/:projectKey/catalog-requests/:requestId',
  'POST /automation-projects/:projectKey/catalog-requests/:requestId/assignments',
  'POST /automation-connections/approve', 'GET /automation-connections', 'DELETE /automation-connections/:id',
  'POST /automation-ingestion/open-run', 'POST /automation-ingestion/publish-results',
  'GET /automation-runs/:runId/runner', 'POST /automation-runs/:runId/jobs', 'GET /automation-runs/:runId/jobs/:jobId',
  'POST /billing/upgrade-request',
  'GET /jira-account', 'PUT /jira-account', 'DELETE /jira-account',
  'GET /jira-integration/:projectKey', 'GET /jira-integration/:projectKey/projects',
  'GET /jira-integration/:projectKey/types/:jiraProjectId', 'PUT /jira-integration/:projectKey',
  'POST /jira-integration/:projectKey/issues', 'GET /jira-integration/:projectKey/issues/:issueKey',
  'POST /jira-integration/:projectKey/issues/:issueKey/comments',
  'GET /jira-oauth', 'POST /jira-oauth/start', 'POST /jira-oauth/complete', 'POST /jira-oauth/select-site',
  'GET /me/organization-usage', 'GET /me/project-contexts', 'GET /me/workspace', 'PUT /me/organization',
  'GET /organization-team', 'POST /organization-team/invitations',
  'PUT /organization-team/members/:documentId/role', 'PUT /organization-team/members/:documentId/projects',
  'PUT /organization-team/members/:documentId/deactivate', 'PUT /organization-team/members/:documentId/reactivate',
  'POST /organization-team/invitations/:documentId/resend', 'PUT /organization-team/invitations/:documentId/cancel',
  'GET /participant-directory/members',
  'GET /test-plan-availability',
  'POST /plan-access/ai', 'POST /plan-access/export', 'POST /plan-access/export/consume', 'POST /plan-access/report',
].sort();

test('routes without a role list in the route are exactly the reviewed set', () => {
  const found = [...new Set(controllerGated.map(route => `${route.method} ${route.path}`))].sort();
  assert.deepEqual(found, CONTROLLER_GATED);
});
