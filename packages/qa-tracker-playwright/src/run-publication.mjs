import fs from 'node:fs/promises';
import path from 'node:path';
export async function runAndPublish({ reportPath, runTests, publish }) {
  const resolved = path.resolve(reportPath);
  if (path.extname(resolved).toLowerCase() !== '.json') throw new Error('QA_TRACKER_REPORT_PATH debe ser un archivo .json de resultados.');
  await fs.rm(resolved, { force: true });
  const testExitCode = await runTests();
  let report;
  try { report = JSON.parse(await fs.readFile(resolved, 'utf8')); }
  catch { throw new Error('No se genero un reporte JSON nuevo y valido. No se publicaron resultados. Revisa el error de Playwright.'); }
  if (!Array.isArray(report.suites) || (report.errors || []).length > 0) {
    throw new Error('El reporte tiene errores globales o no contiene suites. No se publicaron resultados.');
  }
  const publishExitCode = await publish();
  return publishExitCode || testExitCode;
}
