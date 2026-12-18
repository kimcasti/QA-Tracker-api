import { ACCESS_ERROR_CODES, createAccessError } from './access-errors';
import { COMMERCIAL_KEYS } from './collaborator-redaction';

// Users-permissions concede las mismas acciones a todo usuario autenticado, asi que un rol
// colaborador (developer/designer) podria pedir `populate`, `filters` o `sort` sobre relaciones
// que llevan a modulos que no puede leer (bugs, ejecuciones, notas...). Este guard recorre la
// consulta con el esquema del modelo y rechaza toda relacion cuyo destino no este permitido.
export const COLLABORATOR_ALLOWED_TARGETS: ReadonlySet<string> = new Set([
  'api::organization.organization',
  'api::project.project',
  'api::project-module.project-module',
  'api::sprint.sprint',
  'api::functionality.functionality',
  'api::test-case.test-case',
  'api::test-plan.test-plan',
]);

// Tipos que un colaborador puede consultar como raiz (listado propio) pero nunca alcanzar a traves de
// una relacion: `project.meetingNotes` o `populate` hacia contactos siguen denegados.
export const COLLABORATOR_ROOT_ONLY_TARGETS: ReadonlySet<string> = new Set([
  'api::meeting-note.meeting-note',
  'api::external-participant.external-participant',
]);

const MAX_DEPTH = 20;
// Campos que existen en todo modelo y no son relaciones.
const BASE_FIELDS = new Set(['id', 'documentId', 'createdAt', 'updatedAt', 'publishedAt', 'locale']);
// Relaciones a usuarios: se rechazan aunque el esquema no las exponga.
const CREATOR_FIELDS = new Set(['createdBy', 'updatedBy', 'publishedBy', 'localizations']);

type Attribute = { type?: string; target?: string; component?: string };
type Model = { attributes?: Record<string, Attribute> };

function deny(): never {
  throw createAccessError(
    ACCESS_ERROR_CODES.ROLE_NOT_ALLOWED,
    'Your organization role cannot perform this action.',
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const isNested = (value: unknown) => Boolean(value) && typeof value === 'object';

// qs convierte `a[0]=x` en array, pero un indice grande queda como objeto de claves numericas: se
// aceptan ambas formas. Un objeto con otras claves es un filtro suelto y se revisa como tal.
function toList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    return keys.length > 0 && keys.every(key => /^\d+$/.test(key)) ? Object.values(value) : [value];
  }
  return [value];
}

