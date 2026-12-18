export const ASSUMED_EVENT_MINUTES = 60;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MINUTE_MS = 60_000;

export type EventInterval = { start: Date; end: Date; assumedEnd: boolean };

export type EventTimeFields = {
  date?: unknown;
  time?: unknown;
  endTime?: unknown;
  timezone?: unknown;
  eventType?: unknown;
};

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_PATTERN.test(value);
}

export function timeToMinutes(value: string): number {
  const match = TIME_PATTERN.exec(value);
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function parseDateParts(value: unknown): { year: number; month: number; day: number } | null {
  if (typeof value !== 'string') return null;
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function isValidDate(value: unknown): value is string {
  return parseDateParts(value) !== null;
}

export function addDaysToDate(date: string, days: number): string | null {
  const parts = parseDateParts(date);
  if (!parts) return null;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days)).toISOString().slice(0, 10);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) return false;
  try {
    getFormatter(value);
    return true;
  } catch {
    return false;
  }
}

// Offset (zone wall clock minus UTC) in milliseconds at a given instant.
function getZoneOffsetMs(instantMs: number, timeZone: string) {
  const truncated = Math.floor(instantMs / 1000) * 1000;
  const parts: Record<string, number> = {};
  for (const part of getFormatter(timeZone).formatToParts(new Date(truncated))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return wallAsUtc - truncated;
}

/**
 * Converts a wall-clock date and time in an IANA zone to the UTC instant. Skipped hours
 * (spring forward) resolve to the instant after the jump and repeated hours (fall back) to the
 * first occurrence. Returns null if any input is invalid.
 */
export function zonedWallTimeToUtc(date: string, time: string, timeZone: string): Date | null {
  const parts = parseDateParts(date);
  if (!parts || !isValidTime(time) || !isValidTimeZone(timeZone)) return null;
  const minutes = timeToMinutes(time);
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, Math.floor(minutes / 60), minutes % 60);

  let utc = wallAsUtc - getZoneOffsetMs(wallAsUtc, timeZone);
  const refinedOffset = getZoneOffsetMs(utc, timeZone);
  if (utc + refinedOffset !== wallAsUtc) {
    const alternative = wallAsUtc - refinedOffset;
    // Inside a gap neither candidate round-trips; keep the later one.
    utc = getZoneOffsetMs(alternative, timeZone) === refinedOffset ? alternative : Math.max(utc, alternative);
  }
  return new Date(utc);
}

/**
 * Real interval of an event, or null when it cannot be placed in time (reminders, events
 * without a zone, date or a valid start time). A missing or unusable end time assumes one hour.
 */
export function getEventInterval(event: EventTimeFields | null | undefined): EventInterval | null {
  if (!event || event.eventType === 'reminder') return null;
  const { date, time, endTime, timezone } = event;
  if (!isValidDate(date) || !isValidTime(time) || !isValidTimeZone(timezone)) return null;

  const start = zonedWallTimeToUtc(date, time, timezone);
  if (!start) return null;

  if (isValidTime(endTime) && timeToMinutes(endTime) > timeToMinutes(time)) {
    const end = zonedWallTimeToUtc(date, endTime, timezone);
    if (end && end.getTime() > start.getTime()) return { start, end, assumedEnd: false };
  }

  return { start, end: new Date(start.getTime() + ASSUMED_EVENT_MINUTES * MINUTE_MS), assumedEnd: true };
}

// Half-open intervals: one ending at 11:00 and another starting at 11:00 do not overlap.
export function intervalsOverlap(
  left: { start: Date; end: Date },
  right: { start: Date; end: Date },
) {
  return left.start.getTime() < right.end.getTime() && right.start.getTime() < left.end.getTime();
}
