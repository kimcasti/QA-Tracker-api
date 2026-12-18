import test from 'node:test';
import assert from 'node:assert/strict';
import testPlan from './test-plan';

type Role = 'owner' | 'manager' | 'viewer' | 'developer' | 'designer';

const EXISTING = {
  documentId: 'E1', title: 'Kick-off', eventType: 'demo', date: '2026-03-10', time: '10:00', endTime: '11:00',
  timezone: 'America/Bogota', owner: 'Ana', ownerId: '5', attendees: 'Ana, Bob', attendeeIds: ['5', '2'],
  organization: { documentId: 'A' }, project: { documentId: 'pA' }, sprint: null,
};

function build(options: { roleA?: Role; roleB?: Role | null; assigned?: string[]; events?: any[] } = {}) {
  const { roleA = 'owner', roleB = null, assigned = [] } = options;
  const memberships: any[] = [
    { documentId: 'mA', isActive: true, organization: { documentId: 'A' }, organizationRole: { code: roleA } },
  ];
  if (roleB) memberships.push({ documentId: 'mB', isActive: true, organization: { documentId: 'B' }, organizationRole: { code: roleB } });

  const projects: Record<string, any> = {
    pA: { documentId: 'pA', key: 'PA', name: 'Project A', organization: { documentId: 'A' } },
    pA2: { documentId: 'pA2', key: 'PA2', name: 'Secret project', organization: { documentId: 'A' } },
    pB: { documentId: 'pB', key: 'PB', name: 'Project B', organization: { documentId: 'B' } },
  };
  // Active members by organization; user 5 was deactivated after being saved on events.
  const members = [
    { userId: 1, org: 'A', active: true }, { userId: 2, org: 'A', active: true }, { userId: 3, org: 'A', active: true },
    { userId: 5, org: 'A', active: false }, { userId: 4, org: 'B', active: true },
  ];
  const externals = [{ documentId: 'ext1', org: 'A' }, { documentId: 'extB', org: 'B' }];
  const events = options.events ?? [{ ...EXISTING }];
  const calls: string[] = [];
  const queried: string[][] = [];
  const written: any[] = [];

  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    db: { query: () => ({ findOne: async () => ({ email: 'user@example.test' }) }) },
    documents: (uid: string) => ({
      findFirst: async () => null,
      findMany: async (params: any = {}) => {
        const filters = params.filters ?? {};
        if (uid.includes('organization-membership')) {
          if (typeof filters.user?.id === 'number') return memberships;
          const ids: number[] = filters.user.id.$in;
          queried.push(ids.map(String));
          return members
            .filter(member => member.org === filters.organization.documentId && member.active && ids.includes(member.userId))
            .map(member => ({ user: { id: member.userId } }));
        }
        if (uid.includes('external-participant')) {
          queried.push(filters.documentId.$in.map((id: string) => `external:${id}`));
          return externals
            .filter(item => item.org === filters.organization.documentId && filters.documentId.$in.includes(item.documentId))
            .map(item => ({ documentId: item.documentId }));
        }
        if (uid.includes('organization-invitation')) return [{ workspaceProjectDocumentIds: assigned }];
        if (uid === 'api::test-plan.test-plan') {
          calls.push(`events:${params.start}:${params.limit}`);
          const matches = events.filter(event =>
            event.organization.documentId === filters.organization.documentId &&
            event.date >= filters.date.$gte && event.date <= filters.date.$lte &&
            event.time !== null && event.time !== undefined);
          return matches.slice(params.start, params.start + params.limit);
        }
        return [];
      },
      findOne: async ({ documentId }: any) => {
        if (uid === 'api::project.project') return projects[documentId] ?? null;
        return events.find(event => event.documentId === documentId) ?? null;
      },
      create: async ({ data }: any) => { written.push({ op: 'create', data }); return { documentId: 'new', ...data }; },
      update: async ({ data }: any) => { written.push({ op: 'update', data }); return data; },
    }),
  };
  (globalThis as any).strapi = strapi;
  const controller: any = testPlan({ strapi });
  return { controller, written, queried, calls, events };
}

