import test from 'node:test';
import assert from 'node:assert/strict';
import policy from '../../../policies/tenant-access';
import { EXPOSED_ACTIONS, MANAGE_ROLES } from '../../../utils/access';
import { fixture, context } from '../../../utils/tenant-test-fixture';

function loadRoutes() {
  const old = (globalThis as any).strapi;
  const model = { uid: 'api::meeting-note.meeting-note', kind: 'collectionType', info: { singularName: 'meeting-note', pluralName: 'meeting-notes' }, attributes: {} };
  (globalThis as any).strapi = {
    contentType: () => model, getModel: () => model,
    plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }),
  };
  try { return require('./meeting-note').default.routes as any[]; }
  finally { (globalThis as any).strapi = old; }
}

test('la minuta se elimina con DELETE /meeting-notes/:id para MANAGE_ROLES y la acción está expuesta', () => {
  const route = loadRoutes().find(item => item.method === 'DELETE')!;
  assert.equal(route.path, '/meeting-notes/:id');
  assert.equal(route.handler, 'api::meeting-note.meeting-note.delete');
  assert.deepEqual(route.config.policies, [{ name: 'global::tenant-access', config: { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: MANAGE_ROLES } }]);
  assert.ok((EXPOSED_ACTIONS as readonly string[]).includes('api::meeting-note.meeting-note.delete'));
});

test('borrar una minuta: un viewer, y otra organización no pueden; el rol y la organización correctos sí', async () => {
  const config = loadRoutes().find(item => item.method === 'DELETE')!.config.policies[0].config;
  const f = fixture();
  const attempt = (id: string) => policy({ ...context(undefined, {}, 'DELETE'), params: { id } } as any, config, f);
  assert.equal(await attempt('own'), true);
  await assert.rejects(attempt('viewer'), /role cannot perform/);
  await assert.rejects(attempt('foreign'), /Cross-organization/);
});
