import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import tenantAccess from '../../../policies/tenant-access';
import { READ_ROLES } from '../../../utils/access';
import {
  OBSERVATION_LIST_FIELDS, OBSERVATION_RESULTS, OBSERVATION_SOURCE_UID, OBSERVATION_UID,
  buildObservationUpdate, generateIngestKey, observationExcerpt,
} from '../../../utils/observation';
import { isProjectArchived } from '../../../utils/project-archive';
import { buildTenantScopedQuery } from '../../../utils/tenant-scoped-find';

const sourceShape = (row: any) => ({
  ingestKey: row?.ingestKey ?? null,
  createdAt: row?.createdAt ?? null,
  recordingEnabled: row?.recordingEnabled === true,
  uatEnabled: row?.uatEnabled === true,
});

function documentIdParam(ctx: any) {
  // Core router actions (findOne/update) expose `params.id`; custom routes use `params.documentId`.
  const id = ctx.params?.documentId ?? ctx.params?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new errors.ValidationError('Invalid documentId.');
  return id;
}

// Same flow as findScopedBugs: validate + sanitize the client query, then intersect the tenant
// scope, then force the light field selection regardless of what the client asked for.
export async function findScopedObservations(controller: any, ctx: any, strapiInstance: any = strapi) {
  await controller.validateQuery(ctx);
  const sanitizedQuery = await controller.sanitizeQuery(ctx);
  const scopedContext = { ...ctx, query: sanitizedQuery };
  await tenantAccess(scopedContext, { contentTypeUid: OBSERVATION_UID, allowedRoles: READ_ROLES }, { strapi: strapiInstance });
  const query = { ...scopedContext.query, fields: OBSERVATION_LIST_FIELDS, populate: {} };
  const { results, pagination } = await strapiInstance.service(OBSERVATION_UID).find(query);
  const sanitizedResults = await controller.sanitizeOutput(results, ctx);
  return controller.transformResponse(sanitizedResults, { pagination });
}

const SUMMARY_LATEST_PER_PROJECT = 3;
const SUMMARY_DETAIL_FIELDS = ['documentId', 'reporterName', 'result', 'category', 'noteText', 'hasScreenshot', 'hasRecording', 'createdAt'];
const isoString = (value: string | Date) => new Date(value).toISOString();