const writeContext = (documentId: string | undefined, data: Record<string, unknown>, method: string) =>
  ({ state: { user: { id: 1 } }, params: { documentId }, query: {}, request: { method, body: { data } } }) as any;
const update = (documentId: string, data: Record<string, unknown>) => writeContext(documentId, data, 'PUT');
const createContext = (data: Record<string, unknown>) =>
  writeContext(undefined, { title: 'New', date: '2026-03-10', project: 'pA', ...data }, 'POST');

// -- create and update ------------------------------------------------------------------

test('create stores the schedule and people of the organization', async () => {
  const { controller, written } = build();
  await controller.create(createContext({
    time: '10:00', endTime: '11:00', timezone: 'America/Bogota', owner: 'Ana', ownerId: ' 2 ',
    attendees: 'Bob', attendeeIds: ['3', 'external:ext1', '3'],
  }));
  assert.equal(written.length, 1);
  assert.equal(written[0].data.endTime, '11:00');
  assert.equal(written[0].data.timezone, 'America/Bogota');
  assert.equal(written[0].data.ownerId, '2');
  assert.deepEqual(written[0].data.attendeeIds, ['3', 'external:ext1']);
  assert.equal(written[0].data.owner, 'Ana');
});

test('create without the new fields keeps working and saves nulls', async () => {
  const { controller, written } = build();
  await controller.create(createContext({ time: '10:00', owner: 'Ana' }));
  assert.equal(written[0].data.endTime, null);
  assert.equal(written[0].data.ownerId, null);
  assert.equal(written[0].data.attendeeIds, null);
});

test('create rejects people of another organization with a generic error', async () => {
  for (const data of [{ ownerId: '4' }, { attendeeIds: ['3', '4'] }, { attendeeIds: ['external:extB'] }, { ownerId: '999' }, { ownerId: 'external:nope' }]) {
    const { controller, written } = build();
    await assert.rejects(controller.create(createContext(data)), (error: any) => {
      assert.equal(error.name, 'ValidationError');
      assert.equal(error.message, 'Some selected people do not belong to this organization.');
      return true;
    });
    assert.equal(written.length, 0);
  }
});

test('create validates the shape of the new fields', async () => {
  const bad: Array<Record<string, unknown>> = [
    { time: '10:00', endTime: '10:00' },
    { time: '10:00', endTime: '09:00' },
    { time: '10:00', endTime: '9:00' },
    { time: '10:00', endTime: '25:00' },
    { endTime: '11:00' },
    { time: 'later', endTime: '11:00' },
    { timezone: 'Mars/Olympus' },
    { ownerId: 'abc' },
    { ownerId: 7 },
    { attendeeIds: 'abc' },
    { attendeeIds: [1] },
    { attendeeIds: ['not an id'] },
    { attendeeIds: Array.from({ length: 101 }, (_, index) => String(index + 1)) },
  ];
  for (const data of bad) {
    const { controller, written } = build();
    await assert.rejects(controller.create(createContext(data)), { name: 'ValidationError' }, JSON.stringify(data));
    assert.equal(written.length, 0);
  }
});

test('update: a partial PUT from the current client keeps the saved ids and schedule', async () => {
  const { controller, written } = build();
  await controller.update(update('E1', { title: 'Renamed' }));
  assert.equal(written[0].data.title, 'Renamed');
  for (const key of ['ownerId', 'attendeeIds', 'endTime', 'timezone']) assert.equal(Object.hasOwn(written[0].data, key), false, key);

  // Same texts with outer spaces, same time: nothing is cleared either.
  const same = build();
  await same.controller.update(update('E1', { owner: ' Ana ', attendees: 'Ana, Bob ', time: '10:00' }));
  for (const key of ['ownerId', 'attendeeIds', 'endTime']) assert.equal(Object.hasOwn(same.written[0].data, key), false, key);
});

