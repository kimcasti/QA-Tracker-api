import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { selectTests, testList, assertExactSelection } from '../src/selection.mjs';
import { reporterPath, resolvePlaywrightCli } from '../src/playwright.mjs';
import { cleanEnv, makeProject, removeDir } from './helpers.mjs';

const item = { reference: 'users/a.spec.ts::crear', file: 'users/a.spec.ts', titles: ['crear'], project: 'chromium', retries: 0 };
test('exact references reject missing, duplicate, different case, delimiters and retries', () => {
  assert.equal(selectTests([item], [item.reference])[0], item);
  for (const refs of [[], ['users/a.spec.ts::Crear'], [item.reference, item.reference], ['rm -rf /']]) {
    assert.throws(() => selectTests([item], refs));
  }
  assert.throws(() => selectTests([item, item], [item.reference]), /ambigua/);
  assert.throws(() => selectTests([{ ...item, titles: ['a › b'] }], [item.reference]), /incompatible/);
  assert.throws(() => selectTests([{ ...item, retries: 1 }], [item.reference]), /incompatible/);
  assert.throws(() => assertExactSelection([item, item], [item.reference]), /distintos/);
});

test('the Playwright project is configurable and defaults to chromium', () => {
  const firefox = { ...item, project: 'firefox' };
  assert.throws(() => selectTests([firefox], [item.reference]), /incompatible/);
  assert.equal(selectTests([firefox], [item.reference], 'firefox')[0], firefox);
  assert.equal(testList([item]), '[chromium] › users/a.spec.ts › crear\n');
  assert.equal(testList([item], 'firefox'), '[firefox] › users/a.spec.ts › crear\n');
});

test('installed Playwright executes only two selected cases across modules, including nested suites', async () => {
  const prefix = 'qa-runner-selection-';
  const dir = await makeProject(prefix);
  try {
    const trace = path.join(dir, 'executed.txt');
    const cli = resolvePlaywrightCli(dir);
    const importTest = 'const { test, expect } = require("@playwright/test");\n';
    const record = name => 'require("node:fs").appendFileSync(' + JSON.stringify(trace) + ', ' + JSON.stringify(name + '\n') + ');';
    await fs.mkdir(path.join(dir, 'users'));
    await fs.mkdir(path.join(dir, 'patients'));
    await fs.writeFile(path.join(dir, 'playwright.config.cjs'), 'module.exports = { testDir: ".", projects: [{ name: "chromium" }], workers: 1 };');
    await fs.writeFile(path.join(dir, 'users', 'list.spec.js'), importTest +
      'test.describe("Usuarios", () => { test("buscar", () => {' + record('users') + '}); test("extra", () => { throw new Error("NO EJECUTAR"); }); });');
    await fs.writeFile(path.join(dir, 'patients', 'list.spec.js'), importTest +
      'test("crear", () => {' + record('patients') + '}); test("extra", () => { throw new Error("NO EJECUTAR"); });');
    const catalogFile = path.join(dir, 'catalog.json');
    function run(args) {
      const result = spawnSync(process.execPath, [cli, 'test', '-c', path.join(dir, 'playwright.config.cjs'),
        '--project=chromium', '--retries=0', '--no-deps', '--reporter=' + reporterPath, ...args],
      { cwd: dir, env: cleanEnv({ QA_RUNNER_CATALOG: catalogFile, QA_RUNNER_PROGRESS: '' }), encoding: 'utf8', timeout: 60000, windowsHide: true });
      assert.equal(result.status, 0, result.stdout + result.stderr + (result.error?.message || ''));
    }
    run(['--list']);
    const catalog = JSON.parse(await fs.readFile(catalogFile, 'utf8'));
    const references = ['users/list.spec.js::buscar', 'patients/list.spec.js::crear'];
    const selected = selectTests(catalog, references);
    const listFile = path.join(dir, 'selection.txt');
    await fs.writeFile(listFile, testList(selected));
    run(['--list', '--test-list', listFile]);
    assertExactSelection(JSON.parse(await fs.readFile(catalogFile, 'utf8')), references);
    run(['--test-list', listFile]);
    assert.deepEqual((await fs.readFile(trace, 'utf8')).trim().split('\n').sort(), ['patients', 'users']);
  } finally {
    await removeDir(dir, prefix);
  }
});
