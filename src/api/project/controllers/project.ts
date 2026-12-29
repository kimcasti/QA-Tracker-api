import tenantAccess from '../../../policies/tenant-access';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { ACCESS_ERROR_CODES, createAccessError } from '../../../utils/access-errors';
import { COLLABORATOR_ROLES, PROJECT_READ_ROLES, PROJECT_WRITE_ROLES, WIREFRAME_CREATE_ROLES } from '../../../utils/access';
import { COMMERCIAL_KEYS } from '../../../utils/collaborator-redaction';
import { findTenantScoped } from '../../../utils/tenant-scoped-find';
import { keepPresentKeys } from '../../../utils/partial-update';
import { getEffectivePlan } from '../../../utils/subscription';
import {
  assertOrganizationFeatureAvailable,
  assertOrganizationLimitAvailable,
} from '../../../utils/plan-enforcement';
import { isApplicationType } from '../application-type';
import { normalizeProjectEnvironments } from '../project-environments';
import { normalizeDesignSystem } from '../../ai/services/wireframe-design-system';
import { deleteOrphanedAccounts } from '../../project-environment-account/cleanup';
import { resolveActorName } from '../../test-run-result/services/test-run-result';
import {
  createProjectHasRunningJobError,
  hasRunningAutomationJob,
  withOrganizationLock,
} from '../../../utils/project-archive';
import {
  getAllowedOrganizationDocumentIds,
  getUserMemberships,
  getUserProjectAccessScope,
} from '../../../utils/tenant';

const WIREFRAME_BRIEF_MAX_LENGTH = 30000;
const PROJECT_CONTEXT_KEYS = ['purpose', 'coreRequirements', 'businessRules', 'applicationType', 'designSystem'];

type ProjectPayload = {
  name?: string;
  key?: string;
  description?: string;
  version?: string;
  status?: 'active' | 'paused' | 'completed';
  icon?: string;
  logoDataUrl?: string | null;
  teamMembers?: unknown;
  purpose?: string;
  coreRequirements?: unknown;
  businessRules?: string;
  aiProjectInsights?: string | null;
  aiWireframeBrief?: string | null;
  aiProjectInsightsContextHash?: string | null;
  aiWireframeBriefContextHash?: string | null;
  applicationType?: string | null;
  designSystem?: unknown;
  serviceBillingPhases?: unknown;
  proposalType?: 'phases' | 'services' | 'mixed' | null;
  proposalSentAt?: string | null;
  projectStartAt?: string | null;
  applicationCreatedAt?: string | null;
  environments?: unknown;
  contractNumber?: string | null;
  proposalNumber?: string | null;
  currency?: string | null;
  paymentTermsDays?: number | null;
  proposalOwner?: string | null;
  organization?: string;
};

type ProjectControllerDependencies = {
  getUserMemberships: typeof getUserMemberships;
  getAllowedOrganizationDocumentIds: typeof getAllowedOrganizationDocumentIds;
  getUserProjectAccessScope: typeof getUserProjectAccessScope;
  assertOrganizationLimitAvailable: typeof assertOrganizationLimitAvailable;
  assertOrganizationFeatureAvailable: typeof assertOrganizationFeatureAvailable;
  getEffectivePlan: typeof getEffectivePlan;
  resolveActorName: typeof resolveActorName;
  projectWriteRoles: readonly string[];
};

type CreateProjectControllerInput = {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<ProjectControllerDependencies>;
};

function resolveDependencies(
  overrides?: Partial<ProjectControllerDependencies>,
): ProjectControllerDependencies {
  return {
    getUserMemberships,
    getAllowedOrganizationDocumentIds,
    getUserProjectAccessScope,
    assertOrganizationLimitAvailable,
    assertOrganizationFeatureAvailable,
    getEffectivePlan,
    resolveActorName,
    projectWriteRoles: PROJECT_WRITE_ROLES,
    ...overrides,
  };
}

