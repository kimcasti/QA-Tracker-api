import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { deleteConnection, saveConnection } from '../src/connection.mjs';
import { makeProject, removeDir, startCli, startServer, token } from './helpers.mjs';

// Ejecuta el ejecutor contra una API simulada con un unico trabajo y devuelve lo que vio el hijo de Playwright.
async function runnerSees({ configFile, projectName, prefix }) {
  const root = await makeProject(prefix);
  const seenFile = path.join(root, 'seen.json');
  await fs.mkdir(path.join(root, 'tests'));
  await fs.writeFile(path.join(root, 'playwright.config.cjs'),
    `module.exports = { testDir: "./tests", projects: [{ name: ${JSON.stringify(projectName)} }] };`);
  await fs.writeFile(path.join(root, 'tests', 'sample.spec.js'),
    'const { test } = require("@playwright/test");\n' +
    'test("selected", () => { const e = process.env; require("node:fs").writeFileSync(' + JSON.stringify(seenFile) + ', JSON.stringify({' +
    ' mode: e.E2E_API_MODE, projects: e.PLAYWRIGHT_PROJECTS, capture: e.QA_TRACKER_CAPTURE_ALL, html: e.PLAYWRIGHT_HTML_OPEN, custom: e.CUSTOM_FLAG })); });\n');
  if (configFile) await fs.writeFile(path.join(root, 'qa-tracker.config.mjs'), configFile);
  const job = { id: 7, environment: 'local', state: 'pending', cases: [{ reference: 'sample.spec.js::selected' }] };
  let completed = false;
  const server = await startServer(request => {
    const action = request.url.split('/').at(-1);
    if (action === 'poll') {
      if (request.body.data.claim && job.state === 'pending') { job.state = 'running'; return { data: { job, claimed: true } }; }
      return { data: { job: job.state === 'running' ? job : null, claimed: false } };
    }
    if (action === 'complete') { completed = true; job.state = 'completed'; }
    return { data: {} };
  });
  let current;
  try {
    await saveConnection({ apiUrl: server.url, token, projectKey: 'CFG', projectName: 'Cfg', expiresAt: '2099-01-01' }, root);
    current = startCli(['runner'], { cwd: root, env: { QA_TRACKER_API_URL: server.url, PLAYWRIGHT_LOCAL_BASE_URL: server.url } });
    const deadline = Date.now() + 50000;
    while (!completed && Date.now() < deadline && current.child.exitCode === null) await delay(200);
    assert.equal(completed, true, current.output());
    return JSON.parse(await fs.readFile(seenFile, 'utf8'));
  } finally {
    if (current?.child.exitCode === null) { current.child.kill(); await current.done; }
    await server.close();
    await deleteConnection(root);
    await removeDir(root, prefix);
  }
}

test('el ejecutor pasa al hijo el runnerEnv y el project del archivo de configuración', { timeout: 90000 }, async () => {
  const seen = await runnerSees({
    prefix: 'qa-runner-file-', projectName: 'e2e',
    configFile: "export default { project: 'e2e', runnerEnv: { E2E_API_MODE: 'real', PLAYWRIGHT_PROJECTS: 'e2e', CUSTOM_FLAG: 'si' } };",
  });
  assert.deepEqual(seen, { mode: 'real', projects: 'e2e', capture: 'true', html: 'never', custom: 'si' });
});

test('sin archivo no llegan E2E_API_MODE ni PLAYWRIGHT_PROJECTS al hijo, pero sí QA_TRACKER_CAPTURE_ALL', { timeout: 90000 }, async () => {
  const seen = await runnerSees({ prefix: 'qa-runner-nofile-', projectName: 'chromium', configFile: null });
  assert.deepEqual(seen, { capture: 'true', html: 'never' });
});
