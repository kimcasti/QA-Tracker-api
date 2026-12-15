import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { configArgs, reporterPath, resolvePlaywrightCli } from './playwright.mjs';

/**
 * Descubre los tests con `playwright test --list` y el reporter del paquete.
 * Devuelve el catálogo (referencia, archivo, títulos, proyecto, reintentos). Lanza si Playwright no termina con 0.
 */
export async function discoverCatalog({ root, env = process.env, project = 'chromium', playwrightConfig = null, runnerEnv = {}, extraArgs = [] }) {
  const cli = resolvePlaywrightCli(root);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'qa-references-'));
  const catalogPath = path.join(temporary, 'catalog.json');
  try {
    const discovery = spawnSync(process.execPath, [
      cli, 'test', ...configArgs({ playwrightConfig }), '--list', '--project=' + project,
      '--reporter=' + reporterPath, ...extraArgs,
    ], {
      cwd: root,
      env: { ...env, ...runnerEnv, QA_RUNNER_CATALOG: catalogPath },
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      timeout: 120_000,
    });
    if (discovery.error) throw discovery.error;
    if (discovery.status !== 0) {
      throw new Error(discovery.stderr || discovery.stdout || 'No se pudieron descubrir los tests.');
    }
    return JSON.parse(await fs.readFile(catalogPath, 'utf8'));
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
