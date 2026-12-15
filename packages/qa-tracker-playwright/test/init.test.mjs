import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveConfig } from '../src/config.mjs';
import { removeDir, runCli, tempDir } from './helpers.mjs';

const read = (dir, name) => fs.readFile(path.join(dir, name), 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });

async function withDir(files, check) {
  const prefix = 'qa-init-';
  const dir = await tempDir(prefix);
  try {
    for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(dir, name), content);
    await check(dir);
  } finally {
    await removeDir(dir, prefix);
  }
}

const snapshot = async dir => Object.fromEntries(await Promise.all((await fs.readdir(dir)).map(async name => [name, await read(dir, name)])));

test('init en un proyecto vacío crea config, scripts y .gitignore; la segunda ejecución no cambia nada', async () => {
  await withDir({ 'package.json': '{\n  "name": "demo"\n}\n' }, async dir => {
    const first = await runCli(['init', '--local', 'http://localhost:3001', '--test', 'https://app-test.example.com'], { cwd: dir });
    assert.equal(first.code, 0, first.stderr);
    assert.match(first.stdout, /npm run qa:connect/);
    assert.match(first.stdout, /npm run qa:doctor/);
    const scripts = JSON.parse(await read(dir, 'package.json')).scripts;
    assert.deepEqual(scripts, {
      'qa:connect': 'qa-tracker connect', 'qa:status': 'qa-tracker status', 'qa:disconnect': 'qa-tracker disconnect',
      'qa:runner': 'qa-tracker runner', 'qa:doctor': 'qa-tracker doctor',
      'qa:references': 'qa-tracker references --out qa-references.txt',
      'test:local:publish': 'qa-tracker run --env local', 'test:test:publish': 'qa-tracker run --env test',
    });
    assert.equal(await read(dir, '.gitignore'), 'test-results/\nqa-references.txt\n');
    const config = await read(dir, 'qa-tracker.config.mjs');
    assert.match(config, /@type \{import\('@qa-tracker\/playwright\/config'\)\.QaTrackerConfig\}/);
    // El archivo generado supera la validación estricta.
    const resolved = await resolveConfig({ cwd: dir, env: {} });
    assert.equal(resolved.env.PLAYWRIGHT_LOCAL_BASE_URL, 'http://localhost:3001');
    assert.equal(resolved.env.PLAYWRIGHT_TEST_BASE_URL, 'https://app-test.example.com');

    const before = await snapshot(dir);
    const second = await runCli(['init', '--local', 'http://otra:1'], { cwd: dir });
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, /qa-tracker\.config\.mjs ya existe, no se modifica/);
    assert.deepEqual(await snapshot(dir), before);
  });
});

