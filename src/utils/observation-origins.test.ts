import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import middlewareConfig from '../../config/middlewares';
import {
  OBSERVATION_INGEST_PATH, getWidgetOrigins, isIngestOriginAllowed, normalizeOrigin, resolveCorsOrigins,
} from './observation-origins';

const client = ['http://localhost:3000'];
const widget = ['https://app.ejemplo.com/', ' HTTPS://Otra.example.com '];

test('resolveCorsOrigins returns the union only for the exact ingest route', () => {
  assert.deepEqual(resolveCorsOrigins(OBSERVATION_INGEST_PATH, client, widget),
    ['http://localhost:3000', 'https://app.ejemplo.com', 'https://otra.example.com']);
  for (const path of ['/api/bugs', '/api/observations', '/api/observation-widget/submit/', '/api/observation-widget/submit/x', '/']) {
    assert.deepEqual(resolveCorsOrigins(path, client, widget), client);
  }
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
  assert.equal(isIngestOriginAllowed(undefined, client, widget), false);
});

test('strapi::cors origin is a per-request function scoped to the ingest route', async () => {
  const env: any = { array: (key: string, fallback: string[]) => key === 'OBSERVATION_WIDGET_ORIGINS' ? ['https://app.ejemplo.com'] : fallback };
  const cors = (middlewareConfig({ env } as any) as any[]).find(item => item?.name === 'strapi::cors');
  assert.equal(typeof cors.config.origin, 'function');
  assert.deepEqual(cors.config.origin({ path: OBSERVATION_INGEST_PATH }), ['http://localhost:3000', 'https://app.ejemplo.com']);
  assert.deepEqual(cors.config.origin({ path: '/api/projects' }), ['http://localhost:3000']);
  // Run through the real strapi matchOrigin to prove a function receiving ctx is honored.
  // The package `exports` map hides dist/, so require it by absolute path.
  const { matchOrigin } = require(resolve(process.cwd(), 'node_modules/@strapi/core/dist/middlewares/cors.js'));
  assert.equal(await matchOrigin('https://app.ejemplo.com', cors.config.origin, { path: OBSERVATION_INGEST_PATH }), 'https://app.ejemplo.com');
  assert.equal(await matchOrigin('https://app.ejemplo.com', cors.config.origin, { path: '/api/projects' }), '');
  assert.equal(cors.config.credentials, true);
});
