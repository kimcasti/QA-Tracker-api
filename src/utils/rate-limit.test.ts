import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from './rate-limit';

test('rate limiter allows max requests per window and resets afterwards', () => {
  let time = 0;
  const allow = createRateLimiter({ max: 2, windowMs: 1000, now: () => time });
  assert.deepEqual([allow('a'), allow('a'), allow('a'), allow('b')], [true, true, false, true]);
  time = 1001;
  assert.equal(allow('a'), true);
});

test('rate limiter refuses new keys when the bucket table is full', () => {
  const allow = createRateLimiter({ max: 5, windowMs: 1000, maxBuckets: 1 });
  assert.equal(allow('a'), true);
  assert.equal(allow('b'), false);
});