function parseLogoDataUrl(value?: string | null) {
  const match = String(value || '').match(/^data:(.+?);base64,(.+)$/);

  if (!match) {
    return null;
  }

  try {
    return {
      mimeType: match[1],
      buffer: Buffer.from(match[2], 'base64'),
    };
  } catch {
    return null;
  }
}

function normalizeApplicationCreatedAt(value?: string | null) {
  const raw = typeof value === 'string' ? value.trim() : '';

  if (!raw) {
    return null;
  }

  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const parsed = match ? new Date(`${raw}T00:00:00.000Z`) : null;

  if (
    !match ||
    !parsed ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== raw
  ) {
    throw new errors.ValidationError('La fecha de creación de la aplicación no es válida.');
  }

  // Tolera zonas horarias por delante de UTC: el límite es hoy en UTC + 1 día.
  const maxAllowed = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  if (raw > maxAllowed) {
    throw new errors.ValidationError('La fecha de creación de la aplicación no puede ser futura.');
  }

  return raw;
}

function normalizeApplicationType(value: unknown) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (!isApplicationType(value)) {
    throw new errors.ValidationError('El tipo de aplicación no es válido.');
  }

  return value;
}

function normalizeEnvironments(value: unknown) {
  const result = normalizeProjectEnvironments(value);

  if ('message' in result) {
    throw new errors.ValidationError(result.message);
  }

  return result.value;
}

function normalizeContextHash(value: unknown, aiText: unknown) {
  if (!aiText || typeof value !== 'string' || !/^[a-f0-9]{8,64}$/.test(value)) {
    return '';
  }

  return value;
}

function normalizeProjectData(payload: ProjectPayload) {
  const normalizedServiceBillingPhases = Array.isArray(payload.serviceBillingPhases)
    ? JSON.stringify(payload.serviceBillingPhases)
    : payload.serviceBillingPhases == null
      ? null
      : String(payload.serviceBillingPhases || '').trim() || null;

  return {
    name: payload.name || '',
    key: payload.key || '',
    description: payload.description || '',
    version: payload.version || '',
    status: payload.status || 'active',
    icon: payload.icon || '',
    logoDataUrl: payload.logoDataUrl ?? null,
    teamMembers: Array.isArray(payload.teamMembers) ? payload.teamMembers : [],
    purpose: payload.purpose || '',
    coreRequirements: Array.isArray(payload.coreRequirements) ? payload.coreRequirements : [],
    businessRules: payload.businessRules || '',
    aiProjectInsights: payload.aiProjectInsights || '',
    aiWireframeBrief: payload.aiWireframeBrief || '',
    aiProjectInsightsContextHash: normalizeContextHash(
      payload.aiProjectInsightsContextHash,
      payload.aiProjectInsights,
    ),
    aiWireframeBriefContextHash: normalizeContextHash(
      payload.aiWireframeBriefContextHash,
      payload.aiWireframeBrief,
    ),
    applicationType: normalizeApplicationType(payload.applicationType),
    designSystem: normalizeDesignSystem(payload.designSystem) ?? null,
    serviceBillingPhases: normalizedServiceBillingPhases,
    proposalType: payload.proposalType || null,
    proposalSentAt: payload.proposalSentAt || null,
    projectStartAt: payload.projectStartAt || null,
    applicationCreatedAt: normalizeApplicationCreatedAt(payload.applicationCreatedAt),
    environments: normalizeEnvironments(payload.environments),
    contractNumber: payload.contractNumber || null,
    proposalNumber: payload.proposalNumber || null,
    currency: payload.currency || null,
    paymentTermsDays:
      typeof payload.paymentTermsDays === 'number' && Number.isFinite(payload.paymentTermsDays)
        ? payload.paymentTermsDays
        : null,
    proposalOwner: payload.proposalOwner || null,
  };
}

