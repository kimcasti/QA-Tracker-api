import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';

export const CONFIG_FILE = 'qa-tracker.config.mjs';
const KNOWN_KEYS = ['environments', 'playwrightConfig', 'project', 'reportPath', 'keepReporters', 'runnerEnv'];
const ENVIRONMENT_NAMES = ['local', 'test'];
// Variables que controla el CLI: el archivo no puede fijarlas.
const RESERVED_RUNNER_ENV = ['PLAYWRIGHT_ENV', 'PLAYWRIGHT_BASE_URL', 'QA_TRACKER_ENVIRONMENT', 'QA_TRACKER_CAPTURE_ALL',
  'PLAYWRIGHT_JSON_OUTPUT_FILE', 'QA_TRACKER_REPORT_PATH', 'QA_TRACKER_JSON_REPORT'];

let loadCounter = 0;

export function clientVersion() {
  return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

const isPlainObject = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fail = reason => { throw new Error(`${CONFIG_FILE}: ${reason}`); };

/** Valida el objeto exportado por qa-tracker.config.mjs. Falla cerrado ante cualquier desviación. */
export function validateConfigFile(value) {
  if (!isPlainObject(value)) fail('el export default debe ser un objeto.');
  for (const key of Object.keys(value)) {
    if (!KNOWN_KEYS.includes(key)) fail(`clave desconocida "${key}". Claves válidas: ${KNOWN_KEYS.join(', ')}.`);
  }
  if (value.environments !== undefined) {
    if (!isPlainObject(value.environments)) fail('"environments" debe ser un objeto.');
    for (const [name, url] of Object.entries(value.environments)) {
      if (!ENVIRONMENT_NAMES.includes(name)) fail(`"environments.${name}" no es un ambiente válido. Usa solo local y test.`);
      let parsed;
      try { parsed = new URL(url); } catch { fail(`"environments.${name}" debe ser una URL válida.`); }
      if (typeof url !== 'string' || !['http:', 'https:'].includes(parsed.protocol)) fail(`"environments.${name}" debe ser una URL http: o https:.`);
    }
  }
  for (const key of ['playwrightConfig', 'project', 'reportPath']) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || !value[key].trim())) fail(`"${key}" debe ser una cadena no vacía.`);
  }
  if (value.keepReporters !== undefined && typeof value.keepReporters !== 'boolean') fail('"keepReporters" debe ser booleano.');
  if (value.runnerEnv !== undefined) {
    if (!isPlainObject(value.runnerEnv)) fail('"runnerEnv" debe ser un objeto.');
    for (const [name, variable] of Object.entries(value.runnerEnv)) {
      if (RESERVED_RUNNER_ENV.includes(name) || name.startsWith('QA_RUNNER_')) fail(`"runnerEnv.${name}" está reservada: la controla el CLI.`);
      if (typeof variable !== 'string') fail(`"runnerEnv.${name}" debe ser una cadena.`);
    }
  }
  return value;
}

/** Carga y valida el archivo de configuración; devuelve null si no existe. */
export async function loadConfigFile(root) {
  const file = path.join(root, CONFIG_FILE);
  if (!fs.existsSync(file)) return null;
  let loaded;
  try {
    // La consulta evita la caché de módulos de Node cuando se recarga en el mismo proceso.
    loaded = await import(`${pathToFileURL(file).href}?load=${++loadCounter}`);
  } catch (error) {
    fail(`no se pudo cargar (${error instanceof Error ? error.message : String(error)}).`);
  }
  if (loaded.default === undefined) fail('el archivo debe tener un export default.');
  return validateConfigFile(loaded.default);
}

/** Entorno del proceso más el .env de la carpeta; lo ya definido en el entorno no se pisa (como dotenv). */
export function mergeEnv({ cwd = process.cwd(), env = process.env } = {}) {
  const merged = { ...env };
  const envFile = path.join(cwd, '.env');
  if (fs.existsSync(envFile)) {
    for (const [key, value] of Object.entries(parseEnv(fs.readFileSync(envFile, 'utf8')))) {
      if (!(key in merged)) merged[key] = value;
    }
  }
  return merged;
}

/** Combina entorno, archivo y valores por defecto. Precedencia: entorno > archivo > defecto. */
export function buildConfig(root, mergedEnv, file) {
  const env = { ...mergedEnv };
  // environments.mjs sigue leyendo estas variables: el archivo solo las rellena si faltan.
  for (const [name, url] of Object.entries(file?.environments ?? {})) {
    const variable = `PLAYWRIGHT_${name.toUpperCase()}_BASE_URL`;
    if (!env[variable]) env[variable] = url;
  }
  const keep = { true: true, false: false }[String(env.QA_TRACKER_KEEP_REPORTERS ?? '').trim()];
  return {
    root,
    env,
    project: env.QA_TRACKER_PLAYWRIGHT_PROJECT || file?.project || 'chromium',
    playwrightConfig: env.QA_TRACKER_PLAYWRIGHT_CONFIG || file?.playwrightConfig || null,
    reportPath: path.resolve(root, env.QA_TRACKER_REPORT_PATH || file?.reportPath || 'test-results/qa-tracker-results.json'),
    keepReporters: keep ?? file?.keepReporters ?? false,
    runnerEnv: { PLAYWRIGHT_HTML_OPEN: 'never', QA_TRACKER_CAPTURE_ALL: 'true', ...file?.runnerEnv },
  };
}

export async function resolveConfig({ cwd = process.cwd(), env = process.env } = {}) {
  const root = cwd;
  const merged = mergeEnv({ cwd: root, env });
  return buildConfig(root, merged, await loadConfigFile(root));
}
