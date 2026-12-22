// Prueba de guarda: recorre las rutas reales de src/api/*/routes y exige que toda ruta que no sea
// GET esté protegida contra la escritura en un proyecto archivado. O bien pasa por
// `global::tenant-access` con un tipo que tiene proyecto, o bien figura en una lista explícita con
// el motivo y, si la protege su controlador, el archivo donde debe aparecer la comprobación. Una
// ruta nueva sin protección ni justificación hace fallar esta prueba.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PROJECT_WITH_ARCHIVE_GUARD } from './tenant-access';
import { EXPOSED_ACTIONS } from '../utils/access';

const API_DIR = resolve(__dirname, '..', 'api');
const src = (path: string) => readFileSync(resolve(__dirname, '..', '..', path), 'utf8');

type Found = { key: string; file: string; handler: string; policies: any[] };

function loadRoutes(): Found[] {
  const old = (globalThis as any).strapi;
  const model = (uid: string) => {
    const name = uid.split('.')[1];
    const schemaPath = join(API_DIR, name, 'content-types', name, 'schema.json');
    const info = existsSync(schemaPath) ? JSON.parse(readFileSync(schemaPath, 'utf8')).info : { singularName: name, pluralName: `${name}s` };
    return { uid, kind: 'collectionType', info, attributes: {} };
  };
  (globalThis as any).strapi = {
    contentType: model, getModel: model,
    plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }),
  };
  try {
    const found: Found[] = [];
    for (const module of readdirSync(API_DIR)) {
      const dir = join(API_DIR, module, 'routes');
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
        const exported = require(join(dir, file)).default;
        for (const route of exported.routes as any[]) {
          if (String(route.method).toUpperCase() === 'GET') continue;
          found.push({
            key: `${route.method} ${route.path}`, file: `src/api/${module}/routes/${file}`,
            handler: route.handler, policies: route.config?.policies ?? [],
          });
        }
      }
    }
    return found;
  } finally {
    (globalThis as any).strapi = old;
  }
}

const tenant = (route: Found) => route.policies.find((policy: any) => policy?.name === 'global::tenant-access');

// Rutas no-GET que solo leen, o que archivan/recuperan: pasan por la política con `allowArchived`.
const ALLOW_ARCHIVED: Record<string, string> = {
  'POST /projects/:documentId/archive': 'Archivar no puede estar bloqueado por el archivado.',
  'POST /projects/:documentId/unarchive': 'Recuperar no puede estar bloqueado por el archivado.',
  'POST /projects/:documentId/environment-accounts/:accountDocumentId/reveal': 'Revelar una cuenta solo lee: sigue permitido en un proyecto archivado.',
};

type Exemption = { reason: string; file?: string; includes?: string };
const CONTROLLER = (file: string, includes: string, reason: string): Exemption => ({ reason, file, includes });
const NO_PROJECT = (reason: string): Exemption => ({ reason });
const aiCentral = CONTROLLER('src/api/plan-access/services/plan-access.ts', 'assertProjectLoadedWritable',
  'La IA con proyecto pasa por plan-access.authorizeAi, que rechaza un proyecto archivado.');
const wireframeScope = CONTROLLER('src/api/ai/services/wireframe-scope.ts', "write?'PUT':'GET'",
  'authorizeWireframeProject(…, true) usa tenant-access con PUT sobre el proyecto, que rechaza un proyecto archivado.');
const ingestion = CONTROLLER('src/api/automation-ingestion/controllers/automation-ingestion.ts', 'assertProjectLoadedWritable',
  'El controlador rechaza un proyecto archivado.');
const jira = CONTROLLER('src/api/jira-integration/controllers/jira-integration.ts', 'assertProjectLoadedWritable',
  'El controlador rechaza un proyecto archivado.');
const catalog = CONTROLLER('src/api/automation-catalog/services/automation-catalog.ts', 'assertProjectLoadedWritable',
  'El servicio rechaza un proyecto archivado.');
const runner = CONTROLLER('src/api/automation-runner/services/automation-runner.ts', 'assertProjectLoadedWritable',
  'El servicio rechaza un proyecto archivado.');
const publicUat = CONTROLLER('src/api/public-uat-session/controllers/public-uat-session.ts', 'isProjectArchived',
  'El controlador rechaza un proyecto archivado, como a una sesión ya cerrada.');