// PUT: only the keys present in the payload are saved. A context hash is only valid for the
// text it was computed from, so it is checked against the stored text when the payload sends
// the hash alone, and it is cleared when the payload changes the text without a new hash.
export function buildProjectUpdateData(
  payload: ProjectPayload,
  existing: Pick<ProjectPayload, 'aiProjectInsights' | 'aiWireframeBrief'> = {},
) {
  const own = (key: string) => Object.prototype.hasOwnProperty.call(payload, key);

  return keepPresentKeys(
    normalizeProjectData({
      ...payload,
      aiProjectInsights: own('aiProjectInsights') ? payload.aiProjectInsights : existing.aiProjectInsights,
      aiWireframeBrief: own('aiWireframeBrief') ? payload.aiWireframeBrief : existing.aiWireframeBrief,
    }),
    payload,
    {
      aliases: {
        aiProjectInsightsContextHash: ['aiProjectInsightsContextHash', 'aiProjectInsights'],
        aiWireframeBriefContextHash: ['aiWireframeBriefContextHash', 'aiWireframeBrief'],
      },
    },
  );
}

function hasAiProjectPayload(payload: ProjectPayload) {
  return Boolean(payload.aiProjectInsights?.trim() || payload.aiWireframeBrief?.trim());
}

export async function ensureProjectAccess(
  input: CreateProjectControllerInput,
  userId: number,
  projectDocumentId: string,
) {
  const dependencies = resolveDependencies(input.dependencies);
  const memberships = await dependencies.getUserMemberships(input.strapi, userId);
  const allowedOrganizationDocumentIds = dependencies.getAllowedOrganizationDocumentIds(memberships);
  const projectAccessScope = await dependencies.getUserProjectAccessScope(
    input.strapi,
    userId,
    memberships,
  );

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const project = await input.strapi.documents('api::project.project').findOne({
    documentId: projectDocumentId,
    populate: {
      organization: true,
    },
  });

  if (!project) {
    throw new errors.NotFoundError('Project not found.');
  }

  if (
    project.organization?.documentId &&
    !allowedOrganizationDocumentIds.includes(project.organization.documentId)
  ) {
    throw new errors.ForbiddenError('Cross-organization access is not allowed.');
  }

  if (
    projectAccessScope.restrictedOrganizationDocumentIds.includes(project.organization?.documentId) &&
    !projectAccessScope.unrestrictedOrganizationDocumentIds.includes(project.organization?.documentId) &&
    !projectAccessScope.allowedProjectDocumentIds.includes(project.documentId)
  ) {
    throw createAccessError(ACCESS_ERROR_CODES.PROJECT_NOT_ASSIGNED, 'Your role is not assigned to this project.');
  }

  return project;
}

async function resolveOrganizationDocumentId(
  input: CreateProjectControllerInput,
  userId: number,
  requestedOrganization?: string,
) {
  const dependencies = resolveDependencies(input.dependencies);
  const memberships = await dependencies.getUserMemberships(input.strapi, userId);
  const allowedOrganizationDocumentIds = memberships
    .map(membership => membership.organization?.documentId)
    .filter((value): value is string => Boolean(value));

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  if (requestedOrganization && allowedOrganizationDocumentIds.includes(requestedOrganization)) {
    return requestedOrganization;
  }

  return allowedOrganizationDocumentIds[0];
}

// Los colaboradores que escriben proyectos (designer) no pueden tocar los datos comerciales en la
// organización donde actúan como tales. Basta con que la clave venga, aunque sea null o vacía.
function assertCommercialDataWritable(
  memberships: Awaited<ReturnType<typeof getUserMemberships>>,
  organizationDocumentId: string,
  payload: ProjectPayload,
) {
  const isCollaborator = memberships.some(
    membership =>
      membership.organization?.documentId === organizationDocumentId &&
      COLLABORATOR_ROLES.includes((membership.organizationRole?.code || '') as any),
  );

  if (isCollaborator && Object.keys(payload).some(key => COMMERCIAL_KEYS.has(key))) {
    throw createAccessError(ACCESS_ERROR_CODES.ROLE_NOT_ALLOWED, 'Your organization role cannot edit commercial data.');
  }
}

