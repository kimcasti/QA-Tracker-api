import assert from 'node:assert/strict';
import test from 'node:test';
import { setup, empty, note } from '../../../utils/exploration-test-fixture';
for (const [label, mutate] of [
  ['ordinary run', (f: any) => { f.run.testType = 'functional'; }],
  ['final run', (f: any) => { f.run.status = 'final'; }],
  ['completed run', (f: any) => { f.run.status = 'completed'; }],
  ['invalid note type', (f: any) => { f.ctx.request.body.data.notebook.notes[0].type = 'Other'; }],
  ['foreign note scope', (f: any) => { f.ctx.request.body.data.notebook.notes[0].functionalityId = 'FUN-X'; }],
  ['foreign progress scope', (f: any) => { f.ctx.request.body.data.notebook.functionalityStates['FUN-X'] = 'explored'; }],
  ['foreign functionality project', (f: any) => { f.functionality.project = f.projects.pX; }],
  ['foreign functionality organization', (f: any) => { f.functionality.organization.documentId = 'X'; }],
  ['duplicate note id', (f: any) => { f.ctx.request.body.data.notebook.notes.push(note()); }],
  ['HTML title', (f: any) => { f.ctx.request.body.data.notebook.notes[0].title = '<img src=x>'; }],
  ['invalid timestamp', (f: any) => { f.ctx.request.body.data.notebook.notes[0].createdAt = '2026-02-30T00:00:00.000Z'; }],
  ['forged Jira link', (f: any) => { Object.assign(f.ctx.request.body.data.notebook.notes[0], { jiraIssueKey: 'X-1', jiraIssueUrl: 'javascript:alert(1)' }); }],
] as const) test(`rejects ${label} without writes`, async () => {
  const f = setup(); mutate(f);
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
});

test('sanitizes rich HTML while preserving safe images and tables', async () => {
  const f = setup();
  f.ctx.request.body.data.notebook.notes[0].contentHtml = '<p onclick="evil()">Safe<script>evil()</script><img src="javascript:evil()"><img src="https://example.test/image.png" onerror="evil()"></p><table><tbody><tr><td>Cell</td></tr></tbody></table>';
  await f.controller.exploration(f.ctx);
  const html = f.ctx.body.data.notes[0].contentHtml;
  assert.doesNotMatch(html, /script|onclick|onerror|javascript/);
  assert.match(html, /https:\/\/example.test\/image.png/);
  assert.match(html, /<table>/);
});

test('completion finalizes run in the same write', async () => {
  const f = setup(); f.ctx.request.body.data.notebook.state = 'completed';
  await f.controller.exploration(f.ctx);
  assert.equal(f.writes[0].data.status, 'final');
});

test('paused notebooks require a separate resume before editing', async () => {
  const f = setup(); f.run.exploratoryNotebook = { ...empty(), state: 'paused' };
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
  f.ctx.request.body.data.notebook.notes = [];
  await f.controller.exploration(f.ctx);
  assert.equal(f.ctx.body.data.state, 'active');
});

test('exposes the configured exploration route, permission and JSON schema', async () => {
  const { default: routes } = await import('../routes/exploration');
  const { EXPOSED_ACTIONS } = await import('../../../utils/access');
  const { default: schema } = await import('../content-types/test-run/schema.json');
  const route = routes.routes.find(r => r.path === '/test-runs/:documentId/exploration')!;
  assert.equal(route.method, 'PUT');
  assert.equal(route.handler, 'test-run.exploration');
  assert.ok(EXPOSED_ACTIONS.includes('api::test-run.test-run.exploration' as any));
  assert.equal((schema.attributes as any).exploratoryNotebook.type, 'json');
  const f = setup();
  const policy = route.config.policies[0];
  const { default: tenantAccess } = await import('../../../policies/tenant-access');
  await tenantAccess(f.ctx, policy.config, { strapi: f.strapi });
  await f.controller[route.handler.split('.')[1]](f.ctx);
  assert.equal(f.ctx.body.data.revision, 1);
});

for (const target of ['viewer', 'foreign', 'restricted']) test(`denies ${target} through tenant access with zero writes`, async () => {
  const f = setup(); f.ctx.params.documentId = target;
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
});

