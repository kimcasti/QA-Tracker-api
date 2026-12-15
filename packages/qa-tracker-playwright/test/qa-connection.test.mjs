import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeUrl, saveConnection, loadConnection, deleteConnection, connectionPath } from '../src/connection.mjs';
import { passingReport, publicationHandler, removeDir, runCli, startServer, tempDir } from './helpers.mjs';

test('only HTTPS and loopback HTTP origins are accepted', () => {
  for (const value of ['http://example.com', 'https://user:secret@example.com', 'file:///tmp/x', 'https://example.com/path', 'https://example.com?q=x']) assert.throws(() => safeUrl(value));
  assert.equal(safeUrl('https://qa.example.com/'), 'https://qa.example.com');
  assert.equal(safeUrl('http://127.0.0.1:1337'), 'http://127.0.0.1:1337');
});

test('credentials stay outside the repo, isolated by folder, and publish through the saved connection', { timeout: 60000 }, async () => {
  const folder = await tempDir('qa-connection-test-');
  const other = await tempDir('qa-other-test-');
  const token = `qat_${'b'.repeat(64)}`;
  const server = await startServer(request => {
    if (request.url.endsWith('open-run')) assert.equal(request.body.data.projectKey, 'LPAS-TEST');
    return publicationHandler({ documentId: 'isolated' })(request);
  });
  try {
    await saveConnection({ apiUrl: server.url, token, projectKey: 'LPAS-TEST', expiresAt: '2099-01-01' }, folder);
    assert.equal((await loadConnection(folder)).token, token);
    assert.equal(await loadConnection(other), null);
    const filename = await connectionPath(folder);
    assert.equal(filename.startsWith(folder), false);
    if (process.platform === 'win32') assert.equal((await fs.readFile(filename, 'utf8')).includes(token), false);
    else assert.equal((await fs.stat(filename)).mode & 0o777, 0o600);
    await fs.writeFile(path.join(folder, 'report.json'), JSON.stringify(passingReport()));
    const env = { QA_TRACKER_API_URL: server.url, QA_TRACKER_PROJECT_KEY: 'LPAS-TEST', QA_TRACKER_TOKEN: '', QA_TRACKER_REPORT_PATH: 'report.json' };
    const published = await runCli(['publish'], { cwd: folder, env });
    assert.equal(published.code, 0, published.stderr);
    assert.deepEqual(server.requests.map(c => c.url), ['/api/automation-client/open-run', '/api/automation-client/publish-results']);
    assert.ok(server.requests.every(c => c.auth === `Bearer ${token}`));
    assert.doesNotMatch(published.stdout + published.stderr, new RegExp(token));
    server.requests.length = 0;
    const mismatch = await runCli(['publish'], { cwd: folder, env: { ...env, QA_TRACKER_PROJECT_KEY: 'OTHER' } });
    assert.equal(mismatch.code, 1);
    assert.match(mismatch.stderr, /destino/);
    assert.equal(server.requests.length, 0);
    // El .env de la carpeta se aplica, pero nunca pisa lo definido en el entorno.
    await fs.writeFile(path.join(folder, '.env'), 'QA_TRACKER_PROJECT_KEY=FROM-DOTENV\n');
    const dotenv = await runCli(['publish'], { cwd: folder, env: { QA_TRACKER_REPORT_PATH: 'report.json' } });
    assert.equal(dotenv.code, 1);
    assert.match(dotenv.stderr, /destino/);
    assert.equal(server.requests.length, 0);
  } finally {
    await deleteConnection(folder);
    await server.close();
    await removeDir(folder, 'qa-connection-test-');
    await removeDir(other, 'qa-other-test-');
  }
});
