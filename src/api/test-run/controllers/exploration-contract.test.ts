import assert from 'node:assert/strict';
import test from 'node:test';
import { setup, empty, note } from '../../../utils/exploration-test-fixture';

const raster = 'data:image/png;base64,iVBORw0KGgo=';
function fixture() {
  const f = setup();
  const query = f.strapi.db.query;
  const exports = new Map<string, any>();
  f.strapi.db.query = (uid: string) => uid === 'api::jira-export.jira-export'
    ? { findOne: async ({ where }: any) => exports.get(where.exportKey) || null } : query(uid);
  const second = { ...f.functionality, documentId: 'functionality-2', code: 'FUN-2' };
  const documents = f.strapi.documents;
  f.strapi.documents = (uid: string) => ({ ...documents(uid), findMany: async (input: any) => uid === 'api::functionality.functionality' ? [f.functionality, second] : documents(uid).findMany(input) });
  f.run.selectedFunctionalities.push('FUN-2');
  return { ...f, exports, second };
}

for (const contentHtml of ['<p>Finding<script>alert(1)</script></p>', `<p><img src="${raster}" onerror="alert(1)"></p>`]) {
  test(`untitled notes accept meaningful sanitized evidence ${contentHtml.slice(0, 20)}`, async () => {
    const f = fixture();
    Object.assign(f.ctx.request.body.data.notebook.notes[0], { title: '', contentHtml });
    await f.controller.exploration(f.ctx);
    assert.equal(f.run.exploratoryNotebook.notes[0].title, '');
    assert.doesNotMatch(f.run.exploratoryNotebook.notes[0].contentHtml, /script|onerror/);
    assert.equal(f.run.exploratoryNotebook.revision, 1);
  });
}

for (const contentHtml of ['', '<p><br></p>', '<p>&nbsp; \u200b</p>', '<script>alert(1)</script>', '<img src="javascript:alert(1)">', '<img src="data:image/svg+xml;base64,PHN2Zz4=">']) {
  test(`untitled empty or unsafe-only content rejects ${contentHtml}`, async () => {
    const f = fixture();
    Object.assign(f.ctx.request.body.data.notebook.notes[0], { title: '', contentHtml });
    await assert.rejects(f.controller.exploration(f.ctx));
    assert.equal(f.writes.length, 0);
  });
}

test('saved note can move to another selected coherent functionality', async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.ctx.request.body.data.notebook.notes[0].functionalityId = 'FUN-2';
  await f.controller.exploration(f.ctx);
  assert.equal(f.run.exploratoryNotebook.notes[0].functionalityId, 'FUN-2');
  assert.equal(f.run.exploratoryNotebook.notes[0].createdAt, note().createdAt);
});

for (const target of ['unselected', 'foreign-project', 'foreign-organization', 'createdAt']) test(`saved note rejects invalid movement ${target}`, async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  const n = f.ctx.request.body.data.notebook.notes[0]; n.functionalityId = 'FUN-2';
  if (target === 'unselected') n.functionalityId = 'FUN-X';
  if (target === 'foreign-project') f.second.project = f.projects.pA2;
  if (target === 'foreign-organization') f.second.organization = { documentId: 'X' };
  if (target === 'createdAt') n.createdAt = '2026-12-07T12:00:00.000Z';
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
});

for (const state of ['processing', 'uncertain', 'created']) test(`unreconciled ${state} claim still blocks functionality movement`, async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.exports.set('own:note:note-1', { state });
  f.ctx.request.body.data.notebook.notes[0].functionalityId = 'FUN-2';
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
});

const manual = { jiraIssueKey: 'TEST-42', jiraIssueUrl: 'https://jira.example.test/browse/TEST-42' };
test('Bug notes can add edit and remove manual Jira references without remote verification', async () => {
  const f = fixture();
  for (const refs of [manual, { jiraIssueKey: 'OTHER-9' }, {}]) {
    const notebook = structuredClone(f.run.exploratoryNotebook || f.ctx.request.body.data.notebook);
    delete notebook.notes[0].jiraIssueKey; delete notebook.notes[0].jiraIssueUrl;
    Object.assign(notebook.notes[0], refs);
    f.ctx.request.body.data = { notebook, expectedRevision: notebook.revision };
    await f.controller.exploration(f.ctx);
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, (refs as any).jiraIssueKey);
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueUrl, (refs as any).jiraIssueUrl);
  }
  assert.equal(f.run.exploratoryNotebook.revision, 3);
});

test('a note with only a manual reference may be deleted', async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [{ ...note(), ...manual }] };
  f.ctx.request.body.data.notebook.notes = [];
  await f.controller.exploration(f.ctx);
  assert.deepEqual(f.run.exploratoryNotebook.notes, []);
});

for (const refs of [
  { jiraIssueKey: 'test-1' }, { jiraIssueKey: 'A-1/evil' }, { jiraIssueKey: 'A-1', jiraIssueUrl: 'http://jira.example.test/A-1' },
  { jiraIssueKey: 'A-1', jiraIssueUrl: 'javascript:alert(1)' }, { jiraIssueKey: 'A-1', jiraIssueUrl: 'https://user:pass@jira.example.test/A-1' },
  { jiraIssueUrl: 'https://jira.example.test/A-1' }, { jiraIssueKey: 'A-1', jiraIssueUrl: '//jira.example.test/A-1' },
]) test(`manual Jira rejects unsafe reference ${JSON.stringify(refs)}`, async () => {
  const f = fixture(); Object.assign(f.ctx.request.body.data.notebook.notes[0], refs);
  await assert.rejects(f.controller.exploration(f.ctx)); assert.equal(f.writes.length, 0);
});

