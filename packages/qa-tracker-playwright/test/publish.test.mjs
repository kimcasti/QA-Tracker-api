import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { deleteConnection, saveConnection } from '../src/connection.mjs';
import { passingReport, publicationHandler, removeDir, runCli, startServer, tempDir, token } from './helpers.mjs';

async function withProject(prefix, body, { connected = true } = {}) {
  const dir = await tempDir(prefix);
  const server = await startServer(publicationHandler());
  try {
    await deleteConnection(dir);
    if (connected) await saveConnection({ apiUrl: server.url, token, projectKey: 'PUB', expiresAt: '2099-01-01' }, dir);
    await body({ dir, server, env: { QA_TRACKER_API_URL: server.url } });
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
}

test('publish sin conexion falla sin peticiones, incluso con QA_TRACKER_TOKEN', { timeout: 60000 }, async () => {
  await withProject('qa-publish-none-', async ({ dir, server, env }) => {
    await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(passingReport()));
    const result = await runCli(['publish', 'report.json'], { cwd: dir, env: { ...env, QA_TRACKER_TOKEN: 'jwt-de-usuario', QA_TRACKER_PROJECT_KEY: 'PUB' } });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Esta carpeta no tiene conexión\. Ejecuta npm run qa:connect\./);
    assert.equal(server.requests.length, 0);
  }, { connected: false });
});

test('publish nunca envia un ambiente con sufijo -mock y conserva el modo en el titulo', { timeout: 60000 }, async () => {
  await withProject('qa-publish-mock-', async ({ dir, server, env }) => {
    await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(passingReport({ config: { metadata: { apiMode: 'mock' } } })));
    const result = await runCli(['publish', 'report.json'], { cwd: dir, env });
    assert.equal(result.code, 0, result.stderr);
    const [open, publish] = server.requests;
    assert.equal(open.url, '/api/automation-client/open-run');
    assert.equal(open.body.data.environment, 'local');
    assert.match(open.body.data.title, /\[mock\]/);
    assert.equal(publish.url, '/api/automation-client/publish-results');
    const summary = JSON.parse(await fs.readFile(path.join(dir, 'qa-tracker-publication-summary.json'), 'utf8'));
    assert.equal(summary.environment, 'local');
    assert.equal(summary.apiMode, 'mock');
    // Un reporte simulado nunca se mezcla con una ejecucion existente.
    server.requests.length = 0;
    const mixed = await runCli(['publish', 'report.json', '--run', 'existing'], { cwd: dir, env });
    assert.equal(mixed.code, 1);
    assert.match(mixed.stderr, /Publica mock en una ejecución nueva/);
    assert.equal(server.requests.length, 0);
  });
});

test('publish rechaza ambientes fuera de test, local y production sin peticiones', { timeout: 60000 }, async () => {
  await withProject('qa-publish-env-', async ({ dir, server, env }) => {
    await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(passingReport()));
    for (const value of ['staging', 'local-mock']) {
      const result = await runCli(['publish', 'report.json'], { cwd: dir, env: { ...env, QA_TRACKER_ENVIRONMENT: value } });
      assert.equal(result.code, 1);
      assert.match(result.stderr, /no es válido/);
    }
    assert.equal(server.requests.length, 0);
    const production = await runCli(['publish', 'report.json'], { cwd: dir, env: { ...env, QA_TRACKER_ENVIRONMENT: 'production' } });
    assert.equal(production.code, 0, production.stderr);
    assert.equal(server.requests[0].body.data.environment, 'production');
  });
});

test('publish usa la ruta posicional, --run y no pide un run nuevo', { timeout: 60000 }, async () => {
  await withProject('qa-publish-run-', async ({ dir, server, env }) => {
    await fs.writeFile(path.join(dir, 'custom.json'), JSON.stringify(passingReport()));
    const result = await runCli(['publish', 'custom.json', '--run', 'abc123'], { cwd: dir, env: { ...env, QA_TRACKER_REPORT_PATH: 'no-existe.json' } });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(server.requests.map(request => request.url), ['/api/automation-client/publish-results']);
    assert.equal(server.requests[0].body.data.testRunDocumentId, 'abc123');
    assert.equal(server.requests[0].body.data.removeMissingResults, false);
  });
});

test('publish rechaza una conexion vencida sin peticiones', { timeout: 60000 }, async () => {
  const prefix = 'qa-publish-expired-';
  const dir = await tempDir(prefix);
  const server = await startServer(publicationHandler());
  try {
    await saveConnection({ apiUrl: server.url, token, projectKey: 'PUB', expiresAt: '2000-01-01' }, dir);
    await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(passingReport()));
    const result = await runCli(['publish', 'report.json'], { cwd: dir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /La conexión venció/);
    assert.equal(server.requests.length, 0);
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
});