test('init sin URLs avisa de que hay que completar environments y el archivo sigue siendo válido', async () => {
  await withDir({ 'package.json': '{}' }, async dir => {
    const result = await runCli(['init'], { cwd: dir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Completa "environments"/);
    assert.match(await read(dir, 'qa-tracker.config.mjs'), /environments: \{\},/);
    assert.deepEqual((await resolveConfig({ cwd: dir, env: {} })).runnerEnv, { PLAYWRIGHT_HTML_OPEN: 'never', QA_TRACKER_CAPTURE_ALL: 'true' });
  });
});

test('init toma las URLs del entorno cuando no se pasan opciones', async () => {
  await withDir({ 'package.json': '{}' }, async dir => {
    const result = await runCli(['init'], { cwd: dir, env: { PLAYWRIGHT_LOCAL_BASE_URL: 'http://localhost:3001' } });
    assert.equal(result.code, 0, result.stderr);
    assert.match(await read(dir, 'qa-tracker.config.mjs'), /local: "http:\/\/localhost:3001"/);
    assert.doesNotMatch(await read(dir, 'qa-tracker.config.mjs'), /test:/);
  });
});

test('init conserva un script existente con otro valor y lo informa', async () => {
  await withDir({ 'package.json': '{"scripts":{"qa:connect":"mi-propio-comando","test":"x"}}', '.gitignore': 'node_modules\ntest-results' }, async dir => {
    const result = await runCli(['init'], { cwd: dir });
    assert.equal(result.code, 0, result.stderr);
    const scripts = JSON.parse(await read(dir, 'package.json')).scripts;
    assert.equal(scripts['qa:connect'], 'mi-propio-comando');
    assert.equal(scripts.test, 'x');
    assert.equal(scripts['qa:status'], 'qa-tracker status');
    assert.match(result.stdout, /El script qa:connect ya existe con otro valor \("mi-propio-comando"\); no se modifica/);
    // test-results (sin barra final) ya cubría la entrada; solo falta qa-references.txt, sin perder el resto.
    assert.equal(await read(dir, '.gitignore'), 'node_modules\ntest-results\nqa-references.txt\n');
  });
});

test('init conserva sangría de 4 espacios y el salto de línea final (o su ausencia)', async () => {
  await withDir({ 'package.json': '{\n    "name": "demo",\n    "scripts": {\n        "test": "x"\n    }\n}\n' }, async dir => {
    assert.equal((await runCli(['init'], { cwd: dir })).code, 0);
    const text = await read(dir, 'package.json');
    assert.match(text, /^\{\n    "name": "demo",\n    "scripts": \{\n        "test": "x",\n        "qa:connect"/);
    assert.ok(text.endsWith('}\n'));
  });
  await withDir({ 'package.json': '{\r\n\t"name": "demo"\r\n}' }, async dir => {
    assert.equal((await runCli(['init'], { cwd: dir })).code, 0);
    const text = await read(dir, 'package.json');
    assert.ok(text.startsWith('{\r\n\t"name": "demo",\r\n\t"scripts": {'));
    assert.ok(text.endsWith('}') && !text.endsWith('\n'));
  });
});

test('init --dry-run no escribe nada', async () => {
  await withDir({ 'package.json': '{}' }, async dir => {
    const before = await snapshot(dir);
    const result = await runCli(['init', '--dry-run', '--local', 'http://localhost:3001'], { cwd: dir });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\[dry-run\] Crearía qa-tracker\.config\.mjs/);
    assert.match(result.stdout, /\[dry-run\] Añadiría a package\.json/);
    assert.deepEqual(await snapshot(dir), before);
  });
});

test('init sin package.json o con una URL inválida falla sin escribir nada', async () => {
  await withDir({}, async dir => {
    const result = await runCli(['init', '--local', 'http://localhost:3001'], { cwd: dir });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /No hay package\.json/);
    assert.deepEqual(await fs.readdir(dir), []);
  });
  await withDir({ 'package.json': '{}' }, async dir => {
    for (const args of [['--local', 'no-es-url'], ['--test', 'ftp://x.example.com']]) {
      const result = await runCli(['init', ...args], { cwd: dir });
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, /URL/);
      assert.deepEqual(await snapshot(dir), { 'package.json': '{}' });
    }
    const fromEnv = await runCli(['init'], { cwd: dir, env: { PLAYWRIGHT_TEST_BASE_URL: 'javascript:alert(1)' } });
    assert.equal(fromEnv.code, 1);
    assert.deepEqual(await snapshot(dir), { 'package.json': '{}' });
  });
  await withDir({ 'package.json': '{ roto' }, async dir => {
    const result = await runCli(['init'], { cwd: dir });
    assert.equal(result.code, 1);
    assert.deepEqual(await fs.readdir(dir), ['package.json']);
  });
});

test('init informa y no modifica un qa-tracker.config.mjs existente, incluso inválido', async () => {
  await withDir({ 'package.json': '{}', 'qa-tracker.config.mjs': 'export default { bogus: 1 };' }, async dir => {
    const result = await runCli(['init'], { cwd: dir });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await read(dir, 'qa-tracker.config.mjs'), 'export default { bogus: 1 };');
  });
});
