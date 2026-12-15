// Prueba de guarda: recorre src/api y exige que todo listado de un modulo con relacion
// `organization` llegue a la consulta limitado a las organizaciones del usuario. Un modulo nuevo
// sin alcance hace fallar esta prueba.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, context } from '../utils/tenant-test-fixture';

const API_DIR = join(__dirname, '..', 'api');

// Modulos que filtran por su cuenta, con una frase que lo justifica y su alcance propio.
const OWN_SCOPE: Record<string, { reason: string; query?: Record<string, unknown>; check: (captured: any) => void }> = {
  'personal-note': {
    reason: 'Las notas personales se filtran ademas por propietario y solo por la organizacion activa.',
    check: q => {
      assert.deepEqual(q.filters.organization.documentId, { $eq: 'A' });
      assert.deepEqual(q.filters.owner.id, { $eq: 1 });
    },
  },
  'project-comment': {
    reason: 'Los comentarios se listan por un proyecto obligatorio al que el usuario debe tener acceso.',
    query: { project: 'pA' },
    check: q => assert.deepEqual(q.filters.$and[1], { project: { documentId: { $eq: 'pA' } } }),
  },
};

function listHandlers(moduleName: string): string[] {
  const routesDir = join(API_DIR, moduleName, 'routes');
  if (!existsSync(routesDir)) return [];
  const handlers = new Set<string>();
  for (const file of readdirSync(routesDir).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
    const source = readFileSync(join(routesDir, file), 'utf8');
    if (source.includes('createCoreRouter')) {
      const only = source.match(/only:\s*\[([^\]]*)\]/);
      if (!only || only[1].includes('find')) handlers.add('find');
    }
    for (const route of source.matchAll(/method:\s*'GET',\s*path:\s*'([^']*)',\s*handler:\s*'[^.']+\.([^']+)'/g)) {
      if (!route[1].includes(':') && /^(find|list)/i.test(route[2])) handlers.add(route[2]);
    }
  }
  return [...handlers];
}

function modulesWithOrganization(): string[] {
  return readdirSync(API_DIR, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
    .filter(name => {
      const typesDir = join(API_DIR, name, 'content-types');
      if (!existsSync(typesDir)) return false;
      return readdirSync(typesDir).some(type => {
        const schemaPath = join(typesDir, type, 'schema.json');
        if (!existsSync(schemaPath)) return false;
        const organization = JSON.parse(readFileSync(schemaPath, 'utf8')).attributes?.organization;
        return organization?.type === 'relation';
      });
    });
}

const targets = modulesWithOrganization().flatMap(name => listHandlers(name).map(handler => [name, handler] as const));

test('the guard discovers the expected listings', () => {
  const names = new Set(targets.map(([name]) => name));
  for (const expected of ['project', 'sprint', 'test-case', 'test-run', 'test-cycle', 'bug', 'public-uat-session']) {
    assert.ok(names.has(expected), `listing of ${expected} was not discovered`);
  }
  assert.ok(targets.length >= 21);
});

for (const [name, handler] of targets) {
  test(`${name}.${handler} limits the listing to the user organizations`, async () => {
    const f = fixture();
    f.strapi.contentType = () => ({ kind: 'collectionType' });
    const uid = `api::${name}.${name}`;
    const captured: any[] = [];
    f.strapi.service = (serviceUid: string) => ({
      find: async (input: any) => { if (serviceUid === uid) captured.push(input); return { results: [], pagination: {} }; },
    });
    const baseDocuments = f.strapi.documents;
    f.strapi.documents = (documentsUid: string) => {
      const documents = baseDocuments(documentsUid);
      return {
        ...documents,
        findMany: async (input: any) => { if (documentsUid === uid) captured.push(input); return documents.findMany(); },
      };
    };
    (globalThis as any).strapi = f.strapi;
    const { default: factory } = await import(`../api/${name}/controllers/${name}.ts`);
    const controller = factory({ strapi: f.strapi });
    controller.validateQuery = async () => {};
    controller.sanitizeQuery = async (ctx: any) => ctx.query;
    controller.sanitizeOutput = async (data: any) => data;
    controller.transformResponse = (data: any) => data;

    const exception = OWN_SCOPE[name];
    const ctx: any = context(undefined, {}, 'GET');
    ctx.query = exception?.query ?? {};
    ctx.send = (data: unknown) => data;
    await controller[handler](ctx);

    assert.ok(captured.length > 0, `${name}.${handler} did not query ${uid}`);
    const query = captured[captured.length - 1];
    if (exception) {
      exception.check(query);
      return;
    }
    const conditions = [query.filters, ...(query.filters?.$and ?? [])];
    const scope = conditions.find((condition: any) => Array.isArray(condition?.organization?.documentId?.$in));
    assert.ok(scope, `${name}.${handler} queried without an organization filter: ${JSON.stringify(query.filters)}`);
    assert.deepEqual(scope.organization.documentId.$in, ['A', 'B']);
  });
}
