import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectResults } from '../src/evidence.mjs';

test('QA Tracker attaches passed and failed final attempt screenshots', async () => {
  const body = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwWQAAAAASUVORK5CYII=';
  for (const status of ['passed', 'failed']) {
    const report = { suites: [{ specs: [{ file: 'sample.spec.ts', title: status, tests: [{ results: [
      { status: 'failed', attachments: [{ contentType: 'image/png', body: 'b2xk' }] },
      { status, attachments: [{ name: 'screenshot', contentType: 'image/png', body }] },
    ] }] }] }] };
    const [result] = await collectResults(report, 'synthetic-report.json');
    assert.equal(result.status, status);
    assert.equal(result.evidenceImage, `data:image/png;base64,${body}`);
  }
});
