import { factories } from '@strapi/strapi';
import tenantAccess from '../../../policies/tenant-access';
import { MANAGE_ROLES, MEETING_NOTE_CREATE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';
import { errors } from '@strapi/utils';
import { findTenantScoped } from '../../../utils/tenant-scoped-find';
import { keepPresentKeys } from '../../../utils/partial-update';
import {
  extractConnectedDocumentId as extractRelationDocumentId,
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

type MeetingNotePayload = {
  title?: string;
  date?: string;
  time?: string;
  participants?: string;
  notes?: string;
  aiSummary?: string | null;
  aiDecisions?: string | null;
  aiActions?: string | null;
  aiNextSteps?: string | null;
  organization?: unknown;
  project?: unknown;
};


function normalizeMeetingNoteData(payload: MeetingNotePayload) {
  return {
    title: payload.title || '',
    date: payload.date || '',
    time: payload.time || '',
    participants: payload.participants || '',
    notes: payload.notes || '',
    aiSummary: payload.aiSummary || null,
    aiDecisions: payload.aiDecisions || null,
    aiActions: payload.aiActions || null,
    aiNextSteps: payload.aiNextSteps || null,
  };
}

// PUT: only the keys present in the payload are saved.
export function buildMeetingNoteUpdateData(payload: MeetingNotePayload) {
  return keepPresentKeys(normalizeMeetingNoteData(payload), payload);
}

async function resolveOrganizationDocumentId(userId: number, payload: MeetingNotePayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::meeting-note.meeting-note',
    payload as Record<string, unknown>,
  );

  if (
    requestedOrganizationDocumentId &&
    !allowedOrganizationDocumentIds.includes(requestedOrganizationDocumentId)
  ) {
    throw new errors.ForbiddenError('Cross-organization access is not allowed.');
  }

  return requestedOrganizationDocumentId ?? allowedOrganizationDocumentIds[0];
}

export default factories.createCoreController('api::meeting-note.meeting-note', () => ({
  async find(ctx) {
    return findTenantScoped(this, ctx, { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: PROJECT_READ_ROLES });
  },

  async create(ctx) {
    await tenantAccess(ctx, { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: MEETING_NOTE_CREATE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as MeetingNotePayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Meeting note project is required.');
    }

    const requestedOrganizationDocumentId = await resolveOrganizationDocumentId(userId, payload);
    const project = await strapi.documents('api::project.project').findOne({
      documentId: projectDocumentId,
      populate: { organization: true },
    });

    if (!project?.organization?.documentId) {
      throw new errors.NotFoundError('Project not found.');
    }

    // La minuta es de la organización del proyecto: el cuerpo no puede fijar otra.
    if (payload.organization !== undefined && requestedOrganizationDocumentId !== project.organization.documentId) {
      throw new errors.ForbiddenError('The meeting note organization must match the project organization.');
    }

    const organizationDocumentId = project.organization.documentId;

    const created = await strapi.documents('api::meeting-note.meeting-note').create({
      data: {
        ...normalizeMeetingNoteData(payload),
        organization: organizationDocumentId,
        project: projectDocumentId,
      },
      populate: {
        organization: true,
        project: true,
      },
    });

    ctx.body = { data: created };
  },

  async update(ctx) {
    await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
      { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: MANAGE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Meeting note documentId is required.');
    }

    const existing = await strapi.documents('api::meeting-note.meeting-note').findOne({
      documentId,
      populate: {
        organization: true,
        project: true,
      },
    });

    if (!existing) {
      throw new errors.NotFoundError('Meeting note not found.');
    }

    const payload = (ctx.request.body?.data || {}) as MeetingNotePayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Meeting note project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });

    const updated = await strapi.documents('api::meeting-note.meeting-note').update({
      documentId,
      data: {
        ...buildMeetingNoteUpdateData(payload),
        organization: organizationDocumentId,
        project: projectDocumentId,
      },
      populate: {
        organization: true,
        project: true,
      },
    });

    ctx.body = { data: updated };
  },
}));
