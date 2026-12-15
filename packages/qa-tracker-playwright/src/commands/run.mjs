import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { runnerEnvironments } from '../environments.mjs';
import { runAndPublish } from '../run-publication.mjs';
import { configArgs, resolvePlaywrightCli, spawnOptions } from '../playwright.mjs';
import { publish } from './publish.mjs';

function launch(args, config, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, spawnOptions(config, { env, stdio: 'inherit' }));
    child.on('close', code => resolve(code ?? 1));
    child.on('error', error => { console.error(error.message); resolve(1); });
  });
}

export async function run(config) {
  const { root, argv = [], reportPath, keepReporters = false } = config;
  const separator = argv.indexOf('--');
  const own = separator === -1 ? argv : argv.slice(0, separator);
  const passthrough = separator === -1 ? [] : argv.slice(separator + 1);
  const { values } = parseArgs({ args: own, options: { env: { type: 'string' } }, allowPositionals: false });
  const chosen = (values.env || config.env.PLAYWRIGHT_ENV || 'local').trim().toLowerCase();
  const baseEnv = { ...config.env, PLAYWRIGHT_ENV: chosen };
  const jobEnv = runnerEnvironments(baseEnv).forJob(chosen);
  const childEnv = { ...baseEnv, ...jobEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath, QA_TRACKER_REPORT_PATH: reportPath,
    // Con keepReporters el reporter JSON lo declara el proyecto (withQaTracker o su propia configuración).
    ...(keepReporters ? { QA_TRACKER_JSON_REPORT: reportPath } : {}) };
  const cli = resolvePlaywrightCli(root);
  const testFiles = (childEnv.PLAYWRIGHT_TEST_FILES || '').split(',').map(value => value.trim()).filter(Boolean);
  const reporterArgs = keepReporters ? [] : ['--reporter=list,json'];
  const hint = 'Con keepReporters, envuelve tu configuración con withQaTracker o declara el reporter JSON con outputFile: process.env.QA_TRACKER_REPORT_PATH.';
  try {
    return await runAndPublish({
      reportPath,
      runTests: () => launch([cli, 'test', ...configArgs(config), ...reporterArgs, ...testFiles, ...passthrough], config, childEnv),
      publish: async () => {
        try { return await publish({ root, env: childEnv, argv: [], reportPath }); }
        catch (error) { console.error(error instanceof Error ? error.message : error); return 1; }
      },
    });
  } catch (error) {
    if (keepReporters && error instanceof Error && /reporte JSON/.test(error.message)) throw new Error(error.message + ' ' + hint);
    throw error;
  }
}
