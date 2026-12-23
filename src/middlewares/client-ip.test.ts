import test from 'node:test';
import assert from 'node:assert/strict';
import clientIp from './client-ip';

async function run(config: { header?: string; trustedHops?: number }, value: string) {
  const ctx = { request: { headers: { 'x-forwarded-for': value }, ip: '10.0.0.1' } };
  let nextCalls = 0;
  await clientIp(config)(ctx, async () => { nextCalls += 1; });
  assert.equal(nextCalls, 1);
  return ctx.request.ip;
}

test('without a configured header request.ip is not touched', async () => {
  assert.equal(await run({ header: '', trustedHops: 1 }, '203.0.113.7'), '10.0.0.1');
  assert.equal(await run({}, '203.0.113.7'), '10.0.0.1');
});

test('a valid header value overrides request.ip, matching the name case-insensitively', async () => {
  assert.equal(await run({ header: 'X-Forwarded-For', trustedHops: 1 }, '1.1.1.1, 203.0.113.7'), '203.0.113.7');
});

test('an invalid header value keeps the socket IP', async () => {
  assert.equal(await run({ header: 'x-forwarded-for', trustedHops: 1 }, 'garbage'), '10.0.0.1');
});
