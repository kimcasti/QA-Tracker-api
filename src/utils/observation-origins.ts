// Origin handling for the "Registrar observacion" widget. Pure helpers shared by
// config/middlewares.ts (CORS) and the ingest-key policy (server-side Origin check).

export const OBSERVATION_INGEST_PATH = '/api/observation-widget/submit';
export const OBSERVATION_CONFIG_PATH = '/api/observation-widget/config';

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

// GET /api/observation-widget/config is readable cross-origin from ANY origin (exact path match,
// no prefix). The widget script asks it on page load to decide whether to show its button, and it
// must tell "401/403" apart from "network down": without CORS headers the browser hides the status.
// This is safe because the endpoint still requires a valid key + an allowed Origin (the ingest-key
// policy decides 200/401/403 exactly as before, unauthorized origins never get `recordingEnabled`);
// CORS only lets the browser read "this key+origin pair is not valid". Rate limit (120/min per
// IP+key) still applies. It is served without credentials (see config/middlewares.ts).
export function isOpenCorsPath(path: string): boolean {
  return path === OBSERVATION_CONFIG_PATH;
}

// Submit gets the widget origins (and its OPTIONS preflight, same path); config is open to any
// origin (see above). Every other route keeps the QA Tracker client origins only.
export function resolveCorsOrigins(path: string, clientUrls: string[], widgetOrigins: string[]): string[] {
  const client = normalizeOriginList(clientUrls);
  // '*' is only returned here on purpose; strapi::cors then echoes the requesting origin.
  if (isOpenCorsPath(path)) return ['*'];
  if (path !== OBSERVATION_INGEST_PATH) return client;
  return normalizeOriginList([...client, ...widgetOrigins]);
}

export function isIngestOriginAllowed(origin: unknown, clientUrls: string[], widgetOrigins: string[]): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return resolveCorsOrigins(OBSERVATION_INGEST_PATH, clientUrls, widgetOrigins).includes(normalized);
}