test('update: changed texts clear the ids that no longer describe them', async () => {
  const { controller, written } = build();
  await controller.update(update('E1', { owner: 'Carlos', attendees: 'Dora' }));
  assert.equal(written[0].data.ownerId, null);
  assert.equal(written[0].data.attendeeIds, null);

  const cleared = build();
  await cleared.controller.update(update('E1', { owner: '', attendees: null }));
  assert.equal(cleared.written[0].data.ownerId, null);
  assert.equal(cleared.written[0].data.attendeeIds, null);

  // The new client sends the ids together with the texts: they win.
  const explicit = build();
  await explicit.controller.update(update('E1', { owner: 'Carlos', ownerId: '3', attendees: 'Dora', attendeeIds: ['external:ext1'] }));
  assert.equal(explicit.written[0].data.ownerId, '3');
  assert.deepEqual(explicit.written[0].data.attendeeIds, ['external:ext1']);
});

test('update: the end time follows the start time for a client that ignores it', async () => {
  const empty = build();
  await empty.controller.update(update('E1', { time: '' }));
  assert.equal(empty.written[0].data.endTime, null);

  const later = build();
  await later.controller.update(update('E1', { time: '11:30' }));
  assert.equal(later.written[0].data.endTime, null);

  const earlier = build();
  await earlier.controller.update(update('E1', { time: '09:00' }));
  assert.equal(Object.hasOwn(earlier.written[0].data, 'endTime'), false);
});

test('update: validates the end time against the effective start time', async () => {
  const ok = build();
  await ok.controller.update(update('E1', { endTime: '12:00' }));
  assert.equal(ok.written[0].data.endTime, '12:00');

  const cleared = build();
  await cleared.controller.update(update('E1', { endTime: '' }));
  assert.equal(cleared.written[0].data.endTime, null);

  for (const data of [{ endTime: '10:00' }, { endTime: '09:59' }, { endTime: 'x' }, { time: '', endTime: '11:00' }, { time: '11:30', endTime: '11:00' }]) {
    const rejected = build();
    await assert.rejects(rejected.controller.update(update('E1', data)), { name: 'ValidationError' }, JSON.stringify(data));
    assert.equal(rejected.written.length, 0);
  }
  await assert.rejects(build().controller.update(update('E1', { timezone: 'Nope/Zone' })), { name: 'ValidationError' });
});

test('update: people of another organization are rejected', async () => {
  for (const data of [{ ownerId: '4' }, { attendeeIds: ['2', 'external:extB'] }]) {
    const { controller, written } = build();
    await assert.rejects(controller.update(update('E1', data)), { name: 'ValidationError', message: 'Some selected people do not belong to this organization.' });
    assert.equal(written.length, 0);
  }
});

test('update: a person deactivated after being saved does not block editing', async () => {
  const { controller, written, queried } = build();
  // 5 is inactive and already saved as owner and attendee; only the new person 3 is checked.
  await controller.update(update('E1', { ownerId: '5', attendeeIds: ['5', '2', '3'], title: 'Still editable' }));
  assert.equal(written[0].data.ownerId, '5');
  assert.deepEqual(written[0].data.attendeeIds, ['5', '2', '3']);
  assert.deepEqual(queried, [['3']]);

  // Adding a deactivated person that was not saved is still rejected.
  const fresh = build();
  await assert.rejects(fresh.controller.update(update('E1', { attendeeIds: ['5', '2', '3', '1', '6'] })), { name: 'ValidationError' });
});

// -- availability -----------------------------------------------------------------------

const availabilityContext = (query: Record<string, unknown>) =>
  ({ state: { user: { id: 1 } }, params: {}, query, request: { method: 'GET' } }) as any;

const base = { project: 'pA', date: '2026-03-10', time: '10:00', timezone: 'America/Bogota', people: '2,3' };

const slot = (overrides: Record<string, unknown>) => ({
  documentId: 'ev', title: 'Visible title', eventType: 'demo', date: '2026-03-10', time: '11:00', endTime: null,
  timezone: 'America/Puerto_Rico', ownerId: '2', attendeeIds: null, organization: { documentId: 'A' },
  project: { documentId: 'pA', key: 'PA', name: 'Project A' }, ...overrides,
});

