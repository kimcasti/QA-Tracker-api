import { errors } from '@strapi/utils';
import { isDirectoryId } from './event-people';
import {
  getEventInterval,
  intervalsOverlap,
  isValidDate,
  isValidTime,
  isValidTimeZone,
  timeToMinutes,
  zonedWallTimeToUtc,
  ASSUMED_EVENT_MINUTES,
  type EventInterval,
} from './event-time';

export const MAX_AVAILABILITY_PEOPLE = 50;
export const AVAILABILITY_DATE_WINDOW_DAYS = 2;

const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ALLOWED_KEYS = new Set(['project', 'date', 'time', 'endTime', 'timezone', 'people', 'excludeEvent']);

export type AvailabilityQuery = {
  project: string;
  date: string;
  time: string;
  endTime: string | null;
  timezone: string;
  people: string[];
  excludeEvent: string | null;
  interval: EventInterval;
};

function queryString(query: Record<string, unknown>, key: string, required: boolean): string | null {
  const value = query[key];
  if (value === undefined || value === null || value === '') {
    if (required) throw new errors.ValidationError(`Query parameter "${key}" is required.`);
    return null;
  }
  if (typeof value !== 'string') throw new errors.ValidationError(`Query parameter "${key}" is invalid.`);
  return value.trim();
}

export function parseAvailabilityQuery(rawQuery: unknown): AvailabilityQuery {
  const query = (rawQuery && typeof rawQuery === 'object' ? rawQuery : {}) as Record<string, unknown>;
  for (const key of Object.keys(query)) {
    if (!ALLOWED_KEYS.has(key)) throw new errors.ValidationError(`Query parameter "${key}" is not supported.`);
  }

  const project = queryString(query, 'project', true)!;
  if (!DOCUMENT_ID_PATTERN.test(project)) throw new errors.ValidationError('Query parameter "project" is invalid.');

  const date = queryString(query, 'date', true)!;
  if (!isValidDate(date)) throw new errors.ValidationError('Query parameter "date" must be a YYYY-MM-DD date.');

  const time = queryString(query, 'time', true)!;
  if (!isValidTime(time)) throw new errors.ValidationError('Query parameter "time" must use the HH:mm format.');

  const endTime = queryString(query, 'endTime', false);
  if (endTime !== null) {
    if (!isValidTime(endTime)) throw new errors.ValidationError('Query parameter "endTime" must use the HH:mm format.');
    if (timeToMinutes(endTime) <= timeToMinutes(time)) {
      throw new errors.ValidationError('Query parameter "endTime" must be later than "time".');
    }
  }

  const timezone = queryString(query, 'timezone', true)!;
  if (!isValidTimeZone(timezone)) throw new errors.ValidationError('Query parameter "timezone" is invalid.');

  const rawPeople = queryString(query, 'people', true)!;
  const rawIds = rawPeople.split(',').map(item => item.trim());
  if (rawIds.length > MAX_AVAILABILITY_PEOPLE || rawIds.some(id => !isDirectoryId(id))) {
    throw new errors.ValidationError(`Query parameter "people" must list between 1 and ${MAX_AVAILABILITY_PEOPLE} valid ids.`);
  }
  const people = [...new Set(rawIds)];

  const excludeEvent = queryString(query, 'excludeEvent', false);
  if (excludeEvent !== null && !DOCUMENT_ID_PATTERN.test(excludeEvent)) {
    throw new errors.ValidationError('Query parameter "excludeEvent" is invalid.');
  }

  const start = zonedWallTimeToUtc(date, time, timezone);
  const end = endTime ? zonedWallTimeToUtc(date, endTime, timezone) : null;
  if (!start || (endTime && !end)) throw new errors.ValidationError('The requested time is invalid.');

  return {
    project, date, time, endTime, timezone, people, excludeEvent,
    interval: end
      ? { start, end, assumedEnd: false }
      : { start, end: new Date(start.getTime() + ASSUMED_EVENT_MINUTES * 60_000), assumedEnd: true },
  };
}

export type AvailabilityEvent = {
  documentId?: string;
  title?: string;
  eventType?: string;
  date?: string;
  time?: string | null;
  endTime?: string | null;
  timezone?: string | null;
  ownerId?: string | null;
  attendeeIds?: unknown;
  project?: { documentId?: string; key?: string; name?: string; archivedAt?: string | null } | null;
};

export type AvailabilityConflict = {
  start: string;
  end: string;
  assumedEnd: boolean;
  restricted: boolean;
  event: null | {
    documentId: string;
    title: string;
    eventType: string;
    project: { documentId: string; key: string; name: string } | null;
  };
};

/**
 * Crosses the organization's events with the requested people. An event is one conflict per
 * person even if that person is both owner and attendee. Events of projects the caller cannot see
 * are reported as busy time only: no title, type, project or id.
 */
export function computeAvailability(options: {
  events: AvailabilityEvent[];
  people: string[];
  interval: { start: Date; end: Date };
  excludeEvent: string | null;
  canSeeProject: (projectDocumentId: string | null) => boolean;
}) {
  const wanted = new Set(options.people);
  const found = new Map<string, Array<{ start: Date; end: Date; conflict: AvailabilityConflict }>>(
    options.people.map(id => [id, []]),
  );

  for (const event of options.events) {
    if (options.excludeEvent && event.documentId === options.excludeEvent) continue;
    // Archived projects are hidden in the calendar, so their events do not occupy anyone.
    if (event.project?.archivedAt) continue;
    const interval = getEventInterval(event);
    if (!interval || !intervalsOverlap(interval, options.interval)) continue;

    const involved = new Set<string>();
    if (event.ownerId && wanted.has(event.ownerId)) involved.add(event.ownerId);
    if (Array.isArray(event.attendeeIds)) {
      for (const id of event.attendeeIds) if (typeof id === 'string' && wanted.has(id)) involved.add(id);
    }
    if (!involved.size) continue;

    const projectDocumentId = event.project?.documentId ?? null;
    const visible = options.canSeeProject(projectDocumentId);
    const conflict: AvailabilityConflict = {
      start: interval.start.toISOString(),
      end: interval.end.toISOString(),
      assumedEnd: interval.assumedEnd,
      restricted: !visible,
      event: visible
        ? {
            documentId: String(event.documentId ?? ''),
            title: event.title ?? '',
            eventType: event.eventType ?? 'test',
            project: event.project
              ? {
                  documentId: String(event.project.documentId ?? ''),
                  key: event.project.key ?? '',
                  name: event.project.name ?? '',
                }
              : null,
          }
        : null,
    };
    for (const id of involved) found.get(id)!.push({ start: interval.start, end: interval.end, conflict });
  }

  return options.people.map(id => ({
    id,
    conflicts: found.get(id)!
      .sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime())
      .map(item => item.conflict),
  }));
}
