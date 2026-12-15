import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { cleanEnv, packageRoot, removeDir, runCli, startServer, tempDir, version } from './helpers.mjs';
import { resolveConfig } from '../src/config.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

test('comando desconocido o ausente devuelve 1 con el uso por stderr', async () => {
  const cwd = packageRoot;
  const unknown = await runCli(['nada'], { cwd });
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /Comando desconocido: nada/);
  assert.match(unknown.stderr, /Uso: qa-tracker/);
  const missing = await runCli([], { cwd });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /Uso: qa-tracker/);
  const inherited = await runCli(['constructor'], { cwd });
  assert.equal(inherited.code, 1);
});

test('--version imprime la version del paquete y help sale con 0', async () => {
  const result = await runCli(['--version'], { cwd: packageRoot });
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), version);
  const help = await runCli(['help'], { cwd: packageRoot });
  assert.equal(help.code, 0);
  assert.match(help.stdout, /references/);
});

test('un error imprime solo el mensaje, sin pila', async () => {
  const prefix = 'qa-cli-error-';
  const dir = await tempDir(prefix);
  try {
    const result = await runCli(['connect', '--bogus'], { cwd: dir });
    assert.equal(result.code, 1);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  } finally {
    await removeDir(dir, prefix);
  }
});

test('importar los modulos de src no inicia procesos, peticiones ni temporizadores', { timeout: 30000 }, async () => {
  const server = await startServer();
  try {
    const modules = [];
    for (const dir of ['src', 'src/commands']) {
      for (const name of await fs.readdir(path.join(packageRoot, dir))) {
        if (name.endsWith('.mjs')) modules.push(pathToFileURL(path.join(packageRoot, dir, name)).href);
      }
    }
    assert.ok(modules.some(href => href.endsWith('commands/runner.mjs')));
    for (const name of ['commands/doctor.mjs', 'commands/init.mjs', 'playwright-config.mjs']) {
      assert.ok(modules.some(href => href.endsWith('/' + name)), name + ' debe estar cubierto.');
    }
    const script = `
      const before = { cwd: process.cwd(), sigint: process.listenerCount('SIGINT'), sigterm: process.listenerCount('SIGTERM') };
      for (const href of ${JSON.stringify(modules)}) await import(href);
      const active = process.getActiveResourcesInfo().filter(name => /Timeout|Immediate|ChildProcess|TCP|Signal|Process/.test(name));
      console.log(JSON.stringify({ active, same: before.cwd === process.cwd() && before.sigint === process.listenerCount('SIGINT') && before.sigterm === process.listenerCount('SIGTERM') }));
    `;
    const output = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        cwd: packageRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: cleanEnv({ QA_TRACKER_API_URL: server.url }),
      });
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.once('error', reject);
      // Si algun modulo dejara un temporizador o proceso vivo, el hijo no terminaria solo.
      child.once('close', code => code === 0 ? resolve(stdout) : reject(new Error(stderr || 'codigo ' + code)));
    });
    assert.deepEqual(JSON.parse(output), { active: [], same: true });
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
  }
});

test('resolveConfig aplica valores por defecto y el .env sin pisar el entorno', async () => {
  const prefix = 'qa-config-';
  const dir = await tempDir(prefix);
  try {
    const defaults = await resolveConfig({ cwd: dir, env: {} });
    assert.equal(defaults.root, dir);
    assert.equal(defaults.project, 'chromium');
    assert.equal(defaults.playwrightConfig, null);
    assert.equal(defaults.reportPath, path.resolve(dir, 'test-results/qa-tracker-results.json'));
    assert.deepEqual(defaults.runnerEnv, { PLAYWRIGHT_HTML_OPEN: 'never', QA_TRACKER_CAPTURE_ALL: 'true' });
    assert.equal(defaults.keepReporters, false);
    await fs.writeFile(path.join(dir, '.env'),
      'QA_TRACKER_PLAYWRIGHT_PROJECT=firefox\nQA_TRACKER_PLAYWRIGHT_CONFIG=e2e.config.ts\nQA_TRACKER_REPORT_PATH=out/r.json\nOTRA="valor"\n');
    const loaded = await resolveConfig({ cwd: dir, env: { QA_TRACKER_PLAYWRIGHT_PROJECT: 'webkit' } });
    assert.equal(loaded.project, 'webkit');
    assert.equal(loaded.runnerEnv.PLAYWRIGHT_PROJECTS, undefined);
    assert.equal(loaded.playwrightConfig, 'e2e.config.ts');
    assert.equal(loaded.reportPath, path.resolve(dir, 'out/r.json'));
    assert.equal(loaded.env.OTRA, 'valor');
  } finally {
    await removeDir(dir, prefix);
  }
});
