import { readFile, rm } from 'node:fs/promises';
import { errors } from '@strapi/utils';
import { withExploratoryRun, normalizeNotebook, RUN_UID } from '../../../utils/exploratory-notebook';
import { getUserMemberships } from '../../../utils/tenant';
import { ADMIN_ROLES, ENGINEERING_ROLES } from '../../../utils/access';
import { resolveJiraCredentials } from '../../../utils/jira-account';
import { assertProjectLoadedWritable } from '../../../utils/project-archive';
import { assertJiraProjectMembership, assertJiraWritesEnabled, isPdf, jiraAttachment, jiraClient, jiraCommentDocument, jiraDescription, jiraPages, JiraRequestError, JIRA_COMMENT_MAX, JIRA_PDF_MAX_BYTES, sanitizePdfFilename } from '../../../utils/jira';

async function projectContext(ctx, configure = false) {
  const userId = ctx.state.user?.id;
  if (!userId) throw new errors.UnauthorizedError('Inicia sesión en QA Tracker.');
  const project = await strapi.documents('api::project.project').findFirst({
    filters: { key: ctx.params.projectKey }, populate: { organization: true },
  }) as any;
  if (!project?.organization?.documentId) throw new errors.NotFoundError('Proyecto no encontrado.');
  const memberships = await getUserMemberships(strapi, userId);
  assertJiraProjectMembership(memberships, project.organization.documentId, configure ? ADMIN_ROLES : ENGINEERING_ROLES,
    configure ? 'Tu rol en esta organización no permite configurar el destino de Jira.' : 'Tu rol en esta organización no permite crear reportes en Jira.');
  const savedConnection = await strapi.db.query('api::jira-connection.jira-connection' as any).findOne({ where: { projectId: project.documentId, organizationId: project.organization.documentId } });
  project.jiraIntegration = savedConnection?.destination || null;
  return { userId, project };
}

async function context(ctx, configure = false) {
  const authorized = await projectContext(ctx, configure);
  return { ...authorized, credentials: await resolveJiraCredentials(authorized.userId) };
}

function connection(credentials) {
  if (!credentials) throw new errors.ValidationError('Conecta tu cuenta de Jira en Mis integraciones (menú de usuario) para continuar.');
  return jiraClient(credentials);
}

async function issueTypes(client: ReturnType<typeof jiraClient>, projectId: string) {
  return (await jiraPages(client, `/rest/api/3/issue/createmeta/${encodeURIComponent(projectId)}/issuetypes`))
    .filter(type => !type.subtask).map(type => ({ id: String(type.id), name: type.name }));
}

function requireDestination(project: any) {
  if (!project.jiraIntegration) throw new errors.ValidationError('Este proyecto aún no tiene destino de Jira. Pide a un propietario o QA Lead que lo configure.');
  return project.jiraIntegration;
}

function assertSameSite(destination: any, credentials: { site: string }) {
  if (destination.site !== credentials.site) throw new errors.ValidationError(`Tu cuenta de Jira está conectada a otro sitio. Este proyecto envía a ${destination.site}; reconecta tu cuenta con ese sitio en Mis integraciones.`);
}

function guarded(action) {
  return async ctx => {
    try { await action(ctx); }
    catch (error) {
      if (error instanceof JiraRequestError) throw new errors.ApplicationError(error.message);
      if (error?.name === 'TimeoutError' || error?.name === 'TypeError') throw new errors.ApplicationError('No pudimos comunicarnos con Jira. Comprueba la conexión.');
      throw error;
    }
  };
}

function assertExploratoryRun(run: any, project: any) {
  if (run.project?.documentId !== project.documentId || run.organization?.documentId !== project.organization.documentId || run.testType !== 'exploratory') throw new errors.ForbiddenError('La nota no pertenece a este proyecto y organización.');
  if (['final', 'completed'].includes(run.status) || run.exploratoryNotebook?.state !== 'active') throw new errors.ForbiddenError('La ejecución exploratoria es de solo lectura o está pausada.');
}

