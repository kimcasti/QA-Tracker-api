type PartialUpdateOptions = {
  // Keys the controller always computes (organization, project, derived values...).
  always?: readonly string[];
  // Saved key -> payload key(s) that drive it, when the names differ or several apply.
  aliases?: Record<string, string | readonly string[]>;
};

const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/**
 * PUT semantics: an absent key is left untouched; a present key (even `null` or `''`)
 * is saved as the builder normalised it. Create does not use this helper.
 */
export function keepPresentKeys<T extends Record<string, unknown>>(
  data: T,
  payload: object,
  options: PartialUpdateOptions = {},
): Partial<T> {
  const always = options.always ?? [];
  const result: Record<string, unknown> = {};

  for (const key of Object.keys(data)) {
    const source = options.aliases?.[key] ?? key;
    const sources = typeof source === 'string' ? [source] : source;
    if (always.includes(key) || sources.some(item => hasOwn(payload, item))) {
      result[key] = data[key];
    }
  }

  return result as Partial<T>;
}
