import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEnvironmentUrl } from './environment-url';

test('empty, null and undefined values normalize to null', () => {
  for (const value of [undefined, null, '', '   ', '\t\n']) {
    assert.deepEqual(normalizeEnvironmentUrl(value), { ok: true, value: null });
  }
});

test('a bare domain gets https and no trailing slash', () => {
  assert.deepEqual(normalizeEnvironmentUrl('test.midominio.com'), {
    ok: true,
    value: 'https://test.midominio.com',
  });
  assert.deepEqual(normalizeEnvironmentUrl('  test.midominio.com  '), {
    ok: true,
    value: 'https://test.midominio.com',
  });
  assert.deepEqual(normalizeEnvironmentUrl('localhost:3000'), {
    ok: true,
    value: 'https://localhost:3000',
  });
});

test('explicit http and https URLs are kept', () => {
  assert.deepEqual(normalizeEnvironmentUrl('http://localhost:3000'), {
    ok: true,
    value: 'http://localhost:3000',
  });
  assert.deepEqual(normalizeEnvironmentUrl('https://app.midominio.com/'), {
    ok: true,
    value: 'https://app.midominio.com',
  });
  assert.deepEqual(normalizeEnvironmentUrl('http://[::1]:8080'), {
    ok: true,
    value: 'http://[::1]:8080',
  });
});

test('paths, queries and hashes are preserved', () => {
  assert.deepEqual(normalizeEnvironmentUrl('https://app.midominio.com/login?x=1'), {
    ok: true,
    value: 'https://app.midominio.com/login?x=1',
  });
  assert.deepEqual(normalizeEnvironmentUrl('https://app.midominio.com/?x=1'), {
    ok: true,
    value: 'https://app.midominio.com/?x=1',
  });
  assert.deepEqual(normalizeEnvironmentUrl('https://app.midominio.com/#top'), {
    ok: true,
    value: 'https://app.midominio.com/#top',
  });
  assert.deepEqual(normalizeEnvironmentUrl('app.midominio.com/ruta'), {
    ok: true,
    value: 'https://app.midominio.com/ruta',
  });
});

test('uppercase scheme and host are normalized by URL', () => {
  assert.deepEqual(normalizeEnvironmentUrl('HTTPS://App.MiDominio.COM'), {
    ok: true,
    value: 'https://app.midominio.com',
  });
  assert.deepEqual(normalizeEnvironmentUrl('Test.MiDominio.com'), {
    ok: true,
    value: 'https://test.midominio.com',
  });
});

test('dangerous or unsupported values are rejected', () => {
  for (const value of [
    'javascript:alert(1)',
    'ftp://x.com',
    'https://user:pass@x.com',
    'https://user@x.com',
    'mailto:a@b.com',
    'pendiente',
    'https://pendiente',
    'https://',
    'test .midominio.com',
    'test.midominio.com\u0000',
    'a\tb.com',
    7,
    true,
    {},
    ['a.com'],
  ]) {
    assert.deepEqual(normalizeEnvironmentUrl(value), { ok: false }, String(JSON.stringify(value)));
  }
});

test('values longer than 255 characters are rejected', () => {
  const longHost = `${'a'.repeat(250)}.com`;
  assert.deepEqual(normalizeEnvironmentUrl(longHost), { ok: false });
  assert.deepEqual(normalizeEnvironmentUrl(`https://app.midominio.com/${'a'.repeat(240)}`), {
    ok: false,
  });

  // Raw de 250 caracteres que supera 255 una vez antepuesto https://.
  const nearLimit = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(63)}.com`;
  assert.ok(nearLimit.length <= 255 && nearLimit.length + 8 > 255);
  assert.deepEqual(normalizeEnvironmentUrl(nearLimit), { ok: false });
});