async function availability(query: Record<string, unknown>, options: Parameters<typeof build>[0] = {}) {
  const ctx = build(options);
  const context = availabilityContext({ ...base, ...query });
  await ctx.controller.availability(context);
  return { ...ctx, body: context.body };
}

test('availability: 10:00 in Bogota collides with 11:00 in Puerto Rico', async () => {
  const { body } = await availability({}, { events: [slot({ documentId: 'ev1' })] });
  const [two, three] = body.data.people;
  assert.equal(two.id, '2');
  assert.equal(two.conflicts.length, 1);
  assert.deepEqual(two.conflicts[0], {
    start: '2026-03-10T15:00:00.000Z', end: '2026-03-10T16:00:00.000Z', assumedEnd: true, restricted: false,
    event: { documentId: 'ev1', title: 'Visible title', eventType: 'demo', project: { documentId: 'pA', key: 'PA', name: 'Project A' } },
  });
  assert.deepEqual(three.conflicts, []);
  assert.deepEqual(body.data.unknownPeople, []);
});

test('availability: 23:30 in Bogota collides with 00:30 of the next day in San Juan', async () => {
  const { body } = await availability({ time: '23:30' }, { events: [slot({ date: '2026-03-11', time: '00:30' })] });
  assert.equal(body.data.people[0].conflicts.length, 1);
  assert.equal(body.data.people[0].conflicts[0].start, '2026-03-11T04:30:00.000Z');
});

test('availability: contiguous events do not collide and the assumed duration is one hour', async () => {
  // Requested 10:00-11:00 Bogota = 15:00Z-16:00Z.
  const contiguous = await availability({ endTime: '11:00' }, { events: [
    slot({ documentId: 'after', time: '12:00' }),
    slot({ documentId: 'before', time: '10:00', endTime: '11:00', timezone: 'America/Puerto_Rico' }),
  ] });
  assert.deepEqual(contiguous.body.data.people[0].conflicts, []);

  const assumed = await availability({}, { events: [slot({ documentId: 'long', time: '09:30', timezone: 'America/Bogota' })] });
  assert.equal(assumed.body.data.people[0].conflicts[0].assumedEnd, true);
  assert.equal(assumed.body.data.people[0].conflicts[0].end, '2026-03-10T15:30:00.000Z');

  const explicit = await availability({}, { events: [slot({ documentId: 'short', time: '09:30', endTime: '09:45', timezone: 'America/Bogota' })] });
  assert.deepEqual(explicit.body.data.people[0].conflicts, []);
});

test('availability ignores reminders and events without a zone', async () => {
  const { body } = await availability({}, { events: [
    slot({ documentId: 'reminder', eventType: 'reminder' }),
    slot({ documentId: 'legacy', timezone: null }),
  ] });
  assert.deepEqual(body.data.people[0].conflicts, []);
});

test('availability: excludeEvent only excludes and a person counts once per event', async () => {
  const events = [
    slot({ documentId: 'mine', ownerId: '2', attendeeIds: ['2', '3'] }),
    slot({ documentId: 'other', title: 'Other', time: '10:30', timezone: 'America/Puerto_Rico' }),
  ];
  const all = await availability({}, { events });
  const [two, three] = all.body.data.people;
  assert.equal(two.conflicts.filter((item: any) => item.event.documentId === 'mine').length, 1);
  assert.equal(three.conflicts.length, 1);
  assert.deepEqual(two.conflicts.map((item: any) => item.start), [...two.conflicts.map((item: any) => item.start)].sort());

  const excluded = await availability({ excludeEvent: 'mine' }, { events });
  assert.deepEqual(excluded.body.data.people[0].conflicts.map((item: any) => item.event.documentId), ['other']);
  assert.deepEqual(excluded.body.data.people[1].conflicts, []);
  assert.equal(JSON.stringify(excluded.body).includes('mine'), false);
});