test('manual Jira references require a Bug note', async () => {
  const f = fixture(); Object.assign(f.ctx.request.body.data.notebook.notes[0], manual, { type: 'Observación' });
  await assert.rejects(f.controller.exploration(f.ctx)); assert.equal(f.writes.length, 0);
});

for (const change of ['replace', 'remove', 'delete', 'type', 'content']) test(`rejected export leaves manual Jira reference editable (${change})`, async () => {
  const f = fixture();
  f.run.exploratoryNotebook = { ...empty(), notes: [{ ...note(), ...manual }] };
  // Even matching leftover fields on a rejected record do not prove creation.
  f.exports.set('own:note:note-1', { state: 'rejected', issueKey: manual.jiraIssueKey, issueUrl: manual.jiraIssueUrl });
  const notebook = structuredClone(f.run.exploratoryNotebook);
  if (change === 'replace') Object.assign(notebook.notes[0], { jiraIssueKey: 'OTHER-9', jiraIssueUrl: 'https://jira.example.test/browse/OTHER-9' });
  if (change === 'remove' || change === 'type') { delete notebook.notes[0].jiraIssueKey; delete notebook.notes[0].jiraIssueUrl; }
  if (change === 'delete') notebook.notes = [];
  if (change === 'type') notebook.notes[0].type = 'Pregunta';
  if (change === 'content') notebook.notes[0].contentHtml = '<p>Updated manual finding</p>';
  f.ctx.request.body.data = { notebook, expectedRevision: 0 };
  await f.controller.exploration(f.ctx);
  assert.deepEqual(f.run.exploratoryNotebook.notes, notebook.notes);
  assert.equal(f.run.exploratoryNotebook.revision, 1);
  assert.equal(f.writes.length, 1);
  assert.equal(f.exports.get('own:note:note-1').state, 'rejected');
});

for (const change of ['replace', 'remove', 'delete', 'type']) test(`integration-created Jira reference is protected against ${change}`, async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [{ ...note(), ...manual }] };
  f.exports.set('own:note:note-1', { state: 'created', issueKey: manual.jiraIssueKey, issueUrl: manual.jiraIssueUrl });
  const notebook = structuredClone(f.run.exploratoryNotebook);
  if (change === 'replace') notebook.notes[0].jiraIssueKey = 'OTHER-1';
  if (change === 'remove') { delete notebook.notes[0].jiraIssueKey; delete notebook.notes[0].jiraIssueUrl; }
  if (change === 'delete') notebook.notes = [];
  if (change === 'type') notebook.notes[0].type = 'Pregunta';
  f.ctx.request.body.data = { notebook, expectedRevision: 0 };
  await assert.rejects(f.controller.exploration(f.ctx)); assert.equal(f.writes.length, 0);
});

test('reconciled automatic reference survives unrelated and functionality edits', async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [{ ...note(), ...manual }] };
  f.exports.set('own:note:note-1', { state: 'created', issueKey: manual.jiraIssueKey, issueUrl: manual.jiraIssueUrl });
  const notebook = structuredClone(f.run.exploratoryNotebook);
  notebook.notes[0].functionalityId = 'FUN-2'; notebook.notes[0].title = 'Updated finding';
  f.ctx.request.body.data = { notebook, expectedRevision: 0 };
  await f.controller.exploration(f.ctx);
  assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, manual.jiraIssueKey);
  assert.equal(f.run.exploratoryNotebook.notes[0].functionalityId, 'FUN-2');
});

for (const state of ['processing', 'uncertain', 'created']) test(`manual reference is not reconciliation of a ${state} integration claim`, async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [{ ...note(), ...manual }] };
  f.exports.set('own:note:note-1', { state, ...(state === 'created' ? { issueKey: 'AUTO-1', issueUrl: 'https://jira.example.test/browse/AUTO-1' } : {}) });
  const notebook = structuredClone(f.run.exploratoryNotebook); notebook.notes[0].functionalityId = 'FUN-2';
  f.ctx.request.body.data = { notebook, expectedRevision: 0 };
  await assert.rejects(f.controller.exploration(f.ctx), /pending Jira/i);
  assert.equal(f.writes.length, 0);
});

for (const mode of ['paused', 'completed-notebook', 'final-run', 'completed-run', 'viewer', 'foreign']) test(`new contract remains read-only for ${mode}`, async () => {
  const f = fixture(); f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  if (mode === 'paused') f.run.exploratoryNotebook.state = 'paused';
  if (mode === 'completed-notebook') f.run.exploratoryNotebook.state = 'completed';
  if (mode === 'final-run') f.run.status = 'final';
  if (mode === 'completed-run') f.run.status = 'completed';
  if (mode === 'viewer') f.memberships[0].organizationRole.code = 'viewer';
  if (mode === 'foreign') f.run.organization.documentId = 'X';
  Object.assign(f.ctx.request.body.data.notebook.notes[0], { title: '', functionalityId: 'FUN-2', ...manual });
  await assert.rejects(f.controller.exploration(f.ctx)); assert.equal(f.writes.length, 0);
});

test('untitled notes still enforce title length', async () => {
  const f = fixture(); f.ctx.request.body.data.notebook.notes[0].title = 'x'.repeat(256);
  await assert.rejects(f.controller.exploration(f.ctx));
  assert.equal(f.writes.length, 0);
});
