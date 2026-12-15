import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decryptAccountPassword, encryptAccountPassword } from './environment-account-crypto';
import { encryptToken } from './jira-crypto';

const env = { JIRA_CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };

test('round trip keeps the password, including non-ASCII characters', () => {
  for (const password of ['s3cret-Pass', 'contraseña-ñandú-€-日本語', ' con espacios ', 'a'.repeat(200)]) {
    const encrypted = encryptAccountPassword(password, 'project-1', env);

    assert.match(encrypted, /^v1\.[^.]+\.[^.]+\.[^.]+$/);
    assert.equal(encrypted.includes(password), false);
    assert.equal(decryptAccountPassword(encrypted, 'project-1', env), password);
  }
});

test('two encryptions of the same text differ', () => {
  assert.notEqual(
    encryptAccountPassword('same-secret', 'project-1', env),
    encryptAccountPassword('same-secret', 'project-1', env),
  );
});

test('decrypting with another project, altered text or bad format fails', () => {
  const encrypted = encryptAccountPassword('secret', 'project-1', env);

  assert.throws(() => decryptAccountPassword(encrypted, 'project-2', env), /No se pudo leer la contraseña guardada/);

  const tagParts = encrypted.split('.');
  tagParts[2] = Buffer.alloc(16).toString('base64');
  assert.throws(() => decryptAccountPassword(tagParts.join('.'), 'project-1', env), /No se pudo leer/);

  const dataParts = encrypted.split('.');
  dataParts[3] = Buffer.from('tampered').toString('base64');
  assert.throws(() => decryptAccountPassword(dataParts.join('.'), 'project-1', env), /No se pudo leer/);

  for (const value of ['', 'garbage', `v2.${encrypted.slice(3)}`, `${encrypted}.extra`, 'v1...']) {
    assert.throws(() => decryptAccountPassword(value, 'project-1', env), /No se pudo leer/);
  }
});

test('a missing or invalid key fails with the encryption-key message', () => {
  assert.throws(() => encryptAccountPassword('secret', 'project-1', {}), /clave de cifrado/);
  assert.throws(
    () => encryptAccountPassword('secret', 'project-1', { JIRA_CREDENTIALS_ENCRYPTION_KEY: 'short' }),
    /contraseñas de cuentas de prueba/,
  );
  const encrypted = encryptAccountPassword('secret', 'project-1', env);
  assert.throws(() => decryptAccountPassword(encrypted, 'project-1', {}), /clave de cifrado/);
});

test('a value encrypted with the Jira key cannot be decrypted (key separation)', () => {
  const jiraValue = encryptToken('jira-secret', 1, env);

  assert.throws(() => decryptAccountPassword(jiraValue, '1', env), /No se pudo leer/);
  assert.throws(() => decryptAccountPassword(jiraValue, 'project-1', env), /No se pudo leer/);
});