test('availability: unknown and foreign people are listed without explanation', async () => {
  const { body } = await availability({ people: '2,4,external:extB,external:ext1,999' }, { events: [] });
  assert.deepEqual(body.data.people.map((person: any) => person.id), ['2', 'external:ext1']);
  assert.deepEqual(body.data.unknownPeople, ['4', 'external:extB', '999']);
});

test('availability: a manager gets restricted conflicts for projects not assigned to them', async () => {
  const events = [
    slot({ documentId: 'seen', title: 'Assigned title' }),
    slot({ documentId: 'hidden-doc', title: 'Hidden title', eventType: 'client_meeting', time: '10:30', project: { documentId: 'pA2', key: 'PA2', name: 'Secret project' } }),
  ];
  const { body } = await availability({}, { roleA: 'manager', assigned: ['pA'], events });
  const conflicts = body.data.people[0].conflicts;
  assert.equal(conflicts.length, 2);
  const hidden = conflicts.find((item: any) => item.restricted);
  assert.deepEqual(Object.keys(hidden).sort(), ['assumedEnd', 'end', 'event', 'restricted', 'start']);
  assert.equal(hidden.event, null);
  assert.equal(conflicts.find((item: any) => !item.restricted).event.documentId, 'seen');
  const serialized = JSON.stringify(body);
  for (const secret of ['Hidden title', 'hidden-doc', 'pA2', 'PA2', 'Secret project', 'client_meeting']) {
    assert.equal(serialized.includes(secret), false, secret);
  }
});

test('availability: an owner sees every project of the organization', async () => {
  const { body } = await availability({}, { events: [slot({ documentId: 'any', project: { documentId: 'pA2', key: 'PA2', name: 'Other' } })] });
  assert.equal(body.data.people[0].conflicts[0].restricted, false);
  assert.equal(body.data.people[0].conflicts[0].event.project.documentId, 'pA2');
});

test('availability: rejects viewers, unassigned managers and other tenants with the same error', async () => {
  const failures: any[] = [];
  const attempt = async (query: Record<string, unknown>, options: Parameters<typeof build>[0]) => {
    const ctx = build(options);
    try {
      await ctx.controller.availability(availabilityContext({ ...base, ...query }));
    } catch (error: any) {
      failures.push(error);
      return;
    }
    assert.fail(`expected a rejection for ${JSON.stringify(query)}`);
  };

  await attempt({}, { roleA: 'viewer' });
  await attempt({}, { roleA: 'manager', assigned: ['pA2'] });
  // Owner in A and viewer in B cannot query B.
  await attempt({ project: 'pB' }, { roleA: 'owner', roleB: 'viewer' });
  // Another organization's project and a missing one answer identically.
  await attempt({ project: 'pB' }, {});
  await attempt({ project: 'missing' }, {});

  assert.equal(failures.length, 5);
  for (const error of failures) {
    assert.equal(error.name, 'ForbiddenError');
    assert.equal(error.message, failures[0].message);
  }
});

test('availability: owner in A and owner in B can each query their own organization', async () => {
  const { body } = await availability({ project: 'pB', people: '4' }, { roleA: 'viewer', roleB: 'owner', events: [] });
  assert.deepEqual(body.data.people, [{ id: '4', conflicts: [] }]);
});

test('availability validates the query strictly', async () => {
  const bad: Array<Record<string, unknown>> = [
    { project: undefined }, { project: ['pA'] }, { project: 'p A' },
    { date: '2026-02-30' }, { date: '10/03/2026' }, { date: undefined },
    { time: '9:00' }, { time: undefined }, { endTime: '10:00' }, { endTime: '25:00' },
    { timezone: 'Mars/Olympus' }, { timezone: undefined },
    { people: undefined }, { people: '' }, { people: '2,,3' }, { people: 'abc' }, { people: '2;3' },
    { people: Array.from({ length: 51 }, (_, index) => String(index + 1)).join(',') },
    { excludeEvent: 'a b' }, { surprise: '1' },
  ];
  for (const query of bad) {
    const { controller } = build();
    await assert.rejects(controller.availability(availabilityContext({ ...base, ...query })), { name: 'ValidationError' }, JSON.stringify(query));
  }
});

