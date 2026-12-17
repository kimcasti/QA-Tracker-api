import tenantAccess from '../../../policies/tenant-access';
import { MANAGE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { findTenantScoped } from '../../../utils/tenant-scoped-find';
import { assertSprintUnused } from '../../../utils/sprint-delete-guard';
import { keepPresentKeys } from '../../../utils/partial-update';
import {
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

type SprintPayload = {
  name?: string;
  startDate?: string;
  endDate?: string;
  status?: 'planned' | 'in_progress' | 'completed';
  objective?: string;
  organization?: unknown;
  project?: unknown;
};

function normalizeSprintData(payload: SprintPayload) {
  return {
    name: payload.name || '',
    ...(payload.startDate ? { startDate: payload.startDate } : {}),
    ...(payload.endDate ? { endDate: payload.endDate } : {}),
    status: payload.status || 'planned',
    objective: payload.objective || '',
  };
}

// PUT: only the keys present in the payload are saved.
export function buildSprintUpdateData(payload: SprintPayload) {
  return keepPresentKeys(normalizeSprintData(payload), payload);
}

function extractRelationDocumentId(rawValue: unknown): string | null {
  if (!rawValue) return null;
  if (typeof rawValue === 'string') return rawValue;

  if (typeof rawValue === 'object') {
    const value = rawValue as {
      documentId?: string;
      connect?: Array<{ documentId?: string }>;
    };

    if (value.documentId) return value.documentId;
    if (Array.isArray(value.connect) && value.connect[0]?.documentId) {
      return value.connect[0].documentId;
    }
  }

  return null;
}

async function resolveOrganizationDocumentId(userId: number, payload: SprintPayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::sprint.sprint',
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

export default factories.createCoreController('api::sprint.sprint', () => ({
  async find(ctx) {
    return findTenantScoped(this, ctx, { contentTypeUid: 'api::sprint.sprint', allowedRoles: PROJECT_READ_ROLES });
  },

  async create(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as SprintPayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Sprint project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, payload);

    const created = await strapi.documents('api::sprint.sprint').create({
      data: {
        ...normalizeSprintData(payload),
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

      { contentTypeUid: 'api::sprint.sprint', allowedRoles: MANAGE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Sprint documentId is required.');
    }

    const existing = await strapi.documents('api::sprint.sprint').findOne({
      documentId,
      populate: {
        organization: true,
        project: true,
      },
    });

    if (!existing) {
      throw new errors.NotFoundError('Sprint not found.');
    }

    const payload = (ctx.request.body?.data || {}) as SprintPayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Sprint project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });

    const updated = await strapi.documents('api::sprint.sprint').update({
      documentId,
      data: {
        ...buildSprintUpdateData(payload),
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

  async delete(ctx) {
    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) throw new errors.ValidationError('Sprint documentId is required.');
    await tenantAccess({ ...ctx, params: { documentId }, request: { ...ctx.request, body: { data: {} } } },
      { contentTypeUid: 'api::sprint.sprint', allowedRoles: MANAGE_ROLES }, { strapi });
    await this.validateQuery(ctx);
    const query = await this.sanitizeQuery(ctx);
    await assertSprintUnused(strapi, documentId);
    await strapi.service('api::sprint.sprint').delete(documentId, query);
    ctx.status = 204;
  },
}));
