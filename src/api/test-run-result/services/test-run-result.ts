import tenantAccess from '../../../policies/tenant-access';
import { ENGINEERING_ROLES } from '../../../utils/access';
import { keepPresentKeys } from '../../../utils/partial-update';
import { buildResultExecutionStamp } from '../../../utils/result-execution-stamp';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { assertTestRunNotLockedByPublicUat, PUBLIC_UAT_SESSION_RESPONSE_FIELDS } from '../../../utils/public-uat-lock';
import {
  extractConnectedDocumentId,
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
} from '../../../utils/tenant';

export type TestRunResultPayload = {
  orderIndex?: number | null;
  result?:
    | 'passed'
    | 'failed'
    | 'blocked'
    | 'not_executed'
    | 'in_progress'
    | 'skipped';
  notes?: string | null;
  evidenceImage?: string | null;
  bugTitle?: string | null;
  bugLink?: string | null;
  severity?: 'critical' | 'high' | 'medium' | 'low' | null;
  linkedBugId?: string | null;
  organization?: unknown;
  project?: unknown;
  testRun?: unknown;
  functionality?: unknown;
  testCase?: unknown;
  bug?: unknown;
};

export type BatchTestRunResultSyncItem = {
  documentId?: string | null;
  data?: TestRunResultPayload | null;
};

type NormalizedBatchTestRunResultSyncItem = {
  documentId?: string | null;
  resultPayload: TestRunResultPayload;
  functionalityDocumentId: string | null;
  testCaseDocumentId: string | null;
  bugDocumentId: string | null;
  resultIdentity: string;
};

export type BatchTestRunResultSyncPayload = {
  testRun?: unknown;
  project?: unknown;
  organization?: unknown;
  removeMissingResults?: boolean | null;
  items?: BatchTestRunResultSyncItem[] | null;
};

const testRunResultPopulate = {
  organization: true,
  project: true,
  testRun: true,
  functionality: true,
  testCase: true,
  bug: true,
};

const syncedTestRunPopulate = {
  project: true,
  sprint: true,
  publicUatSession: {
    fields: PUBLIC_UAT_SESSION_RESPONSE_FIELDS,
    populate: {
      externalParticipant: true,
    },
  },
  results: {
    sort: [{ orderIndex: 'asc' }, { createdAt: 'asc' }] as any,
    populate: {
      functionality: true,
      testCase: true,
      bug: true,
    },
  },
};

type ProjectCatalogRecord = {
  documentId?: string | null;
};

type FunctionalityCatalogRecord = ProjectCatalogRecord & {
  code?: string | null;
};

type TestCaseCatalogRecord = ProjectCatalogRecord & {
  title?: string | null;
};

type BugCatalogRecord = ProjectCatalogRecord & {
  internalBugId?: string | null;
  externalBugId?: string | null;
};