const platform = NO_PROJECT('Administración de la plataforma: no escribe en proyectos de una organización.');
const organizationLevel = NO_PROJECT('Opera sobre la organización o sus miembros, no sobre datos de un proyecto.');
const userLevel = NO_PROJECT('Opera sobre la cuenta del usuario, no sobre datos de un proyecto.');
const machineSession = NO_PROJECT('Sesión de la máquina del ejecutor: no escribe contenido del proyecto (archivar exige antes que no haya trabajos en curso y las escrituras de resultados están protegidas).');

const EXEMPT: Record<string, Exemption> = {
  'POST /ai/project/wireframes': wireframeScope,
  'POST /ai/project/wireframe-sketches': wireframeScope,
  'DELETE /ai/project/wireframes/:versionId': wireframeScope,
  'DELETE /ai/project/wireframe-sketches/:versionId': wireframeScope,
  'POST /ai/execution-evidence/interpret': aiCentral,
  'POST /ai/test-cases/generate': aiCentral,
  'POST /ai/meeting-notes/improve': aiCentral,
  'POST /ai/exploratory-conclusion/generate': aiCentral,
  'POST /ai/execution-functionalities/recommend': aiCentral,
  'POST /ai/qa-strategy/candidates/analyze': aiCentral,
  'POST /ai/project/analyze': aiCentral,
  'POST /ai/project/wireframe-brief': aiCentral,
  'POST /ai/delivery-units/summary': aiCentral,
  'POST /ai/reports/technical-analysis': aiCentral,
  'POST /plan-access/ai': aiCentral,
  'POST /plan-access/export': NO_PROJECT('Exportar lee el proyecto; no lo modifica.'),
  'POST /plan-access/export/consume': NO_PROJECT('Contabiliza una exportación (lectura); no modifica el proyecto.'),
  'POST /plan-access/report': NO_PROJECT('Comprueba el plan para un reporte (lectura).'),
  'POST /auth/invitations/accept': userLevel,
  'POST /auth/password/forgot': userLevel,
  'POST /auth/signup': userLevel,
  'POST /automation-projects/:projectKey/catalog-requests': catalog,
  'POST /automation-projects/:projectKey/catalog-requests/:requestId/assignments': catalog,
  'POST /automation-connections/request': machineSession,
  'POST /automation-connections/poll': machineSession,
  'POST /automation-connections/disconnect': machineSession,
  'POST /automation-connections/approve': machineSession,
  'DELETE /automation-connections/:id': machineSession,
  'POST /automation-client/open-run': ingestion,
  'POST /automation-client/publish-results': ingestion,
  'POST /automation-ingestion/open-run': ingestion,
  'POST /automation-ingestion/publish-results': ingestion,
  'POST /automation-runner/register': machineSession,
  'POST /automation-runner/poll': machineSession,
  'POST /automation-runner/interrupt': machineSession,
  'POST /automation-runner/completeCatalog': machineSession,
  'POST /automation-runner/complete': runner,
  'POST /automation-runs/:runId/jobs': runner,
  'POST /billing/upgrade-request': organizationLevel,
  'PUT /jira-account': userLevel,
  'DELETE /jira-account': userLevel,
  'PUT /jira-integration/:projectKey': jira,
  'POST /jira-integration/:projectKey/issues': jira,
  'POST /jira-integration/:projectKey/issues/:issueKey/comments': jira,
  'POST /jira-oauth/start': userLevel,
  'POST /jira-oauth/complete': userLevel,
  'POST /jira-oauth/select-site': userLevel,
  'PUT /me/organization': organizationLevel,
  'POST /observation-widget/submit': CONTROLLER('src/api/observation/policies/ingest-key.ts', 'isProjectArchived',
    'La política pública de la clave rechaza el formulario con un mensaje neutro.'),
  'POST /organization-team/invitations': organizationLevel,
  'PUT /organization-team/members/:documentId/role': organizationLevel,
  'PUT /organization-team/members/:documentId/projects': organizationLevel,
  'PUT /organization-team/members/:documentId/deactivate': organizationLevel,
  'PUT /organization-team/members/:documentId/reactivate': organizationLevel,
  'POST /organization-team/invitations/:documentId/resend': organizationLevel,
  'PUT /organization-team/invitations/:documentId/cancel': organizationLevel,
  'POST /personal-notes': NO_PROJECT('Las notas personales no tienen proyecto.'),
  'PUT /personal-notes/:id': NO_PROJECT('Las notas personales no tienen proyecto.'),
  'DELETE /personal-notes/:id': NO_PROJECT('Las notas personales no tienen proyecto.'),
  'POST /external-participants': NO_PROJECT('Los participantes externos son contactos de la organización.'),
  'PUT /external-participants/:id': NO_PROJECT('Los participantes externos son contactos de la organización.'),
  'DELETE /external-participants/:id': NO_PROJECT('Los participantes externos son contactos de la organización.'),
  'POST /public-uat/:token/results/:resultDocumentId': publicUat,
  'POST /public-uat/:token/complete': publicUat,
  'PUT /superadmin/organizations/:documentId': platform,
  'POST /superadmin/organizations/:documentId/invitations': platform,
  'POST /superadmin/invitations/:documentId/resend': platform,
  'PUT /superadmin/invitations/:documentId/cancel': platform,
  'PUT /superadmin/memberships/:documentId/role': platform,
  'PUT /superadmin/memberships/:documentId/deactivate': platform,
  'PUT /superadmin/memberships/:documentId/reactivate': platform,
  'DELETE /superadmin/memberships/:documentId': platform,
  'PUT /superadmin/billing-requests/:documentId': platform,
};