// Pending observations per project, polled by every open client. The client query is never read:
// the tenant scope is built over an empty one. Two reads regardless of the number of projects:
// a minimal row per pending observation (exact counts), then the details of the few listed.
export async function buildObservationSummary(ctx: any, strapiInstance: any = strapi) {
  const serverContext = { state: ctx.state, params: {}, query: {}, request: { method: 'GET', query: {}, body: {} } };
  const serverQuery = { validateQuery: async () => {}, sanitizeQuery: async () => ({}) };
  const { filters } = await buildTenantScopedQuery(serverQuery, serverContext,
    { contentTypeUid: OBSERVATION_UID, allowedRoles: READ_ROLES, strapi: strapiInstance });
  const pending = [filters, { status: 'pending' }];
  const observations = strapiInstance.db.query(OBSERVATION_UID);

  const rows: any[] = await observations.findMany({
    where: { $and: pending },
    select: ['documentId', 'createdAt'],
    populate: { project: { select: ['documentId', 'key', 'name', 'archivedAt'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });

  // Rows come newest first, so both the groups and each group's latest ids keep that order.
  const groups = new Map<string, { project: any; count: number; latestAt: string; ids: string[] }>();
  for (const row of rows) {
    const project = row.project;
    if (!project?.documentId || isProjectArchived(project)) continue;
    let group = groups.get(project.documentId);
    if (!group) {
      group = { project, count: 0, latestAt: isoString(row.createdAt), ids: [] };
      groups.set(project.documentId, group);
    }
    group.count += 1;
    if (group.ids.length < SUMMARY_LATEST_PER_PROJECT) group.ids.push(row.documentId);
  }

  const latestIds = [...groups.values()].flatMap(group => group.ids);
  const details: any[] = latestIds.length
    ? await observations.findMany({
        where: { $and: [...pending, { documentId: { $in: latestIds } }] },
        select: SUMMARY_DETAIL_FIELDS,
      })
    : [];
  const detailById = new Map(details.map(row => [row.documentId, row]));

  // Built field by field: nothing outside the contract can leak from the stored rows.
  const projects = [...groups.values()].map(({ project, count, latestAt, ids }) => ({
    projectDocumentId: project.documentId,
    projectKey: project.key,
    projectName: project.name,
    pendingCount: count,
    latestAt,
    latest: ids.flatMap(id => {
      const row = detailById.get(id);
      return row ? [{
        documentId: row.documentId,
        reporterName: row.reporterName,
        result: OBSERVATION_RESULTS.includes(row.result) ? row.result : 'observation',
        category: row.category ?? null,
        excerpt: observationExcerpt(row.noteText),
        hasScreenshot: row.hasScreenshot === true,
        hasRecording: row.hasRecording === true,
        createdAt: isoString(row.createdAt),
      }] : [];
    }),
  }));

  return { totalPending: projects.reduce((total, project) => total + project.pendingCount, 0), projects };
}

export default factories.createCoreController(OBSERVATION_UID as any, () => ({
  async find(ctx) {
    return findScopedObservations(this, ctx);
  },

  async summary(ctx) {
    ctx.set('Cache-Control', 'no-store');
    ctx.body = { data: await buildObservationSummary(ctx) };
  },

  async findOne(ctx) {
    const documentId = documentIdParam(ctx);
    // Route policy already authorized the entity's tenant/project. Built explicitly (no relation
    // sanitizer) so resolvedBy is exposed with username only, never email.
    const entity = await strapi.documents(OBSERVATION_UID as any).findOne({
      documentId,
      populate: { resolvedBy: { fields: ['username'] } },
    });
    if (!entity) throw new errors.NotFoundError('Observation not found.');
    ctx.body = { data: entity, meta: {} };
  },

  async update(ctx) {
    const userId = ctx.state.user?.id;
    if (!userId) throw new errors.UnauthorizedError('Authentication is required.');
    const documentId = documentIdParam(ctx);
    const data = buildObservationUpdate(ctx.request.body?.data, userId);
    const updated = await strapi.documents(OBSERVATION_UID as any).update({
      documentId,
      data: data as any,
      fields: [...OBSERVATION_LIST_FIELDS, 'conclusion'],
      populate: { resolvedBy: { fields: ['username'] } },
    });
    if (!updated) throw new errors.NotFoundError('Observation not found.');
    ctx.body = { data: updated, meta: {} };
  },

  // Screenshot and recording are text columns of the row itself, so they go with it. Nothing else references it.
  async delete(ctx) {
    const documentId = documentIdParam(ctx);
    const existing = await strapi.documents(OBSERVATION_UID as any).findOne({ documentId, fields: ['documentId'] });
    if (!existing) throw new errors.NotFoundError('Observation not found.');
    await strapi.documents(OBSERVATION_UID as any).delete({ documentId });
    ctx.status = 204;
  },

  async submit(ctx) {
    const source = ctx.state.observationSource;
    if (!source) throw new errors.UnauthorizedError('Invalid ingest key.');
    const created = await strapi.service(OBSERVATION_UID as any).createFromWidget(source, ctx.request.body?.data);
    ctx.status = 201;
    ctx.body = { data: { documentId: created.documentId, createdAt: created.createdAt } };
  },

  async getSource(ctx) {
    const projectDocumentId = documentIdParam(ctx);
    const row = await strapi.documents(OBSERVATION_SOURCE_UID as any).findFirst({
      filters: { project: { documentId: { $eq: projectDocumentId } } },
      sort: ['createdAt:desc'],
    });
    ctx.set('Cache-Control', 'no-store');
    ctx.body = { data: sourceShape(row) };
  },

  // Only recordingEnabled and/or uatEnabled can change here (partial update); the key is never touched.
  // DECISION: if the project has no source yet it does NOT create one and answers 400, so the value
  // is never dropped silently.
  async updateSource(ctx) {
    const projectDocumentId = documentIdParam(ctx);
    const body = ctx.request?.body?.data;
    const input = body && typeof body === 'object' ? body : {};
    const { recordingEnabled, uatEnabled } = input;
    if (recordingEnabled === undefined && uatEnabled === undefined) throw new errors.ValidationError('Provide recordingEnabled or uatEnabled.');
    if (recordingEnabled !== undefined && typeof recordingEnabled !== 'boolean') throw new errors.ValidationError('recordingEnabled must be a boolean.');
    if (uatEnabled !== undefined && typeof uatEnabled !== 'boolean') throw new errors.ValidationError('uatEnabled must be a boolean.');
    const changes: Record<string, boolean> = {};
    if (recordingEnabled !== undefined) changes.recordingEnabled = recordingEnabled;
    if (uatEnabled !== undefined) changes.uatEnabled = uatEnabled;
    const sources = strapi.documents(OBSERVATION_SOURCE_UID as any);
    let row = await sources.findFirst({
      filters: { project: { documentId: { $eq: projectDocumentId } } },
      sort: ['createdAt:desc'],
    });
    if (!row) throw new errors.ValidationError('Generate the application key before changing its settings.');
    row = await sources.update({ documentId: row.documentId, data: changes as any });
    ctx.set('Cache-Control', 'no-store');
    ctx.body = { data: sourceShape(row) };
  },

  // Public (ingest-key policy already verified key + Origin): exposes only the recording and UAT flags.
  async widgetConfig(ctx) {
    const source = ctx.state.observationSource;
    if (!source) throw new errors.UnauthorizedError('Invalid ingest key.');
    ctx.set('Cache-Control', 'no-store');
    ctx.body = { data: { recordingEnabled: source.recordingEnabled === true, uatEnabled: source.uatEnabled === true } };
  },

  // Creates the key, or rotates it: the new row is created first, then older rows are removed,
  // so the previous key stops working. DECISION: rotation replaces the row (fresh createdAt).
  async rotateSource(ctx) {
    const projectDocumentId = documentIdParam(ctx);
    const project = await strapi.documents('api::project.project').findOne({
      documentId: projectDocumentId, populate: { organization: { fields: ['documentId'] } },
    });
    if (!project?.organization?.documentId) throw new errors.NotFoundError('Project not found.');
    const sources = strapi.documents(OBSERVATION_SOURCE_UID as any);
    const previous = await sources.findMany({ filters: { project: { documentId: { $eq: projectDocumentId } } } });
    const created = await sources.create({
      data: { ingestKey: generateIngestKey(), project: projectDocumentId, organization: project.organization.documentId } as any,
    });
    for (const row of previous) await sources.delete({ documentId: row.documentId });
    ctx.set('Cache-Control', 'no-store');
    ctx.body = { data: sourceShape(created) };
  },
}));
