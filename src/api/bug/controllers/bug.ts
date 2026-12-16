import { factories } from '@strapi/strapi';
import tenantAccess from '../../../policies/tenant-access';
import { MANAGE_ROLES, READ_ROLES } from '../../../utils/access';
import { keepPresentKeys } from '../../../utils/partial-update';
import { errors } from '@strapi/utils';
import {
  extractConnectedDocumentId as extractRelationDocumentId,
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

type BugPayload = {
  internalBugId?: string;
  externalBugId?: string | null;
  title?: string;
  description?: string | null;
  severity?: 'critical' | 'high' | 'medium' | 'low' | null;
  bugLink?: string | null;
  evidenceImage?: string | null;
  origin?: 'general_execution' | 'regression_cycle' | 'smoke_cycle';
  functionalityName?: string | null;
  moduleName?: string | null;
  detectedAt?: string | null;
  reportedBy?: string | null;
  status?: 'pending' | 'in_progress' | 'qa' | 'resolved';
  testCaseTitle?: string | null;
  linkedSourceId?: string | null;
  organization?: unknown;
  project?: unknown;
  functionality?: unknown;
  sprint?: unknown;
  testCase?: unknown;
  testRun?: unknown;
  testCycle?: unknown;
};

function hasOwnProperty<T extends object>(value: T, key: keyof any) {
  return Object.prototype.hasOwnProperty.call(value, key);
}


async function resolveOrganizationDocumentId(userId: number, payload: BugPayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::bug.bug',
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

async function resolveFunctionalityDocumentId(
  rawFunctionality: unknown,
  projectDocumentId: string,
  fallbackDocumentId?: string | null,
) {
  const requestedDocumentId = extractRelationDocumentId(rawFunctionality);

  if (requestedDocumentId) {
    const functionalityByDocumentId = await strapi
      .documents('api::functionality.functionality')
      .findFirst({
        filters: {
          documentId: requestedDocumentId,
          project: { documentId: projectDocumentId },
        },
      });

    if (functionalityByDocumentId?.documentId) {
      return functionalityByDocumentId.documentId;
    }

    const functionalityByCode = await strapi
      .documents('api::functionality.functionality')
      .findFirst({
        filters: {
          code: requestedDocumentId,
          project: { documentId: projectDocumentId },
        },
      });

    if (functionalityByCode?.documentId) {
      return functionalityByCode.documentId;
    }
  }

  return fallbackDocumentId ?? null;
}

async function resolveScopedRelationDocumentId(
  uid: string,
  rawValue: unknown,
  projectDocumentId: string,
  alternateField: string,
  fallbackDocumentId?: string | null,
) {
  const requestedValue = extractRelationDocumentId(rawValue);

  if (requestedValue) {
    const byDocumentId = await strapi.documents(uid as any).findFirst({
      filters: {
        documentId: requestedValue,
        project: { documentId: projectDocumentId },
      } as any,
      fields: ['documentId'],
    });

    if (byDocumentId?.documentId) {
      return byDocumentId.documentId;
    }

    const byAlternateField = await strapi.documents(uid as any).findFirst({
      filters: {
        [alternateField]: requestedValue,
        project: { documentId: projectDocumentId },
      } as any,
      fields: ['documentId'],
    });

    if (byAlternateField?.documentId) {
      return byAlternateField.documentId;
    }
  }

  return fallbackDocumentId ?? null;
}

function buildBugData(
  payload: BugPayload,
  projectDocumentId: string,
  functionalityDocumentId?: string | null,
  sprintDocumentId?: string | null,
  testCaseDocumentId?: string | null,
  testRunDocumentId?: string | null,
  testCycleDocumentId?: string | null,
) {
  const data: Record<string, unknown> = {
    internalBugId: payload.internalBugId || '',
    externalBugId: payload.externalBugId || null,
    title: payload.title || '',
    description: payload.description || null,
    severity: payload.severity || null,
    bugLink: payload.bugLink || null,
    evidenceImage: payload.evidenceImage || null,
    origin: payload.origin || 'general_execution',
    functionalityName: payload.functionalityName || null,
    moduleName: payload.moduleName || null,
    detectedAt: payload.detectedAt || null,
    reportedBy: payload.reportedBy || null,
    status: payload.status || 'pending',
    testCaseTitle: payload.testCaseTitle || null,
    linkedSourceId: payload.linkedSourceId || null,
    project: projectDocumentId,
  };

  if (hasOwnProperty(payload, 'functionality')) {
    data.functionality = functionalityDocumentId;
  }

  if (hasOwnProperty(payload, 'sprint')) {
    data.sprint = sprintDocumentId ?? null;
  }

  if (hasOwnProperty(payload, 'testCase')) {
    data.testCase = testCaseDocumentId ?? null;
  }

  if (hasOwnProperty(payload, 'testRun')) {
    data.testRun = testRunDocumentId ?? null;
  }

  if (hasOwnProperty(payload, 'testCycle')) {
    data.testCycle = testCycleDocumentId ?? null;
  }

  return data;
}

// PUT: only the keys present in the payload are saved (the project is always resolved).
export function buildBugUpdateData(
  payload: BugPayload,
  projectDocumentId: string,
  functionalityDocumentId?: string | null,
  sprintDocumentId?: string | null,
  testCaseDocumentId?: string | null,
  testRunDocumentId?: string | null,
  testCycleDocumentId?: string | null,
) {
  return keepPresentKeys(
    buildBugData(
      payload,
      projectDocumentId,
      functionalityDocumentId,
      sprintDocumentId,
      testCaseDocumentId,
      testRunDocumentId,
      testCycleDocumentId,
    ),
    payload,
    { always: ['project'] },
  );
}

const summaryFields = [
  'documentId',
  'internalBugId',
  'externalBugId',
  'title',
  'description',
  'severity',
  'bugLink',
  'evidenceImage',
  'origin',
  'functionalityName',
  'moduleName',
  'detectedAt',
  'reportedBy',
  'status',
  'testCaseTitle',
  'linkedSourceId',
] as const;

const summaryPopulate = {
  project: {
    fields: ['key'],
  },
  functionality: {
    fields: ['code', 'name'],
  },
  sprint: {
    fields: ['name'],
  },
  testCase: {
    fields: ['title'],
  },
  testRun: {
    fields: ['documentId'],
  },
  testCycle: {
    fields: ['code'],
  },
};

async function findScopedBugs(controller: any, ctx: any, summary = false) {
  await controller.validateQuery(ctx);
  const sanitizedQuery = await controller.sanitizeQuery(ctx);
  // Client relation permissions must not reject or strip our mandatory tenant
  // scope. Validate client input first, then intersect the trusted scope last.
  const scopedContext = { ...ctx, query: sanitizedQuery };
  await tenantAccess(scopedContext, { contentTypeUid: 'api::bug.bug', allowedRoles: READ_ROLES }, { strapi });
  const query = {
    ...scopedContext.query,
    ...(summary ? { fields: summaryFields, populate: summaryPopulate } : {}),
  };
  const { results, pagination } = await strapi.service('api::bug.bug').find(query);
  const sanitizedResults = await controller.sanitizeOutput(results, ctx);
  return controller.transformResponse(sanitizedResults, { pagination });
}

export default factories.createCoreController('api::bug.bug', () => ({
  async find(ctx) {
    return findScopedBugs(this, ctx);
  },

  async listSummary(ctx) {
    return findScopedBugs(this, ctx, true);
  },

  async create(ctx) {
    await tenantAccess(ctx, { contentTypeUid: 'api::bug.bug', allowedRoles: MANAGE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as BugPayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Bug project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, payload);
    const functionalityDocumentId = await resolveFunctionalityDocumentId(
      payload.functionality,
      projectDocumentId,
    );
    const sprintDocumentId = await resolveScopedRelationDocumentId(
      'api::sprint.sprint',
      payload.sprint,
      projectDocumentId,
      'name',
    );
    const testCaseDocumentId = await resolveScopedRelationDocumentId(
      'api::test-case.test-case',
      payload.testCase,
      projectDocumentId,
      'title',
    );
    const testCycleDocumentId = await resolveScopedRelationDocumentId(
      'api::test-cycle.test-cycle',
      payload.testCycle,
      projectDocumentId,
      'code',
    );
    const testRunDocumentId = extractRelationDocumentId(payload.testRun);

    const created = await strapi.documents('api::bug.bug').create({
      data: {
        ...buildBugData(
          payload,
          projectDocumentId,
          functionalityDocumentId,
          sprintDocumentId,
          testCaseDocumentId,
          testRunDocumentId,
          testCycleDocumentId,
        ),
        organization: organizationDocumentId,
      } as any,
      populate: {
        organization: true,
        project: true,
        functionality: true,
        sprint: true,
        testCase: true,
        testRun: true,
        testCycle: true,
      },
    });

    ctx.body = { data: created };
  },

  async update(ctx) {
    await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
      { contentTypeUid: 'api::bug.bug', allowedRoles: MANAGE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Bug documentId is required.');
    }

    const existing = await strapi.documents('api::bug.bug').findOne({
      documentId,
      populate: {
        organization: true,
        project: true,
        functionality: true,
        sprint: true,
        testCase: true,
        testRun: true,
        testCycle: true,
      },
    });

    if (!existing) {
      throw new errors.NotFoundError('Bug not found.');
    }

    const payload = (ctx.request.body?.data || {}) as BugPayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Bug project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });

    const functionalityDocumentId = await resolveFunctionalityDocumentId(
      payload.functionality,
      projectDocumentId,
      existing.functionality?.documentId ?? null,
    );
    const sprintDocumentId = await resolveScopedRelationDocumentId(
      'api::sprint.sprint',
      payload.sprint,
      projectDocumentId,
      'name',
      existing.sprint?.documentId ?? null,
    );
    const testCaseDocumentId = await resolveScopedRelationDocumentId(
      'api::test-case.test-case',
      payload.testCase,
      projectDocumentId,
      'title',
      existing.testCase?.documentId ?? null,
    );
    const testCycleDocumentId = await resolveScopedRelationDocumentId(
      'api::test-cycle.test-cycle',
      payload.testCycle,
      projectDocumentId,
      'code',
      existing.testCycle?.documentId ?? null,
    );
    const testRunDocumentId =
      extractRelationDocumentId(payload.testRun) ?? existing.testRun?.documentId ?? null;

    const updated = await strapi.documents('api::bug.bug').update({
      documentId,
      data: {
        ...buildBugUpdateData(
          payload,
          projectDocumentId,
          functionalityDocumentId,
          sprintDocumentId,
          testCaseDocumentId,
          testRunDocumentId,
          testCycleDocumentId,
        ),
        organization: organizationDocumentId,
      } as any,
      populate: {
        organization: true,
        project: true,
        functionality: true,
        sprint: true,
        testCase: true,
        testRun: true,
        testCycle: true,
      },
    });

    ctx.body = { data: updated };
  },
}));
