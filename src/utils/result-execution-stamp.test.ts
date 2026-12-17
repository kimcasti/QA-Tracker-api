import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMATION_ACTOR_NAME, buildResultExecutionStamp } from './result-execution-stamp';

const now = new Date('2026-03-01T10:00:00.000Z');
const stamp = (input: any) => buildResultExecutionStamp({ actorName: 'ana', now, ...input });

test('create with an executed result stamps time and name', () => {
  assert.deepEqual(stamp({ isCreate: true, nextResult: 'passed' }), {
    executedAt: '2026-03-01T10:00:00.000Z',
    executedByName: 'ana',
  });
});

test('create without result or with not_executed does not stamp', () => {
  assert.deepEqual(stamp({ isCreate: true, nextResult: undefined }), {});
  assert.deepEqual(stamp({ isCreate: true, nextResult: 'not_executed' }), {});
});

test('update stamps only when result is present and changes', () => {
  assert.deepEqual(stamp({ isCreate: false, nextResult: 'failed', currentResult: 'passed' }), {
    executedAt: '2026-03-01T10:00:00.000Z',
    executedByName: 'ana',
  });
  assert.deepEqual(stamp({ isCreate: false, nextResult: 'passed', currentResult: 'not_executed' }).executedByName, 'ana');
  assert.deepEqual(stamp({ isCreate: false, nextResult: 'passed', currentResult: null }).executedByName, 'ana');
});

test('update with the same result or without result keeps the stamp untouched', () => {
  assert.deepEqual(stamp({ isCreate: false, nextResult: 'passed', currentResult: 'passed' }), {});
  assert.deepEqual(stamp({ isCreate: false, nextResult: undefined, currentResult: 'passed' }), {});
  assert.deepEqual(stamp({ isCreate: false, nextResult: 'not_executed', currentResult: undefined }), {});
});

test('going back to not_executed clears both fields', () => {
  assert.deepEqual(stamp({ isCreate: false, nextResult: 'not_executed', currentResult: 'passed' }), {
    executedAt: null,
    executedByName: null,
  });
});

test('unknown actor saves a null name and automation uses its own label', () => {
  assert.equal(stamp({ isCreate: true, nextResult: 'passed', actorName: null }).executedByName, null);
  assert.equal(stamp({ isCreate: true, nextResult: 'passed', actorName: AUTOMATION_ACTOR_NAME }).executedByName, 'Automatización');
});
