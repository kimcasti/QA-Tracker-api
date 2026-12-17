export const TEAM_CONNECTION_FALLBACK_LABEL = 'Conexión del equipo de trabajo';

/**
 * The label is stored as "NOMBRE-DEL-EQUIPO / carpeta". Other project members
 * must not see the machine name, so everything up to the first " / " is dropped.
 */
export function publicConnectionLabel(label: unknown): string {
  const text = typeof label === 'string' ? label : '';
  const index = text.indexOf(' / ');
  if (index < 0) return TEAM_CONNECTION_FALLBACK_LABEL;
  return text.slice(index + 3).trim() || TEAM_CONNECTION_FALLBACK_LABEL;
}

/** Owners keep the full label; everyone else gets the sanitized one. */
export function connectionLabelFor(label: unknown, ownerId: unknown, viewerId: unknown): string {
  const own = ownerId !== undefined && ownerId !== null && String(ownerId) === String(viewerId);
  return own ? String(label ?? '') : publicConnectionLabel(label);
}