function hasOwnProperty<T extends object>(value: T, key: keyof any) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function extractRelationDocumentId(rawValue: unknown): string | null {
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

async function resolveOrganizationDocumentId(userId: number, payload: TestRunResultPayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::test-run-result.test-run-result',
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

export async function resolveFunctionalityDocumentId(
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

function normalizeCatalogKey(value?: string | null) {
  return String(value || '').trim();
}

function buildDocumentIdResolver<T extends ProjectCatalogRecord>(
  records: T[],
  keySelectors: Array<(record: T) => string | null | undefined>,
) {
  const recordsByDocumentId = new Map<string, string>();
  const recordsByAltKey = new Map<string, string>();

  records.forEach(record => {
    const documentId = normalizeCatalogKey(record.documentId);
    if (!documentId) {
      return;
    }

    recordsByDocumentId.set(documentId, documentId);

    keySelectors.forEach(selectKey => {
      const key = normalizeCatalogKey(selectKey(record));
      if (key) {
        recordsByAltKey.set(key, documentId);
      }
    });
  });

  return (rawValue: unknown, fallbackDocumentId?: string | null) => {
    const requestedDocumentId = normalizeCatalogKey(extractRelationDocumentId(rawValue));

    if (requestedDocumentId) {
      return (
        recordsByDocumentId.get(requestedDocumentId) ||
        recordsByAltKey.get(requestedDocumentId) ||
        fallbackDocumentId ||
        null
      );
    }

    return fallbackDocumentId ?? null;
  };
}

export async function resolveTestCaseDocumentId(
  rawTestCase: unknown,
  projectDocumentId: string,
  fallbackDocumentId?: string | null,
) {
  const requestedDocumentId = extractRelationDocumentId(rawTestCase);

  if (requestedDocumentId) {
    const testCaseByDocumentId = await strapi
      .documents('api::test-case.test-case')
      .findFirst({
        filters: {
          documentId: requestedDocumentId,
          project: { documentId: projectDocumentId },
        },
      });

    if (testCaseByDocumentId?.documentId) {
      return testCaseByDocumentId.documentId;
    }

    const testCaseByTitle = await strapi
      .documents('api::test-case.test-case')
      .findFirst({
        filters: {
          title: requestedDocumentId,
          project: { documentId: projectDocumentId },
        },
      });

    if (testCaseByTitle?.documentId) {
      return testCaseByTitle.documentId;
    }
  }

  return fallbackDocumentId ?? null;
}

export async function resolveBugDocumentId(
  rawBug: unknown,
  projectDocumentId: string,
  fallbackDocumentId?: string | null,
) {
  const requestedDocumentId = extractRelationDocumentId(rawBug);

  if (requestedDocumentId) {
    const bugByDocumentId = await strapi.documents('api::bug.bug').findFirst({
      filters: {
        documentId: requestedDocumentId,
        project: { documentId: projectDocumentId },
      },
    });

    if (bugByDocumentId?.documentId) {
      return bugByDocumentId.documentId;
    }

    const bugByInternalId = await strapi.documents('api::bug.bug').findFirst({
      filters: {
        internalBugId: requestedDocumentId,
        project: { documentId: projectDocumentId },
      },
    });

    if (bugByInternalId?.documentId) {
      return bugByInternalId.documentId;
    }

    const bugByExternalId = await strapi.documents('api::bug.bug').findFirst({
      filters: {
        externalBugId: requestedDocumentId,
        project: { documentId: projectDocumentId },
      },
    });

    if (bugByExternalId?.documentId) {
      return bugByExternalId.documentId;
    }
  }

  return fallbackDocumentId ?? null;
}

// Display name saved with each executed result: the username, never the email.
export async function resolveActorName(userId: number | string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const user = (await strapi.db
    .query('plugin::users-permissions.user')
    .findOne({ where: { id: userId }, select: ['username'] })) as { username?: string | null } | null;
  const name = String(user?.username || '').trim();
  return name || null;
}

export function buildTestRunResultData(
  payload: TestRunResultPayload,
  projectDocumentId: string,
  functionalityDocumentId?: string | null,
  testCaseDocumentId?: string | null,
  bugDocumentId?: string | null,
) {
  const data: Record<string, unknown> = {
    orderIndex:
      typeof payload.orderIndex === 'number' && Number.isFinite(payload.orderIndex)
        ? payload.orderIndex
        : null,
    result: payload.result || 'not_executed',
    notes: payload.notes || null,
    evidenceImage: payload.evidenceImage || null,
    bugTitle: payload.bugTitle || null,
    bugLink: payload.bugLink || null,
    severity: payload.severity || null,
    linkedBugId: payload.linkedBugId || null,
    project: projectDocumentId,
  };

  if (hasOwnProperty(payload, 'testRun')) {
    data.testRun = extractRelationDocumentId(payload.testRun);
  }

  if (hasOwnProperty(payload, 'functionality')) {
    data.functionality = functionalityDocumentId;
  }

  if (hasOwnProperty(payload, 'testCase')) {
    data.testCase = testCaseDocumentId ?? null;
  }

  if (hasOwnProperty(payload, 'bug')) {
    data.bug = bugDocumentId ?? null;
  }

  return data;
}

// PUT / batch update: only the keys present in the payload are saved (the project is always
// resolved), so a partial update no longer resets `result` to not_executed or empties notes.
export function buildTestRunResultUpdateData(
  payload: TestRunResultPayload,
  projectDocumentId: string,
  functionalityDocumentId?: string | null,
  testCaseDocumentId?: string | null,
  bugDocumentId?: string | null,
) {
  return keepPresentKeys(
    buildTestRunResultData(payload, projectDocumentId, functionalityDocumentId, testCaseDocumentId, bugDocumentId),
    payload,
    { always: ['project'] },
  );
}

function buildResultIdentity(source: {
  functionalityDocumentId?: string | null;
  functionalityCode?: string | null;
  testCaseDocumentId?: string | null;
}) {
  const functionalityKey =
    extractRelationDocumentId(source.functionalityDocumentId) ||
    extractRelationDocumentId(source.functionalityCode) ||
    '__functionality__';
  const testCaseKey = extractRelationDocumentId(source.testCaseDocumentId) || '__test_case__';

  return `${functionalityKey}::${testCaseKey}`;
}

async function getRunResults(testRunDocumentId: string) {
  return (await strapi.documents('api::test-run-result.test-run-result').findMany({
    filters: {
      testRun: { documentId: testRunDocumentId },
    },
    sort: [{ orderIndex: 'asc' }, { createdAt: 'asc' }] as any,
    populate: testRunResultPopulate,
  })) as any[];
}

export async function getSyncedTestRun(testRunDocumentId: string) {
  return strapi.documents('api::test-run.test-run').findOne({
    documentId: testRunDocumentId,
    populate: syncedTestRunPopulate as any,
  });
}

async function getProjectFunctionalityCatalog(projectDocumentId: string) {
  return (await strapi.documents('api::functionality.functionality').findMany({
    filters: {
      project: { documentId: projectDocumentId },
    },
    fields: ['documentId', 'code'],
  })) as FunctionalityCatalogRecord[];
}

async function getProjectTestCaseCatalog(projectDocumentId: string) {
  return (await strapi.documents('api::test-case.test-case').findMany({
    filters: {
      project: { documentId: projectDocumentId },
    },
    fields: ['documentId', 'title'],
  })) as TestCaseCatalogRecord[];
}

async function getProjectBugCatalog(projectDocumentId: string) {
  return (await strapi.documents('api::bug.bug').findMany({
    filters: {
      project: { documentId: projectDocumentId },
    },
    fields: ['documentId', 'internalBugId', 'externalBugId'],
  })) as BugCatalogRecord[];
}

export async function syncBatchTestRunResults(
  userId: number,
  payload: BatchTestRunResultSyncPayload,
  options: { actorName?: string | null } = {},
) {
  const testRunDocumentId = extractRelationDocumentId(payload.testRun);
  const requestedOrganizationDocumentId = extractRelationDocumentId(payload.organization);
  const shouldRemoveMissingResults = payload.removeMissingResults !== false;
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!testRunDocumentId) {
    throw new errors.ValidationError('Test run result testRun is required.');
  }

  const testRun = await strapi.documents('api::test-run.test-run').findOne({
    documentId: testRunDocumentId,
    populate: {
      organization: true,
      project: true,
    },
  });

  if (!testRun) {
    throw new errors.NotFoundError('Test run not found.');
  }

  await tenantAccess({ state: { user: { id: userId } }, params: { documentId: testRunDocumentId },
    request: { method: 'POST', body: { data: {} } } },
    { contentTypeUid: 'api::test-run.test-run', allowedRoles: ENGINEERING_ROLES }, { strapi });
  await assertTestRunNotLockedByPublicUat(strapi, testRunDocumentId, testRun.organization?.documentId);

  const projectDocumentId = testRun.project?.documentId ?? null;
  for (const [key, expected] of [['project', projectDocumentId], ['organization', testRun.organization?.documentId]] as const) {
    if (hasOwnProperty(payload, key) && (!extractConnectedDocumentId(payload[key]) || extractConnectedDocumentId(payload[key]) !== expected)) {
      throw new errors.ValidationError(`Invalid ${key}: must match the persisted test run.`);
    }
  }
  if (!projectDocumentId) {
    throw new errors.ValidationError('Test run result project is required.');
  }

  const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
    project: projectDocumentId,
    organization: requestedOrganizationDocumentId ?? testRun.organization?.documentId ?? null,
  });

  const [existingResults, projectFunctionalities, projectTestCases, projectBugs] =
    await Promise.all([
      getRunResults(testRunDocumentId),
      getProjectFunctionalityCatalog(projectDocumentId),
      getProjectTestCaseCatalog(projectDocumentId),
      getProjectBugCatalog(projectDocumentId),
    ]);

  const resolveFunctionalityFromCatalog = buildDocumentIdResolver(projectFunctionalities, [
    record => record.code,
  ]);
  const resolveTestCaseFromCatalog = buildDocumentIdResolver(projectTestCases, [
    record => record.title,
  ]);
  const resolveBugFromCatalog = buildDocumentIdResolver(projectBugs, [
    record => record.internalBugId,
    record => record.externalBugId,
  ]);

  const actorName = options.actorName ?? (await resolveActorName(userId));
  const existingResultsByDocumentId = new Map(existingResults.map(item => [item.documentId, item]));
  const existingResultsByIdentity = new Map(
    existingResults.map(item => [
      buildResultIdentity({
        functionalityDocumentId: item.functionality?.documentId,
        functionalityCode: item.functionality?.code,
        testCaseDocumentId: item.testCase?.documentId,
      }),
      item,
    ]),
  );

  const normalizedItemsByIdentity = new Map<string, NormalizedBatchTestRunResultSyncItem>();
  items.forEach(item => {
    const resultPayload = (item?.data || {}) as TestRunResultPayload;
    const functionalityDocumentId = resolveFunctionalityFromCatalog(resultPayload.functionality);
    const testCaseDocumentId = resolveTestCaseFromCatalog(resultPayload.testCase);
    const bugDocumentId = resolveBugFromCatalog(resultPayload.bug);
    const resultIdentity = buildResultIdentity({
      functionalityDocumentId,
      testCaseDocumentId,
    });

    normalizedItemsByIdentity.set(resultIdentity, {
      documentId: item?.documentId || null,
      resultPayload,
      functionalityDocumentId,
      testCaseDocumentId,
      bugDocumentId,
      resultIdentity,
    });
  });

  const savedResultIds = new Set<string>();

  for (const item of normalizedItemsByIdentity.values()) {
    const {
      documentId,
      resultPayload,
      functionalityDocumentId,
      testCaseDocumentId,
      bugDocumentId,
      resultIdentity,
    } = item;

    const existingResult =
      (documentId ? existingResultsByDocumentId.get(documentId) : undefined) ||
      existingResultsByIdentity.get(resultIdentity);

    if (existingResult) {
      const updated = await strapi.documents('api::test-run-result.test-run-result').update({
        documentId: existingResult.documentId,
        data: {
          ...buildTestRunResultUpdateData(
            resultPayload,
            projectDocumentId,
            functionalityDocumentId ?? existingResult.functionality?.documentId ?? null,
            testCaseDocumentId ?? existingResult.testCase?.documentId ?? null,
            bugDocumentId ?? existingResult.bug?.documentId ?? null,
          ),
          ...buildResultExecutionStamp({
            nextResult: resultPayload.result,
            currentResult: existingResult.result,
            isCreate: false,
            actorName,
          }),
          organization: organizationDocumentId,
          testRun: testRunDocumentId,
        } as any,
        populate: testRunResultPopulate,
      });

      savedResultIds.add(updated.documentId);
      existingResultsByDocumentId.set(updated.documentId, updated);
      existingResultsByIdentity.set(resultIdentity, updated);
      continue;
    }

    const created = await strapi.documents('api::test-run-result.test-run-result').create({
      data: {
        ...buildTestRunResultData(
          resultPayload,
          projectDocumentId,
          functionalityDocumentId,
          testCaseDocumentId,
          bugDocumentId,
        ),
        ...buildResultExecutionStamp({ nextResult: resultPayload.result, isCreate: true, actorName }),
        organization: organizationDocumentId,
        testRun: testRunDocumentId,
      } as any,
      populate: testRunResultPopulate,
    });

    savedResultIds.add(created.documentId);
    existingResultsByDocumentId.set(created.documentId, created);
    existingResultsByIdentity.set(resultIdentity, created);
  }

  if (shouldRemoveMissingResults) {
    await Promise.all(
      existingResults
        .filter(item => !savedResultIds.has(item.documentId))
        .map(item =>
          strapi.documents('api::test-run-result.test-run-result').delete({
            documentId: item.documentId,
          }),
        ),
    );
  }

  return getSyncedTestRun(testRunDocumentId);
}

export default factories.createCoreService('api::test-run-result.test-run-result');
