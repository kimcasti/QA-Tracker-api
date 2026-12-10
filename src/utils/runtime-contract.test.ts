import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (name: string): string => readFileSync(resolve(root, name), 'utf8');

test('local runtime, container and CI use the same supported Node 24 release', () => {
  assert.ok(existsSync(resolve(root, '.nvmrc')), 'Missing isolated Node 24 runtime pin');
  const pin = read('.nvmrc').trim();
  assert.match(pin, /^24\.\d+\.\d+$/);
  assert.equal(read('.node-version').trim(), pin);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.engines.node, `>=${pin} <25`);
  assert.equal(pkg.packageManager, 'yarn@1.22.22');
  const docker = read('Dockerfile');
  assert.ok(docker.includes(`ARG NODE_VERSION=${pin}`));
  const images = docker.split('\n').filter(line => /^FROM node:/.test(line));
  assert.ok(images.length > 0);
  assert.ok(images.every(line => line.startsWith('FROM node:${NODE_VERSION}-')));
  const workflow = read('.github/workflows/security-checks.yml');
  assert.match(workflow, /node-version-file: ['"]?\.nvmrc/);
  assert.match(workflow, /yarn install --frozen-lockfile/);
  assert.doesNotMatch(workflow, /node-version: 20|npm ci/);
});

test('API build and runtime retain required tools when NODE_ENV is production', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies.esbuild, '0.25.12', 'Strapi loads esbuild-register in production; its esbuild peer must be a direct dependency');
  const npmLock = JSON.parse(read('package-lock.json'));
  assert.equal(npmLock.packages[''].dependencies.esbuild, pkg.dependencies.esbuild);
  assert.equal(npmLock.packages['node_modules/esbuild'].version, pkg.dependencies.esbuild);
  assert.match(read('Dockerfile'), /yarn install --frozen-lockfile --production=false/,
    'Container builds must install compiler devDependencies even when the host injects NODE_ENV=production');
});

test('API Docker context excludes host dependencies, repository state and dotenv secrets', () => {
  assert.ok(existsSync(resolve(root, '.dockerignore')), 'Missing safe API Docker context');
  const ignored = read('.dockerignore').split(/\r?\n/).map(line => line.trim());
  for (const item of ['node_modules', '.git', '.env', '.env.*', 'dist']) {
    assert.ok(ignored.includes(item), `Docker context must exclude ${item}`);
  }
});
