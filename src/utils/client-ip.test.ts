import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveClientIp } from './client-ip';

test('a missing or empty header resolves to null', () => {
  assert.equal(resolveClientIp(undefined, 1), null);
  assert.equal(resolveClientIp('', 1), null);
  assert.equal(resolveClientIp(' , ', 1), null);
});

test('a single IP is returned', () => {
  assert.equal(resolveClientIp('203.0.113.7', 1), '203.0.113.7');
});

test('with one hop the last entry wins over a spoofed first one', () => {
  assert.equal(resolveClientIp('fake, 203.0.113.7', 1), '203.0.113.7');
  assert.equal(resolveClientIp('1.1.1.1, 203.0.113.7', 1), '203.0.113.7');
});

test('with two hops the second entry from the right is used', () => {
  assert.equal(resolveClientIp('192.0.2.1, 192.0.2.2, 192.0.2.3', 2), '192.0.2.2');
});

test('fewer entries than hops resolves to null', () => {
  assert.equal(resolveClientIp('203.0.113.7', 2), null);
});

test('a candidate that is not an IP resolves to null', () => {
  assert.equal(resolveClientIp('not-an-ip', 1), null);
  assert.equal(resolveClientIp('203.0.113.7, unknown', 1), null);
  assert.equal(resolveClientIp('203.0.113.7:4711', 1), null);
});

test('IPv6 is accepted and lowercased', () => {
  assert.equal(resolveClientIp('2001:DB8::ABCD', 1), '2001:db8::abcd');
});

test('an array of header values is joined in order', () => {
  assert.equal(resolveClientIp(['192.0.2.1', '192.0.2.2, 192.0.2.3'], 1), '192.0.2.3');
  assert.equal(resolveClientIp(['192.0.2.1', '192.0.2.2'], 2), '192.0.2.1');
});

test('invalid hop counts behave as one', () => {
  for (const hops of [0, -2, Number.NaN, 1.5]) {
    assert.equal(resolveClientIp('192.0.2.1, 192.0.2.2', hops), '192.0.2.2', String(hops));
  }
});