async function prepareIssue(ctx: any, exploratoryRun?: any, resolvedCredentials?: Awaited<ReturnType<typeof resolveJiraCredentials>>) {
    assertJiraWritesEnabled();
    const { project, credentials, userId } = exploratoryRun
      ? { ...await projectContext(ctx), credentials: resolvedCredentials }
      : await context(ctx);
    assertProjectLoadedWritable(project);
    const client = connection(credentials);
    const destination = requireDestination(project);
    assertSameSite(destination, credentials);
    const payload = ctx.request.body?.data || {};
    const title = String(payload.title || '').trim();
    if (!title || title.length > 255) throw new errors.ValidationError('El título es obligatorio y admite hasta 255 caracteres.');
    let result: any;
    let exploratoryNote: any;
    if (exploratoryRun) {
      assertExploratoryRun(exploratoryRun, project);
      const notebook = await normalizeNotebook(exploratoryRun, exploratoryRun.exploratoryNotebook);
      exploratoryNote = notebook.notes.find(n => n.id === payload.exploratoryNoteId);
      if (!exploratoryNote || exploratoryNote.type !== 'Bug') throw new errors.ValidationError('Selecciona una nota Bug guardada de esta ejecución.');
    } else {
      result = await strapi.documents('api::test-run-result.test-run-result').findFirst({
        filters: { testRun: { documentId: String(payload.testRunId || '') }, testCase: { documentId: String(payload.testCaseId || '') }, project: { documentId: project.documentId }, organization: { documentId: project.organization.documentId } },
      }) as any;
      if (!payload.testRunId || !payload.testCaseId || !result) throw new errors.ValidationError('Guarda la ejecución y su resultado antes de crear el reporte en Jira.');
    }
    const exportKey = exploratoryRun ? `${payload.testRunId}:note:${payload.exploratoryNoteId}` : `${payload.testRunId}:${payload.testCaseId}`;
    const repository = strapi.db.query('api::jira-export.jira-export' as any);
    let record = await repository.findOne({ where: { exportKey } });
    if (record && (record.projectId !== project.documentId || record.organizationId !== project.organization.documentId)) throw new errors.ForbiddenError('El reporte pertenece a otro proyecto u organización.');
    // Only a matching completed export proves an existing link is automatic.
    // Reject manual references under the run lock, before claiming or posting.
    if (exploratoryNote?.jiraIssueKey && !(record?.state === 'created' &&
      exploratoryNote.jiraIssueKey === record.issueKey && exploratoryNote.jiraIssueUrl === record.issueUrl)) {
      throw new errors.ValidationError('La nota ya tiene una referencia Jira manual. Quítala antes de crear una incidencia.');
    }
    const respond = async (entry, warning?: string) => {
      if (exploratoryRun) {
        await withExploratoryRun(ctx, payload.testRunId, async run => {
          if (run.project?.documentId !== project.documentId || run.organization?.documentId !== project.organization.documentId) throw new errors.ForbiddenError('La ejecución cambió de proyecto.');
          const notebook = await normalizeNotebook(run, run.exploratoryNotebook);
          const note = notebook.notes.find(n => n.id === payload.exploratoryNoteId);
          if (!note || note.type !== 'Bug') throw new errors.ValidationError('No se encontró la nota Bug original.');
          const expectedUrl = `${credentials.site}/browse/${entry.issueKey}`;
          if (!/^[A-Z][A-Z0-9_]*-\d+$/i.test(entry.issueKey || '') || entry.issueUrl !== expectedUrl) throw new errors.ValidationError('Enlace Jira inválido.');
          if (note.jiraIssueKey === entry.issueKey && note.jiraIssueUrl === expectedUrl) return;
          if (note.jiraIssueKey) throw new errors.ValidationError('La nota ya está vinculada a otra incidencia.');
          note.jiraIssueKey = entry.issueKey; note.jiraIssueUrl = expectedUrl;
          notebook.revision += 1;
          await strapi.documents(RUN_UID).update({ documentId: run.documentId, data: { exploratoryNotebook: notebook } as any });
        });
      } else await strapi.documents('api::test-run-result.test-run-result').update({ documentId: result.documentId, data: { bugLink: entry.issueUrl, bugTitle: title } });
      ctx.body = { data: { key: entry.issueKey, url: entry.issueUrl, warning: warning || (entry.attachmentState === 'failed' ? 'El ticket existe, pero la captura no se adjuntó. Puedes subirla desde Jira.' : null) } };
    };
    const prepared = () => ({ project, credentials, client, destination, payload, title, repository, record, respond });
    if (record?.state === 'created') return prepared();
    if (record && record.state !== 'rejected') throw new errors.ApplicationError('Este envío está en curso o su resultado es incierto. Revisa Jira antes de volver a enviarlo para evitar duplicados.');
    // The unique key is the database lock, including simultaneous requests or restarts.
    if (record) {
      const claimed = await repository.updateMany({ where: { id: record.id, state: 'rejected' }, data: { state: 'processing' } });
      if (!claimed.count) throw new errors.ApplicationError('El reporte ya se está enviando.');
    } else {
      try { record = await repository.create({ data: { exportKey, organizationId: project.organization.documentId, projectId: project.documentId, userId, state: 'processing', attachmentState: 'none' } }); }
      catch { throw new errors.ApplicationError('El reporte ya se está enviando. Consulta la ejecución antes de reintentar.'); }
    }
    return prepared();
}

