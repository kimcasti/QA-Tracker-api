import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { saveConnection, deleteConnection } from '../src/connection.mjs';
import { makeProject, removeDir, startCli, startServer, token, version } from './helpers.mjs';

test('runner polls a local fake API, executes only selected tests and resends without running again', { timeout: 90000 }, async () => {
  const prefix = 'qa-runner-protocol-';
  const root = await makeProject(prefix);
  await fs.mkdir(path.join(root, 'tests'));
  // E2E_API_MODE y PLAYWRIGHT_PROJECTS llegan al hijo desde runnerEnv del archivo, no desde el codigo del paquete.
  await fs.writeFile(path.join(root, 'qa-tracker.config.mjs'),
    "export default { runnerEnv: { E2E_API_MODE: 'real', PLAYWRIGHT_PROJECTS: 'chromium' } };");
  await fs.writeFile(path.join(root, 'playwright.config.cjs'),
    'module.exports = { testDir: "./tests", projects: [{ name: "chromium" }] };');
  const executed = path.join(root, 'executed.txt');
  await fs.writeFile(path.join(root, 'tests', 'sample.spec.js'),
    'const { test } = require("@playwright/test");\n' +
    'test("selected", () => { const assert = require("node:assert/strict"); assert.equal(process.env.PLAYWRIGHT_ENV, "test"); assert.equal(process.env.PLAYWRIGHT_BASE_URL, "https://test.example.com"); ' +
    'assert.equal(process.env.QA_TRACKER_CAPTURE_ALL, "true"); assert.equal(process.env.PLAYWRIGHT_PROJECTS, "chromium"); assert.equal(process.env.E2E_API_MODE, "real"); ' +
    'require("node:fs").appendFileSync(' + JSON.stringify(executed) + ', "once\\n"); });\n' +
    'test("unselected", () => { throw new Error("Must never run"); });\n');
  const reference = 'sample.spec.js::selected';
  const job = { id: 123, environment: 'test', state: 'pending', cases: [{ reference }], runId: 'existing-run' };
  let registered = false, claimCount = 0, publicationCount = 0, interrupted = false;
  let registration;
  let lastPayload;
  let rejectRegistration = false;
  const server = await startServer((request, incoming, res) => {
    const { data } = request.body;
    const action = request.url.split('/').at(-1);
    let response = {};
    if (action === 'register') {
      if (rejectRegistration) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Registro rechazado: sesion no disponible.' } }));
        return;
      }
      registered = true;
      registration = data;
    } else if (action === 'poll') {
      if (data.claim && job.state === 'pending') {
        claimCount++; job.state = 'running';
        response = { job, claimed: true };
      } else response = { job: job.state === 'running' ? job : null, claimed: false };
    } else if (action === 'complete') {
      publicationCount++;
      if (lastPayload) assert.deepEqual(data.results, lastPayload);
      lastPayload = data.results;
      job.state = 'completed';
      // The first response is lost after the server stored results.
      if (publicationCount === 1) { incoming.socket.destroy(); return; }
      response = job;
    } else if (action === 'interrupt') { interrupted = true; }
    return { data: response };
  });
  const apiUrl = server.url;
  let current;
  try {
    await saveConnection({ apiUrl, token, projectKey: 'FAKE', projectName: 'Fake', expiresAt: '2099-01-01' }, root);
    const start = args => startCli(['runner', ...args], { cwd: root, env: {
      QA_TRACKER_API_URL: apiUrl, QA_TRACKER_PROJECT_KEY: 'FAKE',
      PLAYWRIGHT_ENV: 'local', PLAYWRIGHT_BASE_URL: apiUrl,
      PLAYWRIGHT_LOCAL_BASE_URL: apiUrl, PLAYWRIGHT_TEST_BASE_URL: 'https://test.example.com',
    } });
    current = start([]);
    const deadline = Date.now() + 50000;
    while (publicationCount < 2 && Date.now() < deadline && current.child.exitCode === null) await delay(200);
    assert.equal(publicationCount, 2, current.output());
    assert.equal(registered, true);
    assert.deepEqual(registration.environments, ['local', 'test']);
    assert.deepEqual([...registration.catalog].sort(), [reference, 'sample.spec.js::unselected'].sort());
    assert.equal(registration.catalogRefreshVersion, 1);
    assert.equal(registration.clientVersion, version);
    assert.equal(claimCount, 1);
    assert.equal(interrupted, false);
    assert.equal(await fs.readFile(executed, 'utf8'), 'once\n');
    assert.deepEqual(lastPayload.map(item => item.automationReference), [reference]);
    assert.equal(lastPayload[0].status, 'passed');
    // El servidor cuenta la peticion al recibirla; el ejecutor escribe delivered.json despues de la respuesta.
    const deliveredFile = path.join(root, 'test-results', 'runner', '123', 'delivered.json');
    const deliveredDeadline = Date.now() + 15000;
    let delivered = false;
    while (!delivered && Date.now() < deliveredDeadline && current.child.exitCode === null) {
      delivered = await fs.access(deliveredFile).then(() => true, () => false);
      if (!delivered) await delay(100);
    }
    assert.ok(delivered || await fs.access(deliveredFile).then(() => true, () => false), 'No aparecio delivered.json.\n' + current.output());
    // The test stops this test-owned runner only, after its browser-free child exited.
    current.child.kill();
    await current.done;
    const journal = path.join(root, 'test-results', 'runner', '123');
    assert.ok(JSON.parse(await fs.readFile(path.join(journal, 'outbox.json'), 'utf8')));
    for (const file of ['job.json', 'selection.txt', 'preflight.json', 'executed.json', 'results.json', 'delivered.json']) {
      await fs.access(path.join(journal, file));
    }
    assert.doesNotMatch(current.output(), new RegExp(token));
    rejectRegistration = true;
    current = start([]);
    const rejected = await current.done;
    assert.equal(rejected.code, 1, current.output());
    assert.match(current.output(), /HTTP 400 \(register\).*Registro rechazado: sesion no disponible\./);
    assert.doesNotMatch(current.output(), /Assertion failed|UV_HANDLE_CLOSING|at request/);
    assert.equal(claimCount, 1, 'Un registro rechazado no debe reclamar trabajos.');
  } finally {
    if (current?.child.exitCode === null) current.child.kill();
    await server.close();
    await deleteConnection(root);
    await removeDir(root, prefix);
  }
});
