import tenantAccess from '../../../policies/tenant-access';
import { saveExploration, withExploratoryRun } from '../../../utils/exploratory-notebook';
import { isDeepStrictEqual } from 'node:util';
import { ENGINEERING_ROLES, READ_ROLES } from '../../../utils/access';
import { buildTenantScopedQuery, findTenantScoped } from '../../../utils/tenant-scoped-find';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { assertTestRunNotLockedByPublicUat } from '../../../utils/public-uat-lock';
import { keepPresentKeys } from '../../../utils/partial-update';
import {
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

type TestRunPayload = {
  title?: string;
  description?: string | null;
  executionDate?: string | null;
  status?: 'draft' | 'in_progress' | 'completed' | 'cancelled' | 'final';
  testType?: 'functional' | 'regression' | 'smoke' | 'integration' | 'uat' | 'exploratory';
  priority?: 'critical' | 'high' | 'medium' | 'low';
  tester?: string | null;
  buildVersion?: string | null;
  environment?: 'test' | 'local' | 'production';
  browser?: 'chrome' | 'firefox' | 'edge' | 'safari' | null;
  deviceType?: 'desktop' | 'mobile' | 'tablet' | null;
  operatingSystem?: 'windows' | 'macos' | 'linux' | 'android' | 'ios' | null;
  browserVersion?: string | null;
  osVersion?: string | null;
  resolution?: string | null;
  identifiedRisks?: unknown;
  exitCriteria?: unknown;
  selectedModules?: unknown;
  selectedFunctionalities?: unknown;
  organization?: unknown;
  project?: unknown;
  sprint?: unknown;
};

function hasOwnProperty<T extends object>(value: T, key: keyof any) {
  return Object.prototype.hasOwnProperty.call(value, key);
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

async function resolveSprintDocumentId(
  rawSprint: unknown,
  projectDocumentId: string,
  fallbackDocumentId?: string | null,
) {
  const requestedDocumentId = extractRelationDocumentId(rawSprint);

  if (requestedDocumentId) {
    const sprintByDocumentId = await strapi.documents('api::sprint.sprint').findFirst({
      filters: {
        documentId: requestedDocumentId,
        project: { documentId: projectDocumentId },
      },
    });

    if (sprintByDocumentId?.documentId) {
      return sprintByDocumentId.documentId;
    }

    const sprintByName = await strapi.documents('api::sprint.sprint').findFirst({
      filters: {
        name: requestedDocumentId,
        project: { documentId: projectDocumentId },
      },
    });

    if (sprintByName?.documentId) {
      return sprintByName.documentId;
    }
  }

  return fallbackDocumentId ?? null;
}

function buildTestRunData(payload: TestRunPayload, sprintDocumentId?: string | null) {
  const data: Record<string, unknown> = {
    title: payload.title || '',
    description: payload.description || null,
    executionDate: payload.executionDate || null,
    status: payload.status || 'draft',
    testType: payload.testType || 'functional',
    priority: payload.priority || 'medium',
    tester: payload.tester || null,
    buildVersion: payload.buildVersion || null,
    environment: payload.environment || null,
    browser: payload.browser || null,
    deviceType: payload.deviceType || null,
    operatingSystem: payload.operatingSystem || null,
    browserVersion: payload.browserVersion || null,
    osVersion: payload.osVersion || null,
    resolution: payload.resolution || null,
    identifiedRisks: Array.isArray(payload.identifiedRisks) ? payload.identifiedRisks : [],
    exitCriteria: Array.isArray(payload.exitCriteria) ? payload.exitCriteria : [],
    selectedModules: Array.isArray(payload.selectedModules) ? payload.selectedModules : [],
    selectedFunctionalities: Array.isArray(payload.selectedFunctionalities)
      ? payload.selectedFunctionalities
      : [],
  };

  if (hasOwnProperty(payload, 'sprint')) {
    data.sprint = sprintDocumentId ?? null;
  }

  return data;
}

// PUT: only the keys present in the payload are saved.
export function buildTestRunUpdateData(payload: TestRunPayload, sprintDocumentId?: string | null) {
  return keepPresentKeys(buildTestRunData(payload, sprintDocumentId), payload);
}

const summaryFields = [
  'documentId',
  'createdAt',
  'title',
  'description',
  'executionDate',
  'status',
  'testType',
  'priority',
  'tester',
  'buildVersion',
  'environment',
  'identifiedRisks',
  'exitCriteria',
  'selectedModules',
  'selectedFunctionalities',
] as const;

const summaryPopulate = {
  project: {
    fields: ['key'],
  },
  sprint: {
    fields: ['name'],
  },
  publicUatSession: {
    fields: ['status', 'expiresAt', 'activatedAt', 'completedAt', 'revokedAt'],
  },
};

async function attachResultSummary(items: any[]) {
  if (!Array.isArray(items) || items.length === 0) {
    return items;
  }

  const runDocumentIds = items
    .map(item => String(item?.documentId || '').trim())
    .filter(Boolean);

  if (runDocumentIds.length === 0) {
    return items;
  }

  const results = (await strapi.documents('api::test-run-result.test-run-result').findMany({
    filters: {
      testRun: {
        documentId: {
          $in: runDocumentIds,
        },
      },
    },
    fields: ['result'],
    populate: {
      testRun: {
        fields: ['documentId'],
      },
    },
  })) as Array<{
    result?: string | null;
    testRun?: { documentId?: string | null };
  }>;

  const statsByRunId = results.reduce<
    Map<
      string,
      {
        totalResults: number;
        executedResults: number;
      }
    >
  >((acc, result) => {
    const runDocumentId = String(result.testRun?.documentId || '').trim();
    if (!runDocumentId) {
      return acc;
    }

    const current = acc.get(runDocumentId) || {
      totalResults: 0,
      executedResults: 0,
    };

    current.totalResults += 1;
    if ((result.result || 'not_executed') !== 'not_executed') {
      current.executedResults += 1;
    }

    acc.set(runDocumentId, current);
    return acc;
  }, new Map());

  return items.map(item => {
    const runDocumentId = String(item?.documentId || '').trim();
    const stats = statsByRunId.get(runDocumentId) || {
      totalResults: 0,
      executedResults: 0,
    };

    return {
      ...item,
      totalResults: stats.totalResults,
      executedResults: stats.executedResults,
    };
  });
}

async function resolveOrganizationDocumentId(userId: number, payload: TestRunPayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::test-run.test-run',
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

export default factories.createCoreController('api::test-run.test-run', () => ({
  exploration: saveExploration,
  async find(ctx) {
    return findTenantScoped(this, ctx, { contentTypeUid: 'api::test-run.test-run', allowedRoles: READ_ROLES });
  },

  async listSummary(ctx) {
    const scopedQuery = await buildTenantScopedQuery(this, ctx, {
      contentTypeUid: 'api::test-run.test-run', allowedRoles: READ_ROLES });
    const query = {
      ...scopedQuery,
      fields: summaryFields,
      populate: summaryPopulate,
    };

    const { results, pagination } = await strapi.service('api::test-run.test-run').find(query);
    const summarizedResults = await attachResultSummary(results as any[]);
    const sanitizedResults = await this.sanitizeOutput(summarizedResults, ctx);
    return this.transformResponse(sanitizedResults, { pagination });
  },

  async create(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as TestRunPayload;
    if (payload.testType === 'exploratory' && ['final', 'completed'].includes(payload.status)) {
      throw new errors.ForbiddenError('Complete the exploratory notebook before finalizing the run.');
    }
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Test run project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, payload);
    const sprintDocumentId = await resolveSprintDocumentId(payload.sprint, projectDocumentId);

    const created = await strapi.documents('api::test-run.test-run').create({
      data: {
        ...buildTestRunData(payload, sprintDocumentId),
        organization: organizationDocumentId,
        project: projectDocumentId,
      } as any,
      populate: {
        organization: true,
        project: true,
        sprint: true,
        results: true,
      },
    });

    ctx.body = { data: created };
  },

  async update(ctx) {

    await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },

      { contentTypeUid: 'api::test-run.test-run', allowedRoles: ENGINEERING_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Test run documentId is required.');
    }

    return withExploratoryRun(ctx, documentId, async existing => {
    const incoming = (ctx.request.body?.data || {}) as TestRunPayload;
    const effectiveTestType = incoming.testType ?? existing.testType;
    const effectiveStatus = incoming.status ?? existing.status;
    if (effectiveTestType === 'exploratory' && ['final', 'completed'].includes(effectiveStatus) &&
        (effectiveTestType !== existing.testType || effectiveStatus !== existing.status)) {
      throw new errors.ForbiddenError('Complete the exploratory notebook before finalizing the run.');
    }
    if (existing.exploratoryNotebook) {
      const changed = (key: string, previous: any) => hasOwnProperty(incoming, key) && !isDeepStrictEqual((incoming as any)[key], previous);
      if (changed('testType', existing.testType) ||
          (hasOwnProperty(incoming, 'project') && extractRelationDocumentId(incoming.project) !== existing.project?.documentId) ||
          changed('selectedFunctionalities', existing.selectedFunctionalities) || changed('selectedModules', existing.selectedModules) ||
          changed('status', existing.status)) {
        throw new errors.ForbiddenError('Exploratory notebook type, scope and completion are locked.');
      }
    }
    const payload = (existing.testType === 'exploratory' || existing.exploratoryNotebook ? { ...existing, ...incoming } : incoming) as TestRunPayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Test run project is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });
    await assertTestRunNotLockedByPublicUat(strapi, documentId, organizationDocumentId);
    const sprintDocumentId = await resolveSprintDocumentId(
      payload.sprint,
      projectDocumentId,
      existing.sprint?.documentId ?? null,
    );

    const updated = await strapi.documents('api::test-run.test-run').update({
      documentId,
      data: {
        ...buildTestRunUpdateData(payload, sprintDocumentId),
        organization: organizationDocumentId,
        project: projectDocumentId,
      } as any,
      populate: {
        organization: true,
        project: true,
        sprint: true,
        results: true,
      },
    });

    ctx.body = { data: updated };
    });
  },
}));
