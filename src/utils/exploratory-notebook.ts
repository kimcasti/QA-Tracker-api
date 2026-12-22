import createHttpError from 'http-errors';
import sanitizeHtml from 'sanitize-html';
import { isDeepStrictEqual } from 'node:util';
import { errors } from '@strapi/utils';
import tenantAccess from '../policies/tenant-access';
import { ENGINEERING_ROLES } from './access';

export const RUN_UID = 'api::test-run.test-run' as const;
export const emptyNotebook = () => ({ schemaVersion: 1, revision: 0, state: 'active', conclusionsHtml: '', functionalityStates: {}, notes: [] } as any);

// A current locking read is authoritative even under MySQL REPEATABLE READ.
// Installed Strapi 5 transaction context enlists document-service writes automatically.
export async function withExploratoryRun(ctx: any, documentId: string, action: (run: any) => Promise<any>) {
  return strapi.db.transaction(async ({ trx }) => {
    const metadata: any = strapi.db.metadata.get(RUN_UID);
    const row = await trx(metadata.tableName).where({ document_id: documentId }).forUpdate().first();
    if (!row) throw new errors.NotFoundError('Test run not found.');
    await tenantAccess({ ...ctx, params: { documentId }, request: { method: 'PUT', body: { data: {} } } },
      { contentTypeUid: RUN_UID, allowedRoles: ENGINEERING_ROLES }, { strapi });
    const run: any = await strapi.documents(RUN_UID).findOne({ documentId, populate: { organization: true, project: { populate: { organization: true } }, sprint: true, results: true } });
    if (!run) throw new errors.NotFoundError('Test run not found.');
    const column = metadata.attributes.exploratoryNotebook?.columnName || 'exploratory_notebook';
    const raw = row[column];
    run.exploratoryNotebook = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return action(run);
  });
}

// Solo lectura, sin transacción ni bloqueo de fila: para quien no va a escribir y puede tardar
// (la IA). Exige el mismo acceso que guardar la exploración.
export async function readExploratoryRun(ctx: any, documentId: string) {
  const run: any = await strapi.documents(RUN_UID).findOne({ documentId, populate: { organization: true, project: { populate: { organization: true } } } });
  if (!run) throw new errors.NotFoundError('Test run not found.');
  await tenantAccess({ ...ctx, params: { documentId }, request: { method: 'PUT', body: { data: {} } } },
    { contentTypeUid: RUN_UID, allowedRoles: ENGINEERING_ROLES }, { strapi });
  return run;
}

// Nombre legible (código y nombre) de cada funcionalidad del alcance, por el identificador que
// guarda la ejecución (código o documentId). Las que no se resuelven sin ambigüedad no figuran.
export async function readScopeFunctionalityNames(run: any) {
  const scope: string[] = Array.isArray(run.selectedFunctionalities) ? run.selectedFunctionalities.filter((id: unknown) => typeof id === 'string') : [];
  const names = new Map<string, string>();
  const projectId = run.project?.documentId;
  const organizationId = run.organization?.documentId;
  if (!scope.length || !projectId || !organizationId) return names;
  const rows: any[] = await strapi.documents('api::functionality.functionality').findMany({
    filters: { project: { documentId: projectId }, organization: { documentId: organizationId }, $or: [{ code: { $in: scope } }, { documentId: { $in: scope } }] },
    populate: { project: true, organization: true },
  });
  for (const id of scope) {
    const matches = rows.filter(r => (r.code === id || r.documentId === id) && r.project?.documentId === projectId && r.organization?.documentId === organizationId);
    if (matches.length !== 1) continue;
    const name = [matches[0].code, matches[0].name].filter(Boolean).join(' ');
    if (name) names.set(id, name);
  }
  return names;
}

const bad = () => { throw new errors.ValidationError('Invalid exploratory notebook.'); };
function object(value: any, allowed?: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad();
  if (Object.keys(value).some(k => ['__proto__', 'constructor', 'prototype'].includes(k) || (allowed && !allowed.includes(k)))) bad();
}
const identifier = (value: any) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const string = (value: any, max: number) => { if (typeof value !== 'string' || value.length > max) bad(); return value as string; };
const timestamp = (value: any) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

