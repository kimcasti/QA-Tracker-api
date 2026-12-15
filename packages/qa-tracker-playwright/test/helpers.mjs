import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

export const packageRoot = fileURLToPath(new URL('..', import.meta.url));
export const bin = path.join(packageRoot, 'bin', 'qa-tracker.mjs');
export const version = JSON.parse(await fs.readFile(path.join(packageRoot, 'package.json'), 'utf8')).version;
export const token = 'qat_' + 'a'.repeat(64);

// Las carpetas temporales nunca van dentro del repositorio.
export function scratchBase() {
  return process.env.QA_SECURITY_SCRATCH || os.tmpdir();
}

export async function tempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(scratchBase(), prefix));
  assertScratch(dir, prefix);
  return dir;
}

function assertScratch(dir, prefix) {
  if (path.dirname(path.resolve(dir)) !== path.resolve(scratchBase()) || !path.basename(dir).startsWith(prefix)) {
    throw new Error('Directorio temporal inesperado: ' + dir);
  }
}

// Enlaces del proyecto simulado: relativos a node_modules del proyecto.
const dependencyLinks = ['@playwright', 'playwright', 'playwright-core', 'pngjs'];
const projectLinks = [...dependencyLinks, path.join('@qa-tracker', 'playwright')];

export async function removeDir(dir, prefix) {
  assertScratch(dir, prefix);
  // Las junctions se quitan primero y una a una para no tocar nunca su destino (el paquete real).
  for (const link of projectLinks) {
    const target = path.join(dir, 'node_modules', link);
    const stat = await fs.lstat(target).catch(() => null);
    if (stat?.isSymbolicLink()) await fs.rm(target, { force: true });
    if (await fs.lstat(target).then(() => true, () => false)) throw new Error('No se pudo quitar el enlace ' + target);
  }
  await fs.rm(dir, { recursive: true, force: true });
}

/**
 * Proyecto de pruebas simulado: package.json comun y un node_modules propio con junctions hacia las
 * dependencias del paquete y hacia el propio paquete (para resolver @qa-tracker/playwright por nombre).
 */
export async function makeProject(prefix, files = {}) {
  const dir = await tempDir(prefix);
  await fs.writeFile(path.join(dir, 'package.json'), '{"private":true,"type":"commonjs"}');
  const modules = path.join(dir, 'node_modules');
  await fs.mkdir(path.join(modules, '@qa-tracker'), { recursive: true });
  for (const name of dependencyLinks) {
    await fs.symlink(path.join(packageRoot, 'node_modules', name), path.join(modules, name), 'junction');
  }
  await fs.symlink(packageRoot, path.join(modules, '@qa-tracker', 'playwright'), 'junction');
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

/** Entorno heredado sin variables que alteren el comportamiento del CLI. */
export function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(QA_TRACKER_|QA_RUNNER_|PLAYWRIGHT_|E2E_)/.test(key)) env[key] = value;
  }
  return { ...env, ...extra };
}

export function startCli(args, { cwd, env = {} }) {
  const child = spawn(process.execPath, [bin, ...args], {
    cwd, env: cleanEnv(env), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const result = { child, stdout: '', stderr: '', output: () => result.stdout + result.stderr };
  child.stdout.on('data', chunk => { result.stdout += chunk; });
  child.stderr.on('data', chunk => { result.stderr += chunk; });
  result.done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout: result.stdout, stderr: result.stderr }));
  });
  return result;
}

export function runCli(args, options) {
  return startCli(args, options).done;
}

/** Servidor HTTP en 127.0.0.1 propio de la prueba. */
export async function startServer(handler) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const entry = { url: request.url, auth: request.headers.authorization, body };
    requests.push(entry);
    const reply = handler ? await handler(entry, request, response) : undefined;
    if (response.writableEnded || response.destroyed) return;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(reply ?? { data: {} }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    requests,
    url: 'http://127.0.0.1:' + server.address().port,
    async close() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

/** Respuesta tipica de QA Tracker para open-run y publish-results. */
export function publicationHandler({ documentId = 'run-1' } = {}) {
  return entry => entry.url.endsWith('open-run')
    ? { data: { testRunDocumentId: documentId } }
    : { data: { summary: { matchedCases: [{}] } } };
}

export const passingReport = (extra = {}) => ({
  ...extra,
  suites: [{ specs: [{ file: 'login.spec.ts', title: 'login', tests: [{ projectName: 'chromium', results: [{ status: 'passed' }] }] }] }],
});