test('generic updates cannot replace or clear the notebook', async () => {
  const f = setup(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.ctx.request.body.data = { title: 'metadata', exploratoryNotebook: { ...empty(), notes: [] } };
  await f.controller.update(f.ctx);
  assert.equal(f.run.exploratoryNotebook.notes.length, 1);
  assert.ok(!('exploratoryNotebook' in f.writes[0].data));
});

for (const data of [{ testType: 'functional' }, { project: 'pA2' }, { selectedFunctionalities: ['FUN-X'] }, { selectedModules: ['foreign-module'] }]) test(`generic update locks notebook scope ${JSON.stringify(data)}`, async () => {
  const f = setup(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.ctx.request.body.data = data;
  await assert.rejects(f.controller.update(f.ctx));
  assert.equal(f.writes.length, 0);
});

test('generic metadata update preserves omitted exploratory type and explicit scope', async () => {
  const f = setup(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.ctx.request.body.data = { title: 'Updated metadata' };
  await f.controller.update(f.ctx);
  assert.equal(f.run.testType, 'exploratory');
  assert.deepEqual(f.run.selectedFunctionalities, ['FUN-1']);
  assert.equal(f.writes[0].tx, true);
});

test('preserves literal business codes and plain-text punctuation in titles', async () => {
  const f = setup();
  f.functionality.code = 'F.1 / búsqueda'; f.run.selectedFunctionalities = ['F.1 / búsqueda'];
  f.ctx.request.body.data.notebook.notes[0].functionalityId = 'F.1 / búsqueda';
  f.ctx.request.body.data.notebook.notes[0].title = 'Search & confirm';
  await f.controller.exploration(f.ctx);
  assert.equal(f.ctx.body.data.notes[0].functionalityId, 'F.1 / búsqueda');
  assert.equal(f.ctx.body.data.notes[0].title, 'Search & confirm');
});

test('generic status updates cannot bypass notebook completion', async () => {
  const f = setup(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.ctx.request.body.data = { status: 'final' };
  await assert.rejects(f.controller.update(f.ctx));
  assert.equal(f.writes.length, 0);
});

test('generic completion cannot finalize an exploratory run before its first notebook save', async () => {
  const f = setup();
  assert.equal(f.run.exploratoryNotebook, undefined);
  f.ctx.request.body.data = { status: 'final' };
  await assert.rejects(f.controller.update(f.ctx), /completion|exploratory/i);
  assert.equal(f.writes.length, 0);
});

for (const initialStatus of ['draft', 'final']) test(`generic conversion from ${initialStatus} cannot produce a finalized exploratory run`, async () => {
  const f = setup();
  f.run.testType = 'functional'; f.run.status = initialStatus;
  f.ctx.request.body.data = { testType: 'exploratory', ...(initialStatus === 'draft' ? { status: 'final' } : {}) };
  await assert.rejects(f.controller.update(f.ctx), /exploratory/i);
  assert.equal(f.writes.length, 0);
  assert.deepEqual(f.run.results, [{ documentId: 'historical' }]);
});

test('simultaneous saves serialize on the run lock; loser conflicts without a second write', async () => {
  const f = setup();
  const other = structuredClone(f.ctx);
  other.request.body.data.notebook.notes[0].title = 'Concurrent title';
  const outcomes = await Promise.allSettled([f.controller.exploration(f.ctx), f.controller.exploration(other)]);
  assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
  const rejected = outcomes.find(o => o.status === 'rejected') as PromiseRejectedResult;
  assert.equal(rejected.reason.status, 409);
  assert.equal(f.writes.length, 1);
  assert.equal(f.run.exploratoryNotebook.revision, 1);
});

for (const [label, mutate] of [
  ['wrong version', (n: any) => { n.schemaVersion = 2; }],
  ['notes object', (n: any) => { n.notes = {}; }],
  ['too many notes', (n: any) => { n.notes = Array.from({ length: 501 }, (_, i) => ({ ...note(), id: `n-${i}` })); }],
  ['oversize content', (n: any) => { n.notes[0].contentHtml = 'x'.repeat(2000001); }],
  ['unknown private field', (n: any) => { n.notes[0].privateMetadata = 'secret'; }],
  ['invalid state', (n: any) => { n.state = 'final'; }],
  ['invalid progress', (n: any) => { n.functionalityStates['FUN-1'] = 'done'; }],
  ['unsafe key', (n: any) => { n.functionalityStates = JSON.parse('{"__proto__":"explored"}'); }],
] as const) test(`validation rejects ${label} with zero writes`, async () => {
  const f = setup(); mutate(f.ctx.request.body.data.notebook);
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
});

test('explicit coherent documentId alias is accepted but an implicit alias is not', async () => {
  const f = setup(); f.ctx.request.body.data.notebook.notes[0].functionalityId = 'functionality-1';
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
  f.run.selectedFunctionalities = ['functionality-1'];
  await f.controller.exploration(f.ctx);
  assert.equal(f.ctx.body.data.notes[0].functionalityId, 'functionality-1');
});

test('generic findOne returns the saved notebook shape without converting historical results', async () => {
  const f = setup(); await f.controller.exploration(f.ctx);
  f.strapi.service = () => ({ findOne: async () => structuredClone(f.run) });
  f.controller.validateQuery = async () => {};
  f.controller.sanitizeQuery = async () => ({});
  f.controller.sanitizeOutput = async (v: any) => v;
  f.controller.transformResponse = (v: any) => ({ data: v });
  const read = await f.controller.findOne({ params: { id: 'own' }, query: {}, state: f.ctx.state });
  assert.deepEqual(read.data.exploratoryNotebook, f.ctx.body.data);
  assert.deepEqual(read.data.results, [{ documentId: 'historical' }]);
});

test('ordinary run metadata writes keep their existing payload and case results', async () => {
  const f = setup(); f.run.testType = 'functional';
  f.ctx.request.body.data = { title: 'Ordinary', testType: 'functional', selectedFunctionalities: ['FUN-1'] };
  await f.controller.update(f.ctx);
  assert.equal(f.run.testType, 'functional'); assert.equal(f.run.title, 'Ordinary');
  assert.deepEqual(f.run.results, [{ documentId: 'historical' }]);
  assert.ok(!('exploratoryNotebook' in f.writes[0].data));
});

test('generic create discards arbitrary notebook input', async () => {
  const f = setup();
  f.ctx.params = {}; f.ctx.request.method = 'POST';
  f.ctx.request.body.data = { title: 'New run', project: 'pA', testType: 'exploratory', exploratoryNotebook: { ...empty(), notes: [note()] } };
  await f.controller.create(f.ctx);
  assert.equal(f.ctx.body.data.exploratoryNotebook, undefined);
  assert.equal(f.ctx.body.data.testType, 'exploratory');
});

for (const status of ['final', 'completed']) test(`generic create cannot start an exploratory run already ${status}`, async () => {
  const f = setup();
  f.ctx.params = {}; f.ctx.request.method = 'POST';
  f.ctx.request.body.data = { title: 'New run', project: 'pA', testType: 'exploratory', status };
  await assert.rejects(f.controller.create(f.ctx), /exploratory/i);
  assert.ok(!f.calls.includes('create'));
  assert.equal(f.writes.length, 0);
});

test('stale revision conflicts without writes', async () => {
  const f = setup();
  f.run.exploratoryNotebook = { ...empty(), revision: 2 };
  await assert.rejects(f.controller.exploration(f.ctx), /revision/i);
  assert.equal(f.writes.length, 0);
});

test('locked JSON wins over a stale document-service notebook snapshot', async () => {
  const f = setup();
  f.run.exploratoryNotebook = { ...empty(), revision: 3, notes: [note()] };
  const documents = f.strapi.documents;
  f.strapi.documents = (uid: string) => ({ ...documents(uid), findOne: async (input: any) => {
    const row = await documents(uid).findOne(input);
    return uid === 'api::test-run.test-run' && row ? { ...row, exploratoryNotebook: empty() } : row;
  } });
  await assert.rejects(f.controller.exploration(f.ctx), { status: 409 });
  assert.equal(f.writes.length, 0);
  f.ctx.request.body.data.expectedRevision = 3;
  f.ctx.request.body.data.notebook.revision = 3;
  f.ctx.request.body.data.notebook.notes[0].title = 'Fresh locking read';
  await f.controller.exploration(f.ctx);
  assert.equal(f.run.exploratoryNotebook.revision, 4);
  assert.equal(f.run.exploratoryNotebook.notes[0].title, 'Fresh locking read');
});

test('saves a functionality-scoped notebook without cases and preserves historical results', async () => {
  const f = setup();
  assert.equal(typeof f.controller.exploration, 'function');
  await f.controller.exploration(f.ctx);
  assert.equal(f.ctx.body.data.revision, 1);
  assert.equal(f.ctx.body.data.notes[0].functionalityId, 'FUN-1');
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].tx, true);
  assert.deepEqual(f.run.results, [{ documentId: 'historical' }]);
  assert.deepEqual(f.locks, [{ document_id: 'own' }]);
});
