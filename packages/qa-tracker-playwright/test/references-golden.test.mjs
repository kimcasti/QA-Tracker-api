import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { collectResults } from '../src/evidence.mjs';
import { resolvePlaywrightCli } from '../src/playwright.mjs';
import { cleanEnv, makeProject, removeDir, runCli } from './helpers.mjs';

// Lista escrita a mano: ruta relativa al testDir con "/", "::" y el titulo con trim().
// Cualquier cambio aqui rompe el emparejamiento con los casos ya vinculados en QA Tracker.
const expected = [
  'auth/login.spec.js::entra con credenciales',
  'auth/login.spec.js::recuerda el usuario',
  'patients/records/list.spec.js::lista pacientes con ñ y acentos: sí',
  'root.spec.js::raíz',
];

test('references prints the hand-written golden list and matches collectResults', { timeout: 120000 }, async () => {
  const prefix = 'qa-references-golden-';
  const dir = await makeProject(prefix, {
    'playwright.config.cjs': 'module.exports = { testDir: "./tests", projects: [{ name: "chromium" }], workers: 1 };',
    'tests/auth/login.spec.js':
      'const { test } = require("@playwright/test");\n' +
      'test("entra con credenciales", () => {});\n' +
      'test.describe("Sesion", () => { test.describe("Recuerdo", () => { test("  recuerda el usuario  ", () => {}); }); });\n',
    'tests/patients/records/list.spec.js':
      'const { test } = require("@playwright/test");\n' +
      'test("lista pacientes con ñ y acentos: sí", () => {});\n',
    'tests/root.spec.js': 'const { test } = require("@playwright/test");\ntest("raíz", () => {});\n',
  });
  try {
    const listed = await runCli(['references'], { cwd: dir });
    assert.equal(listed.code, 0, listed.stderr);
    assert.equal(listed.stdout, expected.join('\n') + '\n');
    assert.match(listed.stderr, /4 referencias/);
    await assert.rejects(fs.access(path.join(dir, 'qa-references.txt')), 'Sin --out no se escribe ningun archivo.');

    const out = await runCli(['references', '--out', 'lista.txt'], { cwd: dir });
    assert.equal(out.code, 0, out.stderr);
    assert.equal(await fs.readFile(path.join(dir, 'lista.txt'), 'utf8'), expected.join('\n') + '\n');

    const reportPath = path.join(dir, 'report.json');
    const real = spawnSync(process.execPath, [resolvePlaywrightCli(dir), 'test', '--reporter=json'], {
      cwd: dir, env: cleanEnv({ PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath }), encoding: 'utf8', windowsHide: true,
    });
    assert.equal(real.status, 0, real.stdout + real.stderr);
    const results = await collectResults(JSON.parse(await fs.readFile(reportPath, 'utf8')), reportPath);
    assert.deepEqual(results.map(item => item.automationReference).sort(), expected);
    assert.ok(results.every(item => item.status === 'passed'));
  } finally {
    await removeDir(dir, prefix);
  }
});