async function createIssue(ctx: any) {
    const payload = ctx.request.body?.data || {};
    let resolvedCredentials: Awaited<ReturnType<typeof resolveJiraCredentials>>;
    if (payload.exploratoryNoteId) {
      const authorized = await projectContext(ctx);
      assertProjectLoadedWritable(authorized.project);
      // Authorize the persisted run before OAuth can rotate credentials. Its
      // durable token/reconnect writes must not enlist in a notebook rollback.
      await withExploratoryRun(ctx, payload.testRunId, async run => assertExploratoryRun(run, authorized.project));
      resolvedCredentials = await resolveJiraCredentials(authorized.userId);
    }
    // Commit the unique export claim before the network boundary. A process crash
    // must leave processing durable, rather than roll back and permit a duplicate.
    const prepared = payload.exploratoryNoteId
      ? await withExploratoryRun(ctx, payload.testRunId, run => prepareIssue(ctx, run, resolvedCredentials))
      : await prepareIssue(ctx);
    const { credentials, client, destination, title, repository, respond } = prepared;
    let { record } = prepared;
    if (record.state === 'created') return respond(record);
    let issue;
    try {
      const text = String(payload.description || '').slice(0, 16000);
      issue = await client('/rest/api/3/issue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: {
        project: { id: destination.projectId }, issuetype: { id: destination.issueTypeId }, summary: title,
        ...(text.trim() ? { description: jiraDescription(text) } : {}),
      } }) });
      if (!issue.key || !/^[A-Z][A-Z0-9_]*-\d+$/i.test(issue.key)) throw new Error('Invalid issue response');
    } catch (error) {
      const rejected = error instanceof JiraRequestError && [400, 401, 403, 404, 422, 429].includes(error.status);
      await repository.update({ where: { id: record.id }, data: { state: rejected ? 'rejected' : 'uncertain' } });
      if (!rejected) throw new errors.ApplicationError('No se pudo confirmar si Jira creó el ticket. Revisa Jira antes de reintentar; el envío quedó bloqueado para evitar duplicados.');
      throw error;
    }
    const issueUrl = `${credentials.site}/browse/${issue.key}`;
    record = await repository.update({ where: { id: record.id }, data: { state: 'created', issueKey: issue.key, issueUrl } });
    // Persist the link before attaching images; an attachment failure never recreates the issue.
    await respond(record);
    if (payload.evidenceImage) {
      try {
        const image = jiraAttachment(String(payload.evidenceImage));
        if (!image) throw new Error('Unsupported attachment');
        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(image.bytes)], { type: image.mime }), `evidencia.${image.extension}`);
        await client(`/rest/api/3/issue/${encodeURIComponent(issue.key)}/attachments`, { method: 'POST', headers: { 'X-Atlassian-Token': 'no-check' }, body: form });
        await repository.update({ where: { id: record.id }, data: { attachmentState: 'uploaded' } });
      } catch {
        await repository.update({ where: { id: record.id }, data: { attachmentState: 'failed' } });
        ctx.body.data.warning = 'El ticket se creó, pero la captura no se adjuntó. Puedes subirla desde Jira.';
      }
    }
}

// --- Send an exploration to an existing Jira ticket (PDF attachment, then comment) ---

const EXPORT_UID = 'api::jira-export.jira-export' as any;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const REJECTED_STATUS = [400, 401, 403, 404, 413, 422, 429];
const ATTACHMENT_TIMEOUT_MS = 90000;
const MISSING_ISSUE = 'No encontramos ese ticket en Jira o tu cuenta no puede verlo.';

// Stable codes in `details` let the client branch without parsing the Spanish message.
const sendError = (message: string, code: 'JIRA_SEND_UNCERTAIN' | 'JIRA_SEND_IN_PROGRESS' | 'JIRA_SEND_REJECTED', extra: Record<string, unknown> = {}) =>
  new errors.ApplicationError(message, { code, ...extra });

