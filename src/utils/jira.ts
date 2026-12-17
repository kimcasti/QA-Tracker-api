import { errors } from '@strapi/utils';

export type JiraCredentials = { site: string; apiBase: string; email: string; token: string; userId: number; authType?: 'bearer'; onUnauthorized?: () => Promise<void> };

export function assertJiraWritesEnabled(env = process.env) {
  if (env.JIRA_ENABLE_WRITES !== 'true') throw new errors.ForbiddenError('El envío a Jira está deshabilitado. Primero revisa y aprueba el reporte de prueba.');
}

export function jiraCredentials(env = process.env): JiraCredentials | null {
  if (!env.JIRA_SITE_URL || !env.JIRA_EMAIL || !env.JIRA_API_TOKEN || !env.JIRA_QA_USER_ID) return null;
  const site = new URL(env.JIRA_SITE_URL);
  if (site.protocol !== 'https:' || !/^[a-z0-9-]+\.atlassian\.net$/i.test(site.hostname) || site.port || site.username || site.password || site.pathname !== '/' || site.search || site.hash) {
    throw new errors.ValidationError('JIRA_SITE_URL debe ser el origen HTTPS de tu sitio atlassian.net.');
  }
  const userId = Number(env.JIRA_QA_USER_ID);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new errors.ValidationError('JIRA_QA_USER_ID no es válido.');
  const cloudId = env.JIRA_CLOUD_ID?.trim();
  if (cloudId && !/^[a-zA-Z0-9-]+$/.test(cloudId)) throw new errors.ValidationError('JIRA_CLOUD_ID no es válido.');
  return { site: site.origin, apiBase: cloudId ? `https://api.atlassian.com/ex/jira/${cloudId}` : site.origin, email: env.JIRA_EMAIL.trim(), token: env.JIRA_API_TOKEN.trim(), userId };
}

export class JiraRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const JIRA_DEFAULT_TIMEOUT_MS = 20000;

export function jiraClient(credentials: JiraCredentials, request: typeof fetch = fetch) {
  // `timeoutMs` overrides the 20 s default for one request (for example a large attachment).
  return async <T = Record<string, any>>(resource: string, { timeoutMs = JIRA_DEFAULT_TIMEOUT_MS, ...options }: RequestInit & { timeoutMs?: number } = {}): Promise<T> => {
    if (!resource.startsWith('/rest/api/3/')) throw new Error('Invalid Jira API resource');
    const response = await request(`${credentials.apiBase}${resource}`, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'application/json',
        ...options.headers,
        Authorization: credentials.authType === 'bearer' ? `Bearer ${credentials.token}` : `Basic ${Buffer.from(`${credentials.email}:${credentials.token}`).toString('base64')}`,
      },
    });
    if (!response.ok) {
      if (response.status === 401 && credentials.onUnauthorized) await credentials.onUnauthorized();
      // Do not relay response bodies: Jira may include submitted evidence or account details.
      const message = response.status === 401 ? 'Jira rechazó la cuenta o el token.'
        : response.status === 403 ? 'La cuenta no tiene permisos para esta operación en Jira.'
        : response.status === 413 ? 'Jira no acepta un archivo de este tamaño.'
        : response.status === 400 ? 'Jira rechazó los campos del reporte. Revisa los requisitos del proyecto.'
        : `Jira no pudo completar la operación (HTTP ${response.status}).`;
      throw new JiraRequestError(response.status, message);
    }
    return response.json() as Promise<T>;
  };
}

export async function jiraPages(client: ReturnType<typeof jiraClient>, resource: string) {
  const values: any[] = [];
  for (let startAt = 0; ; ) {
    const page = await client(`${resource}${resource.includes('?') ? '&' : '?'}startAt=${startAt}&maxResults=50`);
    const items = page.values || page.issueTypes || [];
    values.push(...items);
    if (page.isLast || !items.length || (typeof page.total === 'number' && values.length >= page.total)) return values;
    startAt += items.length;
    if (startAt > 10000) throw new errors.ApplicationError('Demasiados resultados de Jira; limita los proyectos accesibles a la cuenta.');
  }
}

export function jiraDescription(text: string) {
  return { type: 'doc', version: 1, content: text.split(/\r?\n/).filter(Boolean).map(line => ({
    type: 'paragraph', content: [{ type: 'text', text: line }],
  })) };
}

export const JIRA_COMMENT_MAX = 16000;
const URL_PATTERN = /https:\/\/[^\s<>"'`]+/g;

// Inline text is data: https URLs become link marks, everything else is a plain text node.
function inlineNodes(text: string, bold: boolean): any[] {
  const nodes: any[] = [];
  const push = (value: string, href?: string) => {
    if (!value) return; // Jira rejects empty text nodes.
    const marks = [...(bold ? [{ type: 'strong' }] : []), ...(href ? [{ type: 'link', attrs: { href } }] : [])];
    nodes.push({ type: 'text', text: value, ...(marks.length ? { marks } : {}) });
  };
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const url = raw.replace(/[.,;:!?)\]}]+$/, '');
    let href: string | undefined;
    try { const parsed = new URL(url); if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) href = parsed.href; } catch { /* plain text */ }
    push(text.slice(last, match.index));
    if (href) { push(url, href); push(raw.slice(url.length)); } else push(raw);
    last = (match.index as number) + raw.length;
  }
  push(text.slice(last));
  return nodes;
}

// Plain text to an ADF comment. The first line is bold, "- " lines become a bullet list and a
// lone line ending in ":" is a bold heading. Input is never interpreted as HTML or ADF.
export function jiraCommentDocument(text: string) {
  const lines = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const content: any[] = [];
  let list: any = null;
  lines.forEach((line, index) => {
    const item = index > 0 && line.startsWith('- ') ? line.slice(2).trim() : null;
    if (item !== null) {
      if (!item) return;
      if (!list) { list = { type: 'bulletList', content: [] }; content.push(list); }
      list.content.push({ type: 'listItem', content: [{ type: 'paragraph', content: inlineNodes(item, false) }] });
      return;
    }
    list = null;
    content.push({ type: 'paragraph', content: inlineNodes(line, index === 0 || line.endsWith(':')) });
  });
  return { type: 'doc', version: 1, content };
}

export const JIRA_PDF_MAX_BYTES = 25 * 1024 * 1024;

export function isPdf(bytes: Uint8Array) {
  return bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
}

// Server-side name for an uploaded PDF: no paths, control or quote characters; keeps accents.
export function sanitizePdfFilename(name: unknown) {
  const base = String(name ?? '').normalize('NFC').split(/[\\/]/).pop() || '';
  const clean = base
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff"'`<>:|?*]/g, '')
    .replace(/\s+/g, ' ').replace(/\.pdf$/i, '').replace(/^[\s.]+|[\s.]+$/g, '');
  return `${Array.from(clean || 'exploracion').slice(0, 116).join('').trim() || 'exploracion'}.pdf`;
}

export function jiraAttachment(value?: string) {
  if (!value) return null;
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 3 * 1024 * 1024) return null;
  return { bytes, mime: match[1], extension: match[1].split('/')[1] };
}

export function assertJiraProjectMembership(memberships: any[], organizationId: string, roles: readonly string[], message = 'Tu rol en esta organización no permite gestionar esta conexión de Jira.') {
  if (!memberships.some(m => m.isActive && m.organization?.documentId === organizationId && m.organization?.status === 'active' && roles.includes(m.organizationRole?.code))) {
    throw new errors.ForbiddenError(message);
  }
}
