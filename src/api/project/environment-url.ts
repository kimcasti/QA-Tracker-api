export const ENVIRONMENT_URL_MAX_LENGTH = 255;

export type EnvironmentUrlResult = { ok: true; value: string | null } | { ok: false };

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
// Espacios en blanco y caracteres de control (C0, DEL y C1).
const FORBIDDEN_CHARS_PATTERN = /[\s\u0000-\u001f\u007f-\u009f]/;

/**
 * Normaliza la URL o dominio de un entorno (test o producción).
 * Vacío, null o undefined devuelven `{ ok: true, value: null }`; un valor no válido, `{ ok: false }`.
 */
export function normalizeEnvironmentUrl(value: unknown): EnvironmentUrlResult {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }

  if (typeof value !== 'string') {
    return { ok: false };
  }

  const raw = value.trim();

  if (!raw) {
    return { ok: true, value: null };
  }

  if (raw.length > ENVIRONMENT_URL_MAX_LENGTH || FORBIDDEN_CHARS_PATTERN.test(raw)) {
    return { ok: false };
  }

  let url: URL;

  try {
    url = new URL(SCHEME_PATTERN.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false };
  }

  if (url.username || url.password) {
    return { ok: false };
  }

  if (url.hostname !== 'localhost' && !url.hostname.includes('.') && !url.hostname.startsWith('[')) {
    return { ok: false };
  }

  const normalized =
    url.pathname === '/' && !url.search && !url.hash ? url.href.replace(/\/$/, '') : url.href;

  if (normalized.length > ENVIRONMENT_URL_MAX_LENGTH) {
    return { ok: false };
  }

  return { ok: true, value: normalized };
}
