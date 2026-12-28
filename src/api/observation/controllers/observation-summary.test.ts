import test from 'node:test';
import assert from 'node:assert/strict';
import observationFactory, { buildObservationSummary } from './observation';
import summaryRoutes from '../routes/observation-summary';
import readAccess from '../policies/read-access';
import { fixture } from '../../../utils/tenant-test-fixture';
import { EXPOSED_ACTIONS, READ_ROLES } from '../../../utils/access';
import { observationExcerpt } from '../../../utils/observation';

// Minimal evaluator for the operators the tenant scope and the summary use.
function matches(row: any, where: any): boolean {
  if (!row) return false;
  return Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === '$and') return value.every((item: any) => matches(row, item));
    if (key === '$or') return value.some((item: any) => matches(row, item));
    if (value && typeof value === 'object') {
      return '$in' in value ? value.$in.includes(row[key]) : matches(row[key], value);
    }
    return row[key] === value;
  });
}

const project = (id: string, org: string, extra: Record<string, unknown> = {}) =>
  ({ documentId: id, key: `K-${id}`, name: `Project ${id}`, archivedAt: null, ...extra, organization: org });

function observation(id: string, projectRow: any, minute: number, extra: Record<string, unknown> = {}) {
  return {
    documentId: id, status: 'pending', result: 'observation', reporterName: `Reporter ${id}`, category: 'bug',
    noteText: `Note ${id}`, hasScreenshot: true, hasRecording: false,
    createdAt: `2026-12-28T15:${String(minute).padStart(2, '0')}:00.000Z`,
    reporterEmail: 'secret@example.test', noteHtml: '<p>secret</p>', screenshot: 'data:secret',
    recording: 'data:secret', context: { secret: true }, sourceOrigin: 'https://secret.example.test',
    organization: { documentId: projectRow.organization }, project: projectRow, ...extra,
  };
}

