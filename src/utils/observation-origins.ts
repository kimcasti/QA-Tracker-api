// Origin handling for the "Registrar observacion" widget. Pure helpers shared by
// config/middlewares.ts (CORS) and the ingest-key policy (server-side Origin check).

export const OBSERVATION_INGEST_PATH = '/api/observation-widget/submit';
export const OBSERVATION_CONFIG_PATH = '/api/observation-widget/config';
// Exact paths (and their OPTIONS preflight) that receive the widget origins.
export const OBSERVATION_WIDGET_PATHS: readonly string[] = [OBSERVATION_INGEST_PATH, OBSERVATION_CONFIG_PATH];

type EnvLike = { array: (key: string, defaultValue?: string[]) => string[] };

// Trim, drop trailing slashes and lowercase (browsers always send lowercase origins).
export function normalizeOrigin(value: unknown): string {
  return String(value ?? '').trim().replace(/\/+$/, '').toLowerCase();
}

export function normalizeOriginList(values: unknown): string[] {
  const list = Array.isArray(values) ? values : typeof values === 'string' ? values.split(',') : [];
  const seen = new Set<string>();
  for (const item of list) {
    const origin = normalizeOrigin(item);
    // A wildcard would defeat the whole point of a narrowed CORS list.
    if (origin && origin !== '*' && !origin.includes('*')) seen.add(origin);
  }
  return [...seen];
}

export function getWidgetOrigins(env: EnvLike): string[] {
  return normalizeOriginList(env.array('OBSERVATION_WIDGET_ORIGINS', []));
}

// Only the widget routes (ingest + config, and their OPTIONS preflight, same path) get the widget origins.
// Every other route keeps the QA Tracker client origins only.
export function resolveCorsOrigins(path: string, clientUrls: string[], widgetOrigins: string[]): string[] {
  const client = normalizeOriginList(clientUrls);
  if (!OBSERVATION_WIDGET_PATHS.includes(path)) return client;
  return normalizeOriginList([...client, ...widgetOrigins]);
}

export function isIngestOriginAllowed(origin: unknown, clientUrls: string[], widgetOrigins: string[]): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return resolveCorsOrigins(OBSERVATION_INGEST_PATH, clientUrls, widgetOrigins).includes(normalized);
}