// Same parser/URL allowlist approach as Canvas; evidence additionally supports raster images and tables.
export function sanitizeNotebookHtml(value: string) {
  return sanitizeHtml(value, {
    allowedTags: ['p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'h1', 'h2', 'h3', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    allowedAttributes: { a: ['href', 'target', 'rel'], img: ['src', 'alt', 'width', 'height'], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'] },
    allowedSchemes: ['http', 'https'], allowedSchemesByTag: { img: ['http', 'https', 'data'] }, allowProtocolRelative: false,
    transformTags: {
      a: (_tag, attrs) => {
        const attribs: Record<string, string> = {};
        try { const url = new URL(attrs.href); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) Object.assign(attribs, { href: url.href, target: '_blank', rel: 'noopener noreferrer' }); } catch { /* invalid links are text */ }
        return { tagName: 'a', attribs };
      },
      img: (_tag, attrs) => {
        let safe = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(attrs.src || '');
        try { const url = new URL(attrs.src); safe ||= ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; } catch { /* invalid image */ }
        return { tagName: 'img', attribs: safe ? { src: attrs.src, alt: attrs.alt || '' } : {} };
      },
    },
  });
}

export async function normalizeNotebook(run: any, value: any, current = run.exploratoryNotebook || emptyNotebook()) {
  object(value, ['schemaVersion', 'revision', 'state', 'conclusionsHtml', 'functionalityStates', 'notes']);
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 8 * 1024 * 1024 || value.schemaVersion !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 0 || !['active', 'paused', 'completed'].includes(value.state)) bad();
  object(value.functionalityStates);
  if (!Array.isArray(value.notes) || value.notes.length > 500 || Object.keys(value.functionalityStates).length > 1000) bad();
  if (!Array.isArray(run.selectedFunctionalities) || run.selectedFunctionalities.length > 1000 || !run.selectedFunctionalities.every((id: any) => typeof id === 'string' && id.length > 0 && id.length <= 255 && !['__proto__', 'constructor', 'prototype'].includes(id)) || new Set(run.selectedFunctionalities).size !== run.selectedFunctionalities.length) bad();
  if (!run.project?.documentId || !run.organization?.documentId || (run.project.organization && run.project.organization.documentId !== run.organization.documentId)) bad();
  const rows: any[] = await strapi.documents('api::functionality.functionality').findMany({
    filters: { project: { documentId: run.project.documentId }, organization: { documentId: run.organization.documentId }, $or: [{ code: { $in: run.selectedFunctionalities } }, { documentId: { $in: run.selectedFunctionalities } }] },
    populate: { project: true, organization: true },
  });
  const scope = new Set<string>();
  for (const id of run.selectedFunctionalities) {
    const matches = rows.filter(r => (r.code === id || r.documentId === id) && r.project?.documentId === run.project.documentId && r.organization?.documentId === run.organization.documentId);
    if (matches.length !== 1) bad();
    scope.add(id); // Alias accepted only when explicitly selected and coherent in this project.
  }
  const functionalityStates: Record<string, string> = {};
  for (const [key, state] of Object.entries(value.functionalityStates)) {
    if (!scope.has(key) || !['pending', 'in_progress', 'explored'].includes(state as string)) bad();
    functionalityStates[key] = state as string;
  }
  // Provenance stays server-side in the existing export ledger; manual links
  // require no additional client fields and never imply remote verification.
  const automatic = new Set<string>();
  for (const previous of current.notes) {
    if (!previous.jiraIssueKey) continue;
    const entry = await strapi.db.query('api::jira-export.jira-export' as any).findOne({ where: { exportKey: `${run.documentId}:note:${previous.id}` } });
    if (entry?.state === 'created' && entry.issueKey === previous.jiraIssueKey && entry.issueUrl === previous.jiraIssueUrl) automatic.add(previous.id);
  }
  const ids = new Set<string>();
  const notes = value.notes.map((n: any) => {
    object(n, ['id', 'functionalityId', 'type', 'title', 'contentHtml', 'createdAt', 'updatedAt', 'jiraIssueKey', 'jiraIssueUrl']);
    if (!identifier(n.id) || ids.has(n.id) || !scope.has(n.functionalityId) || !['Observación', 'Bug', 'Correcto', 'Mejora', 'Pregunta'].includes(n.type) || !timestamp(n.createdAt) || !timestamp(n.updatedAt) || n.updatedAt < n.createdAt) bad();
    ids.add(n.id);
    const title = string(n.title ?? '', 255);
    const contentHtml = sanitizeNotebookHtml(string(n.contentHtml, 2000000));
    const text = sanitizeHtml(contentHtml, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
    const image = /<img\b[^>]*\bsrc="(?:https?:\/\/|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(contentHtml);
    if (/[<>\u0000-\u001f]/.test(title) || (!title.trim() && !text && !image)) bad();
    const previous = current.notes.find((p: any) => p.id === n.id);
    if (previous && n.createdAt !== previous.createdAt) bad();
    const jiraIssueKey = n.jiraIssueKey === '' || n.jiraIssueKey == null ? undefined : n.jiraIssueKey;
    const jiraIssueUrl = n.jiraIssueUrl === '' || n.jiraIssueUrl == null ? undefined : n.jiraIssueUrl;
    if (jiraIssueKey !== undefined && (typeof jiraIssueKey !== 'string' || !/^[A-Z][A-Z0-9_]*-\d+$/.test(jiraIssueKey) || n.type !== 'Bug')) bad();
    if (jiraIssueUrl !== undefined) {
      if (!jiraIssueKey || typeof jiraIssueUrl !== 'string' || jiraIssueUrl.length > 2048 || /[\u0000-\u0020]/.test(jiraIssueUrl)) bad();
      try { const url = new URL(jiraIssueUrl); if (url.protocol !== 'https:' || url.username || url.password) bad(); } catch { bad(); }
    }
    if (automatic.has(n.id) && (jiraIssueKey !== previous.jiraIssueKey || jiraIssueUrl !== previous.jiraIssueUrl || n.type !== 'Bug')) bad();
    return { id: n.id, functionalityId: n.functionalityId, type: n.type, title, contentHtml, createdAt: n.createdAt, updatedAt: n.updatedAt,
      ...(jiraIssueKey ? { jiraIssueKey, ...(jiraIssueUrl ? { jiraIssueUrl } : {}) } : {}) };
  });
  if (current.notes.some((n: any) => automatic.has(n.id) && !ids.has(n.id))) bad();
  const normalized = { schemaVersion: 1, revision: value.revision, state: value.state, conclusionsHtml: sanitizeNotebookHtml(string(value.conclusionsHtml, 100000)), functionalityStates, notes };
  if ((current.state === 'paused' || value.state === 'paused') && (!isDeepStrictEqual(normalized.notes, current.notes) || normalized.conclusionsHtml !== current.conclusionsHtml || !isDeepStrictEqual(normalized.functionalityStates, current.functionalityStates))) throw new errors.ForbiddenError('Resume the exploratory notebook before editing.');
  return normalized;
}

