import test from 'node:test';
import assert from 'node:assert/strict';
import { planSatisfiesRequest } from './billing-plan';

test('planSatisfiesRequest accepts an equal or higher organization plan', () => {
  assert.equal(planSatisfiesRequest('growth', 'growth'), true);
  assert.equal(planSatisfiesRequest('enterprise', 'growth'), true);
  assert.equal(planSatisfiesRequest('enterprise', 'enterprise'), true);
});

test('planSatisfiesRequest rejects a lower organization plan', () => {
  assert.equal(planSatisfiesRequest('starter', 'growth'), false);
  assert.equal(planSatisfiesRequest('starter', 'enterprise'), false);
  assert.equal(planSatisfiesRequest('growth', 'enterprise'), false);
});

test('planSatisfiesRequest rejects unknown or missing plans', () => {
  assert.equal(planSatisfiesRequest('premium', 'growth'), false);
  assert.equal(planSatisfiesRequest('growth', 'premium'), false);
  assert.equal(planSatisfiesRequest(undefined, 'growth'), false);
  assert.equal(planSatisfiesRequest('growth', null), false);
  assert.equal(planSatisfiesRequest('toString', 'starter'), false);
});
