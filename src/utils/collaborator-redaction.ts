// Datos comerciales que los roles colaboradores (developer/designer) no deben recibir. Estan en
// el proyecto y en la organizacion, y salen por `GET /projects`, `/me/workspace` y cualquier
// `populate` de project u organization.
export const COMMERCIAL_KEYS: ReadonlySet<string> = new Set([
  'contractNumber',
  'proposalNumber',
  'proposalOwner',
  'proposalType',
  'proposalSentAt',
  'paymentTermsDays',
  'currency',
  'serviceBillingPhases',
  'billingNotes',
]);

// Marca en `ctx.state` que pone `tenant-access` cuando autoriza a un colaborador.
export const COLLABORATOR_REDACTION_STATE_KEY = 'collaboratorRedaction';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Devuelve una copia sin esas claves, a cualquier profundidad, recorriendo objetos y arrays. No
// muta la entrada; Date, Buffer y demas objetos no planos pasan tal cual.
export function redactCommercialData<T>(value: T): T {
  const seen = new WeakMap<object, unknown>();
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) {
      if (seen.has(input)) return seen.get(input);
      const copy: unknown[] = [];
      seen.set(input, copy);
      for (const item of input) copy.push(walk(item));
      return copy;
    }
    if (!isPlainObject(input)) return input;
    if (seen.has(input)) return seen.get(input);
    const copy: Record<string, unknown> = {};
    seen.set(input, copy);
    for (const [key, entry] of Object.entries(input)) {
      if (!COMMERCIAL_KEYS.has(key)) copy[key] = walk(entry);
    }
    return copy;
  };
  return walk(value) as T;
}
