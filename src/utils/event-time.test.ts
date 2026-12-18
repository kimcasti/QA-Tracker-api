import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToDate,
  getEventInterval,
  intervalsOverlap,
  isValidTimeZone,
  zonedWallTimeToUtc,
} from './event-time';

const iso = (date: Date | null) => date?.toISOString();

test('isValidTimeZone accepts IANA zones only', () => {
  assert.equal(isValidTimeZone('America/Bogota'), true);
  assert.equal(isValidTimeZone('UTC'), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
  assert.equal(isValidTimeZone(''), false);
  assert.equal(isValidTimeZone(null), false);
  assert.equal(isValidTimeZone(5), false);
});

test('zonedWallTimeToUtc converts fixed-offset zones', () => {
  assert.equal(iso(zonedWallTimeToUtc('2026-03-10', '10:00', 'America/Bogota')), '2026-03-10T15:00:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-03-10', '11:00', 'America/Puerto_Rico')), '2026-03-10T15:00:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-03-10', '00:00', 'UTC')), '2026-03-10T00:00:00.000Z');
});

test('zonedWallTimeToUtc follows daylight saving time', () => {
  assert.equal(iso(zonedWallTimeToUtc('2026-01-15', '09:00', 'America/New_York')), '2026-01-15T14:00:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-07-15', '09:00', 'America/New_York')), '2026-07-15T13:00:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-03-08', '01:30', 'America/New_York')), '2026-03-08T06:30:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-03-08', '03:30', 'America/New_York')), '2026-03-08T07:30:00.000Z');
  // Southern hemisphere, half-hour offsets and repeated hours.
  assert.equal(iso(zonedWallTimeToUtc('2026-01-15', '09:00', 'Australia/Sydney')), '2026-01-14T22:00:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-07-15', '09:00', 'Asia/Kolkata')), '2026-07-15T03:30:00.000Z');
  assert.equal(iso(zonedWallTimeToUtc('2026-11-01', '01:30', 'America/New_York')), '2026-11-01T05:30:00.000Z');
});

test('zonedWallTimeToUtc resolves a skipped hour without failing', () => {
  const result = zonedWallTimeToUtc('2026-03-08', '02:30', 'America/New_York');
  assert.ok(result);
  assert.ok(['2026-03-08T07:30:00.000Z', '2026-03-08T06:30:00.000Z'].includes(result.toISOString()));
});

test('zonedWallTimeToUtc rejects invalid input', () => {
  assert.equal(zonedWallTimeToUtc('2026-02-30', '10:00', 'UTC'), null);
  assert.equal(zonedWallTimeToUtc('2026-02-10', '24:00', 'UTC'), null);
  assert.equal(zonedWallTimeToUtc('2026-02-10', '10:00', 'Nope/Zone'), null);
});

test('addDaysToDate crosses month boundaries', () => {
  assert.equal(addDaysToDate('2026-03-01', -2), '2026-02-27');
  assert.equal(addDaysToDate('2026-12-31', 2), '2027-01-02');
  assert.equal(addDaysToDate('nope', 1), null);
});

test('getEventInterval uses the end time or assumes one hour', () => {
  const base = { date: '2026-03-10', time: '10:00', timezone: 'America/Bogota', eventType: 'demo' };
  const explicit = getEventInterval({ ...base, endTime: '10:45' })!;
  assert.equal(explicit.assumedEnd, false);
  assert.equal(explicit.end.toISOString(), '2026-03-10T15:45:00.000Z');

  const assumed = getEventInterval(base)!;
  assert.equal(assumed.assumedEnd, true);
  assert.equal(assumed.end.getTime() - assumed.start.getTime(), 60 * 60_000);

  // A stored end that is not later than the start is unusable: fall back to the assumption.
  assert.equal(getEventInterval({ ...base, endTime: '09:00' })!.assumedEnd, true);
});

test('getEventInterval returns null when the event cannot be placed', () => {
  const base = { date: '2026-03-10', time: '10:00', timezone: 'America/Bogota', eventType: 'demo' };
  assert.equal(getEventInterval({ ...base, eventType: 'reminder' }), null);
  assert.equal(getEventInterval({ ...base, timezone: null }), null);
  assert.equal(getEventInterval({ ...base, timezone: 'Nope/Zone' }), null);
  assert.equal(getEventInterval({ ...base, time: null }), null);
  assert.equal(getEventInterval({ ...base, time: '25:00' }), null);
  assert.equal(getEventInterval({ ...base, date: undefined }), null);
  assert.equal(getEventInterval(null), null);
});

test('intervalsOverlap is half-open', () => {
  const at = (start: string, end: string) => ({ start: new Date(start), end: new Date(end) });
  assert.equal(intervalsOverlap(at('2026-03-10T10:00Z', '2026-03-10T11:00Z'), at('2026-03-10T11:00Z', '2026-03-10T12:00Z')), false);
  assert.equal(intervalsOverlap(at('2026-03-10T11:00Z', '2026-03-10T12:00Z'), at('2026-03-10T10:00Z', '2026-03-10T11:00Z')), false);
  assert.equal(intervalsOverlap(at('2026-03-10T10:00Z', '2026-03-10T11:01Z'), at('2026-03-10T11:00Z', '2026-03-10T12:00Z')), true);
  assert.equal(intervalsOverlap(at('2026-03-10T10:00Z', '2026-03-10T14:00Z'), at('2026-03-10T11:00Z', '2026-03-10T12:00Z')), true);
});