export function createCollaboratorQueryGuard(strapi: { getModel?: (uid: string) => unknown }) {
  const getModel = (uid: string): Model => {
    const model = strapi.getModel?.(uid) as Model | undefined;
    // Sin esquema no se puede comprobar nada: falla cerrado.
    if (!model || !isPlainObject(model.attributes)) return deny();
    return model;
  };

  // Devuelve el destino de una relacion/medio, el modelo del componente, o null si es un escalar.
  type Resolved = { kind: 'relation'; target: string } | { kind: 'component'; uid: string } | { kind: 'scalar' };
  const resolve = (model: Model, name: string, allowBase: boolean): Resolved => {
    if (CREATOR_FIELDS.has(name)) return deny();
    // Filtrar u ordenar por un dato comercial permitiria adivinar su valor aunque no se devuelva.
    if (allowBase && COMMERCIAL_KEYS.has(name)) return deny();
    const attribute = model.attributes?.[name];
    if (!attribute) {
      if (allowBase && BASE_FIELDS.has(name)) return { kind: 'scalar' };
      return deny();
    }
    if (attribute.type === 'relation') {
      if (!attribute.target || !COLLABORATOR_ALLOWED_TARGETS.has(attribute.target)) return deny();
      return { kind: 'relation', target: attribute.target };
    }
    if (attribute.type === 'media') return deny();
    if (attribute.type === 'dynamiczone') return deny();
    if (attribute.type === 'component') {
      if (!attribute.component) return deny();
      return { kind: 'component', uid: attribute.component };
    }
    return { kind: 'scalar' };
  };

  // `*` (y `true`) pueblan el primer nivel completo: vale solo si ninguna relacion es ajena.
  const assertWildcard = (model: Model) => {
    for (const name of Object.keys(model.attributes ?? {})) resolve(model, name, false);
  };

  const populateAttribute = (model: Model, name: string): Model | null => {
    const resolved = resolve(model, name, false);
    if (resolved.kind === 'scalar') return deny();
    return getModel(resolved.kind === 'relation' ? resolved.target : resolved.uid);
  };

  function checkPopulate(model: Model, value: unknown, depth: number): void {
    if (depth > MAX_DEPTH) return deny();
    if (value === undefined || value === null || value === false || value === 'false' || value === '') return;
    if (value === true || value === 'true' || value === '*') return assertWildcard(model);
    if (typeof value === 'string') {
      for (const path of value.split(',')) {
        const trimmed = path.trim();
        if (trimmed) checkPopulatePath(model, trimmed.split('.').map(part => part.trim()), depth);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) checkPopulate(model, item, depth + 1);
      return;
    }
    if (!isPlainObject(value)) return deny();

    for (const [key, entry] of Object.entries(value)) {
      if (entry === false || entry === 'false') continue;
      const segments = key.split('.').map(part => part.trim());
      // `populate: { 'a.b': ... }`: el detalle (entry) aplica al ultimo tramo.
      const leaf = segments.length > 1
        ? checkPopulatePath(model, segments.slice(0, -1), depth)
        : model;
      const name = segments[segments.length - 1];
      if (name === '*') {
        assertWildcard(leaf);
        continue;
      }
      const target = populateAttribute(leaf, name);
      if (target) checkPopulateDetail(target, entry, depth + 1);
    }
  }

  // Recorre `a.b.c` verificando cada relacion; devuelve el modelo del ultimo tramo.
  function checkPopulatePath(model: Model, segments: string[], depth: number): Model {
    let current = model;
    for (const segment of segments) {
      if (!segment) return deny();
      if (segment === '*') {
        assertWildcard(current);
        continue;
      }
      current = populateAttribute(current, segment) as Model;
    }
    if (depth > MAX_DEPTH) return deny();
    return current;
  }

  // Detalle de un populate: `true` o `{ fields, filters, sort, populate, on, count }`.
  function checkPopulateDetail(target: Model, entry: unknown, depth: number): void {
    if (depth > MAX_DEPTH) return deny();
    if (entry === true || entry === 'true' || entry === undefined || entry === null) return;
    if (!isPlainObject(entry)) return deny();
    if (entry.filters !== undefined) checkFilters(target, entry.filters, depth + 1);
    if (entry.sort !== undefined) checkSort(target, entry.sort, depth + 1);
    if (entry.populate !== undefined) checkPopulate(target, entry.populate, depth + 1);
    if (isPlainObject(entry.on)) {
      for (const [uid, inner] of Object.entries(entry.on)) {
        if (!COLLABORATOR_ALLOWED_TARGETS.has(uid)) return deny();
        checkPopulateDetail(getModel(uid), inner, depth + 1);
      }
    } else if (entry.on !== undefined) {
      return deny();
    }
  }

  function checkFilters(model: Model, value: unknown, depth: number): void {
    if (depth > MAX_DEPTH) return deny();
    if (value === undefined || value === null || value === '') return;
    if (!isPlainObject(value)) return deny();
    for (const [key, entry] of Object.entries(value)) {
      if (key === '$and' || key === '$or' || key === '$not') {
        for (const item of toList(entry)) checkFilters(model, item, depth + 1);
        continue;
      }
      // Otros operadores ($eq, $in, $null...) trabajan sobre valores, no sobre relaciones.
      if (key.startsWith('$')) {
        // Un operador de valor solo admite escalares o arrays de escalares.
        if (isPlainObject(entry) || (Array.isArray(entry) && entry.some(isNested))) return deny();
        continue;
      }
      const resolved = resolve(model, key, true);
      if (resolved.kind === 'scalar') {
        // El valor de un escalar son operadores ({ $eq: 'x' }) o un valor directo; nunca objetos
        // anidados con claves de otros campos.
        if (isPlainObject(entry)) checkFilters(model, entry, depth + 1);
        else if (Array.isArray(entry) && entry.some(isNested)) return deny();
        continue;
      }
      const nested = getModel(resolved.kind === 'relation' ? resolved.target : resolved.uid);
      // Una relacion admite un objeto de filtros del destino o un valor directo (id).
      if (isPlainObject(entry)) checkFilters(nested, entry, depth + 1);
      else if (Array.isArray(entry)) {
        for (const item of entry) if (isPlainObject(item)) checkFilters(nested, item, depth + 1);
      }
    }
  }

  function checkSortPath(model: Model, path: string, depth: number): void {
    const field = path.split(':')[0].trim();
    if (!field) return;
    let current = model;
    for (const segment of field.split('.').map(part => part.trim())) {
      const resolved = resolve(current, segment, true);
      if (resolved.kind === 'scalar') return;
      current = getModel(resolved.kind === 'relation' ? resolved.target : resolved.uid);
    }
    if (depth > MAX_DEPTH) deny();
  }

  function checkSort(model: Model, value: unknown, depth: number): void {
    if (depth > MAX_DEPTH) return deny();
    if (value === undefined || value === null || value === '') return;
    if (typeof value === 'string') {
      for (const part of value.split(',')) checkSortPath(model, part, depth);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) checkSort(model, item, depth + 1);
      return;
    }
    if (!isPlainObject(value)) return deny();
    for (const [key, entry] of Object.entries(value)) {
      const resolved = resolve(model, key, true);
      if (resolved.kind === 'scalar') continue;
      const nested = getModel(resolved.kind === 'relation' ? resolved.target : resolved.uid);
      if (isPlainObject(entry) || Array.isArray(entry)) checkSort(nested, entry, depth + 1);
    }
  }

  return {
    // Lanza ForbiddenError (ROLE_NOT_ALLOWED) si la consulta alcanza una relacion no permitida.
    assertQuery(contentTypeUid: string, query: unknown) {
      if (!COLLABORATOR_ALLOWED_TARGETS.has(contentTypeUid) && !COLLABORATOR_ROOT_ONLY_TARGETS.has(contentTypeUid)) return deny();
      if (query === undefined || query === null) return;
      if (!isPlainObject(query)) return deny();
      // Sin populate, filters ni sort no hay nada que recorrer (ni esquema que consultar).
      if (query.populate === undefined && query.filters === undefined && query.sort === undefined) return;
      const model = getModel(contentTypeUid);
      checkPopulate(model, query.populate, 0);
      checkFilters(model, query.filters, 0);
      checkSort(model, query.sort, 0);
    },
  };
}

export function assertCollaboratorQuery(
  strapi: { getModel?: (uid: string) => unknown },
  contentTypeUid: string,
  query: unknown,
) {
  createCollaboratorQueryGuard(strapi).assertQuery(contentTypeUid, query);
}
