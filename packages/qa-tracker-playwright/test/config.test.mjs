import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveConfig } from '../src/config.mjs';
import { runnerEnvironments } from '../src/environments.mjs';
import { removeDir, tempDir } from './helpers.mjs';

async function withConfigDir(content, check, extraFiles = {}) {
  const prefix = 'qa-config-file-';
  const dir = await tempDir(prefix);
  try {
    if (content !== null) await fs.writeFile(path.join(dir, 'qa-tracker.config.mjs'), content);
    for (const [name, value] of Object.entries(extraFiles)) await fs.writeFile(path.join(dir, name), value);
    await check(dir);
  } finally {
    await removeDir(dir, prefix);
  }
}

const full = `export default {
  environments: { local: 'http://localhost:3001', test: 'https://app-test.example.com' },
  playwrightConfig: 'file.config.ts',
  project: 'file-project',
  reportPath: 'out/file.json',
  keepReporters: true,
  runnerEnv: { E2E_API_MODE: 'real', PLAYWRIGHT_PROJECTS: 'chromium' },
};`;

test('el archivo aporta cada clave cuando no hay variables de entorno', async () => {
  await withConfigDir(full, async dir => {
    const config = await resolveConfig({ cwd: dir, env: {} });
    assert.equal(config.project, 'file-project');
    assert.equal(config.playwrightConfig, 'file.config.ts');
    assert.equal(config.reportPath, path.resolve(dir, 'out/file.json'));
    assert.equal(config.keepReporters, true);
    assert.deepEqual(config.runnerEnv, {
      PLAYWRIGHT_HTML_OPEN: 'never', QA_TRACKER_CAPTURE_ALL: 'true', E2E_API_MODE: 'real', PLAYWRIGHT_PROJECTS: 'chromium',
    });
    // Los ambientes del archivo llegan a runnerEnvironments por las variables que ya lee.
    assert.equal(config.env.PLAYWRIGHT_LOCAL_BASE_URL, 'http://localhost:3001');
    assert.deepEqual(runnerEnvironments(config.env).available, ['local', 'test']);
    assert.equal(runnerEnvironments(config.env).forJob('test').PLAYWRIGHT_BASE_URL, 'https://app-test.example.com');
  });
});

test('el entorno (incluido .env) gana al archivo y el archivo gana al valor por defecto', async () => {
  await withConfigDir(full, async dir => {
    const fromEnv = await resolveConfig({ cwd: dir, env: {
      QA_TRACKER_PLAYWRIGHT_PROJECT: 'env-project', QA_TRACKER_PLAYWRIGHT_CONFIG: 'env.config.ts',
      QA_TRACKER_REPORT_PATH: 'env/report.json', QA_TRACKER_KEEP_REPORTERS: 'false',
      PLAYWRIGHT_LOCAL_BASE_URL: 'http://localhost:9999',
    } });
    assert.equal(fromEnv.project, 'env-project');
    assert.equal(fromEnv.playwrightConfig, 'env.config.ts');
    assert.equal(fromEnv.reportPath, path.resolve(dir, 'env/report.json'));
    assert.equal(fromEnv.keepReporters, false);
    assert.equal(fromEnv.env.PLAYWRIGHT_LOCAL_BASE_URL, 'http://localhost:9999');
    assert.equal(fromEnv.env.PLAYWRIGHT_TEST_BASE_URL, 'https://dotenv.example.com');
    // Un valor no booleano de la variable se ignora y decide el archivo.
    assert.equal((await resolveConfig({ cwd: dir, env: { QA_TRACKER_KEEP_REPORTERS: 'quizas' } })).keepReporters, true);
    assert.equal((await resolveConfig({ cwd: dir, env: { QA_TRACKER_KEEP_REPORTERS: 'true' } })).keepReporters, true);
  }, { '.env': 'QA_TRACKER_PLAYWRIGHT_PROJECT=dotenv-project\nQA_TRACKER_REPORT_PATH=dotenv/report.json\nPLAYWRIGHT_TEST_BASE_URL=https://dotenv.example.com\n' });
  await withConfigDir(full, async dir => {
    // .env sin la variable de proceso: el .env gana al archivo.
    const config = await resolveConfig({ cwd: dir, env: {} });
    assert.equal(config.project, 'dotenv-project');
    assert.equal(config.reportPath, path.resolve(dir, 'dotenv/report.json'));
    assert.equal(config.env.PLAYWRIGHT_TEST_BASE_URL, 'https://dotenv.example.com');
    assert.equal(config.env.PLAYWRIGHT_LOCAL_BASE_URL, 'http://localhost:3001');
    assert.equal(config.playwrightConfig, 'file.config.ts');
  }, { '.env': 'QA_TRACKER_PLAYWRIGHT_PROJECT=dotenv-project\nQA_TRACKER_REPORT_PATH=dotenv/report.json\nPLAYWRIGHT_TEST_BASE_URL=https://dotenv.example.com\n' });
});

