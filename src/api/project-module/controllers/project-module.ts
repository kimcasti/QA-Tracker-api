import tenantAccess from '../../../policies/tenant-access';
import { MANAGE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { findTenantScoped } from '../../../utils/tenant-scoped-find';
import {
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

type ProjectModulePayload = {
  name?: string;
  description?: string | null;
  organization?: unknown;
  project?: unknown;
};

function normalizeProjectModuleData(payload: ProjectModulePayload): { name: string; description: string };
function normalizeProjectModuleData(payload: ProjectModulePayload, partial: true): Partial<Pick<ProjectModulePayload, 'name' | 'description'>>;
function normalizeProjectModuleData(payload: ProjectModulePayload, partial = false) {
  const data: Record<string, unknown> = {
    name: payload.name || '',
    description: partial && payload.description === null ? null : payload.description || '',
  };
  if (partial) {
    for (const key of Object.keys(data)) {
      if (!Object.prototype.hasOwnProperty.call(payload, key)) delete data[key];
    }
  }
  return data;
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

async function resolveOrganizationDocumentId(userId: number, payload: ProjectModulePayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::project-module.project-module',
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

export default factories.createCoreController('api::project-module.project-module', () => ({
  async find(ctx) {
    return findTenantScoped(this, ctx, { contentTypeUid: 'api::project-module.project-module', allowedRoles: PROJECT_READ_ROLES });
  },

  async create(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as ProjectModulePayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Project module project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, payload);

    const created = await strapi.documents('api::project-module.project-module').create({
      data: {
        ...normalizeProjectModuleData(payload),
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

      { contentTypeUid: 'api::project-module.project-module', allowedRoles: MANAGE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Project module documentId is required.');
    }

    const existing = await strapi.documents('api::project-module.project-module').findOne({
      documentId,
      populate: {
        organization: true,
        project: true,
      },
    });

    if (!existing) {
      throw new errors.NotFoundError('Project module not found.');
    }

    const payload = (ctx.request.body?.data || {}) as ProjectModulePayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Project module project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });

    const updated = await strapi.documents('api::project-module.project-module').update({
      documentId,
      data: {
        ...normalizeProjectModuleData(payload, true),
        ...(Object.prototype.hasOwnProperty.call(payload, 'organization') ? { organization: organizationDocumentId } : {}),
        ...(Object.prototype.hasOwnProperty.call(payload, 'project') ? { project: projectDocumentId } : {}),
      },
      populate: {
        organization: true,
        project: true,
      },
    });

    ctx.body = { data: updated };
  },
}));
