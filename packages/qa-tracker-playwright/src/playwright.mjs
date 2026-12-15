import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const reporterPath = fileURLToPath(new URL('./reporter.mjs', import.meta.url));

export function resolvePlaywrightCli(root) {
  const require = createRequire(path.join(root, 'package.json'));
  let manifest;
  try { manifest = require.resolve('@playwright/test/package.json'); }
  catch { throw new Error('No se encontró @playwright/test en este proyecto. Instálalo con npm i -D @playwright/test.'); }
  return path.join(path.dirname(manifest), 'cli.js');
}

export function configArgs(config) {
  return config.playwrightConfig ? ['--config=' + config.playwrightConfig] : [];
}

export function spawnOptions(config, extra = {}) {
  return { cwd: config.root, shell: false, windowsHide: true, ...extra };
}