async function ensureProjectCreationAllowed(
  input: CreateProjectControllerInput,
  userId: number,
  payload: ProjectPayload,
) {
  const requestedOrganization = payload.organization;
  const dependencies = resolveDependencies(input.dependencies);
  const memberships = await dependencies.getUserMemberships(input.strapi, userId);
  const targetMembership =
    (requestedOrganization
      ? memberships.find(
          membership => membership.organization?.documentId === requestedOrganization,
        )
      : null) || memberships[0];

  const organizationDocumentId = targetMembership?.organization?.documentId;
  const roleCode = targetMembership?.organizationRole?.code || '';

  if (!organizationDocumentId) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  if (!dependencies.projectWriteRoles.includes(roleCode as any)) {
    throw createAccessError(ACCESS_ERROR_CODES.ROLE_NOT_ALLOWED, 'Only Owner, QA Lead or Designer can create projects.');
  }

  assertCommercialDataWritable(memberships, organizationDocumentId, payload);

  const organization = await input.strapi.documents('api::organization.organization').findOne({
    documentId: organizationDocumentId,
  });

  if (!organization?.documentId) {
    throw new errors.NotFoundError('Organization not found.');
  }

  const plan = dependencies.getEffectivePlan(organization);
  await dependencies.assertOrganizationLimitAvailable({
    organizationDocumentId,
    limitKey: 'projects',
    resourceLabel: 'proyectos',
  });

  return {
    organizationDocumentId,
    plan,
  };
}

