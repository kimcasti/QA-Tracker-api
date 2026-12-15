import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import pngjs from 'pngjs';
import { collectResults } from '../src/evidence.mjs';
import { resolvePlaywrightCli } from '../src/playwright.mjs';
import { cleanEnv, makeProject, publicationHandler, removeDir, runCli, startServer, token } from './helpers.mjs';
import { deleteConnection, saveConnection } from '../src/connection.mjs';

const { PNG } = pngjs;
const reportFor = tests => ({ suites: [{ suites: [{ specs: [{
  file: 'auth\\login.spec.ts', title: 'login', tests,
}] }] }] });

test('preserves failure text safely even without screenshot artifacts', async () => {
  const [result] = await collectResults(reportFor([{ projectName: 'chromium', results: [{
    status: 'timedOut', errors: [{ message: '\u001b[31mExpected <button> & "Save"\u001b[0m' }],
    attachments: [{ name: 'screenshot', contentType: 'image/png', path: 'missing-evidence.png' }],
  }] }]), path.join(process.cwd(), 'report.json'));
  assert.equal(result.status, 'failed');
  assert.equal(result.automationReference, 'auth/login.spec.ts::login');
  assert.match(result.notes, /Expected &lt;button&gt; &amp; &quot;Save&quot;/);
  assert.doesNotMatch(result.notes, /\u001b|<button>/);
  assert.match(result.notes, /Captura no disponible/);
});

test('uses final retry per browser and preserves another browser failure', async () => {
  const recovered = { projectName: 'chromium', results: [{ status: 'failed' }, { status: 'passed', retry: 1 }] };
  const [passed] = await collectResults(reportFor([recovered]), 'report.json');
  assert.equal(passed.status, 'passed');
  assert.equal(passed.notes, undefined);
  const [failed] = await collectResults(reportFor([recovered, { projectName: 'firefox', results: [{ status: 'failed' }] }]), 'report.json');
  assert.equal(failed.status, 'failed');
  assert.match(failed.notes, /firefox/);
  assert.doesNotMatch(failed.notes, /chromium/);
});

// Variante sin navegador de la prueba de la fuente: el test fallido adjunta su propia
// captura PNG, de modo que el reporte real de Playwright incluye un archivo de evidencia.
test('publishes a real Playwright failure with its screenshot to an isolated HTTP receiver', { timeout: 60000 }, async () => {
  const prefix = 'qa-evidence-check-';
  const dir = await makeProject(prefix);
  const server = await startServer(publicationHandler({ documentId: 'isolated-evidence-check' }));
  try {
    const png = new PNG({ width: 16, height: 16 });
    png.data.fill(200);
    const body = PNG.sync.write(png).toString('base64');
    await fs.mkdir(path.join(dir, 'tests'));
    await fs.writeFile(path.join(dir, 'tests', 'failure.spec.cjs'), `
      const { test, expect } = require('@playwright/test');
      test('controlled failure', async ({}, testInfo) => {
        await testInfo.attach('screenshot', { body: Buffer.from(${JSON.stringify(body)}, 'base64'), contentType: 'image/png' });
        expect('Actual').toBe('Expected');
      });
    `);
    const reportPath = path.join(dir, 'results.json');
    await fs.writeFile(path.join(dir, 'playwright.config.cjs'), `module.exports = ${JSON.stringify({
      testDir: './tests', outputDir: './artifacts', retries: 0, workers: 1,
      reporter: [['json', { outputFile: reportPath }]],
    })};`);
    const playwright = spawnSync(process.execPath, [resolvePlaywrightCli(dir), 'test'], { cwd: dir, env: cleanEnv(), encoding: 'utf8', windowsHide: true });
    assert.equal(playwright.status, 1, playwright.stdout + playwright.stderr);
    await saveConnection({ apiUrl: server.url, token, projectKey: 'ISOLATED', expiresAt: '2099-01-01' }, dir);
    const published = await runCli(['publish', 'results.json'], { cwd: dir, env: { QA_TRACKER_API_URL: server.url } });
    assert.equal(published.code, 0, published.stderr);
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[1].url, '/api/automation-client/publish-results');
    const [result] = server.requests[1].body.data.results;
    assert.equal(server.requests[1].body.data.removeMissingResults, false);
    assert.equal(result.automationReference, 'failure.spec.cjs::controlled failure');
    assert.equal(result.status, 'failed');
    assert.match(result.notes, /Resultado obtenido:/);
    assert.match(result.notes, /Expected/);
    assert.match(result.notes, /Actual/);
    assert.match(result.evidenceImage, /^data:image\/png;base64,/);
    assert.equal(Buffer.from(result.evidenceImage.split(',')[1], 'base64').subarray(1, 4).toString(), 'PNG');
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
});
