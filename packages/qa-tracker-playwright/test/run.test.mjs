import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { deleteConnection, saveConnection } from '../src/connection.mjs';
import { makeProject, publicationHandler, removeDir, runCli, startServer, token } from './helpers.mjs';

test('run ejecuta Playwright sin reporter JSON propio, publica y conserva el codigo de fallo', { timeout: 120000 }, async () => {
  const prefix = 'qa-run-command-';
  const dir = await makeProject(prefix);
  const server = await startServer(publicationHandler({ documentId: 'run-cmd' }));
  try {
    const seen = path.join(dir, 'seen-env.json');
    await fs.writeFile(path.join(dir, 'playwright.config.cjs'),
      'module.exports = { testDir: "./tests", reporter: "dot", projects: [{ name: "chromium" }], workers: 1 };');
    await fs.mkdir(path.join(dir, 'tests'));
    await fs.writeFile(path.join(dir, 'tests', 'sample.spec.js'),
      'const { test } = require("@playwright/test");\n' +
      'test("pasa", () => { require("node:fs").writeFileSync(' + JSON.stringify(seen) + ', JSON.stringify({' +
      ' env: process.env.PLAYWRIGHT_ENV, url: process.env.PLAYWRIGHT_BASE_URL, tracked: process.env.QA_TRACKER_ENVIRONMENT })); });\n' +
      'test("falla", () => { throw new Error("boom"); });\n');
    await saveConnection({ apiUrl: server.url, token, projectKey: 'RUN', expiresAt: '2099-01-01' }, dir);
    const env = { QA_TRACKER_API_URL: server.url, PLAYWRIGHT_LOCAL_BASE_URL: server.url };

    const failing = await runCli(['run', '--env', 'local'], { cwd: dir, env });
    assert.equal(failing.code, 1, failing.stdout + failing.stderr);
    assert.deepEqual(server.requests.map(request => request.url), ['/api/automation-client/open-run', '/api/automation-client/publish-results']);
    assert.equal(server.requests[0].body.data.environment, 'local');
    const results = server.requests[1].body.data.results;
    assert.deepEqual(results.map(item => [item.automationReference, item.status]).sort(),
      [['sample.spec.js::falla', 'failed'], ['sample.spec.js::pasa', 'passed']]);
    assert.deepEqual(JSON.parse(await fs.readFile(seen, 'utf8')), { env: 'local', url: server.url, tracked: 'local' });
    assert.ok(JSON.parse(await fs.readFile(path.join(dir, 'test-results', 'qa-tracker-results.json'), 'utf8')).suites);
    assert.doesNotMatch(failing.stdout + failing.stderr, new RegExp(token));

    // Los argumentos tras "--" llegan a Playwright; si todo pasa el codigo es 0.
    server.requests.length = 0;
    const passing = await runCli(['run', '--env', 'local', '--', '--grep', 'pasa'], { cwd: dir, env });
    assert.equal(passing.code, 0, passing.stdout + passing.stderr);
    assert.equal(server.requests[1].body.data.results.length, 1);

    // Un ambiente sin URL configurada falla antes de ejecutar o publicar nada.
    server.requests.length = 0;
    const missing = await runCli(['run', '--env', 'test'], { cwd: dir, env });
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /ambiente solicitado no está configurado/);
    assert.equal(server.requests.length, 0);
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
});
