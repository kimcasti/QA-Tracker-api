import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import middlewareConfig from '../../config/middlewares';
import {
  OBSERVATION_CONFIG_PATH, OBSERVATION_INGEST_PATH, getWidgetOrigins, isIngestOriginAllowed, isOpenCorsPath, normalizeOrigin, resolveCorsOrigins,
} from './observation-origins';

const client = ['http://localhost:3000'];
const widget = ['https://app.ejemplo.com/', ' HTTPS://Otra.example.com '];

test('resolveCorsOrigins: submit gets the list, config is open to any origin, others are unchanged', () => {
  assert.equal(OBSERVATION_CONFIG_PATH, '/api/observation-widget/config');
  assert.deepEqual(resolveCorsOrigins(OBSERVATION_INGEST_PATH, client, widget),
    ['http://localhost:3000', 'https://app.ejemplo.com', 'https://otra.example.com']);
  assert.deepEqual(resolveCorsOrigins(OBSERVATION_CONFIG_PATH, client, widget), ['*']);
  for (const path of ['/api/bugs', '/api/observations', '/api/observation-widget/otra', '/api/observation-widget', '/api/observation-widget/config/',
    '/api/observation-widget/config/x', '/api/observation-widget/configx', '/api/observation-widget/config?x=1', '/API/observation-widget/config',
    '/api/observation-widget/submit/', '/api/observation-widget/submit/x', '/']) {
    assert.deepEqual(resolveCorsOrigins(path, client, widget), client, path);
    assert.equal(isOpenCorsPath(path), false, path);
  }
  assert.equal(isOpenCorsPath(OBSERVATION_CONFIG_PATH), true);
});

test('widget origins are normalized and wildcards are discarded', () => {
  assert.equal(normalizeOrigin(' https://A.com/// '), 'https://a.com');
  const env = { array: (_key: string, fallback?: string[]) => ['https://a.com/', '*', '', 'https://*.b.com', 'https://a.com'] ?? fallback };
  assert.deepEqual(getWidgetOrigins(env), ['https://a.com']);
  assert.deepEqual(getWidgetOrigins({ array: (_k: string, d?: string[]) => d ?? [] }), []);
});

test('server-side origin check uses the same list as CORS', () => {
  assert.equal(isIngestOriginAllowed('https://app.ejemplo.com', client, widget), true);
  assert.equal(isIngestOriginAllowed('https://evil.example', client, widget), false);
  assert.equal(isIngestOriginAllowed('', client, widget), false);
  // the server-side decision (403) does not depend on the open CORS of config
  assert.equal(isIngestOriginAllowed('https://no-permitido.example', client, widget), false);
  assert.equal(isIngestOriginAllowed(undefined, client, widget), false);
});

test('strapi::cors origin is a per-request function scoped to the ingest route', async () => {
  const env: any = Object.assign((_key: string, fallback?: string) => fallback, { int: (_key: string, fallback: number) => fallback, array: (key: string, fallback: string[]) => key === 'OBSERVATION_WIDGET_ORIGINS' ? ['https://app.ejemplo.com'] : fallback });
  const cors = (middlewareConfig({ env } as any) as any[]).find(item => item?.name === 'strapi::cors');
  assert.equal(typeof cors.config.origin, 'function');
  assert.deepEqual(cors.config.origin({ path: OBSERVATION_INGEST_PATH }), ['http://localhost:3000', 'https://app.ejemplo.com']);
  assert.deepEqual(cors.config.origin({ path: '/api/projects' }), ['http://localhost:3000']);
  // Run through the real strapi matchOrigin to prove a function receiving ctx is honored.
  // The package `exports` map hides dist/, so require it by absolute path.
  const { matchOrigin } = require(resolve(process.cwd(), 'node_modules/@strapi/core/dist/middlewares/cors.js'));
  assert.equal(await matchOrigin('https://app.ejemplo.com', cors.config.origin, { path: OBSERVATION_INGEST_PATH }), 'https://app.ejemplo.com');
  assert.equal(await matchOrigin('https://app.ejemplo.com', cors.config.origin, { path: '/api/projects' }), '');
  assert.deepEqual(cors.config.origin({ path: OBSERVATION_CONFIG_PATH }), ['*']);
  for (const path of ['/api/observation-widget/otra', '/api/observations', '/api/observation-widget/config/x']) {
    assert.deepEqual(cors.config.origin({ path }), ['http://localhost:3000']);
    assert.equal(await matchOrigin('https://app.ejemplo.com', cors.config.origin, { path }), '');
  }
  // config: any origin is echoed (listed or not); submit stays closed to unlisted origins
  for (const origin of ['https://app.ejemplo.com', 'https://no-permitido.example']) {
    assert.equal(await matchOrigin(origin, cors.config.origin, { path: OBSERVATION_CONFIG_PATH }), origin);
  }
  assert.equal(await matchOrigin('https://no-permitido.example', cors.config.origin, { path: OBSERVATION_INGEST_PATH }), '');
  // credentials: never on config, still on every other route
  assert.equal(cors.config.credentials({ path: OBSERVATION_CONFIG_PATH }), false);
  assert.equal(cors.config.credentials({ path: OBSERVATION_INGEST_PATH }), true);
  assert.equal(cors.config.credentials({ path: '/api/projects' }), true);
});
