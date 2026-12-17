// Who registered a test run result, and when. Always decided by the server: the payload
// never supplies `executedAt` / `executedByName` (builders only copy known keys).

export const AUTOMATION_ACTOR_NAME = 'Automatización';
export const NOT_EXECUTED = 'not_executed';

export type ResultExecutionStamp = {
  executedAt?: string | null;
  executedByName?: string | null;
};

type StampInput = {
  // Value of `result` in the incoming payload (undefined when the key is absent).
  nextResult: unknown;
  // Saved value on update; leave undefined on create.
  currentResult?: unknown;
  isCreate: boolean;
  actorName: string | null;
  now?: Date;
};

const hasValue = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * Returns the keys to merge into the saved data (possibly none).
 * - create: stamp when `result` is present and not `not_executed`.
 * - update: only when `result` is present and differs from the saved one.
 * - going to `not_executed` clears both.
 */
export function buildResultExecutionStamp(input: StampInput): ResultExecutionStamp {
  const { nextResult, currentResult, isCreate, actorName } = input;
  if (!hasValue(nextResult)) return {};

  if (!isCreate && nextResult === (hasValue(currentResult) ? currentResult : NOT_EXECUTED)) return {};

  if (nextResult === NOT_EXECUTED) {
    return isCreate ? {} : { executedAt: null, executedByName: null };
  }

  return {
    executedAt: (input.now ?? new Date()).toISOString(),
    executedByName: actorName && actorName.trim() ? actorName.trim() : null,
  };
}
