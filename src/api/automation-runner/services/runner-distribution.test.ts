import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { upgradeScreenshotRunner } from '../../../../scripts/automation-runner/upgrade-screenshot-runner.mjs';
import { upgradeCatalogRunner } from '../../../../scripts/automation-runner/upgrade-catalog-runner.mjs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const root = process.cwd();
const distribution = path.join(root, 'scripts', 'automation-runner');

// Execute only the real spawn boundary, never runner bootstrap/dotenv/polling.
async function invocation(source: string) {
  const parsed = ts.createSourceFile('runner.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declaration = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'playwright');
  assert.ok(declaration);
  let captured: any;
  const context = vm.createContext({
    stopping: false, cli: 'synthetic-cli', root: 'synthetic-root', env: {}, executionEnv: {},
    process: { execPath: 'synthetic-node', platform: 'win32' },
    setTimeout: () => 1, clearTimeout: () => {}, stopChild: () => {}, child: undefined,
    spawn: (exe: string, args: string[], options: object) => {
      captured = { exe, args, options };
      return { once: (event: string, callback: Function) => {
        if (event === 'exit') queueMicrotask(() => callback(0));
      } };
    },
  });
  vm.runInContext(declaration.getText(parsed), context);
  assert.equal(await vm.runInContext("playwright(['--test-list', 'selected.txt'])", context), 0);
  return captured;
}

test('new runner invocations select the screenshot-enforcing config and retain selection safeguards', async () => {
  const source = readFileSync(path.join(distribution, 'qa-runner-template.mjs'), 'utf8');
  const call = await invocation(source);
  assert.ok(call.args.includes('--config=playwright.qa-tracker.config.ts'));
  for (const flag of ['--project=chromium', '--workers=1', '--retries=0', '--repeat-each=1', '--no-deps', '--forbid-only']) {
    assert.ok(call.args.includes(flag), flag);
  }
  assert.deepEqual(Array.from(call.args.slice(-2)), ['--test-list', 'selected.txt']);
  assert.equal(call.options.shell, false);
});

test('updater installs screenshot config for legacy and catalog-upgraded runners idempotently', async () => {
  const legacy = readFileSync(path.join(distribution, 'qa-runner-template.mjs'), 'utf8')
    .replace('--config=playwright.qa-tracker.config.ts', '--config=playwright.e2e.config.ts');
  const preEnvironment = legacy
    .replace("import { runnerEnvironments } from './runner-environment.mjs';\n", '')
    .replace(/const environmentConfig = runnerEnvironments\(\);[\s\S]*?await fs.mkdir\(artifacts/, 'const env = { ...process.env };\nawait fs.mkdir(artifacts')
    .replace('...env, ...executionEnv, ...extraEnv', '...env, ...extraEnv')
    .replace(/  executionEnv = environmentConfig.forJob\(job.environment \?\? 'local'\);\n  console.log[^\n]*\n/, '')
    .replace(', environments: environmentConfig.available', '');
  for (const original of [preEnvironment, legacy, upgradeCatalogRunner(legacy)]) {
    const folder = mkdtempSync(path.join(process.env.QA_SECURITY_SCRATCH || process.env.TMPDIR || tmpdir(), 'qa-runner-distribution-'));
    try {
      mkdirSync(path.join(folder, 'scripts'));
      const runner = path.join(folder, 'scripts', 'qa-runner.mjs');
      writeFileSync(runner, original);
      const preserved = ['playwright.e2e.config.ts', '.connection.synthetic.json'];
      const evidence = path.join(folder, 'scripts', 'playwright-evidence.mjs');
      writeFileSync(evidence, '// custom synthetic collector preserved in backup');
      for (const file of preserved) writeFileSync(path.join(folder, file), 'synthetic unchanged content');
      const update = () => spawnSync(process.execPath, [path.join(root, 'scripts', 'update-automation-runner.mjs'), folder], {
        cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `--require="${path.join(root, 'scripts', 'unit-test-no-network.cjs').replaceAll('\\', '/')}"` },
      });
      const first = update();
      assert.equal(first.status, 0, first.stderr);
      const upgraded = readFileSync(runner, 'utf8');
      assert.ok((await invocation(upgraded)).args.includes('--config=playwright.qa-tracker.config.ts'));
      assert.ok(upgraded.includes('catalogRefreshVersion: 1'));
      assert.equal(readFileSync(path.join(folder, 'playwright.qa-tracker.config.ts'), 'utf8'),
        readFileSync(path.join(distribution, 'playwright.qa-tracker.config.ts.template'), 'utf8'));
      assert.equal(readFileSync(runner + '.before-screenshots.bak', 'utf8'), original);
      assert.equal(readFileSync(evidence, 'utf8'), readFileSync(path.join(distribution, 'playwright-evidence.mjs'), 'utf8'));
      assert.equal(readFileSync(evidence + '.before-screenshots.bak', 'utf8'), '// custom synthetic collector preserved in backup');
      const second = update();
      assert.equal(second.status, 0, second.stderr);
      assert.equal(readFileSync(runner, 'utf8'), upgraded);
      assert.equal(readFileSync(runner + '.before-screenshots.bak', 'utf8'), original);
      for (const file of preserved) assert.equal(readFileSync(path.join(folder, file), 'utf8'), 'synthetic unchanged content');
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }
});

test('unknown or ambiguous runner configs fail before any installation writes', () => {
  const template = upgradeCatalogRunner(readFileSync(path.join(distribution, 'qa-runner-template.mjs'), 'utf8'));
  for (const source of [
    template.replace('playwright.qa-tracker.config.ts', 'custom.config.ts'),
    template.replace("'--config=playwright.qa-tracker.config.ts'", "'--config=playwright.qa-tracker.config.ts', '--config=playwright.e2e.config.ts'"),
    template.replace("'--config=playwright.qa-tracker.config.ts', ", ''),
  ]) {
    assert.throws(() => upgradeScreenshotRunner(source), /no reconocida/);
    const folder = mkdtempSync(path.join(process.env.QA_SECURITY_SCRATCH || process.env.TMPDIR || tmpdir(), 'qa-runner-rejected-'));
    try {
      mkdirSync(path.join(folder, 'scripts'));
      const runner = path.join(folder, 'scripts', 'qa-runner.mjs');
      writeFileSync(runner, source);
      const result = spawnSync(process.execPath, ['--require', path.join(root, 'scripts', 'unit-test-no-network.cjs'),
        path.join(root, 'scripts', 'update-automation-runner.mjs'), folder], { cwd: root, encoding: 'utf8' });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /no reconocida/);
      assert.equal(readFileSync(runner, 'utf8'), source);
      assert.deepEqual(readdirSync(folder), ['scripts']);
      assert.deepEqual(readdirSync(path.join(folder, 'scripts')), ['qa-runner.mjs']);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }
  const crlf = template.replaceAll('\n', '\r\n');
  assert.equal(upgradeScreenshotRunner(crlf), crlf);
});

test('split config overrides fail before any updater writes', async (t) => {
  const template = upgradeCatalogRunner(readFileSync(path.join(distribution, 'qa-runner-template.mjs'), 'utf8'));
  for (const [name, args] of [
    ['mixed equals and split', "'--config=playwright.e2e.config.ts', '--config', 'custom.config.ts'"],
    ['standalone split', "'--config', 'custom.config.ts'"],
  ]) {
    await t.test(name, () => {
      const source = template.replace("'--config=playwright.qa-tracker.config.ts'", args);
      const folder = mkdtempSync(path.join(process.env.QA_SECURITY_SCRATCH || process.env.TMPDIR || tmpdir(), 'qa-runner-split-config-'));
      try {
        mkdirSync(path.join(folder, 'scripts'));
        const runner = path.join(folder, 'scripts', 'qa-runner.mjs');
        writeFileSync(runner, source);
        const result = spawnSync(process.execPath, ['--require', path.join(root, 'scripts', 'unit-test-no-network.cjs'),
          path.join(root, 'scripts', 'update-automation-runner.mjs'), folder], { cwd: root, encoding: 'utf8' });
        assert.notEqual(result.status, 0, 'split config must be rejected');
        assert.match(result.stderr, /no reconocida/);
        assert.equal(readFileSync(runner, 'utf8'), source);
        assert.deepEqual(readdirSync(folder), ['scripts']);
        assert.deepEqual(readdirSync(path.join(folder, 'scripts')), ['qa-runner.mjs']);
        assert.throws(() => upgradeScreenshotRunner(source), /no reconocida/);
      } finally { rmSync(folder, { recursive: true, force: true }); }
    });
  }
});

test('distributed collector attaches final passing evidence and reserves bounded budget for failures first', async () => {
  const { collectResults } = await import('../../../../scripts/automation-runner/playwright-evidence.mjs');
  const attachment = (body: string) => ({ name: 'screenshot', contentType: 'image/png', body });
  const spec = (title: string, status: string, body: string) => ({ file: 'synthetic.spec.ts', title,
    tests: [{ results: [{ status, attachments: [attachment(body)] }] }] });
  const small = Buffer.from('synthetic screenshot fixture').toString('base64');
  const recovered = spec('recovered', 'passed', small);
  recovered.tests[0].results.unshift({ status: 'failed', attachments: [attachment(Buffer.from('old attempt').toString('base64'))] });
  const basic = await collectResults({ suites: [{ specs: [recovered, spec('skipped', 'skipped', small)] }] }, 'synthetic-report.json');
  assert.equal(basic[0].status, 'passed');
  assert.equal(basic[0].evidenceImage, 'data:image/png;base64,' + small);
  assert.equal(basic[0].notes, undefined);
  assert.equal(basic[1].evidenceImage, undefined);
  const large = Buffer.alloc(700 * 1024, 1).toString('base64');
  const bounded = await collectResults({ suites: [{ specs: [
    spec('pass first', 'passed', large), spec('pass second', 'passed', large),
    spec('failure first', 'failed', large), spec('failure second', 'failed', large),
  ] }] }, 'synthetic-report.json');
  assert.deepEqual(bounded.map((row: any) => row.automationReference),
    ['pass first', 'pass second', 'failure first', 'failure second'].map(title => 'synthetic.spec.ts::' + title));
  assert.ok(bounded[2].evidenceImage);
  assert.ok(bounded[3].evidenceImage);
  assert.ok(bounded[0].evidenceImage);
  assert.equal(bounded[1].evidenceImage, undefined);
  assert.ok(bounded.reduce((bytes: number, row: any) => bytes + Buffer.byteLength(row.evidenceImage || ''), 0) <= 3 * 1024 * 1024);
});

test('runner config forces screenshots for passed and failed tests without mutating project configuration', () => {
  const base = {
    testDir: './tests', outputDir: './reports', timeout: 15000,
    use: { screenshot: 'only-on-failure', baseURL: 'http://synthetic.invalid' },
    projects: [
      { name: 'chromium', use: { screenshot: 'off', browserName: 'chromium' } },
      { name: 'other', testDir: './other' },
    ],
  };
  const before = structuredClone(base);
  const source = readFileSync(path.join(distribution, 'playwright.qa-tracker.config.ts.template'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const load = (config: object) => {
    const exports: any = {};
    vm.runInNewContext(compiled, { exports, require: (id: string) => {
      if (id === '@playwright/test') return { defineConfig: (value: object) => value };
      assert.equal(id, './playwright.e2e.config');
      return { __esModule: true, default: config };
    } });
    return exports.default;
  };
  const config = load(base);
  assert.equal(config.use.screenshot, 'on');
  assert.equal(config.use.baseURL, base.use.baseURL);
  assert.equal(config.testDir, base.testDir);
  assert.equal(config.outputDir, base.outputDir);
  assert.equal(config.timeout, base.timeout);
  assert.equal(config.projects[0].use.screenshot, 'on');
  assert.equal(config.projects[0].use.browserName, 'chromium');
  assert.equal(config.projects[1].use.screenshot, 'on');
  assert.equal(config.projects[1].testDir, './other');
  assert.deepEqual(base, before);
  assert.equal(load({}).use.screenshot, 'on');
  assert.equal(load({}).projects, undefined);
});
