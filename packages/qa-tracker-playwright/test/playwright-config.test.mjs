import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { withQaTracker } from '../src/playwright-config.mjs';
import { deleteConnection, saveConnection } from '../src/connection.mjs';
import { makeProject, publicationHandler, removeDir, runCli, startServer, token } from './helpers.mjs';

test('withQaTracker devuelve el mismo objeto cuando no aplica ninguna variable', () => {
  const config = { use: { baseURL: 'x' }, projects: [{ name: 'a' }] };
  assert.equal(withQaTracker(config, {}), config);
  assert.equal(withQaTracker(config, { QA_TRACKER_CAPTURE_ALL: 'false' }), config);
});

test('withQaTracker pone screenshot on global y por proyecto sin mutar la entrada', () => {
  const config = { use: { baseURL: 'x', screenshot: 'off' }, projects: [{ name: 'a', use: { locale: 'es' } }, { name: 'b' }], workers: 2 };
  const snapshot = structuredClone(config);
  const result = withQaTracker(config, { QA_TRACKER_CAPTURE_ALL: 'true' });
  assert.deepEqual(config, snapshot);
  assert.notEqual(result, config);
  assert.deepEqual(result, {
    use: { baseURL: 'x', screenshot: 'on' },
    projects: [{ name: 'a', use: { locale: 'es', screenshot: 'on' } }, { name: 'b', use: { screenshot: 'on' } }],
    workers: 2,
  });
  assert.deepEqual(withQaTracker({ testDir: 't' }, { QA_TRACKER_CAPTURE_ALL: 'true' }), { testDir: 't', use: { screenshot: 'on' } });
});

test('withQaTracker añade el reporter JSON normalizando reporter y sin duplicarlo', () => {
  const env = { QA_TRACKER_JSON_REPORT: '/tmp/r.json' };
  const json = ['json', { outputFile: '/tmp/r.json' }];
  assert.deepEqual(withQaTracker({}, env).reporter, [['list'], json]);
  assert.deepEqual(withQaTracker({}, { ...env, CI: '1' }).reporter, [['dot'], json]);
  assert.deepEqual(withQaTracker({ reporter: 'dot' }, env).reporter, [['dot'], json]);
  assert.deepEqual(withQaTracker({ reporter: [['html'], ['line']] }, env).reporter, [['html'], ['line'], json]);
  const own = { reporter: [['list'], ['json', { outputFile: 'otro.json' }]] };
  assert.equal(withQaTracker(own, env), own);
  const bare = { reporter: [['json']] };
  assert.equal(withQaTracker(bare, env), bare);
  const asString = { reporter: 'json' };
  assert.equal(withQaTracker(asString, env), asString);
  const input = { reporter: [['html']] };
  withQaTracker(input, env);
  assert.deepEqual(input, { reporter: [['html']] });
  // Ambas variables a la vez.
  const both = withQaTracker({ projects: [{ name: 'a' }] }, { ...env, QA_TRACKER_CAPTURE_ALL: 'true' });
  assert.equal(both.use.screenshot, 'on');
  assert.equal(both.projects[0].use.screenshot, 'on');
  assert.equal(both.reporter.length, 2);
});

const specs = {
  'tests/sample.spec.js':
    'const { test } = require("@playwright/test");\ntest("pasa", () => {});\ntest("falla", () => { throw new Error("boom"); });\n',
};

test('keepReporters con withQaTracker desde un playwright.config.ts CommonJS: genera el JSON y publica', { timeout: 120000 }, async () => {
  const prefix = 'qa-keep-reporters-';
  const dir = await makeProject(prefix, {
    ...specs,
    'playwright.config.ts':
      'import { defineConfig } from "@playwright/test";\n' +
      'import { withQaTracker } from "@qa-tracker/playwright/config";\n' +
      'export default withQaTracker(defineConfig({ testDir: "./tests", reporter: "dot", projects: [{ name: "chromium" }], workers: 1 }));\n',
  });
  const server = await startServer(publicationHandler({ documentId: 'run-keep' }));
  try {
    await fs.writeFile(path.join(dir, 'qa-tracker.config.mjs'),
      `export default { keepReporters: true, playwrightConfig: 'playwright.config.ts', environments: { local: ${JSON.stringify(server.url)} } };`);
    await saveConnection({ apiUrl: server.url, token, projectKey: 'KEEP', expiresAt: '2099-01-01' }, dir);
    const result = await runCli(['run', '--env', 'local'], { cwd: dir, env: { QA_TRACKER_API_URL: server.url } });
    assert.equal(result.code, 1, result.stdout + result.stderr);
    // El reporter "dot" del proyecto se conserva (con --reporter=list saldrian lineas por test, no puntos).
    assert.match(result.stdout, /^[·F]{2}$/m);
    assert.deepEqual(server.requests.map(request => request.url), ['/api/automation-client/open-run', '/api/automation-client/publish-results']);
    assert.deepEqual(server.requests[1].body.data.results.map(item => [item.automationReference, item.status]).sort(),
      [['sample.spec.js::falla', 'failed'], ['sample.spec.js::pasa', 'passed']]);
    assert.ok(JSON.parse(await fs.readFile(path.join(dir, 'test-results', 'qa-tracker-results.json'), 'utf8')).suites);
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
});

test('keepReporters sin reporter JSON: falla con la pista y no publica nada', { timeout: 120000 }, async () => {
  const prefix = 'qa-keep-nojson-';
  const dir = await makeProject(prefix, {
    ...specs,
    'playwright.config.cjs': 'module.exports = { testDir: "./tests", reporter: "dot", projects: [{ name: "chromium" }], workers: 1 };',
  });
  const server = await startServer(publicationHandler());
  try {
    await saveConnection({ apiUrl: server.url, token, projectKey: 'KEEP', expiresAt: '2099-01-01' }, dir);
    const env = { QA_TRACKER_API_URL: server.url, PLAYWRIGHT_LOCAL_BASE_URL: server.url, QA_TRACKER_KEEP_REPORTERS: 'true' };
    const result = await runCli(['run', '--env', 'local'], { cwd: dir, env });
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /No se genero un reporte JSON nuevo y valido/);
    assert.match(result.stderr, /Con keepReporters, envuelve tu configuración con withQaTracker o declara el reporter JSON con outputFile: process\.env\.QA_TRACKER_REPORT_PATH\./);
    assert.equal(server.requests.length, 0);
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
});
