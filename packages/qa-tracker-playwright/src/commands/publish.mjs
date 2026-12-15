import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { collectResults } from '../evidence.mjs';
import { loadConnection, safeUrl } from '../connection.mjs';

const ENVIRONMENTS = ['test', 'local', 'production'];

async function postJson(url, token, body) {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) at ${new URL(url).pathname}: ${await response.text()}`);
  }

  return response.json();
}

export async function publish({ root, env = process.env, argv = [], reportPath: defaultReportPath }) {
  const { values, positionals } = parseArgs({ args: argv, options: { run: { type: 'string' } }, allowPositionals: true });
  if (positionals.length > 1) throw new Error('Indica a lo sumo una ruta de reporte.');
  const connection = await loadConnection(root);
  if (!connection) throw new Error('Esta carpeta no tiene conexión. Ejecuta npm run qa:connect.');
  const apiUrl = connection.apiUrl;
  const projectKey = connection.projectKey;
  const token = connection.token;
  if ((env.QA_TRACKER_API_URL && safeUrl(env.QA_TRACKER_API_URL) !== apiUrl) || (env.QA_TRACKER_PROJECT_KEY && env.QA_TRACKER_PROJECT_KEY.trim() !== projectKey)) {
    throw new Error('El destino del .env difiere de la conexión guardada. Revisa qa:status; usa qa:disconnect y qa:connect para cambiar de proyecto.');
  }
  if (new Date(connection.expiresAt).getTime() <= Date.now()) throw new Error('La conexión venció. Ejecuta qa:disconnect y qa:connect.');
  const testedEnvironment = String(env.QA_TRACKER_ENVIRONMENT || env.PLAYWRIGHT_ENV || 'local').trim();
  if (!ENVIRONMENTS.includes(testedEnvironment)) {
    throw new Error(`El ambiente "${testedEnvironment}" no es válido. Usa test, local o production.`);
  }
  const reportPath = positionals[0]
    ? path.resolve(root, positionals[0])
    : defaultReportPath || path.resolve(root, env.QA_TRACKER_REPORT_PATH || 'test-results/qa-tracker-results.json');
  const report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
  const apiMode = report.config?.metadata?.apiMode || 'real';
  let testRunDocumentId = String(values.run || env.QA_TRACKER_TEST_RUN_DOCUMENT_ID || '').trim();
  if (apiMode === 'mock' && testRunDocumentId) {
    throw new Error('Publica mock en una ejecución nueva: elimina QA_TRACKER_TEST_RUN_DOCUMENT_ID para no mezclar resultados simulados y reales.');
  }
  console.log(`Destino QA Tracker: ${apiUrl}\nProyecto: ${projectKey}\nAmbiente probado: ${testedEnvironment}\nModo API: ${apiMode}`);
  const results = await collectResults(report, reportPath);

  if (results.length === 0) {
    throw new Error('No Playwright results were found in the JSON report.');
  }
  // Strapi accepts at most 5 MB per JSON request. Check before creating a run.
  if (Buffer.byteLength(JSON.stringify(results)) > 4.5 * 1024 * 1024) {
    throw new Error('El reporte supera el límite de envío. Divide la ejecución en grupos más pequeños.');
  }

  const runTitle =
    String(env.QA_TRACKER_RUN_TITLE || '').trim() ||
    `${projectKey} Playwright ${testedEnvironment} [${apiMode}] run ${new Date().toISOString()}`;

  if (!testRunDocumentId) {
    const openRun = await postJson(`${apiUrl}/api/automation-client/open-run`, token, {
      data: {
        projectKey,
        tool: env.QA_TRACKER_TOOL || 'playwright',
        title: runTitle,
        branch: env.QA_TRACKER_BRANCH || null,
        buildVersion: env.QA_TRACKER_BUILD_VERSION || null,
        environment: testedEnvironment,
        triggeredBy: env.QA_TRACKER_TRIGGERED_BY || 'local-script',
        executionDate: new Date().toISOString(),
        testType: env.QA_TRACKER_TEST_TYPE || 'smoke',
        priority: env.QA_TRACKER_PRIORITY || 'medium',
      },
    });
    testRunDocumentId = String(openRun.data?.testRunDocumentId || '').trim();
  }

  if (!testRunDocumentId) {
    throw new Error('QA Tracker did not return a testRunDocumentId.');
  }

  const publication = await postJson(`${apiUrl}/api/automation-client/publish-results`, token, {
    data: {
      testRunDocumentId,
      tool: env.QA_TRACKER_TOOL || 'playwright',
      importedAt: new Date().toISOString(),
      removeMissingResults: false,
      results,
    },
  });
  const summary = publication.data?.summary || {};

  console.log(`QA Tracker run: ${testRunDocumentId}`);
  console.log(`Matched cases: ${(summary.matchedCases || []).length}`);
  console.log(`Unmatched report references: ${(summary.unmatchedReportReferences || []).length}`);
  for (const reference of summary.unmatchedReportReferences || []) {
    console.log(`  - ${reference}`);
  }
  const summaryPath = path.join(path.dirname(reportPath), 'qa-tracker-publication-summary.json');
  try {
    await fs.writeFile(summaryPath, JSON.stringify({
      publishedAt: new Date().toISOString(),
      projectKey,
      testRunDocumentId,
      environment: testedEnvironment,
      apiMode,
      summary,
    }, null, 2) + '\n');
    console.log(`Resumen de publicación: ${summaryPath}`);
  } catch (error) {
    console.warn(`La publicación se completó, pero no se pudo guardar el resumen local: ${error.message}`);
  }
  console.log(`Failed results with notes: ${results.filter(result => result.status === 'failed' && result.notes).length}`);
  console.log(`Results with screenshot: ${results.filter(result => result.evidenceImage).length}`);
  return 0;
}
