import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { deleteConnection, saveConnection } from '../src/connection.mjs';
import { makeProject, removeDir, runCli, startServer, token } from './helpers.mjs';

const okTests = 'const { test } = require("@playwright/test");\ntest("uno", () => {});\ntest("dos", () => {});\n';
const goodConfig = "export default { environments: { local: 'http://localhost:3001' } };";
const days = count => new Date(Date.now() + count * 86_400_000).toISOString();

/**
 * Proyecto simulado + servidor local; `connection: null` no guarda conexión.
 * Devuelve la salida de `doctor` y las peticiones que recibió el servidor.
 */
async function runDoctor({ config = goodConfig, tests = okTests, playwrightConfig, connection = { expiresAt: '2099-01-01' }, env = {}, args = [], handler }) {
  const prefix = 'qa-doctor-';
  const files = {
    'playwright.config.cjs': playwrightConfig ?? 'module.exports = { testDir: "./tests", projects: [{ name: "chromium" }], workers: 1 };',
    'tests/sample.spec.js': tests,
  };
  if (config !== null) files['qa-tracker.config.mjs'] = config;
  const dir = await makeProject(prefix, files);
  const server = await startServer(handler);
  try {
    if (connection) await saveConnection({ apiUrl: server.url, token, projectKey: 'DOC', projectName: 'Doc', ...connection }, dir);
    const result = await runCli(['doctor', ...args], { cwd: dir, env });
    const output = result.stdout + result.stderr;
    assert.ok(!output.includes(token), 'La salida no debe contener la credencial.');
    return { ...result, output, requests: server.requests, server };
  } finally {
    await deleteConnection(dir);
    await server.close();
    await removeDir(dir, prefix);
  }
}

const lines = output => output.split('\n');

test('doctor: proyecto sano, todo OK, código 0 y ninguna petición de red', { timeout: 120000 }, async () => {
  const result = await runDoctor({});
  assert.equal(result.code, 0, result.output);
  assert.doesNotMatch(result.output, /^(FALLA|AVISO)/m);
  for (const text of [/^OK    Node /, /^OK    Playwright @playwright\/test \d/, /^OK    Configuración: qa-tracker\.config\.mjs válido/,
    /^OK    Ambientes: local/, /^OK    Descubrimiento: 2 tests/, /^OK    Referencias: sin duplicados/,
    /^OK    Referencias: todas ejecutables/, /^OK    Conexión: API http:\/\/127\.0\.0\.1:\d+, proyecto DOC/, /^Resumen: 8 correctas, 0 avisos, 0 fallas\./]) {
    assert.match(result.output, new RegExp(text.source, 'm'));
  }
  assert.equal(result.requests.length, 0);
});

test('doctor: sin archivo de configuración usa variables de entorno', { timeout: 120000 }, async () => {
  const result = await runDoctor({ config: null, env: { PLAYWRIGHT_LOCAL_BASE_URL: 'http://localhost:3001' } });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /^OK    Configuración: no hay archivo; se usan variables de entorno/m);
});

test('doctor: sin conexión es FALLA con la instrucción', { timeout: 120000 }, async () => {
  const result = await runDoctor({ connection: null });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Conexión: esta carpeta no tiene conexión\.\n\s+Ejecuta npm run qa:connect\./m);
});

test('doctor: conexión vencida es FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({ connection: { expiresAt: '2000-01-01T00:00:00.000Z' } });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Conexión vencida/m);
});

test('doctor: conexión que vence en 3 días es AVISO y no falla', { timeout: 120000 }, async () => {
  const result = await runDoctor({ connection: { expiresAt: days(3) } });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /^AVISO Conexión: vence en menos de 7 días/m);
  assert.doesNotMatch(result.output, /^FALLA/m);
});

test('doctor: sin ambientes es FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({ config: 'export default {};' });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Ambientes: Configura PLAYWRIGHT_LOCAL_BASE_URL/m);
});

test('doctor: configuración inválida es FALLA y las comprobaciones independientes siguen', { timeout: 120000 }, async () => {
  const result = await runDoctor({ config: 'export default { bogus: 1 };' });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Configuración: qa-tracker\.config\.mjs: clave desconocida "bogus"/m);
  assert.match(result.output, /^OK    Node /m);
  assert.match(result.output, /^OK    Playwright /m);
  assert.match(result.output, /^OK    Conexión: /m);
  assert.match(result.output, /^AVISO Ambientes, descubrimiento y referencias: omitidas/m);
  assert.doesNotMatch(result.output, /Descubrimiento: \d/);
});

test('doctor: referencias duplicadas en describe distintos son FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({
    tests: 'const { test } = require("@playwright/test");\n' +
      'test.describe("A", () => { test("mismo", () => {}); });\ntest.describe("B", () => { test("mismo", () => {}); });\n',
  });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Referencias duplicadas \(1\): sample\.spec\.js::mismo/m);
});

test('doctor: proyecto de Playwright inexistente es FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({ config: "export default { project: 'nope', environments: { local: 'http://localhost:3001' } };" });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Descubrimiento: .*nope/m);
  assert.match(result.output, /\n\s+Ejecuta npx playwright test --list/);
});

test('doctor: Playwright sin tests es FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({ tests: '// sin tests\n' });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Descubrimiento: /m);
});

test('doctor: QA_TRACKER_PROJECT_KEY distinto de la conexión es FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({ env: { QA_TRACKER_PROJECT_KEY: 'OTRO' } });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Conexión: QA_TRACKER_PROJECT_KEY no coincide/m);
  const api = await runDoctor({ env: { QA_TRACKER_API_URL: 'http://127.0.0.1:1' } });
  assert.equal(api.code, 1, api.output);
  assert.match(api.output, /^FALLA Conexión: QA_TRACKER_API_URL no coincide/m);
});

test('doctor: un título con › es AVISO y el código sigue siendo 0', { timeout: 120000 }, async () => {
  const result = await runDoctor({ tests: 'const { test } = require("@playwright/test");\ntest("a › b", () => {});\n' });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /^AVISO Referencias no ejecutables a demanda \(1\): sample\.spec\.js::a › b/m);
  assert.doesNotMatch(result.output, /^FALLA/m);
});

test('doctor: keepReporters activo añade un AVISO informativo', { timeout: 120000 }, async () => {
  const result = await runDoctor({ config: "export default { keepReporters: true, environments: { local: 'http://localhost:3001' } };" });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /^AVISO keepReporters está activo/m);
});

test('doctor --online hace exactamente una petición poll', { timeout: 120000 }, async () => {
  const result = await runDoctor({ args: ['--online'], handler: () => ({ data: { state: 'active', projectKey: 'DOC' } }) });
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(result.requests.map(request => request.url), ['/api/automation-connections/poll']);
  assert.match(result.output, /^OK    Servidor: conexión activa/m);
  assert.equal(result.requests[0].auth, 'Bearer ' + token);
});

test('doctor --online con 401 es FALLA', { timeout: 120000 }, async () => {
  const result = await runDoctor({ args: ['--online'], handler: (entry, request, response) => { response.statusCode = 401; return { error: {} }; } });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /^FALLA Servidor: la conexión fue revocada o venció en el servidor\./m);
  assert.equal(result.requests.length, 1);
});

test('doctor: argumentos desconocidos fallan sin imprimir la credencial', { timeout: 60000 }, async () => {
  const result = await runDoctor({ args: ['--bogus'] });
  assert.equal(result.code, 1);
  assert.deepEqual(lines(result.stdout).filter(line => /^(OK|FALLA|AVISO)/.test(line)), []);
});
