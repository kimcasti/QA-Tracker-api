import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { CONFIG_FILE, buildConfig, loadConfigFile, mergeEnv } from '../config.mjs';
import { connectionRequest, loadConnection, safeUrl } from '../connection.mjs';
import { discoverCatalog } from '../discovery.mjs';
import { runnerEnvironments } from '../environments.mjs';
import { selectTests } from '../selection.mjs';
import { meetsMinimumVersion } from '../versions.mjs';

const MIN_NODE_MAJOR = 22;
const MIN_PLAYWRIGHT = '1.58.0';
const EXPIRY_WARNING_DAYS = 7;
const LIST_LIMIT = 10;

function summarize(items) {
  const shown = items.slice(0, LIST_LIMIT).join('; ');
  return items.length > LIST_LIMIT ? `${shown}; y ${items.length - LIST_LIMIT} más` : shown;
}
const oneLine = (message, limit = 400) => String(message).replace(/\s+/g, ' ').trim().slice(0, limit);

export async function doctor({ root, env = process.env, argv = [] }) {
  const { values } = parseArgs({ args: argv, options: { online: { type: 'boolean' } }, allowPositionals: false });
  const merged = mergeEnv({ cwd: root, env });
  const results = [];
  const ok = text => results.push({ level: 'OK   ', text });
  const warn = (text, fix) => results.push({ level: 'AVISO', text, fix });
  const fail = (text, fix) => results.push({ level: 'FALLA', text, fix });

  // 1. Node
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor >= MIN_NODE_MAJOR) ok(`Node ${process.versions.node}`);
  else fail(`Node ${process.versions.node}: se necesita ${MIN_NODE_MAJOR} o superior.`, `Instala Node ${MIN_NODE_MAJOR} o superior.`);

  // 2. Playwright
  let playwrightResolvable = false;
  try {
    const manifest = createRequire(path.join(root, 'package.json')).resolve('@playwright/test/package.json');
    playwrightResolvable = true;
    const version = JSON.parse(await fs.readFile(manifest, 'utf8')).version;
    if (meetsMinimumVersion(version, MIN_PLAYWRIGHT)) ok(`Playwright @playwright/test ${version}`);
    else fail(`Playwright @playwright/test ${version}: se necesita ${MIN_PLAYWRIGHT} o superior.`, 'Actualiza con npm i -D @playwright/test@latest.');
  } catch {
    fail('Playwright: no se encontró @playwright/test en este proyecto.', 'Instálalo con npm i -D @playwright/test.');
  }

  // 3. Configuración
  let file = null;
  let configValid = true;
  try {
    file = await loadConfigFile(root);
    ok(file ? `Configuración: ${CONFIG_FILE} válido` : 'Configuración: no hay archivo; se usan variables de entorno');
  } catch (error) {
    configValid = false;
    fail(`Configuración: ${oneLine(error.message)}`, `Corrige ${CONFIG_FILE} o bórralo para usar solo variables de entorno.`);
  }
  const config = buildConfig(root, merged, file);

  if (!configValid) {
    warn('Ambientes, descubrimiento y referencias: omitidas porque la configuración no es válida.', `Corrige ${CONFIG_FILE} y vuelve a ejecutar doctor.`);
  } else {
    // 4. Ambientes
    try {
      ok(`Ambientes: ${runnerEnvironments(config.env).available.join(', ')}`);
    } catch (error) {
      fail(`Ambientes: ${oneLine(error.message)}`, `Define environments en ${CONFIG_FILE} o PLAYWRIGHT_LOCAL_BASE_URL / PLAYWRIGHT_TEST_BASE_URL en .env.`);
    }

    // 5. Descubrimiento (reutilizado para 6 y 7)
    let catalog = null;
    if (!playwrightResolvable) {
      warn('Descubrimiento y referencias: omitidos porque Playwright no está instalado.', 'Instala @playwright/test y vuelve a ejecutar doctor.');
    } else {
      try {
        catalog = await discoverCatalog({
          root, env: config.env, project: config.project, playwrightConfig: config.playwrightConfig,
          runnerEnv: config.runnerEnv, extraArgs: ['--retries=0'],
        });
        if (catalog.length) ok(`Descubrimiento: ${catalog.length} tests en el proyecto ${config.project}`);
        else fail(`Descubrimiento: Playwright no encontró tests en el proyecto ${config.project}.`, 'Revisa testDir, el nombre del proyecto y los archivos de prueba.');
      } catch (error) {
        fail(`Descubrimiento: ${oneLine(error.message)}`, 'Ejecuta npx playwright test --list con el mismo proyecto y configuración, y corrige el error.');
      }
    }

    if (catalog?.length) {
      // 6. Referencias duplicadas
      const counts = new Map();
      for (const test of catalog) counts.set(test.reference, (counts.get(test.reference) || 0) + 1);
      const duplicated = [...counts].filter(([, count]) => count > 1).map(([reference]) => reference);
      if (duplicated.length) fail(`Referencias duplicadas (${duplicated.length}): ${summarize(duplicated)}`, 'Renombra los tests: cada archivo y título debe ser único.');
      else ok('Referencias: sin duplicados');

      // 7. Referencias que el ejecutor no puede lanzar a demanda
      const rejected = [];
      for (const reference of counts.keys()) {
        if (duplicated.includes(reference)) continue;
        try { selectTests(catalog, [reference], config.project); } catch { rejected.push(reference); }
      }
      if (rejected.length) warn(`Referencias no ejecutables a demanda (${rejected.length}): ${summarize(rejected)}`, 'Evita saltos de línea, "›" o ">" y espacios sobrantes en los títulos, y no uses reintentos propios del test.');
      else ok('Referencias: todas ejecutables a demanda');
    }
  }

  // 8. Conexión
  let connection = null;
  try {
    connection = await loadConnection(root);
  } catch (error) {
    fail(`Conexión: ${oneLine(error.message)}`, 'Ejecuta npm run qa:disconnect y npm run qa:connect.');
  }
  let connectionUsable = false;
  if (!connection) {
    if (!results.some(item => item.text.startsWith('Conexión:'))) fail('Conexión: esta carpeta no tiene conexión.', 'Ejecuta npm run qa:connect.');
  } else {
    const mismatches = [];
    try {
      if (merged.QA_TRACKER_API_URL && safeUrl(merged.QA_TRACKER_API_URL) !== connection.apiUrl) mismatches.push('QA_TRACKER_API_URL');
    } catch { mismatches.push('QA_TRACKER_API_URL'); }
    if (merged.QA_TRACKER_PROJECT_KEY && merged.QA_TRACKER_PROJECT_KEY.trim() !== connection.projectKey) mismatches.push('QA_TRACKER_PROJECT_KEY');
    const expires = new Date(connection.expiresAt).getTime();
    const describe = `API ${connection.apiUrl}, proyecto ${connection.projectKey}`;
    if (mismatches.length) {
      fail(`Conexión: ${mismatches.join(' y ')} no coincide con la conexión guardada (${describe}).`, 'Corrige el .env o ejecuta npm run qa:disconnect y npm run qa:connect para cambiar de proyecto.');
    } else if (Number.isNaN(expires)) {
      fail(`Conexión: fecha de vencimiento inválida (${describe}).`, 'Ejecuta npm run qa:disconnect y npm run qa:connect.');
    } else if (expires <= Date.now()) {
      fail(`Conexión vencida (${describe}).`, 'Ejecuta npm run qa:disconnect y npm run qa:connect.');
    } else if (expires - Date.now() < EXPIRY_WARNING_DAYS * 86_400_000) {
      connectionUsable = true;
      warn(`Conexión: vence en menos de ${EXPIRY_WARNING_DAYS} días, el ${connection.expiresAt} (${describe}).`, 'Renueva con npm run qa:disconnect y npm run qa:connect antes de que venza.');
    } else {
      connectionUsable = true;
      ok(`Conexión: ${describe}`);
    }
  }

  // 9. Servidor (solo con --online)
  if (values.online && connection && connectionUsable) {
    try {
      const current = await connectionRequest(connection.apiUrl, 'poll', connection.token);
      ok(`Servidor: conexión activa en ${connection.apiUrl}${current?.projectKey ? `, proyecto ${current.projectKey}` : ''}`);
    } catch (error) {
      const text = oneLine(String(error.message).replaceAll(connection.token, '[credencial oculta]'));
      if (error.status === 401) fail('Servidor: la conexión fue revocada o venció en el servidor.', 'Ejecuta npm run qa:disconnect y npm run qa:connect.');
      else fail(`Servidor: no se pudo consultar QA Tracker (${text}).`, 'Comprueba que la API esté accesible y vuelve a intentar.');
    }
  }

  // 10. keepReporters
  if (config.keepReporters) {
    warn('keepReporters está activo: no se puede comprobar sin ejecutar las pruebas que tu configuración genere el reporte JSON.',
      'Envuelve tu configuración con withQaTracker o declara el reporter JSON con outputFile: process.env.QA_TRACKER_REPORT_PATH.');
  }

  for (const { level, text, fix } of results) {
    console.log(`${level} ${text}`);
    if (fix) console.log(`       ${fix}`);
  }
  const count = level => results.filter(item => item.level === level).length;
  const failures = count('FALLA');
  console.log(`\nResumen: ${count('OK   ')} correctas, ${count('AVISO')} avisos, ${failures} fallas.`);
  return failures ? 1 : 0;
}
