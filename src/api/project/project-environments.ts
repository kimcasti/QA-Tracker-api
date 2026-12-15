import { randomUUID } from 'node:crypto';
import { normalizeEnvironmentUrl } from './environment-url';

export const PROJECT_ENVIRONMENTS_MAX = 20;
export const PROJECT_ENVIRONMENT_NAME_MAX = 40;

export type ProjectEnvironment = { id: string; name: string; url: string };

export type ProjectEnvironmentsResult =
  | { ok: true; value: ProjectEnvironment[] }
  | { ok: false; message: string };

const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f]/;
const ENVIRONMENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,40}$/;
const GENERIC_ERROR = 'Los entornos del proyecto no son válidos.';

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normaliza la lista de entornos de un proyecto (id estable + nombre + URL).
 * Las filas totalmente vacías se descartan; cualquier otro problema devuelve un mensaje de error.
 * Los entornos sin `id` reciben uno generado con `generateId`.
 */
export function normalizeProjectEnvironments(
  value: unknown,
  generateId: () => string = randomUUID,
): ProjectEnvironmentsResult {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }

  if (!Array.isArray(value)) {
    return fail(GENERIC_ERROR);
  }

  const rows: Array<{ id: string | null; name: string; rawUrl: unknown }> = [];
  const usedIds = new Set<string>();

  for (const item of value) {
    if (!isPlainObject(item)) {
      return fail(GENERIC_ERROR);
    }

    const name = typeof item.name === 'string' ? item.name.trim().replace(/\s+/g, ' ') : '';
    const rawUrl = item.url;
    const urlIsEmpty =
      rawUrl === undefined || rawUrl === null || (typeof rawUrl === 'string' && !rawUrl.trim());

    if (!name && urlIsEmpty) {
      continue;
    }

    const rawId = item.id;
    let id: string | null = null;

    if (rawId !== undefined && rawId !== null && rawId !== '') {
      if (typeof rawId !== 'string' || !ENVIRONMENT_ID_PATTERN.test(rawId) || usedIds.has(rawId)) {
        return fail(GENERIC_ERROR);
      }

      id = rawId;
      usedIds.add(id);
    }

    rows.push({ id, name, rawUrl });
  }

  if (rows.length > PROJECT_ENVIRONMENTS_MAX) {
    return fail(`Un proyecto admite como máximo ${PROJECT_ENVIRONMENTS_MAX} entornos.`);
  }

  const seen = new Set<string>();
  const result: ProjectEnvironment[] = [];

  for (const { id, name, rawUrl } of rows) {
    if (!name || name.length > PROJECT_ENVIRONMENT_NAME_MAX || CONTROL_CHARS_PATTERN.test(name)) {
      return fail(
        `Cada entorno necesita un nombre de hasta ${PROJECT_ENVIRONMENT_NAME_MAX} caracteres.`,
      );
    }

    const url = normalizeEnvironmentUrl(rawUrl);

    if (!url.ok || url.value === null) {
      return fail(`La URL del entorno «${name}» no es válida.`);
    }

    const key = name.toLocaleLowerCase('es');

    if (seen.has(key)) {
      return fail(`Hay dos entornos con el mismo nombre: «${name}».`);
    }

    seen.add(key);

    let finalId = id;

    if (finalId === null) {
      finalId = generateId();

      // El id generado debe cumplir el formato y no chocar con otro de la lista.
      if (!ENVIRONMENT_ID_PATTERN.test(finalId) || usedIds.has(finalId)) {
        return fail(GENERIC_ERROR);
      }

      usedIds.add(finalId);
    }

    result.push({ id: finalId, name, url: url.value });
  }

  return { ok: true, value: result };
}
