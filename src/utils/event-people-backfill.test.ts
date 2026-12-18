import test from 'node:test';
import assert from 'node:assert/strict';
import { planEventPeopleBackfill, runEventPeopleBackfill } from './event-people-backfill';

const directories = new Map([
  ['A', [
    { id: '1', name: 'Ana Lopez' },
    { id: '2', name: 'bob@example.test' },
    { id: 'external:c1', name: 'Carla Cliente' },
    { id: '3', name: 'Duplicada' },
    { id: 'external:d1', name: 'duplicada' },
    { id: 'external:e1', name: 'Doble' },
    { id: 'external:e2', name: 'doble' },
  ]],
  ['B', [{ id: '9', name: 'Ana Lopez' }]],
]);

const event = (overrides: Record<string, unknown> = {}) => ({
  documentId: 'ev1', organizationDocumentId: 'A', owner: null, attendees: null, ownerId: null, attendeeIds: null,
  ...overrides,
}) as any;

test('links exact names ignoring case and outer spaces, inside the event organization only', () => {
  const plan = planEventPeopleBackfill([event({ owner: '  ana LOPEZ ' }), event({ documentId: 'ev2', organizationDocumentId: 'B', owner: 'Carla Cliente' })], directories);
  assert.deepEqual(plan.updates, [{ documentId: 'ev1', data: { ownerId: '1' } }]);
  assert.equal(plan.reports.find(report => report.documentId === 'ev2')!.unmatched, 1);
});

test('a member and a contact, or two contacts, with the same name are ambiguous and not linked', () => {
  const plan = planEventPeopleBackfill([event({ owner: 'Duplicada', attendees: 'Doble' })], directories);
  assert.deepEqual(plan.updates, []);
  assert.equal(plan.totals.ambiguous, 2);
  assert.equal(plan.totals.linked, 0);
});

test('attendees link what can be linked and report the rest', () => {
  const plan = planEventPeopleBackfill(
    [event({ attendees: 'Ana Lopez, Carla Cliente, Duplicada, Nadie, ana lopez' })], directories);
  assert.deepEqual(plan.updates[0].data, { attendeeIds: ['1', 'external:c1'] });
  const [report] = plan.reports;
  assert.equal(report.ambiguous, 1);
  assert.equal(report.unmatched, 1);
});

test('already linked events are left alone, including empty lists', () => {
  const plan = planEventPeopleBackfill([
    event({ owner: 'Ana Lopez', ownerId: '2', attendees: 'Ana Lopez', attendeeIds: [] }),
  ], directories);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.reports, []);
});

function strapiDouble() {
  const events: any[] = [
    { id: 1, documentId: 'ev1', owner: 'Ana Lopez', attendees: 'Carla Cliente', ownerId: null, attendeeIds: null, organization: { documentId: 'A' } },
  ];
  const writes: any[] = [];
  const strapi = {
    documents: (uid: string) => ({
      findMany: async ({ start = 0, limit = 500 }: any) => {
        if (uid.includes('membership')) {
          return [
            { user: { id: 1, username: 'Ana Lopez', email: 'ana@example.test' }, organization: { documentId: 'A' } },
            { user: { id: 2, username: '', email: 'bob@example.test' }, organization: { documentId: 'A' } },
          ].slice(start, start + limit);
        }
        if (uid.includes('external')) {
          return [{ documentId: 'c1', name: 'Carla Cliente', organization: { documentId: 'A' } }].slice(start, start + limit);
        }
        return events.slice(start, start + limit);
      },
      update: async ({ documentId, data }: any) => {
        writes.push({ documentId, data });
        Object.assign(events.find(item => item.documentId === documentId), data);
      },
    }),
  };
  return { strapi, writes, events };
}

test('without --apply nothing is written; with it the run is idempotent', async () => {
  const { strapi, writes, events } = strapiDouble();
  const lines: string[] = [];
  const print = (line: string) => lines.push(line);

  await runEventPeopleBackfill({ strapi, apply: false, verbose: false, print });
  assert.deepEqual(writes, []);
  assert.equal(events[0].ownerId, null);

  await runEventPeopleBackfill({ strapi, apply: true, verbose: false, print });
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].data, { ownerId: '1', attendeeIds: ['external:c1'] });
  assert.equal(events[0].owner, 'Ana Lopez');
  assert.equal(events[0].attendees, 'Carla Cliente');

  await runEventPeopleBackfill({ strapi, apply: true, verbose: false, print });
  assert.equal(writes.length, 1);
});

test('names only appear with --verbose', async () => {
  const { strapi, events } = strapiDouble();
  events[0].attendees = 'Nadie Conocido';
  const quiet: string[] = [];
  await runEventPeopleBackfill({ strapi, apply: false, verbose: false, print: line => quiet.push(line) });
  assert.ok(quiet.every(line => !line.includes('Nadie') && !line.includes('Ana')));
  assert.ok(quiet.some(line => line.startsWith('ev1:')));

  const loud: string[] = [];
  await runEventPeopleBackfill({ strapi, apply: false, verbose: true, print: line => loud.push(line) });
  assert.ok(loud.some(line => line.includes('Nadie Conocido')));
});
