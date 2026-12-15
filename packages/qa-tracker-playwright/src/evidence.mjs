import fs from 'node:fs/promises';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { comparisonPng } from './evidence-comparison.mjs';

const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 3 * 1024 * 1024;

function normalizeStatus(status) {
  if (['failed', 'timedOut', 'interrupted'].includes(status)) return 'failed';
  return ['passed', 'skipped'].includes(status) ? status : 'unknown';
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    character =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );
}

async function readScreenshot(result, reportPath) {
  const attachments = (result.attachments || []).filter(attachment =>
    ['image/png', 'image/jpeg', 'image/webp'].includes(attachment.contentType),
  );
  const before = attachments.find(attachment => attachment.name === 'qa-evidence-before');
  const after = attachments.findLast(attachment => attachment.name === 'qa-evidence-after');
  const failed = !after && normalizeStatus(result.status) === 'failed';
  const last =
    after || (failed && attachments.find(attachment => attachment.name === 'screenshot'));
  if (before?.contentType === 'image/png' && last?.contentType === 'image/png') {
    try {
      const initial = await readImage(before, reportPath);
      const final = await readImage(last, reportPath);
      if (initial && final) {
        const buffer = comparisonPng(initial, final, failed);
        if (buffer.length <= MAX_IMAGE_BYTES)
          return `data:image/png;base64,${buffer.toString('base64')}`;
      }
    } catch {
      /* Mantener la captura original si no se puede generar la comparativa. */
    }
  }
  // Prefer the actual page screenshot over assertion diff/expected images.
  attachments.sort((a, b) => Number(b.name === 'screenshot') - Number(a.name === 'screenshot'));
  for (const attachment of attachments) {
    try {
      const buffer = await readImage(attachment, reportPath);
      if (buffer?.length && buffer.length <= MAX_IMAGE_BYTES) {
        return `data:${attachment.contentType};base64,${buffer.toString('base64')}`;
      }
    } catch {
      /* Missing artifacts must not prevent error publication. */
    }
  }
  return null;
}

async function readImage(attachment, reportPath) {
  if (attachment.path) {
    const candidates = [
      ...new Set([
        path.resolve(attachment.path),
        path.resolve(path.dirname(reportPath), attachment.path),
      ]),
    ];
    for (const candidate of candidates) {
      try {
        const stat = await fs.stat(candidate);
        if (stat.isFile() && stat.size > 0 && stat.size <= MAX_IMAGE_BYTES)
          return await fs.readFile(candidate);
      } catch {
        /* Probar tambien las rutas relativas al reporte. */
      }
    }
  } else if (
    typeof attachment.body === 'string' &&
    attachment.body.length <= (MAX_IMAGE_BYTES * 4) / 3 + 4
  ) {
    return Buffer.from(attachment.body, 'base64');
  }
  return null;
}

export async function collectResults(report, reportPath) {
  const results = [];
  let imageBudget = MAX_TOTAL_IMAGE_BYTES;
  const evidenceCandidates = [];

  async function visit(suites) {
    for (const suite of suites || []) {
      for (const spec of suite.specs || []) {
        const file = String(spec.file || '')
          .trim()
          .replaceAll('\\', '/');
        const title = String(spec.title || '').trim();
        if (!file || !title) continue;
        // Each browser contributes its final retry, so recovered retries are not failures.
        const attempts = (spec.tests || [])
          .map(test => ({
            project: test.projectName || 'Playwright',
            result: (test.results || []).at(-1),
          }))
          .filter(attempt => attempt.result);
        const statuses = attempts.map(attempt => normalizeStatus(attempt.result.status));
        const status =
          ['failed', 'passed', 'skipped'].find(value => statuses.includes(value)) || 'unknown';
        const entry = { automationReference: `${file}::${title}`, status };

        if (status === 'failed') {
          const sections = ['<p><strong>Resultado obtenido:</strong></p>'];
          for (const attempt of attempts.filter(
            item => normalizeStatus(item.result.status) === 'failed',
          )) {
            const { result, project } = attempt;
            const errors = result.errors?.length
              ? result.errors
              : result.error
                ? [result.error]
                : [];
            const detail =
              errors
                .map(error => error.stack || error.message || error.value || '')
                .filter(Boolean)
                .join('\n\n') || `Playwright terminó con estado ${result.status}.`;
            const cleanDetail = stripVTControlCharacters(detail).slice(0, 12000);
            sections.push(
              `<p><strong>${escapeHtml(project)} · intento ${(result.retry || 0) + 1}</strong></p>`,
            );
            sections.push(`<p>${escapeHtml(cleanDetail).replace(/\r?\n/g, '<br>')}</p>`);
          }
          entry.notes = sections.join('');
        }
        if (status === 'failed' || status === 'passed') {
          evidenceCandidates.push({
            entry,
            attempts: attempts.filter(item => normalizeStatus(item.result.status) === status),
          });
        }
        results.push(entry);
      }
      await visit(suite.suites);
    }
  }
  await visit(report.suites);
  // Preserve failure evidence first; passing images share the existing bounded payload.
  for (const status of ['failed', 'passed']) {
    for (const { entry, attempts } of evidenceCandidates.filter(
      item => item.entry.status === status,
    )) {
      for (const { result } of attempts) {
        const screenshot = await readScreenshot(result, reportPath);
        if (screenshot && Buffer.byteLength(screenshot) <= imageBudget) {
          entry.evidenceImage = screenshot;
          imageBudget -= Buffer.byteLength(screenshot);
          break;
        }
      }
      if (!entry.evidenceImage && status === 'failed') {
        entry.notes +=
          '<p>Captura no disponible: no se generó, el archivo no está accesible o supera el límite de envío.</p>';
      }
    }
  }
  return results;
}