function normalizeIssueKey(value: unknown) {
  const key = String(value || '').trim().toUpperCase();
  if (key.length > 50 || !ISSUE_KEY.test(key)) throw new errors.ValidationError('La clave del ticket no es válida. Usa el formato PROYECTO-123.');
  return key;
}

function identifierField(value: unknown, message: string, pattern: RegExp) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new errors.ValidationError(message);
  return value;
}

function uploadedFiles(ctx: any): any[] {
  const files = ctx.request?.files;
  if (!files || typeof files !== 'object') return [];
  return Object.values(files).flat().filter(Boolean);
}

async function discardFiles(files: any[]) {
  await Promise.all(files.map(async file => { if (file?.filepath) try { await rm(file.filepath, { force: true }); } catch { /* best effort */ } }));
}

async function scopedExploration(project: any, testRunId: string) {
  const run: any = await strapi.documents(RUN_UID).findOne({ documentId: testRunId, populate: { organization: true, project: true } });
  // The same answer for missing and foreign runs: never confirm that another tenant's run exists.
  if (!run || run.project?.documentId !== project.documentId || run.organization?.documentId !== project.organization.documentId) throw new errors.NotFoundError('Ejecución no encontrada.');
  if (run.testType !== 'exploratory') throw new errors.ValidationError('Solo se pueden enviar a Jira ejecuciones exploratorias.');
  return run;
}

async function readPdf(files: any[]) {
  if (!files.length) return null;
  if (files.length > 1) throw new errors.ValidationError('Adjunta un solo archivo PDF.');
  const [file] = files;
  if (!file.filepath || !(file.size <= JIRA_PDF_MAX_BYTES)) throw new errors.ValidationError('El PDF admite hasta 25 MB.');
  const bytes = await readFile(file.filepath);
  if (bytes.length > JIRA_PDF_MAX_BYTES) throw new errors.ValidationError('El PDF admite hasta 25 MB.');
  if (!isPdf(bytes)) throw new errors.ValidationError('El archivo adjunto no es un PDF válido.');
  return { bytes, name: sanitizePdfFilename(file.originalFilename ?? file.name) };
}

