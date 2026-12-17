import { MANAGE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';
import tenantAccess from '../../../policies/tenant-access';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { buildTenantScopedQuery } from '../../../utils/tenant-scoped-find';
import { keepPresentKeys } from '../../../utils/partial-update';
import { assertOrganizationLimitAvailable } from '../../../utils/plan-enforcement';
import {
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

type TestCasePayload = {
  title?: string;
  description?: string;
  preconditions?: string;
  testSteps?: string;
  expectedResult?: string;
  testType?:
    | 'integration'
    | 'functional'
    | 'sanity'
    | 'regression'
    | 'smoke'
    | 'exploratory'
    | 'uat';
  priority?: 'critical' | 'high' | 'medium' | 'low';
  isAutomated?: boolean;
  automationStatus?: 'not_automated' | 'candidate' | 'automated' | 'obsolete';
  automationType?: 'ui' | 'api' | 'integration' | 'performance';
  automationTool?: 'playwright' | 'cypress' | 'postman' | 'k6' | 'webdriverio' | 'other';
  automationReference?: string;
  automationOwner?: string;
  lastAutomationStatus?: 'passed' | 'failed' | 'skipped' | 'unknown';
  lastAutomationRunAt?: string | null;
  sortOrder?: number | null;
  organization?: unknown;
  project?: unknown;
  functionality?: unknown;
};

type TestCaseDocumentWithRelations = {
  documentId: string;
  sortOrder?: number | null;
  project?: {
    documentId?: string;
    key?: string;
  } | null;
  functionality?: {
    documentId?: string;
    code?: string;
  } | null;
  organization?: {
    documentId?: string;
  } | null;
};

type TestCaseControllerDependencies = {
  assertOrganizationLimitAvailable: typeof assertOrganizationLimitAvailable;
  getUserMemberships: typeof getUserMemberships;
  getAllowedOrganizationDocumentIds: typeof getAllowedOrganizationDocumentIds;
  getOrganizationDocumentIdFromPayload: typeof getOrganizationDocumentIdFromPayload;
};

type CreateTestCaseControllerInput = {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<TestCaseControllerDependencies>;
};

type ReorderRequestItem = {
  documentId?: string;
  sortOrder?: number | null;
};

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

function buildTestCaseData(
  payload: TestCasePayload,
  fallback?: {
    sortOrder?: number | null;
  },
) {
  const automationStatus =
    payload.automationStatus || (payload.isAutomated ? 'automated' : 'not_automated');
  const isAutomated = automationStatus === 'automated';
  const fallbackSortOrder =
    typeof fallback?.sortOrder === 'number' && Number.isFinite(fallback.sortOrder)
      ? fallback.sortOrder
      : 0;

  return {
    title: payload.title || '',
    description: payload.description || '',
    preconditions: payload.preconditions || '',
    testSteps: payload.testSteps || '',
    expectedResult: payload.expectedResult || '',
    testType: payload.testType || 'functional',
    priority: payload.priority || 'medium',
    isAutomated,
    automationStatus,
    automationType: payload.automationType || null,
    automationTool: payload.automationTool || null,
    automationReference: payload.automationReference?.trim() || null,
    automationOwner: payload.automationOwner?.trim() || null,
    lastAutomationStatus: payload.lastAutomationStatus || 'unknown',
    lastAutomationRunAt: payload.lastAutomationRunAt || null,
    sortOrder:
      typeof payload.sortOrder === 'number' && Number.isFinite(payload.sortOrder)
        ? payload.sortOrder
        : fallbackSortOrder,
  };
}

// PUT: only the keys present in the payload are saved. isAutomated and automationStatus are
// derived from each other, so either one in the payload refreshes both.
export function buildTestCaseUpdateData(payload: TestCasePayload, fallback?: { sortOrder?: number | null }) {
  const sources = ['automationStatus', 'isAutomated'];
  return keepPresentKeys(buildTestCaseData(payload, fallback), payload, {
    aliases: { isAutomated: sources, automationStatus: sources },
  });
}

const responsePopulate = {
  project: {
    fields: ['key'],
  },
  functionality: {
    fields: ['code'],
  },
};

async function resolveOrganizationDocumentId(
  input: CreateTestCaseControllerInput,
  userId: number,
  payload: TestCasePayload,
) {
  const dependencies = {
    getUserMemberships,
    getAllowedOrganizationDocumentIds,
    getOrganizationDocumentIdFromPayload,
    ...input.dependencies,
  };
  const memberships = await dependencies.getUserMemberships(input.strapi, userId);
  const allowedOrganizationDocumentIds = dependencies.getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await dependencies.getOrganizationDocumentIdFromPayload(
    input.strapi,
    'api::test-case.test-case',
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
  strapiRef: typeof globalThis.strapi,
  rawFunctionality: unknown,
  projectDocumentId: string,
  fallbackDocumentId?: string | null,
) {
  const requestedDocumentId = extractRelationDocumentId(rawFunctionality);

  if (requestedDocumentId) {
    const functionalityByDocumentId = await strapiRef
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

    const functionalityByCode = await strapiRef.documents('api::functionality.functionality').findFirst({
      filters: {
        code: requestedDocumentId,
        project: { documentId: projectDocumentId },
      },
    });

    if (functionalityByCode?.documentId) {
      return functionalityByCode.documentId;
    }
  }

  if (fallbackDocumentId) {
    return fallbackDocumentId;
  }

  return null;
}

export function createTestCaseController(input: CreateTestCaseControllerInput) {
  const dependencies = {
    assertOrganizationLimitAvailable,
    ...input.dependencies,
  };

  return {
  async reorder(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const rawItems = ctx.request.body?.data?.items;
    const items = Array.isArray(rawItems) ? (rawItems as ReorderRequestItem[]) : [];

    if (items.length === 0) {
      throw new errors.ValidationError('At least one test case reorder item is required.');
    }

    const normalizedItems = items
      .map(item => ({
        documentId: typeof item?.documentId === 'string' ? item.documentId : '',
        sortOrder:
          typeof item?.sortOrder === 'number' && Number.isFinite(item.sortOrder)
            ? item.sortOrder
            : null,
      }))
      .filter(
        (item): item is { documentId: string; sortOrder: number } =>
          Boolean(item.documentId) && item.sortOrder !== null,
      );

    if (normalizedItems.length !== items.length) {
      throw new errors.ValidationError('Each reorder item must include documentId and sortOrder.');
    }

    const existingRecords = (await Promise.all(
      normalizedItems.map(item =>
        input.strapi.documents('api::test-case.test-case').findOne({
          documentId: item.documentId,
          populate: {
            organization: true,
            project: true,
            functionality: true,
          },
        }),
      ),
    )) as Array<TestCaseDocumentWithRelations | null>;

    if (existingRecords.some(item => !item)) {
      throw new errors.NotFoundError('One or more test cases were not found.');
    }

    const firstRecord = existingRecords[0];
    const sharedProjectDocumentId = firstRecord?.project?.documentId ?? null;
    const sharedOrganizationDocumentId = firstRecord?.organization?.documentId ?? null;
    const sharedFunctionalityDocumentId = firstRecord?.functionality?.documentId ?? null;

    if (!sharedProjectDocumentId || !sharedOrganizationDocumentId || !sharedFunctionalityDocumentId) {
      throw new errors.ValidationError('Test case project, organization and functionality are required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(input, userId, {
      project: sharedProjectDocumentId,
      organization: sharedOrganizationDocumentId,
    });

    if (organizationDocumentId !== sharedOrganizationDocumentId) {
      throw new errors.ForbiddenError('Cross-organization access is not allowed.');
    }

    const mismatchedRecord = existingRecords.find(
      item =>
        item?.project?.documentId !== sharedProjectDocumentId ||
        item?.organization?.documentId !== sharedOrganizationDocumentId ||
        item?.functionality?.documentId !== sharedFunctionalityDocumentId,
    );

    if (mismatchedRecord) {
      throw new errors.ValidationError(
        'All reordered test cases must belong to the same project, organization and functionality.',
      );
    }

    // Validate all source permissions before starting this batch's writes.
    for (const item of normalizedItems) {
      await tenantAccess({ ...ctx, params: { documentId: item.documentId },
        request: { ...ctx.request, body: { data: {} } } },
        { contentTypeUid: 'api::test-case.test-case', allowedRoles: MANAGE_ROLES },
        { strapi: input.strapi });
    }

    const updatedRecords = await Promise.all(
      normalizedItems.map(item =>
        input.strapi.documents('api::test-case.test-case').update({
          documentId: item.documentId,
          data: {
            sortOrder: item.sortOrder,
            organization: sharedOrganizationDocumentId,
            project: sharedProjectDocumentId,
            functionality: sharedFunctionalityDocumentId,
          } as any,
          populate: responsePopulate as any,
        }),
      ),
    );

    ctx.body = { data: updatedRecords };
  },

  async find(this: any, ctx) {
    const scopedQuery = await buildTenantScopedQuery(this, ctx, {
      contentTypeUid: 'api::test-case.test-case', allowedRoles: PROJECT_READ_ROLES, strapi: input.strapi });
    const query = {
      ...scopedQuery,
      // Avoid populating full project records here because large text/blob-like
      // project fields cause MySQL temp tables to overflow in production.
      populate: responsePopulate,
    };

    const { results, pagination } = await input.strapi.service('api::test-case.test-case').find(query);
    const sanitizedResults = await this.sanitizeOutput(results, ctx);
    return this.transformResponse(sanitizedResults, { pagination });
  },

  async findOne(this: any, ctx) {
    const documentId = ctx.params.documentId || ctx.params.id;

    if (!documentId) {
      throw new errors.ValidationError('Test case documentId is required.');
    }

    await this.validateQuery(ctx);
    const sanitizedQuery = await this.sanitizeQuery(ctx);
    const entity = await input.strapi.service('api::test-case.test-case').findOne(documentId, {
      ...sanitizedQuery,
      populate: responsePopulate,
    });
    const sanitizedEntity = await this.sanitizeOutput(entity, ctx);
    return this.transformResponse(sanitizedEntity);
  },

  async create(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as TestCasePayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Test case project is required.');
    }

    const functionalityDocumentId = await resolveFunctionalityDocumentId(
      input.strapi,
      payload.functionality,
      projectDocumentId,
    );

    if (!functionalityDocumentId) {
      throw new errors.ValidationError('Test case functionality is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(input, userId, payload);
    await dependencies.assertOrganizationLimitAvailable({
      organizationDocumentId,
      limitKey: 'testCases',
      resourceLabel: 'casos de prueba',
    });

    const created = await input.strapi.documents('api::test-case.test-case').create({
      data: {
        ...buildTestCaseData(payload),
        organization: organizationDocumentId,
        project: projectDocumentId,
        functionality: functionalityDocumentId,
      } as any,
      populate: responsePopulate as any,
    });

    ctx.body = { data: created };
  },

  async update(ctx) {
    await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },
      { contentTypeUid: 'api::test-case.test-case', allowedRoles: MANAGE_ROLES }, { strapi: input.strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Test case documentId is required.');
    }

    const existing = (await input.strapi.documents('api::test-case.test-case').findOne({
      documentId,
      populate: {
        organization: {
          fields: ['documentId'],
        },
        project: {
          fields: ['key'],
        },
        functionality: {
          fields: ['code'],
        },
      } as any,
    })) as TestCaseDocumentWithRelations | null;

    if (!existing) {
      throw new errors.NotFoundError('Test case not found.');
    }

    const payload = (ctx.request.body?.data || {}) as TestCasePayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Test case project is required.');
    }

    const functionalityDocumentId = await resolveFunctionalityDocumentId(
      input.strapi,
      payload.functionality,
      projectDocumentId,
      existing.functionality?.documentId ?? null,
    );

    if (!functionalityDocumentId) {
      throw new errors.ValidationError('Test case functionality is required.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(input, userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });

    const updated = await input.strapi.documents('api::test-case.test-case').update({
      documentId,
      data: {
        ...buildTestCaseUpdateData(payload, {
          sortOrder: existing.sortOrder,
        }),
        organization: organizationDocumentId,
        project: projectDocumentId,
        functionality: functionalityDocumentId,
      } as any,
      populate: responsePopulate as any,
    });

    ctx.body = { data: updated };
  },

  async delete(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Test case documentId is required.');
    }

    const existing = (await input.strapi.documents('api::test-case.test-case').findOne({
      documentId,
      populate: {
        organization: true,
        project: true,
        functionality: true,
      } as any,
    })) as TestCaseDocumentWithRelations | null;

    if (!existing) {
      throw new errors.NotFoundError('Test case not found.');
    }

    const organizationDocumentId = await resolveOrganizationDocumentId(input, userId, {
      project: existing.project?.documentId,
      organization: existing.organization?.documentId,
    });

    if (organizationDocumentId !== existing.organization?.documentId) {
      throw new errors.ForbiddenError('Cross-organization access is not allowed.');
    }

    const deleted = await input.strapi.documents('api::test-case.test-case').delete({
      documentId,
    });

    ctx.body = { data: deleted };
  },
  };
}

export default factories.createCoreController('api::test-case.test-case', () =>
  createTestCaseController({ strapi }),
);
