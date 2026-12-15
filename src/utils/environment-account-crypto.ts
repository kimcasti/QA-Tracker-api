import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { errors } from '@strapi/utils';
import { encryptionKey } from './jira-crypto';

const KEY_INFO = 'qa-tracker:project-environment-account:v1';

// La clave de este módulo se deriva de la clave maestra existente, de modo que un valor
// cifrado aquí no se pueda descifrar con la clave de Jira y viceversa.
function accountKey(env: NodeJS.ProcessEnv) {
  let master: Buffer;

  try {
    master = encryptionKey(env);
  } catch {
    throw new errors.ApplicationError(
      'El administrador debe configurar la clave de cifrado para guardar contraseñas de cuentas de prueba.',
    );
  }

  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), KEY_INFO, 32));
}

function aad(projectDocumentId: string) {
  return Buffer.from(`project-environment-account:${projectDocumentId}`);
}

export function encryptAccountPassword(password: string, projectDocumentId: string, env = process.env) {
  const key = accountKey(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(projectDocumentId));
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);

  return [
    'v1',
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    ciphertext.toString('base64'),
  ].join('.');
}

export function decryptAccountPassword(value: string, projectDocumentId: string, env = process.env) {
  const key = accountKey(env);

  try {
    const parts = String(value).split('.');

    if (parts.length !== 4) throw new Error();

    const [version, iv, tag, encrypted] = parts;

    if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error();

    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    decipher.setAAD(aad(projectDocumentId));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));

    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw new errors.ApplicationError('No se pudo leer la contraseña guardada. Vuelve a guardarla.');
  }
}