async function getIssue(ctx: any) {
  const { project } = await projectContext(ctx);
  const issueKey = normalizeIssueKey(ctx.params.issueKey);
  const requestedRun = ctx.query?.testRunId ?? ctx.request?.query?.testRunId;
  const testRunId = requestedRun === undefined || requestedRun === '' ? null : identifierField(requestedRun, 'La ejecución no es válida.', /^[A-Za-z0-9_-]{1,64}$/);
  if (testRunId) await scopedExploration(project, testRunId);
  const destination = requireDestination(project);
  const credentials = await resolveJiraCredentials(ctx.state.user.id);
  const client = connection(credentials);
  assertSameSite(destination, credentials);
  let issue: any;
  try { issue = await client(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=summary,status,project`); }
  catch (error) {
    if (error instanceof JiraRequestError && error.status === 404) throw new errors.ApplicationError(MISSING_ISSUE);
    throw error;
  }
  // A moved ticket answers to its old key with the new one: use the canonical key from here on.
  const canonicalKey = typeof issue.key === 'string' && issue.key.length <= 50 && ISSUE_KEY.test(issue.key) ? issue.key : issueKey;
  let previousSends: { sentAt: string; attachment: boolean }[] = [];
  if (testRunId) {
    const prefix = `${testRunId}:comment:${canonicalKey}:`;
    const rows: any[] = await strapi.db.query(EXPORT_UID).findMany({
      where: { exportKey: { $startsWith: prefix }, state: 'created', projectId: project.documentId, organizationId: project.organization.documentId },
      orderBy: { updatedAt: 'desc' }, limit: 50,
    }) || [];
    previousSends = rows.filter(row => String(row.exportKey).startsWith(prefix)).slice(0, 10)
      .map(row => ({ sentAt: new Date(row.updatedAt).toISOString(), attachment: row.attachmentState === 'uploaded' }));
  }
  ctx.body = { data: {
    key: canonicalKey, summary: String(issue.fields?.summary ?? ''), status: String(issue.fields?.status?.name ?? ''),
    projectKey: String(issue.fields?.project?.key ?? ''), projectName: String(issue.fields?.project?.name ?? ''),
    url: `${credentials.site}/browse/${canonicalKey}`, previousSends,
  } };
}

async function commentIssue(ctx: any, files: any[]) {
  assertJiraWritesEnabled();
  const { project, userId } = await projectContext(ctx);
  assertProjectLoadedWritable(project);
  const body = ctx.request.body || {};
  const issueKey = normalizeIssueKey(ctx.params.issueKey);
  const testRunId = identifierField(body.testRunId, 'La ejecución no es válida.', /^[A-Za-z0-9_-]{1,64}$/);
  const sendId = identifierField(body.sendId, 'El identificador de envío no es válido.', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).toLowerCase();
  if (typeof body.comment !== 'string' || !body.comment.trim()) throw new errors.ValidationError('Escribe el comentario para Jira.');
  // Browsers serialise form-field newlines as CRLF: measure and format the text the person typed.
  const commentText = body.comment.replace(/\r\n?/g, '\n');
  if (commentText.length > JIRA_COMMENT_MAX) throw new errors.ValidationError(`El comentario admite hasta ${JIRA_COMMENT_MAX} caracteres.`);
  await scopedExploration(project, testRunId);
  const destination = requireDestination(project);
  const pdf = await readPdf(files);
  // Everything above is local: no OAuth refresh and no Jira call happens before it passes.
  const credentials = await resolveJiraCredentials(userId);
  const client = connection(credentials);
  assertSameSite(destination, credentials);

  const exportKey = `${testRunId}:comment:${issueKey}:${sendId}`;
  const repository = strapi.db.query(EXPORT_UID);
  let record: any = await repository.findOne({ where: { exportKey } });
  if (record && (record.projectId !== project.documentId || record.organizationId !== project.organization.documentId || record.userId !== userId)) throw new errors.ForbiddenError('El envío pertenece a otro proyecto, organización o usuario.');
  const result = (entry: any) => ({ data: {
    key: entry.issueKey, url: entry.issueUrl, commentId: new URL(entry.issueUrl).searchParams.get('focusedCommentId') || '',
    attachment: entry.attachmentState === 'uploaded', warning: null,
  } });
  if (record?.state === 'created') { ctx.body = result(record); return; }
  if (record?.state === 'processing') throw sendError('Este envío está en curso.', 'JIRA_SEND_IN_PROGRESS');
  if (record?.state === 'uncertain') throw sendError('No se pudo confirmar este envío en Jira. Revisa el ticket en Jira antes de volver a enviarlo; está bloqueado para evitar duplicados.', 'JIRA_SEND_UNCERTAIN');
  // The unique key is the lock against double clicks, simultaneous requests and restarts.
  if (record) {
    const claimed = await repository.updateMany({ where: { id: record.id, state: 'rejected' }, data: { state: 'processing' } });
    if (!claimed.count) throw sendError('Este envío está en curso.', 'JIRA_SEND_IN_PROGRESS');
  } else {
    try { record = await repository.create({ data: { exportKey, organizationId: project.organization.documentId, projectId: project.documentId, userId, state: 'processing', attachmentState: 'none', issueKey } }); }
    catch { throw sendError('Este envío está en curso.', 'JIRA_SEND_IN_PROGRESS'); }
  }
  const settle = (data: Record<string, unknown>) => repository.update({ where: { id: record.id }, data });
  const uncertain = async (what: string) => {
    await settle({ state: 'uncertain' });
    throw sendError(`No se pudo confirmar si Jira recibió ${what}. Revisa el ticket en Jira antes de volver a enviarlo; el envío quedó bloqueado para evitar duplicados.`, 'JIRA_SEND_UNCERTAIN');
  };
  const issue = encodeURIComponent(issueKey);
  let uploaded = record.attachmentState === 'uploaded';

  // The PDF goes first so the comment never mentions a file that is not there.
  if (pdf && !uploaded) {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(pdf.bytes)], { type: 'application/pdf' }), pdf.name);
      const response: any = await client(`/rest/api/3/issue/${issue}/attachments`, { method: 'POST', headers: { 'X-Atlassian-Token': 'no-check' }, body: form, timeoutMs: ATTACHMENT_TIMEOUT_MS });
      if (!Array.isArray(response) || !response.length) throw new Error('Unexpected attachment response');
    } catch (error) {
      if (error instanceof JiraRequestError && REJECTED_STATUS.includes(error.status)) {
        await settle({ state: 'rejected' });
        throw sendError(error.status === 413 ? error.message : error.status === 404 ? MISSING_ISSUE : `${error.message} El comentario no se publicó; puedes reintentar el envío.`, 'JIRA_SEND_REJECTED', { attachment: false });
      }
      return uncertain('el PDF');
    }
    uploaded = true;
    await settle({ attachmentState: 'uploaded' });
  }

  let comment: any;
  try {
    comment = await client(`/rest/api/3/issue/${issue}/comment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: jiraCommentDocument(commentText) }) });
    if (typeof comment?.id !== 'string' || !/^\d{1,20}$/.test(comment.id)) throw new Error('Unexpected comment response');
  } catch (error) {
    if (error instanceof JiraRequestError && REJECTED_STATUS.includes(error.status)) {
      await settle({ state: 'rejected' });
      const reason = error.status === 404 ? MISSING_ISSUE : error.message;
      throw sendError(uploaded ? `${reason} El PDF ya está en el ticket; al reintentar solo se publicará el comentario.` : `${reason} Puedes reintentar el envío.`, 'JIRA_SEND_REJECTED', { attachment: uploaded });
    }
    return uncertain(uploaded ? 'el comentario (el PDF ya está en el ticket)' : 'el comentario');
  }
  // The comment id lives in the stored URL (focusedCommentId), so the schema stays unchanged.
  record = await settle({ state: 'created', issueKey, issueUrl: `${credentials.site}/browse/${issueKey}?focusedCommentId=${comment.id}`, attachmentState: uploaded ? 'uploaded' : 'none' });
  ctx.body = result(record);
}

