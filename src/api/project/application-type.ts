export const APPLICATION_TYPES = ['web', 'mobile', 'web_mobile', 'api', 'desktop'] as const;

export type ApplicationType = (typeof APPLICATION_TYPES)[number];

export function isApplicationType(value: unknown): value is ApplicationType {
  return typeof value === 'string' && (APPLICATION_TYPES as readonly string[]).includes(value);
}

export const APPLICATION_TYPE_LABELS: Record<ApplicationType, string> = {
  web: 'Aplicación web',
  mobile: 'Aplicación móvil',
  web_mobile: 'Aplicación web y móvil',
  api: 'API o servicio sin interfaz propia',
  desktop: 'Aplicación de escritorio',
};

export function applicationTypeLabel(value: unknown): string | undefined {
  return isApplicationType(value) ? APPLICATION_TYPE_LABELS[value] : undefined;
}
