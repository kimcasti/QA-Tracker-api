import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runAndPublish } from '../src/run-publication.mjs';
import { tempDir } from './helpers.mjs';

test('no publica un reporte viejo si Playwright no genera JSON', async () => {
  const folder = await tempDir('qa-fresh-report-');
  const reportPath = path.join(folder, 'report.json');
  try {
    await fs.writeFile(reportPath, JSON.stringify({ suites: [] }));
    await assert.rejects(runAndPublish({ reportPath, runTests: async () => 1,
      publish: async () => { assert.fail('No debe publicar'); } }), /No se genero/);
    await assert.rejects(fs.access(reportPath));
  } finally { await fs.rm(reportPath, { force: true }); await fs.rmdir(folder); }
});
test('publica pruebas fallidas y conserva el codigo fallido', async () => {
  const folder = await tempDir('qa-fresh-report-');
  const reportPath = path.join(folder, 'report.json');
  let published = false;
  try {
    const code = await runAndPublish({ reportPath,
      runTests: async () => { await fs.writeFile(reportPath, JSON.stringify({ suites: [{}], errors: [] })); return 1; },
      publish: async () => { published = true; return 0; } });
    assert.equal(code, 1); assert.equal(published, true);
  } finally { await fs.rm(reportPath, { force: true }); await fs.rmdir(folder); }
});
test('bloquea reportes incompletos con errores globales', async () => {
  const folder = await tempDir('qa-fresh-report-');
  const reportPath = path.join(folder, 'report.json');
  try {
    await assert.rejects(runAndPublish({ reportPath,
      runTests: async () => { await fs.writeFile(reportPath, JSON.stringify({ suites: [], errors: [{ message: 'setup failed' }] })); return 1; },
      publish: async () => { assert.fail('No debe publicar'); } }), /errores globales/);
  } finally { await fs.rm(reportPath, { force: true }); await fs.rmdir(folder); }
});