export default {
  status: guarded(async ctx => {
    const { project, credentials } = await context(ctx);
    ctx.body = { data: { configured: Boolean(credentials), sendingEnabled: process.env.JIRA_ENABLE_WRITES === 'true', site: credentials?.site || null, destination: project.jiraIntegration || null } };
  }),
  projects: guarded(async ctx => {
    const { credentials } = await context(ctx, true);
    const client = connection(credentials);
    const account = await client('/rest/api/3/myself');
    const projects = await jiraPages(client, '/rest/api/3/project/search?action=create');
    ctx.body = { data: { accountName: account.displayName, projects: projects.map(p => ({ id: String(p.id), key: p.key, name: p.name })) } };
  }),
  types: guarded(async ctx => {
    const { credentials } = await context(ctx, true);
    ctx.body = { data: await issueTypes(connection(credentials), ctx.params.jiraProjectId) };
  }),
  configure: guarded(async ctx => {
    const { project, credentials, userId } = await context(ctx, true);
    assertProjectLoadedWritable(project);
    const client = connection(credentials);
    const { projectId, issueTypeId } = ctx.request.body?.data || {};
    if (!projectId || !issueTypeId) throw new errors.ValidationError('Selecciona el proyecto y el tipo de incidencia de Jira.');
    const target = await client(`/rest/api/3/project/${encodeURIComponent(String(projectId))}`);
    const type = (await issueTypes(client, String(target.id))).find(t => t.id === String(issueTypeId));
    if (!type) throw new errors.ValidationError('El tipo de incidencia no está disponible para este proyecto.');
    const destination = { site: credentials.site, projectId: String(target.id), projectKey: target.key, projectName: target.name, issueTypeId: type.id, issueTypeName: type.name, userId };
    const connections = strapi.db.query('api::jira-connection.jira-connection' as any);
    const existing = await connections.findOne({ where: { projectId: project.documentId } });
    const data = { projectId: project.documentId, organizationId: project.organization.documentId, userId, destination };
    if (existing) await connections.update({ where: { id: existing.id }, data });
    else await connections.create({ data });
    ctx.body = { data: destination };
  }),
  createIssue: guarded(async ctx => {
    assertJiraWritesEnabled();
    const payload = ctx.request.body?.data || {};
    if (!payload.exploratoryNoteId) return createIssue(ctx);
    if (typeof payload.testRunId !== 'string' || !payload.testRunId || typeof payload.exploratoryNoteId !== 'string' || payload.testCaseId) throw new errors.ValidationError('Selecciona una nota guardada de la ejecución.');
    return createIssue(ctx);
  }),
  getIssue: guarded(getIssue),
  commentIssue: guarded(async ctx => {
    const files = uploadedFiles(ctx);
    try { await commentIssue(ctx, files); }
    finally { await discardFiles(files); }
  }),
};