export function createProjectController(input: CreateProjectControllerInput) {
  const dependencies = resolveDependencies(input.dependencies);

  return {
    async find(this: any, ctx) {
      return findTenantScoped(this, ctx, { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_READ_ROLES, strapi: input.strapi });
    },

    async create(ctx) {
      const userId = ctx.state.user?.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      const payload = (ctx.request.body?.data || {}) as ProjectPayload;
      const { organizationDocumentId } = await ensureProjectCreationAllowed(
        input,
        userId,
        payload,
      );

      if (hasAiProjectPayload(payload)) {
        await dependencies.assertOrganizationFeatureAvailable({
          organizationDocumentId,
          feature: 'ai',
          featureLabel: 'funciones de IA para guardar insights o briefs generados',
        });
      }

      // El cupo se vuelve a comprobar con la organización bloqueada: así crear y recuperar un
      // proyecto archivado a la vez no pueden pasar los dos por el último cupo libre.
      const created = await withOrganizationLock(input.strapi, organizationDocumentId, async () => {
        await dependencies.assertOrganizationLimitAvailable({
          organizationDocumentId,
          limitKey: 'projects',
          resourceLabel: 'proyectos',
        });

        return input.strapi.documents('api::project.project').create({
          data: {
            ...normalizeProjectData(payload),
            organization: organizationDocumentId,
          },
          populate: {
            organization: true,
          },
        });
      });

      ctx.body = { data: created };
    },

    async update(ctx) {
      await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
        { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_WRITE_ROLES }, { strapi: input.strapi });
      const userId = ctx.state.user?.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      const documentId = ctx.params.documentId || ctx.params.id;
      if (!documentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const existing = await input.strapi.documents('api::project.project').findOne({
        documentId,
        populate: {
          organization: true,
        },
      });

      if (!existing) {
        throw new errors.NotFoundError('Project not found.');
      }

      const payload = (ctx.request.body?.data || {}) as ProjectPayload;
      const organizationDocumentId = await resolveOrganizationDocumentId(
        input,
        userId,
        existing.organization?.documentId || payload.organization,
      );
      assertCommercialDataWritable(
        await dependencies.getUserMemberships(input.strapi, userId),
        organizationDocumentId,
        payload,
      );
      const organization = await input.strapi.documents('api::organization.organization').findOne({
        documentId: organizationDocumentId,
      });

      if (!organization?.documentId) {
        throw new errors.NotFoundError('Organization not found.');
      }

      if (hasAiProjectPayload(payload)) {
        await dependencies.assertOrganizationFeatureAvailable({
          organizationDocumentId,
          feature: 'ai',
          featureLabel: 'funciones de IA para guardar insights o briefs generados',
        });
      }

      const updateData: Record<string, unknown> = {
        ...buildProjectUpdateData(payload, {
          aiProjectInsights: existing.aiProjectInsights,
          aiWireframeBrief: existing.aiWireframeBrief,
        }),
        organization: organizationDocumentId,
      };

      const updated = await input.strapi.documents('api::project.project').update({
        documentId,
        data: updateData,
        populate: {
          organization: true,
        },
      });

      // Las cuentas de prueba de un entorno eliminado no deben sobrevivir al entorno.
      if (Object.prototype.hasOwnProperty.call(payload, 'environments')) {
        const keptEnvironmentIds = (updateData.environments as Array<{ id: string }>).map(environment => environment.id);
        await deleteOrphanedAccounts(input.strapi, documentId, keptEnvironmentIds);
      }

      ctx.body = { data: updated };
    },

    // Guarda solo el brief de wireframes (y su hash), para quien genera wireframes (incluido el rol
    // Designer). Rechaza cualquier otra clave. La política ya descarta un proyecto archivado (PUT).
    async saveWireframeBrief(ctx) {
      await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
        { contentTypeUid: 'api::project.project', allowedRoles: WIREFRAME_CREATE_ROLES }, { strapi: input.strapi });
      const userId = ctx.state.user?.id;
      const documentId = ctx.params.documentId || ctx.params.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!documentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const data = ctx.request.body?.data;
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).some(key => !['aiWireframeBrief', 'aiWireframeBriefContextHash'].includes(key))) {
        throw new errors.ValidationError('Only aiWireframeBrief and aiWireframeBriefContextHash can be saved.');
      }

      const { aiWireframeBrief: brief, aiWireframeBriefContextHash: hash } = data as Record<string, unknown>;
      if (typeof brief !== 'string' || brief.length > WIREFRAME_BRIEF_MAX_LENGTH) {
        throw new errors.ValidationError(`The wireframe brief must be text of at most ${WIREFRAME_BRIEF_MAX_LENGTH} characters.`);
      }
      if (hash != null && (typeof hash !== 'string' || hash.length > 64)) {
        throw new errors.ValidationError('Invalid wireframe brief context hash.');
      }

      const existing = await input.strapi.documents('api::project.project').findOne({
        documentId,
        populate: { organization: true },
      });

      if (!existing) {
        throw new errors.NotFoundError('Project not found.');
      }

      // Guardar un brief no vacío es una función de IA del plan; quitarlo no lo exige.
      if (brief.trim() && existing.organization?.documentId) {
        await dependencies.assertOrganizationFeatureAvailable({
          organizationDocumentId: existing.organization.documentId,
          feature: 'ai',
          featureLabel: 'funciones de IA para guardar insights o briefs generados',
        });
      }

      const updated = await input.strapi.documents('api::project.project').update({
        documentId,
        data: {
          aiWireframeBrief: brief,
          aiWireframeBriefContextHash: normalizeContextHash(hash, brief),
        },
      });

      ctx.body = {
        data: {
          documentId: updated.documentId,
          aiWireframeBrief: updated.aiWireframeBrief,
          aiWireframeBriefContextHash: updated.aiWireframeBriefContextHash,
        },
      };
    },

    // Guarda solo el sistema de diseño del proyecto, para quien genera wireframes (incluido el rol
    // Designer). Usa la misma validación que la actualización del proyecto y rechaza cualquier otra
    // clave. La política ya descarta un proyecto archivado (PUT).
    async saveDesignSystem(ctx) {
      await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
        { contentTypeUid: 'api::project.project', allowedRoles: WIREFRAME_CREATE_ROLES }, { strapi: input.strapi });
      const userId = ctx.state.user?.id;
      const documentId = ctx.params.documentId || ctx.params.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!documentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const data = ctx.request.body?.data;
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).length !== 1 || !Object.prototype.hasOwnProperty.call(data, 'designSystem')) {
        throw new errors.ValidationError('Only designSystem can be saved.');
      }

      // `null` quita la librería; lo inválido lanza ValidationError.
      const designSystem = normalizeDesignSystem((data as Record<string, unknown>).designSystem) ?? null;

      const existing = await input.strapi.documents('api::project.project').findOne({ documentId });
      if (!existing) {
        throw new errors.NotFoundError('Project not found.');
      }

      const updated = await input.strapi.documents('api::project.project').update({
        documentId,
        data: { designSystem } as Record<string, unknown>,
      });

      ctx.body = { data: { documentId: updated.documentId, designSystem: (updated as Record<string, unknown>).designSystem ?? null } };
    },

    // Guarda solo el «Contexto del proyecto» (propósito, requisitos, reglas de negocio, tipo de
    // aplicación y sistema de diseño), para quien genera wireframes (incluido el rol Designer). Valida
    // con las mismas reglas que la actualización genérica, rechaza cualquier otra clave y no toca los
    // hashes de contexto de IA. La política ya descarta un proyecto archivado (PUT).
    async saveContext(ctx) {
      await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
        { contentTypeUid: 'api::project.project', allowedRoles: WIREFRAME_CREATE_ROLES }, { strapi: input.strapi });
      const userId = ctx.state.user?.id;
      const documentId = ctx.params.documentId || ctx.params.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!documentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const data = ctx.request.body?.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new errors.ValidationError('Project context data is required.');
      }

      const keys = Object.keys(data);
      if (keys.length === 0 || keys.some((key) => !PROJECT_CONTEXT_KEYS.includes(key))) {
        throw new errors.ValidationError(`Only ${PROJECT_CONTEXT_KEYS.join(', ')} can be saved.`);
      }

      const update = buildProjectUpdateData(data as ProjectPayload);

      const existing = await input.strapi.documents('api::project.project').findOne({ documentId });
      if (!existing) {
        throw new errors.NotFoundError('Project not found.');
      }

      const updated = (await input.strapi.documents('api::project.project').update({
        documentId,
        data: update as Record<string, unknown>,
      })) as Record<string, unknown>;

      ctx.body = {
        data: {
          documentId: updated.documentId,
          purpose: updated.purpose ?? null,
          coreRequirements: updated.coreRequirements ?? null,
          businessRules: updated.businessRules ?? null,
          applicationType: updated.applicationType ?? null,
          designSystem: updated.designSystem ?? null,
        },
      };
    },

    // Archivar es solo lectura reversible: no toca `status` ni borra nada. Es idempotente y el
    // archivado de un proyecto ya archivado conserva su fecha y su autor.
    async archive(ctx) {
      const userId = ctx.state.user?.id;
      const documentId = ctx.params.documentId || ctx.params.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!documentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const project = await ensureProjectAccess(input, userId, documentId);

      if (project.archivedAt) {
        ctx.body = { data: project };
        return;
      }

      if (await hasRunningAutomationJob(input.strapi, documentId)) {
        throw createProjectHasRunningJobError();
      }

      const archived = await input.strapi.documents('api::project.project').update({
        documentId,
        data: {
          archivedAt: new Date().toISOString(),
          archivedByName: (await dependencies.resolveActorName(userId)) || null,
        } as any,
        populate: {
          organization: true,
        },
      });

      ctx.body = { data: archived };
    },

    // Recuperar ocupa un cupo del plan, igual que crear: se comprueba con la organización bloqueada.
    async unarchive(ctx) {
      const userId = ctx.state.user?.id;
      const documentId = ctx.params.documentId || ctx.params.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!documentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const project = await ensureProjectAccess(input, userId, documentId);
      const organizationDocumentId = project.organization?.documentId;

      if (!project.archivedAt) {
        ctx.body = { data: project };
        return;
      }

      if (!organizationDocumentId) {
        throw new errors.ValidationError('Project organization is required.');
      }

      const restored = await withOrganizationLock(input.strapi, organizationDocumentId, async () => {
        const current = await input.strapi.documents('api::project.project').findOne({
          documentId,
          populate: { organization: true },
        });

        if (!current?.archivedAt) {
          return current;
        }

        await dependencies.assertOrganizationLimitAvailable({
          organizationDocumentId,
          limitKey: 'projects',
          resourceLabel: 'proyectos',
        });

        return input.strapi.documents('api::project.project').update({
          documentId,
          data: { archivedAt: null, archivedByName: null } as any,
          populate: {
            organization: true,
          },
        });
      });

      ctx.body = { data: restored };
    },

    async storyMap(ctx) {
      const userId = ctx.state.user?.id;
      const projectDocumentId = ctx.params.documentId || ctx.params.id;

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!projectDocumentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      await ensureProjectAccess(input, userId, projectDocumentId);

      const storyMap = await input.strapi
        .documents('api::project-story-map.project-story-map')
        .findFirst({
          filters: {
            project: {
              documentId: {
                $eq: projectDocumentId,
              },
            },
          },
          populate: {
            organization: true,
            project: true,
          },
        });

      ctx.body = { data: storyMap ?? null };
    },

    async upsertStoryMap(ctx) {
      const userId = ctx.state.user?.id;
      const projectDocumentId = ctx.params.documentId || ctx.params.id;
      const snapshot = String(ctx.request.body?.data?.snapshot || '').trim();

      if (!userId) {
        throw new errors.UnauthorizedError('Authentication is required.');
      }

      if (!projectDocumentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      if (!snapshot) {
        throw new errors.ValidationError('Story Map snapshot is required.');
      }

      const project = await ensureProjectAccess(input, userId, projectDocumentId);
      const organizationDocumentId = project.organization?.documentId;

      if (!organizationDocumentId) {
        throw new errors.ValidationError('Project organization is required.');
      }

      const existing = await input.strapi
        .documents('api::project-story-map.project-story-map')
        .findFirst({
          filters: {
            project: {
              documentId: {
                $eq: projectDocumentId,
              },
            },
          },
        });

      const data = {
        snapshot,
        project: projectDocumentId,
        organization: organizationDocumentId,
      };

      const saved = existing?.documentId
        ? await input.strapi.documents('api::project-story-map.project-story-map').update({
            documentId: existing.documentId,
            data,
            populate: {
              organization: true,
              project: true,
            },
          })
        : await input.strapi.documents('api::project-story-map.project-story-map').create({
            data,
            populate: {
              organization: true,
              project: true,
            },
          });

      ctx.body = { data: saved };
    },

    async publicLogo(ctx) {
      const projectDocumentId = ctx.params.documentId || ctx.params.id;

      if (!projectDocumentId) {
        throw new errors.ValidationError('Project documentId is required.');
      }

      const project = await input.strapi.documents('api::project.project').findOne({
        documentId: projectDocumentId,
      });

      if (!project?.logoDataUrl) {
        throw new errors.NotFoundError('Project logo not found.');
      }

      const parsedLogo = parseLogoDataUrl(project.logoDataUrl);

      if (!parsedLogo) {
        throw new errors.ValidationError('Project logo is not a valid image.');
      }

      ctx.set('Cache-Control', 'public, max-age=3600');
      ctx.type = parsedLogo.mimeType;
      ctx.body = parsedLogo.buffer;
    },
  };
}

export default factories.createCoreController('api::project.project', () =>
  createProjectController({ strapi }),
);
