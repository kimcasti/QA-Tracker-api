import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import coreRouter from './observation';
import widgetRoutes from './observation-widget';
import { ADMIN_ROLES, EXPOSED_ACTIONS, MANAGE_ROLES, READ_ROLES } from '../../../utils/access';

const exposed = (action: string) => (EXPOSED_ACTIONS as readonly string[]).includes(action);

function coreRoutes() {
  const old = (globalThis as any).strapi;
  const model = { uid: 'api::observation.observation', kind: 'collectionType', modelType: 'contentType',
    info: { singularName: 'observation', pluralName: 'observations' }, attributes: {} };
  (globalThis as any).strapi = { contentType: () => model, getModel: () => model, plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }) };
  try {
    return (typeof coreRouter.routes === 'function' ? (coreRouter as any).routes() : coreRouter.routes) as any[];
  } finally { (globalThis as any).strapi = old; }
}

test('core router exposes only find/findOne/update/delete with the right policies and registered actions', () => {
  const routes = coreRoutes();
  assert.deepEqual(routes.map(route => route.handler).sort(),
    ['api::observation.observation.delete', 'api::observation.observation.find', 'api::observation.observation.findOne', 'api::observation.observation.update']);
  for (const route of routes) {
    assert.equal(exposed(route.handler), true, route.handler);
    const [policy] = route.config.policies;
    assert.equal(route.config.policies.length, 1);
    const isUpdate = route.handler.endsWith('.update');
    const isDelete = route.handler.endsWith('.delete');
    assert.deepEqual(policy.config, { contentTypeUid: 'api::observation.observation', allowedRoles: isDelete ? ADMIN_ROLES : isUpdate ? MANAGE_ROLES : READ_ROLES });
    assert.equal(policy.name, route.handler.endsWith('.find') ? 'api::observation.read-access' : 'global::tenant-access');
  }
});

test('widget key routes are authenticated, project-scoped and admin-only; ingest is public with the key policy', () => {
  const byHandler = Object.fromEntries(widgetRoutes.routes.map(route => [route.handler, route]));
  const submit: any = byHandler['observation.submit'];
  assert.deepEqual([submit.method, submit.path], ['POST', '/observation-widget/submit']);
  assert.equal(submit.config.auth, false);
  assert.deepEqual(submit.config.policies, ['api::observation.ingest-key']);
  assert.equal(exposed('api::observation.observation.submit'), false);

  const config: any = byHandler['observation.widgetConfig'];
  assert.deepEqual([config.method, config.path], ['GET', '/observation-widget/config']);
  assert.equal(config.config.auth, false);
  assert.deepEqual(config.config.policies, [{ name: 'api::observation.ingest-key', config: { bucket: 'config' } }]);
  assert.equal(exposed('api::observation.observation.widgetConfig'), false);

  for (const [handler, method] of [['observation.getSource', 'GET'], ['observation.updateSource', 'PUT'], ['observation.rotateSource', 'POST']]) {
    const route: any = byHandler[handler];
    assert.deepEqual([route.method, route.path], [method, '/projects/:documentId/observation-source']);
    assert.notEqual(route.config.auth, false);
    assert.deepEqual(route.config.policies, [{ name: 'global::tenant-access', config: { contentTypeUid: 'api::project.project', allowedRoles: ADMIN_ROLES } }]);
    assert.equal(exposed(`api::observation.${handler}`), true);
  }
});

test('schemas: observation and source follow the required shape', () => {
  const read = (name: string) => JSON.parse(readFileSync(resolve(__dirname, `../../${name}/content-types/${name}/schema.json`), 'utf8'));
  const observation = read('observation');
  const source = read('observation-source');
  assert.equal(observation.options.draftAndPublish, false);
  assert.equal(observation.attributes.project.target, 'api::project.project');
  assert.equal(observation.attributes.project.required, true);
  assert.equal(observation.attributes.organization.required, true);
  assert.equal(observation.attributes.status.default, 'pending');
  assert.deepEqual(observation.attributes.result.enum, ['ok', 'observation']);
  assert.deepEqual([observation.attributes.recording.type, observation.attributes.hasRecording.type, observation.attributes.hasRecording.default], ['text', 'boolean', false]);
  assert.deepEqual([source.attributes.recordingEnabled.type, source.attributes.recordingEnabled.default, source.attributes.recordingEnabled.required], ['boolean', false, false]);
  assert.deepEqual([source.attributes.uatEnabled.type, source.attributes.uatEnabled.default], ['boolean', false]);
  assert.equal(source.attributes.ingestKey.private, true);
  assert.equal(source.attributes.ingestKey.unique, true);
  assert.equal(source.attributes.project.required, true);
});