export async function saveExploration(ctx: any) {
  const documentId = ctx.params.documentId || ctx.params.id;
  const payload = ctx.request.body?.data || {};
  ctx.body = { data: await withExploratoryRun(ctx, documentId, async run => {
    const current = run.exploratoryNotebook || emptyNotebook();
    if (!Number.isSafeInteger(payload.expectedRevision) || payload.expectedRevision !== current.revision || payload.notebook?.revision !== current.revision) {
      throw createHttpError(409, 'Exploratory notebook revision conflict. Reload before saving.');
    }
    if (run.testType !== 'exploratory') throw new errors.ValidationError('An exploratory test run is required.');
    if (['final', 'completed'].includes(run.status) || current.state === 'completed') throw new errors.ForbiddenError('This exploratory run is read-only.');
    const notebook = { ...await normalizeNotebook(run, payload.notebook, current), revision: current.revision + 1 };
    // Export claims commit under this same run lock before contacting Jira.
    // Keep their exact source note stable until the outcome/link is reconciled,
    // while unrelated notes remain editable and revisioned normally.
    for (const note of current.notes) {
      const next = notebook.notes.find(n => n.id === note.id);
      if (notebook.state === current.state && isDeepStrictEqual(next, note)) continue;
      const entry: any = await strapi.db.query('api::jira-export.jira-export' as any).findOne({ where: { exportKey: `${run.documentId}:note:${note.id}` } });
      const unreconciled = entry && (['processing', 'uncertain'].includes(entry.state) ||
        (entry.state === 'created' && (!note.jiraIssueKey || note.jiraIssueKey !== entry.issueKey || note.jiraIssueUrl !== entry.issueUrl)));
      if (unreconciled) throw new errors.ForbiddenError('Reconcile the pending Jira report before changing its source note or notebook state.');
    }
    await strapi.documents(RUN_UID).update({ documentId, data: { exploratoryNotebook: notebook, ...(notebook.state === 'completed' ? { status: 'final' } : {}) } as any });
    return notebook;
  }) };
}
