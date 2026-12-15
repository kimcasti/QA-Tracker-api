/** Configuración opcional de qa-tracker.config.mjs. */
export interface QaTrackerConfig {
  /** URL base de cada ambiente (solo `local` y `test`, http: o https:). */
  environments?: { local?: string; test?: string };
  /** Archivo de configuración de Playwright (se pasa como --config). */
  playwrightConfig?: string;
  /** Proyecto de Playwright que se descubre y ejecuta. Por defecto `chromium`. */
  project?: string;
  /** Ruta del reporte JSON de `qa-tracker run`. */
  reportPath?: string;
  /** Conserva los reporters de tu configuración en `qa-tracker run`. */
  keepReporters?: boolean;
  /** Variables extra para el ejecutor y las referencias (no para `run`). */
  runnerEnv?: Record<string, string>;
}

/** Aplica capturas en todos los tests y el reporter JSON cuando `qa-tracker` lo pide; si no, devuelve la configuración intacta. */
export function withQaTracker<T>(config: T, env?: Record<string, string | undefined>): T;
