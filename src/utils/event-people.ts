import { errors } from '@strapi/utils';
import { isValidTime, isValidTimeZone, timeToMinutes } from './event-time';

export const MAX_EVENT_ATTENDEES = 100;
export const UNKNOWN_PEOPLE_ERROR = 'Some selected people do not belong to this organization.';

const MEMBER_ID_PATTERN = /^[1-9]\d{0,14}$/;
const EXTERNAL_ID_PATTERN = /^external:[A-Za-z0-9_-]{1,64}$/;

const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const comparable = (value: unknown) => (value === null || value === undefined ? '' : String(value)).trim();

export function isDirectoryId(value: unknown): value is string {
  return typeof value === 'string' && (MEMBER_ID_PATTERN.test(value) || EXTERNAL_ID_PATTERN.test(value));
}

export type EventScheduleInput = {
  time?: unknown;
  endTime?: unknown;
  timezone?: unknown;
  owner?: unknown;
  attendees?: unknown;
  ownerId?: unknown;
  attendeeIds?: unknown;
};

export type StoredEventSchedule = {
  time?: unknown;
  endTime?: unknown;
  owner?: unknown;
  attendees?: unknown;
  ownerId?: unknown;
  attendeeIds?: unknown;
};

export type EventScheduleFields = {
  endTime?: string | null;
  timezone?: string | null;
  ownerId?: string | null;
  attendeeIds?: string[] | null;
};

function optionalString(value: unknown, label: string): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') throw new errors.ValidationError(`Invalid ${label}.`);
  return value.trim();
}

export function normalizeDirectoryIdList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new errors.ValidationError('Invalid attendeeIds.');
  // A hard cap on the raw list keeps a hostile payload from being deduplicated at length.
  if (value.length > MAX_EVENT_ATTENDEES * 10) {
    throw new errors.ValidationError(`An event cannot have more than ${MAX_EVENT_ATTENDEES} attendees.`);
  }
  const ids = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') throw new errors.ValidationError('Invalid attendeeIds.');
    const id = item.trim();
    if (!isDirectoryId(id)) throw new errors.ValidationError('Invalid attendeeIds.');
    ids.add(id);
  }
  if (ids.size > MAX_EVENT_ATTENDEES) {
    throw new errors.ValidationError(`An event cannot have more than ${MAX_EVENT_ATTENDEES} attendees.`);
  }
  return [...ids];
}

/**
 * Validates and normalises the schedule and people fields of a test plan payload. Pure: the
 * database check of the ids is done by the caller with `idsToVerify`. An absent key is not
 * returned (PUT semantics), except for the derived values that keep a client that ignores these
 * fields from leaving stale data behind. It never rejects a request for those derived values.
 */
export function planEventScheduleFields(
  payload: EventScheduleInput,
  existing: StoredEventSchedule | null,
): { fields: EventScheduleFields; idsToVerify: string[] } {
  const fields: EventScheduleFields = {};
  const idsToVerify: string[] = [];

  const timeProvided = hasOwn(payload, 'time');
  const effectiveTime = comparable(timeProvided ? payload.time : existing?.time);
  const storedTime = comparable(existing?.time);
  const storedEndTime = comparable(existing?.endTime);

  if (hasOwn(payload, 'endTime')) {
    const endTime = optionalString(payload.endTime, 'endTime');
    if (!endTime) {
      fields.endTime = null;
    } else {
      if (!isValidTime(endTime)) throw new errors.ValidationError('End time must use the HH:mm format.');
      if (!isValidTime(effectiveTime)) throw new errors.ValidationError('End time requires a valid start time.');
      if (timeToMinutes(endTime) <= timeToMinutes(effectiveTime)) {
        throw new errors.ValidationError('End time must be later than the start time.');
      }
      fields.endTime = endTime;
    }
  } else if (storedEndTime && (!effectiveTime || (timeProvided && effectiveTime !== storedTime))) {
    const stillLater = isValidTime(effectiveTime) && isValidTime(storedEndTime) &&
      timeToMinutes(storedEndTime) > timeToMinutes(effectiveTime);
    if (!stillLater) fields.endTime = null;
  }

  if (hasOwn(payload, 'timezone')) {
    const timezone = optionalString(payload.timezone, 'timezone');
    if (timezone && !isValidTimeZone(timezone)) throw new errors.ValidationError('Invalid timezone.');
    fields.timezone = timezone || null;
  }

  const storedAttendeeIds = new Set(
    Array.isArray(existing?.attendeeIds) ? (existing!.attendeeIds as unknown[]).map(String) : [],
  );

  if (hasOwn(payload, 'ownerId')) {
    const ownerId = optionalString(payload.ownerId, 'ownerId');
    if (ownerId && !isDirectoryId(ownerId)) throw new errors.ValidationError('Invalid ownerId.');
    fields.ownerId = ownerId || null;
    if (ownerId && ownerId !== comparable(existing?.ownerId)) idsToVerify.push(ownerId);
  } else if (existing && hasOwn(payload, 'owner') && comparable(payload.owner) !== comparable(existing.owner)) {
    fields.ownerId = null;
  }

  if (hasOwn(payload, 'attendeeIds')) {
    if (payload.attendeeIds === null || payload.attendeeIds === undefined) {
      fields.attendeeIds = null;
    } else {
      const attendeeIds = normalizeDirectoryIdList(payload.attendeeIds);
      fields.attendeeIds = attendeeIds;
      idsToVerify.push(...attendeeIds.filter(id => !storedAttendeeIds.has(id)));
    }
  } else if (existing && hasOwn(payload, 'attendees') &&
      comparable(payload.attendees) !== comparable(existing.attendees)) {
    fields.attendeeIds = null;
  }

  return { fields, idsToVerify: [...new Set(idsToVerify)] };
}

type PeopleStrapi = { documents: (uid: any) => { findMany: (params: any) => Promise<any[]> } };

/**
 * Returns the ids that are not an active member or an external contact of the organization.
 * Callers must not tell the client anything beyond "some ids are not valid".
 */
export async function findUnknownDirectoryIds(
  strapi: PeopleStrapi,
  organizationDocumentId: string,
  ids: string[],
): Promise<string[]> {
  const memberIds = ids.filter(id => MEMBER_ID_PATTERN.test(id));
  const externalDocumentIds = ids.filter(id => EXTERNAL_ID_PATTERN.test(id)).map(id => id.slice('external:'.length));
  const known = new Set<string>();

  if (memberIds.length) {
    const memberships = await strapi.documents('api::organization-membership.organization-membership').findMany({
      filters: {
        isActive: true,
        organization: { documentId: organizationDocumentId, status: 'active' },
        user: { id: { $in: memberIds.map(Number) } },
      },
      populate: { user: { fields: ['id'] } },
    });
    for (const membership of memberships) {
      if (membership?.user?.id !== undefined && membership.user.id !== null) known.add(String(membership.user.id));
    }
  }

  if (externalDocumentIds.length) {
    const participants = await strapi.documents('api::external-participant.external-participant').findMany({
      filters: {
        documentId: { $in: externalDocumentIds },
        organization: { documentId: organizationDocumentId },
      },
      fields: ['documentId'],
    });
    for (const participant of participants) {
      if (participant?.documentId) known.add(`external:${participant.documentId}`);
    }
  }

  return ids.filter(id => !known.has(id));
}