test('availability reads the whole organization window in batches, not a default page', async () => {
  const events = Array.from({ length: 1201 }, (_, index) => slot({
    documentId: `far${index}`, date: '2026-03-12', time: '09:00', timezone: 'UTC', ownerId: '1',
  }));
  // Beyond the ±2 day window: not even queried.
  events.push(slot({ documentId: 'outside', date: '2026-03-13', ownerId: '2' }));
  // The only conflict sits after three full pages.
  events.push(slot({ documentId: 'late', date: '2026-03-10', ownerId: '2' }));
  const { body, calls } = await availability({}, { events });
  assert.deepEqual(body.data.people[0].conflicts.map((item: any) => item.event.documentId), ['late']);
  assert.deepEqual(calls, ['events:0:500', 'events:500:500', 'events:1000:500']);
});

test('availability: events of archived projects do not occupy anyone and archivedAt is never returned', async () => {
  const archivedProject = { documentId: 'pA', key: 'PA', name: 'Project A', archivedAt: '2026-01-01T00:00:00.000Z' };
  const archived = await availability({}, { events: [slot({ documentId: 'old', project: archivedProject })] });
  assert.deepEqual(archived.body.data.people[0].conflicts, []);

  const active = await availability({}, { events: [slot({ documentId: 'live', project: { ...archivedProject, archivedAt: null } })] });
  assert.equal(active.body.data.people[0].conflicts.length, 1);
  assert.equal(JSON.stringify(active.body).includes('archivedAt'), false);
});

// -- developer and designer ---------------------------------------------------------------

test('availability: developer and designer only learn the busy slot, never the event', async () => {
  const events = [
    slot({ documentId: 'seen', title: 'Visible title' }),
    slot({ documentId: 'hidden-doc', title: 'Hidden title', eventType: 'client_meeting', time: '10:30', project: { documentId: 'pA2', key: 'PA2', name: 'Secret project' } }),
  ];
  for (const role of ['developer', 'designer'] as const) {
    const { body } = await availability({}, { roleA: role, events });
    const conflicts = body.data.people[0].conflicts;
    assert.equal(conflicts.length, 2, role);
    for (const conflict of conflicts) {
      assert.equal(conflict.restricted, true, role);
      assert.equal(conflict.event, null, role);
      assert.deepEqual(Object.keys(conflict).sort(), ['assumedEnd', 'end', 'event', 'restricted', 'start']);
    }
    const serialized = JSON.stringify(body);
    for (const secret of ['Visible title', 'Hidden title', 'seen', 'hidden-doc', 'pA2', 'PA2', 'PA', 'Secret project', 'Project A', 'client_meeting', 'demo']) {
      assert.equal(serialized.includes(`"${secret}"`), false, `${role} leaks ${secret}`);
    }
  }
});

test('availability: owner and manager keep the same detailed answer as before', async () => {
  const events = [slot({ documentId: 'seen', title: 'Visible title' })];
  for (const role of ['owner', 'manager'] as const) {
    const { body } = await availability({}, { roleA: role, assigned: ['pA'], events });
    const [conflict] = body.data.people[0].conflicts;
    assert.equal(conflict.restricted, false, role);
    assert.equal(conflict.event.documentId, 'seen');
    assert.equal(conflict.event.title, 'Visible title');
    assert.equal(conflict.event.project.key, 'PA');
  }
});

test('availability: developer and designer cannot query another organization or a missing project', async () => {
  for (const role of ['developer', 'designer'] as const) {
    for (const project of ['pB', 'missing']) {
      await assert.rejects(availability({ project }, { roleA: role }), { name: 'ForbiddenError' });
    }
  }
});

test('availability: a viewer is still rejected', async () => {
  await assert.rejects(availability({}, { roleA: 'viewer' }), { name: 'ForbiddenError' });
});
