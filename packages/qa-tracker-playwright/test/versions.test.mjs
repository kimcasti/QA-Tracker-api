import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meetsMinimumVersion } from '../src/versions.mjs';

test('comparación de versiones de Playwright', () => {
  for (const valid of ['1.58.0', '1.58.2', '1.60.0-beta', '2.0.0', '1.100.0']) assert.equal(meetsMinimumVersion(valid, '1.58.0'), true, valid);
  for (const invalid of ['1.57.9', '0.99.0', '1.58.0-beta', 'abc', '', undefined]) assert.equal(meetsMinimumVersion(invalid, '1.58.0'), false, String(invalid));
});
