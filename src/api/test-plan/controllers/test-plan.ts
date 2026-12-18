import tenantAccess from '../../../policies/tenant-access';
import { EVENT_CREATE_ROLES, MANAGE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';
import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { findTenantScoped } from '../../../utils/tenant-scoped-find';
import { keepPresentKeys } from '../../../utils/partial-update';
import {
  AVAILABILITY_DATE_WINDOW_DAYS,
  computeAvailability,
  parseAvailabilityQuery,
  type AvailabilityEvent,
} from '../../../utils/event-availability';
import {
  UNKNOWN_PEOPLE_ERROR,
  findUnknownDirectoryIds,
  planEventScheduleFields,
} from '../../../utils/event-people';
import { addDaysToDate } from '../../../utils/event-time';
import {
  getAllowedOrganizationDocumentIds,
  getOrganizationDocumentIdFromPayload,
  getUserMemberships,
  getUserProjectAccessScope,
} from '../../../utils/tenant';

const AVAILABILITY_PAGE_SIZE = 500;
const AVAILABILITY_FORBIDDEN = 'You cannot check availability for this project.';

type TestPlanPayload = {
  eventType?:
    | 'test'
    | 'client_meeting'
    | 'demo'
    | 'onboarding'
    | 'follow_up'
    | 'reminder';
  title?: string;
  scope?: 'total' | 'partial';
  impactModules?: unknown;
  date?: string;
  testType?:
    | 'integration'
    | 'functional'
    | 'sanity'
    | 'regression'
    | 'smoke'
    | 'exploratory'
    | 'uat';
  priority?: 'critical' | 'high' | 'medium' | 'low';
  jiraId?: string | null;
  description?: string;
  time?: string | null;
  endTime?: string | null;
  timezone?: string | null;
  attendees?: string | null;
  owner?: string | null;
  attendeeIds?: string[] | null;
  ownerId?: string | null;
  organization?: unknown;
  project?: unknown;
  sprint?: unknown;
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

function normalizeTestPlanData(payload: TestPlanPayload) {
  const eventType = payload.eventType || 'test';
  const isTestEvent = eventType === 'test';

  return {
    eventType,
    title: payload.title || '',
    scope: isTestEvent ? payload.scope || 'total' : null,
    impactModules: isTestEvent && Array.isArray(payload.impactModules) ? payload.impactModules : [],
    date: payload.date || '',
    testType: isTestEvent ? payload.testType || 'regression' : null,
    priority: isTestEvent ? payload.priority || 'medium' : null,
    jiraId: isTestEvent ? payload.jiraId || null : null,
    description: payload.description || '',
    time: payload.time || null,
    endTime: payload.endTime || null,
    timezone: payload.timezone || null,
    attendees: payload.attendees || null,
    owner: payload.owner || null,
    attendeeIds: Array.isArray(payload.attendeeIds) ? payload.attendeeIds : null,
    ownerId: payload.ownerId || null,
  };
}

const TEST_ONLY_KEYS = ['scope', 'impactModules', 'testType', 'priority', 'jiraId'] as const;

// PUT: only the keys present in the payload are saved. The event type decides which fields
// apply, so it is resolved against the stored one (a partial PUT must not turn a meeting into
// a test); when the type changes, the type-dependent fields are recomputed as on create.
export function buildTestPlanUpdateData(payload: TestPlanPayload, existingEventType?: string | null) {
  const previousEventType = existingEventType || 'test';
  const nextEventType = (payload.eventType || previousEventType) as NonNullable<TestPlanPayload['eventType']>;
  const typeChanged = nextEventType !== previousEventType;

  return keepPresentKeys(normalizeTestPlanData({ ...payload, eventType: nextEventType }), payload, {
    always: typeChanged ? TEST_ONLY_KEYS : [],
  });
}

async function resolveOrganizationDocumentId(userId: number, payload: TestPlanPayload) {
  const memberships = await getUserMemberships(strapi, userId);
  const allowedOrganizationDocumentIds = getAllowedOrganizationDocumentIds(memberships);

  if (allowedOrganizationDocumentIds.length === 0) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  const requestedOrganizationDocumentId = await getOrganizationDocumentIdFromPayload(
    strapi,
    'api::test-plan.test-plan',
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

// Runs only after the caller is authorized. People that were already saved are not checked
// again, so deactivating someone later does not block editing the event.
async function planVerifiedSchedule(
  payload: TestPlanPayload,
  existing: Record<string, unknown> | null,
  organizationDocumentId: string,
) {
  const { fields, idsToVerify } = planEventScheduleFields(payload, existing);

  if (idsToVerify.length > 0) {
    const unknown = await findUnknownDirectoryIds(strapi as any, organizationDocumentId, idsToVerify);
    if (unknown.length > 0) throw new errors.ValidationError(UNKNOWN_PEOPLE_ERROR);
  }

  return fields;
}

async function findOrganizationEventsAround(organizationDocumentId: string, date: string) {
  const from = addDaysToDate(date, -AVAILABILITY_DATE_WINDOW_DAYS);
  const to = addDaysToDate(date, AVAILABILITY_DATE_WINDOW_DAYS);
  const events: AvailabilityEvent[] = [];

  // Batched on purpose: never rely on a default page size.
  for (let start = 0; ; start += AVAILABILITY_PAGE_SIZE) {
    const page = (await strapi.documents('api::test-plan.test-plan').findMany({
      filters: {
        organization: { documentId: organizationDocumentId },
        date: { $gte: from, $lte: to },
        time: { $notNull: true },
      },
      fields: ['documentId', 'title', 'eventType', 'date', 'time', 'endTime', 'timezone', 'ownerId', 'attendeeIds'],
      populate: { project: { fields: ['documentId', 'key', 'name', 'archivedAt'] } },
      sort: ['id:asc'],
      start,
      limit: AVAILABILITY_PAGE_SIZE,
    } as any)) as unknown as AvailabilityEvent[];
    events.push(...page);
    if (page.length < AVAILABILITY_PAGE_SIZE) break;
  }

  return events;
}

export default factories.createCoreController('api::test-plan.test-plan', () => ({
  async find(ctx) {
    return findTenantScoped(this, ctx, { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: PROJECT_READ_ROLES });
  },

  // Authorizes on its own: the route policy only checks for a membership, and Strapi hands
  // policies a copy of the context.
  async availability(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const query = parseAvailabilityQuery(ctx.query);
    const memberships = await getUserMemberships(strapi, userId);
    const project = await strapi.documents('api::project.project').findOne({
      documentId: query.project,
      populate: { organization: true },
    });
    const organizationDocumentId: string | undefined = project?.organization?.documentId;

    // A missing project, another organization's project and a role that cannot create events
    // all answer the same way.
    const roleCodes = memberships
      .filter(membership => membership.organization?.documentId === organizationDocumentId)
      .map(membership => membership.organizationRole?.code ?? '');
    const canCreate = Boolean(organizationDocumentId) && roleCodes.some(code => (EVENT_CREATE_ROLES as string[]).includes(code));
    if (!canCreate) throw new errors.ForbiddenError(AVAILABILITY_FORBIDDEN);
    // Developer and Designer only learn that someone is busy and when, never what the event is.
    const busyOnly = !roleCodes.some(code => (MANAGE_ROLES as string[]).includes(code));

    const scope = await getUserProjectAccessScope(strapi, userId, memberships);
    const isRestricted = scope.restrictedOrganizationDocumentIds.includes(organizationDocumentId!) &&
      !scope.unrestrictedOrganizationDocumentIds.includes(organizationDocumentId!);
    const allowedProjects = new Set(scope.allowedProjectDocumentIds);
    if (isRestricted && !allowedProjects.has(query.project)) {
      throw new errors.ForbiddenError(AVAILABILITY_FORBIDDEN);
    }

    const unknownPeople = await findUnknownDirectoryIds(strapi as any, organizationDocumentId!, query.people);
    const knownPeople = query.people.filter(id => !unknownPeople.includes(id));
    const events = knownPeople.length > 0
      ? await findOrganizationEventsAround(organizationDocumentId!, query.date)
      : [];

    ctx.body = {
      data: {
        people: computeAvailability({
          events,
          people: knownPeople,
          interval: query.interval,
          excludeEvent: query.excludeEvent,
          canSeeProject: projectDocumentId => !busyOnly && (!isRestricted || (!!projectDocumentId && allowedProjects.has(projectDocumentId))),
        }),
        unknownPeople,
      },
    };
  },

  async create(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const payload = (ctx.request.body?.data || {}) as TestPlanPayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);

    if (!projectDocumentId) {
      throw new errors.ValidationError('Test plan project is required.');
    }

    const sprintDocumentId = extractRelationDocumentId(payload.sprint);
    const isTestEvent = (payload.eventType || 'test') === 'test';
    const organizationDocumentId = await resolveOrganizationDocumentId(userId, payload);

    // Un sprint de otro proyecto no puede colgarse de este evento.
    if (isTestEvent && sprintDocumentId) {
      const sprint = await strapi.documents('api::sprint.sprint').findOne({
        documentId: sprintDocumentId,
        populate: { project: true },
      });
      if (!sprint || sprint.project?.documentId !== projectDocumentId) {
        throw new errors.ValidationError('Sprint must belong to the same project.');
      }
    }

    const schedule = await planVerifiedSchedule(payload, null, organizationDocumentId);

    const created = await strapi.documents('api::test-plan.test-plan').create({
      data: {
        ...normalizeTestPlanData({ ...payload, ...schedule }),
        organization: organizationDocumentId,
        project: projectDocumentId,
        sprint: isTestEvent ? sprintDocumentId : null,
      },
      populate: {
        organization: true,
        project: true,
        sprint: true,
      },
    });

    ctx.body = { data: created };
  },

  async update(ctx) {

    await tenantAccess({ ...ctx, params: { ...ctx.params, documentId: ctx.params.documentId || ctx.params.id } },

      { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: MANAGE_ROLES }, { strapi });
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const documentId = ctx.params.documentId || ctx.params.id;
    if (!documentId) {
      throw new errors.ValidationError('Test plan documentId is required.');
    }

    const existing = await strapi.documents('api::test-plan.test-plan').findOne({
      documentId,
      populate: {
        organization: true,
        project: true,
        sprint: true,
      },
    });

    if (!existing) {
      throw new errors.NotFoundError('Test plan not found.');
    }

    const payload = (ctx.request.body?.data || {}) as TestPlanPayload;
    const projectDocumentId =
      extractRelationDocumentId(payload.project) ?? existing.project?.documentId ?? null;

    if (!projectDocumentId) {
      throw new errors.ValidationError('Test plan project is required.');
    }

    const nextEventType = payload.eventType || (existing as any).eventType || 'test';
    const isTestEvent = nextEventType === 'test';
    const eventTypeChanged = nextEventType !== ((existing as any).eventType || 'test');
    const sprintDocumentId = isTestEvent
      ? extractRelationDocumentId(payload.sprint) ?? existing.sprint?.documentId ?? null
      : null;

    const organizationDocumentId = await resolveOrganizationDocumentId(userId, {
      ...payload,
      project: payload.project ?? existing.project?.documentId,
      organization: payload.organization ?? existing.organization?.documentId,
    });

    const schedule = await planVerifiedSchedule(payload, existing as any, organizationDocumentId);

    const updated = await strapi.documents('api::test-plan.test-plan').update({
      documentId,
      data: {
        ...buildTestPlanUpdateData({ ...payload, ...schedule }, (existing as any).eventType),
        organization: organizationDocumentId,
        project: projectDocumentId,
        ...(Object.prototype.hasOwnProperty.call(payload, 'sprint') || eventTypeChanged
          ? { sprint: sprintDocumentId }
          : {}),
      },
      populate: {
        organization: true,
        project: true,
        sprint: true,
      },
    });

    ctx.body = { data: updated };
  },
}));
