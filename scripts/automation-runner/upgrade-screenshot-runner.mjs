// Pure, fail-closed upgrade independent of environment/catalog protocol versions.
export function upgradeScreenshotRunner(source) {
  const configs = [...source.matchAll(/(['"])--config=([^'"]+)\1/g)];
  const current = 'playwright.qa-tracker.config.ts';
  if (/(['"])--config\1/.test(source) || configs.length !== 1 || !['playwright.e2e.config.ts', current].includes(configs[0][2])) {
    throw new Error('Versión del ejecutor no reconocida para capturas. No se modificó qa-runner.mjs.');
  }
  return source.replace(configs[0][0], configs[0][1] + '--config=' + current + configs[0][1]);
}