test('sin archivo se usan los valores por defecto', async () => {
  await withConfigDir(null, async dir => {
    const config = await resolveConfig({ cwd: dir, env: {} });
    assert.equal(config.project, 'chromium');
    assert.equal(config.playwrightConfig, null);
    assert.equal(config.reportPath, path.resolve(dir, 'test-results/qa-tracker-results.json'));
    assert.equal(config.keepReporters, false);
    assert.deepEqual(config.runnerEnv, { PLAYWRIGHT_HTML_OPEN: 'never', QA_TRACKER_CAPTURE_ALL: 'true' });
    assert.equal(config.env.PLAYWRIGHT_LOCAL_BASE_URL, undefined);
  });
});

const invalid = [
  ['export default 5;', /^qa-tracker\.config\.mjs: .*objeto/],
  ['export default [];', /^qa-tracker\.config\.mjs: .*objeto/],
  ['export const otra = 1;', /^qa-tracker\.config\.mjs: .*export default/],
  ['export default { bogus: 1 };', /^qa-tracker\.config\.mjs: clave desconocida "bogus"/],
  ['export default { environments: 3 };', /"environments" debe ser un objeto/],
  ['export default { environments: { staging: "http://x.test" } };', /staging/],
  ['export default { environments: { local: "ftp://x.test" } };', /"environments\.local" debe ser una URL http/],
  ['export default { environments: { test: "no es url" } };', /"environments\.test" debe ser una URL válida/],
  ['export default { environments: { local: 5 } };', /"environments\.local"/],
  ['export default { playwrightConfig: "" };', /"playwrightConfig" debe ser una cadena no vacía/],
  ['export default { project: 3 };', /"project" debe ser una cadena no vacía/],
  ['export default { reportPath: "  " };', /"reportPath" debe ser una cadena no vacía/],
  ['export default { keepReporters: "true" };', /"keepReporters" debe ser booleano/],
  ['export default { runnerEnv: "x" };', /"runnerEnv" debe ser un objeto/],
  ['export default { runnerEnv: { A: 1 } };', /"runnerEnv\.A" debe ser una cadena/],
  ['export default { runnerEnv: { PLAYWRIGHT_ENV: "x" } };', /"runnerEnv\.PLAYWRIGHT_ENV" está reservada/],
  ['export default { runnerEnv: { PLAYWRIGHT_BASE_URL: "x" } };', /PLAYWRIGHT_BASE_URL/],
  ['export default { runnerEnv: { QA_TRACKER_ENVIRONMENT: "x" } };', /QA_TRACKER_ENVIRONMENT/],
  ['export default { runnerEnv: { QA_TRACKER_CAPTURE_ALL: "false" } };', /QA_TRACKER_CAPTURE_ALL/],
  ['export default { runnerEnv: { PLAYWRIGHT_JSON_OUTPUT_FILE: "x" } };', /PLAYWRIGHT_JSON_OUTPUT_FILE/],
  ['export default { runnerEnv: { QA_TRACKER_REPORT_PATH: "x" } };', /QA_TRACKER_REPORT_PATH/],
  ['export default { runnerEnv: { QA_TRACKER_JSON_REPORT: "x" } };', /QA_TRACKER_JSON_REPORT/],
  ['export default { runnerEnv: { QA_RUNNER_X: "x" } };', /"runnerEnv\.QA_RUNNER_X" está reservada/],
  ['throw new Error("boom al cargar");', /^qa-tracker\.config\.mjs: .*boom al cargar/],
  ['export default {', /^qa-tracker\.config\.mjs: /],
];

for (const [source, pattern] of invalid) {
  test(`configuración inválida rechazada: ${source.slice(0, 60)}`, async () => {
    await withConfigDir(source, async dir => {
      await assert.rejects(resolveConfig({ cwd: dir, env: {} }), error => {
        assert.match(error.message, pattern);
        return true;
      });
    });
  });
}