// The fixture user is `owner` in A and `viewer` in B with only pB assigned.
function setup(rows: any[]) {
  const f = fixture();
  const queries: any[] = [];
  const userQuery = f.strapi.db.query;
  const strapi: any = {
    ...f.strapi,
    db: { query: (uid: string) => uid !== 'api::observation.observation' ? userQuery(uid) : {
      findMany: async (args: any) => {
        queries.push(args);
        // Deliberately returns whole rows (ignoring `select`) to prove the response is built field by field.
        return rows.filter(row => matches(row, args.where))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
    } },
  };
  return { f, strapi, queries };
}
const request = (query: Record<string, unknown> = {}): any =>
  ({ state: { user: { id: 1 } }, params: {}, query, request: { method: 'GET', query } });

const pA = project('pA', 'A');
const pA2 = project('pA2', 'A');
const pB = project('pB', 'B');
const pB2 = project('pB2', 'B');
const pX = project('pX', 'X');
const archived = project('old', 'A', { archivedAt: '2026-01-01T00:00:00.000Z' });

test('summary route requires a session, uses the read-access policy with READ_ROLES and is exposed', () => {
  assert.equal(summaryRoutes.routes.length, 1);
  const route: any = summaryRoutes.routes[0];
  assert.deepEqual([route.method, route.path, route.handler], ['GET', '/observation-summary', 'observation.summary']);
  assert.deepEqual(route.config.auth, {});
  assert.deepEqual(route.config.policies, [{ name: 'api::observation.read-access',
    config: { contentTypeUid: 'api::observation.observation', allowedRoles: READ_ROLES } }]);
  assert.ok((EXPOSED_ACTIONS as readonly string[]).includes('api::observation.observation.summary'));
});

test('summary route policy rejects anonymous users and developer/designer roles', async () => {
  const route: any = summaryRoutes.routes[0];
  const { config } = route.config.policies[0];
  for (const code of ['developer', 'designer']) {
    const { f, strapi } = setup([]);
    f.memberships.forEach(membership => { membership.organizationRole.code = code; });
    await assert.rejects(() => readAccess(request(), config, { strapi }) as Promise<unknown>, { name: 'PolicyError' });
    await assert.rejects(() => buildObservationSummary(request(), strapi), { name: 'PolicyError' });
  }
  const { strapi, queries } = setup([]);
  await assert.rejects(() => buildObservationSummary({ state: {} }, strapi), { name: 'UnauthorizedError' });
  assert.equal(queries.length, 0);
});

test('summary applies the tenant scope, only counts pending and ignores the client query', async () => {
  const rows = [
    observation('a1', pA, 1), observation('a2', pA, 2, { result: 'ok' }),
    observation('done', pA, 3, { status: 'resolved' }), observation('doing', pA, 4, { status: 'in_progress' }),
    observation('x1', pX, 5),
  ];
  const { strapi, queries } = setup(rows);
  const result = await buildObservationSummary(request({
    filters: { organization: { documentId: { $eq: 'X' } }, status: 'resolved' },
    fields: ['screenshot', 'reporterEmail'], populate: '*', pagination: { pageSize: 1 },
  }), strapi);
  assert.equal(result.totalPending, 2);
  assert.deepEqual(result.projects.map(item => item.projectDocumentId), ['pA']);
  assert.deepEqual(result.projects[0].latest.map(item => item.documentId), ['a2', 'a1']);
  for (const query of queries) {
    assert.doesNotMatch(JSON.stringify(query), /reporterEmail|screenshot"|recording"|noteHtml|context|"X"|resolved|pageSize/);
    assert.equal(query.where.$and[1].status, 'pending');
  }
});

test('summary gives viewer and manager only their assigned projects', async () => {
  for (const code of ['viewer', 'manager']) {
    const { f, strapi } = setup([observation('b1', pB, 1), observation('b2', pB2, 2), observation('a1', pA2, 3)]);
    f.memberships[1].organizationRole.code = code;
    const result = await buildObservationSummary(request(), strapi);
    assert.deepEqual(result.projects.map(item => item.projectDocumentId), ['pA2', 'pB']);
    assert.equal(result.totalPending, 2);
  }
});

test('summary excludes archived projects and observations without a project', async () => {
  const orphan = observation('orphan', pA, 3, { project: null });
  const { strapi } = setup([observation('z', archived, 2), orphan]);
  assert.deepEqual(await buildObservationSummary(request(), strapi), { totalPending: 0, projects: [] });
});

test('summary groups by project, orders by latestAt, lists 3 at most and counts exactly', async () => {
  const rows = [
    ...[1, 2, 3, 4, 5].map(minute => observation(`a${minute}`, pA, minute)),
    observation('s1', pA2, 30), observation('s2', pA2, 0),
    observation('b1', pB, 10),
  ];
  const { strapi, queries } = setup(rows);
  const result = await buildObservationSummary(request(), strapi);
  assert.equal(result.totalPending, 8);
  assert.deepEqual(result.projects.map(item => [item.projectDocumentId, item.pendingCount]), [['pA2', 2], ['pB', 1], ['pA', 5]]);
  assert.deepEqual(result.projects[2].latest.map(item => item.documentId), ['a5', 'a4', 'a3']);
  assert.equal(result.projects[2].latestAt, '2026-12-28T15:05:00.000Z');
  assert.equal(queries.length, 2);
});

test('summary answers exactly the contract fields', async () => {
  const { strapi } = setup([observation('a1', pA, 1, { category: undefined, noteText: null, hasScreenshot: null })]);
  const result = await buildObservationSummary(request(), strapi);
  assert.deepEqual(result, { totalPending: 1, projects: [{
    projectDocumentId: 'pA', projectKey: 'K-pA', projectName: 'Project pA', pendingCount: 1,
    latestAt: '2026-12-28T15:01:00.000Z',
    latest: [{ documentId: 'a1', reporterName: 'Reporter a1', result: 'observation', category: null, excerpt: '',
      hasScreenshot: false, hasRecording: false, createdAt: '2026-12-28T15:01:00.000Z' }],
  }] });
  assert.doesNotMatch(JSON.stringify(result), /secret|reporterEmail|noteHtml|"screenshot"|"recording"|context|sourceOrigin/);
});

test('summary returns the result of each latest item and falls back to observation', async () => {
  const { strapi, queries } = setup([
    observation('a1', pA, 3, { result: 'ok' }), observation('a2', pA, 2),
    observation('a3', pA, 1, { result: 'unexpected' }), observation('b1', pB, 0, { result: undefined }),
  ]);
  const result = await buildObservationSummary(request(), strapi);
  assert.deepEqual(result.projects.flatMap(item => item.latest.map(row => [row.documentId, row.result])),
    [['a1', 'ok'], ['a2', 'observation'], ['a3', 'observation'], ['b1', 'observation']]);
  assert.ok(queries[1].select.includes('result'));
});

test('summary without pending observations is empty and skips the detail query', async () => {
  const { strapi, queries } = setup([]);
  assert.deepEqual(await buildObservationSummary(request(), strapi), { totalPending: 0, projects: [] });
  assert.equal(queries.length, 1);
});

test('summary action sets no-store and wraps the result in data', async () => {
  const { strapi } = setup([]);
  (globalThis as any).strapi = strapi;
  const headers: Record<string, string> = {};
  const ctx: any = { ...request(), set: (key: string, value: string) => { headers[key] = value; } };
  await (observationFactory as any)({ strapi: { ...strapi, contentType: () => ({ kind: 'collectionType' }) } }).summary(ctx);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.deepEqual(ctx.body, { data: { totalPending: 0, projects: [] } });
});

test('excerpt collapses spaces, cuts at 140 with an ellipsis and is empty without a note', () => {
  assert.equal(observationExcerpt('  one \n\t two  '), 'one two');
  assert.equal(observationExcerpt('a'.repeat(140)), 'a'.repeat(140));
  assert.equal(observationExcerpt('a'.repeat(141)), `${'a'.repeat(139)}…`);
  assert.equal(Array.from(observationExcerpt('😀'.repeat(200))).length, 140);
  for (const empty of ['', '   ', null, undefined]) assert.equal(observationExcerpt(empty), '');
});