const routes = loadRoutes();

test('la guarda descubre las rutas no-GET esperadas', () => {
  const keys = new Set(routes.map(route => route.key));
  for (const expected of ['PUT /projects/:id', 'POST /test-cases', 'DELETE /sprints/:id', 'POST /projects/:documentId/archive',
    'POST /test-run-results/batch-sync', 'PUT /projects/:documentId/canvas', 'POST /observation-widget/submit']) {
    assert.ok(keys.has(expected), `no se descubrió ${expected}`);
  }
  assert.ok(routes.length > 120);
});

test('toda ruta no-GET queda protegida por la política o figura en una lista justificada', () => {
  const unprotected: string[] = [];
  for (const route of routes) {
    const policy = tenant(route);
    const guarded = policy && PROJECT_WITH_ARCHIVE_GUARD.has(policy.config?.contentTypeUid) && !policy.config?.allowArchived;
    if (guarded) continue;
    if (policy?.config?.allowArchived) {
      if (!ALLOW_ARCHIVED[route.key]) unprotected.push(`${route.key} usa allowArchived sin justificación (${route.file})`);
      continue;
    }
    if (!EXEMPT[route.key]) unprotected.push(`${route.key} (${route.file}): sin política de archivado ni excepción justificada`);
  }
  assert.deepEqual(unprotected, []);
});

test('las listas explícitas no tienen entradas obsoletas', () => {
  const keys = new Set(routes.map(route => route.key));
  const stale = [...Object.keys(EXEMPT), ...Object.keys(ALLOW_ARCHIVED)].filter(key => !keys.has(key));
  assert.deepEqual(stale, []);
  // Una excepción no puede ocultar una ruta que sí está protegida por la política (la lista quedaría engañosa).
  for (const route of routes) {
    const policy = tenant(route);
    if (policy && PROJECT_WITH_ARCHIVE_GUARD.has(policy.config?.contentTypeUid) && !policy.config?.allowArchived) {
      assert.equal(route.key in EXEMPT, false, `${route.key} ya está protegida por la política`);
    }
  }
});

test('las excepciones que protege un controlador contienen de verdad la comprobación', () => {
  for (const [key, exemption] of Object.entries(EXEMPT)) {
    if (!exemption.file) continue;
    assert.ok(src(exemption.file).includes(exemption.includes!), `${key}: ${exemption.file} no contiene ${exemption.includes}`);
  }
});

test('cada ruta con allowArchived es una de las tres permitidas y sus acciones están expuestas', () => {
  const allowed = routes.filter(route => tenant(route)?.config?.allowArchived).map(route => route.key).sort();
  assert.deepEqual(allowed, Object.keys(ALLOW_ARCHIVED).sort());
  for (const route of routes) {
    if (route.key.startsWith('POST /projects/:documentId/') && tenant(route)?.config?.allowArchived) {
      const [controller, action] = route.handler.split('.');
      assert.ok((EXPOSED_ACTIONS as readonly string[]).includes(`api::${controller}.${controller}.${action}`), route.handler);
    }
  }
});

test('los proyectos no se pueden borrar: no hay DELETE /projects/:id ni acción expuesta', () => {
  assert.equal(routes.some(route => route.key.startsWith('DELETE /projects/')), false);
  assert.equal((EXPOSED_ACTIONS as readonly string[]).includes('api::project.project.delete'), false);
  for (const action of ['archive', 'unarchive']) {
    assert.ok((EXPOSED_ACTIONS as readonly string[]).includes(`api::project.project.${action}`));
  }
});
