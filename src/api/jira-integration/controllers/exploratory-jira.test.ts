import assert from 'node:assert/strict';
import test from 'node:test';
import controller from './jira-integration';
import { setup, empty, note } from '../../../utils/exploration-test-fixture';
import { encryptToken, decryptToken } from '../../../utils/jira-crypto';
import { oauthAccountUid, jiraScopes } from '../../../utils/jira-oauth';

async function jiraFixture(action: (f: any) => Promise<void>) {
  const previousEnv = { ...process.env }, previousFetch = global.fetch, previousStrapi = (globalThis as any).strapi;
  const f = setup();
  for (const membership of f.memberships) membership.organization.status = 'active';
  f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  f.projects.pA.jiraIntegration = { site: 'https://example.atlassian.net', projectId: '100', issueTypeId: '200' };
  const originalDocuments = f.strapi.documents;
  f.strapi.documents = (uid: string) => ({ ...originalDocuments(uid), findFirst: async (input: any) => uid === 'api::project.project' ? f.projects.pA : originalDocuments(uid).findFirst(input) });
  const records = new Map<string, any>(), exportWrites: any[] = [], requests: any[] = [];
  let count = 0;
  const originalQuery = f.strapi.db.query;
  f.strapi.db.query = (uid: string) => uid.includes('jira-account') || uid.includes('jira-oauth') ? { findOne: async () => null }
    : uid.includes('jira-connection') ? { findOne: async () => ({ destination: f.projects.pA.jiraIntegration }) }
    : uid.includes('jira-export') ? {
      findOne: async ({ where }: any) => records.get(where.exportKey),
      create: async ({ data }: any) => { if (records.has(data.exportKey)) throw Error('duplicate'); const record = { ...data, id: ++count }; records.set(data.exportKey, record); exportWrites.push(data); return record; },
      update: async ({ where, data }: any) => { const record = [...records.values()].find(r => r.id === where.id); Object.assign(record, data); exportWrites.push(data); return record; },
      updateMany: async ({ where, data }: any) => { const record = [...records.values()].find(r => r.id === where.id && r.state === where.state); if (!record) return { count: 0 }; Object.assign(record, data); return { count: 1 }; },
    } : originalQuery(uid);
  Object.assign(process.env, { JIRA_ENABLE_WRITES: 'true', JIRA_SITE_URL: 'https://example.atlassian.net', JIRA_EMAIL: 'fake@example.test', JIRA_API_TOKEN: 'fake', JIRA_QA_USER_ID: '2' });
  delete process.env.JIRA_CLOUD_ID;
  global.fetch = (async (url: any, options: any) => { requests.push({ url: String(url), body: JSON.parse(options.body) }); return new Response(JSON.stringify({ key: 'TEST-123' }), { status: 201 }); }) as any;
  f.ctx = { state: { user: { id: 2 } }, params: { projectKey: 'PROJECT' }, request: { body: { data: { testRunId: 'own', exploratoryNoteId: 'note-1', title: 'Saved finding' } } } };
  try { await action({ ...f, records, requests, exportWrites }); }
  finally { global.fetch = previousFetch; (globalThis as any).strapi = previousStrapi; for (const k of Object.keys(process.env)) if (!(k in previousEnv)) delete process.env[k]; Object.assign(process.env, previousEnv); }
}

// Exercise the real credential resolver, including encrypted grants and refresh CAS.
// The ordinary notebook fixture serializes locks but does not simulate rollback.
async function oauthFixture(action: (f: any) => Promise<void>, refreshFails = false) {
  await jiraFixture(async f => {
    for (const key of Object.keys(process.env)) if (key.startsWith('JIRA_')) delete process.env[key];
    Object.assign(process.env, {
      JIRA_ENABLE_WRITES: 'true', JIRA_CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      JIRA_OAUTH_CLIENT_ID: 'unit-client', JIRA_OAUTH_CLIENT_SECRET: 'unit-secret',
      JIRA_OAUTH_REDIRECT_URI: 'https://qa.example.test/settings/integrations/jira/callback',
    });
    const account: any = {
      id: 1, userId: 2, state: 'active', revision: 'unit-revision', site: 'https://example.atlassian.net', cloudId: 'unit-cloud',
      refreshLock: null, lockExpiresAt: null, accountId: 'unit-account', accountName: 'Unit user',
      encryptedGrant: encryptToken(JSON.stringify({ accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 0, clientId: 'unit-client' }), 2),
    };
    const oauthWrites: any[] = [], oauthRequests: any[] = [];
    const query = f.strapi.db.query;
    f.strapi.db.query = (uid: string) => uid === oauthAccountUid ? {
      findOne: async () => structuredClone(account),
      updateMany: async ({ where, data }: any) => {
        const matches = Object.entries(where).every(([key, value]: any) => value?.$null ? account[key] == null : account[key] === value);
        if (!matches) return { count: 0 };
        oauthWrites.push({ tx: f.strapi.db.inTransaction(), fields: Object.keys(data) });
        Object.assign(account, data);
        return { count: 1 };
      },
    } : query(uid);
    const transaction = f.strapi.db.transaction;
    const restore = (target: any, snapshot: any) => {
      for (const key of Object.keys(target)) delete target[key];
      Object.assign(target, snapshot);
    };
    f.strapi.db.transaction = (callback: any) => transaction(async (tx: any) => {
      const savedAccount = structuredClone(account), savedRun = structuredClone(f.run), savedRecords = structuredClone([...f.records]);
      try { return await callback(tx); }
      catch (error) {
        restore(account, savedAccount); restore(f.run, savedRun);
        f.records.clear(); for (const [key, record] of savedRecords) f.records.set(key, record);
        throw error;
      }
    });
    global.fetch = (async (url: any) => {
      oauthRequests.push({ url: String(url), tx: f.strapi.db.inTransaction() });
      if (String(url) === 'https://auth.atlassian.com/oauth/token') return new Response(JSON.stringify(refreshFails ? {} : {
        access_token: 'rotated-access', refresh_token: 'rotated-refresh', expires_in: 3600, token_type: 'Bearer',
      }), { status: refreshFails ? 400 : 200 });
      assert.equal(String(url), 'https://api.atlassian.com/oauth/token/accessible-resources', 'no issue POST expected');
      return new Response(JSON.stringify([{ id: 'unit-cloud', url: account.site, name: 'Unit site', scopes: jiraScopes }]), { status: 200 });
    }) as any;
    await action({ ...f, account, oauthWrites, oauthRequests });
  });
}

test('OAuth rotation survives exploratory title validation rollback', async () => {
  await oauthFixture(async f => {
    const before = structuredClone(f.run.exploratoryNotebook);
    f.ctx.request.body.data.title = '   ';
    await assert.rejects(controller.createIssue(f.ctx), { name: 'ValidationError' });
    const grant = JSON.parse(decryptToken(f.account.encryptedGrant, 2));
    assert.ok(grant.accessToken === 'rotated-access' && grant.refreshToken === 'rotated-refresh', 'rotated grant must remain durable after notebook rollback');
    assert.equal(f.account.refreshLock, null);
    assert.equal(f.oauthRequests.length, 2);
    assert.ok(f.oauthWrites.every((write: any) => !write.tx), 'OAuth writes must not enlist in notebook transaction');
    assert.ok(f.oauthRequests.every((request: any) => !request.tx));
    assert.equal(f.records.size, 0); assert.equal(f.exportWrites.length, 0); assert.equal(f.writes.length, 0);
    assert.deepEqual(f.run.exploratoryNotebook, before);
    assert.equal(f.ctx.body, undefined);
  });
});

test('OAuth refresh failure persists reconnect despite exploratory rollback', async () => {
  await oauthFixture(async f => {
    const before = structuredClone(f.run.exploratoryNotebook);
    await assert.rejects(controller.createIssue(f.ctx), /Reconecta tu cuenta/);
    assert.equal(f.account.state, 'reconnect');
    assert.equal(f.account.encryptedGrant, null);
    assert.equal(f.account.refreshLock, null);
    assert.equal(f.account.accountId, null); assert.equal(f.account.accountName, null);
    assert.equal(f.oauthRequests.length, 1);
    assert.ok(f.oauthWrites.every((write: any) => !write.tx));
    assert.equal(f.records.size, 0); assert.equal(f.writes.length, 0);
    assert.deepEqual(f.run.exploratoryNotebook, before);
    assert.equal(f.ctx.body, undefined);
  }, true);
});

for (const [label, mutate] of [
  ['project role', (f: any) => { f.memberships[0].organizationRole.code = 'viewer'; }],
  ['foreign project', (f: any) => { f.run.project = f.projects.pA2; }],
  ['foreign organization', (f: any) => { f.run.organization.documentId = 'X'; }],
  ['final run', (f: any) => { f.run.status = 'final'; }],
  ['paused run', (f: any) => { f.run.exploratoryNotebook.state = 'paused'; }],
  ['non-exploratory run', (f: any) => { f.run.testType = 'functional'; }],
] as const) test(`OAuth never refreshes before exploratory authorization (${label})`, async () => {
  await oauthFixture(async f => {
    mutate(f);
    const account = structuredClone(f.account);
    await assert.rejects(controller.createIssue(f.ctx));
    assert.equal(f.oauthRequests.length, 0); assert.equal(f.oauthWrites.length, 0);
    assert.deepEqual(f.account, account);
    assert.equal(f.records.size, 0); assert.equal(f.writes.length, 0);
  });
});

for (const change of ['project', 'role', 'paused', 'manual reference']) test(`OAuth refresh gap rechecks fresh exploratory ${change} before claim`, async () => {
  await oauthFixture(async f => {
    const fetch = global.fetch;
    global.fetch = (async (...args: Parameters<typeof fetch>) => {
      const response = await fetch(...args);
      if (String(args[0]).includes('accessible-resources')) {
        if (change === 'project') f.run.project = f.projects.pA2;
        else if (change === 'role') f.memberships[0].organizationRole.code = 'viewer';
        else if (change === 'paused') f.run.exploratoryNotebook.state = 'paused';
        else f.run.exploratoryNotebook.notes[0].jiraIssueKey = 'MANUAL-9';
      }
      return response;
    }) as any;
    await assert.rejects(controller.createIssue(f.ctx));
    assert.equal(f.oauthRequests.length, 2);
    assert.ok(JSON.parse(decryptToken(f.account.encryptedGrant, 2)).refreshToken === 'rotated-refresh');
    assert.equal(f.records.size, 0); assert.equal(f.exportWrites.length, 0); assert.equal(f.writes.length, 0);
    assert.equal(f.run.exploratoryNotebook.revision, 0);
    assert.equal(f.ctx.body, undefined);
  });
});

for (const [label, mutate] of [
  ['other project', (f: any) => { f.run.project = f.projects.pA2; }],
  ['other organization', (f: any) => { f.run.organization.documentId = 'X'; }],
  ['viewer', (f: any) => { f.memberships[0].organizationRole.code = 'viewer'; }],
  ['missing note', (f: any) => { f.ctx.request.body.data.exploratoryNoteId = 'missing'; }],
  ['not Bug', (f: any) => { f.run.exploratoryNotebook.notes[0].type = 'Correcto'; }],
  ['case and note', (f: any) => { f.ctx.request.body.data.testCaseId = 'case'; }],
  ['final run', (f: any) => { f.run.status = 'final'; }],
  ['paused run', (f: any) => { f.run.exploratoryNotebook.state = 'paused'; }],
] as const) test(`rejects exploratory export ${label} before all effects`, async () => {
  await jiraFixture(async f => {
    mutate(f);
    await assert.rejects(controller.createIssue(f.ctx));
    assert.equal(f.requests.length, 0); assert.equal(f.writes.length, 0); assert.equal(f.exportWrites.length, 0);
  });
});

for (const state of ['absent', 'rejected', 'created']) {
  for (const refs of [
    { jiraIssueKey: 'MANUAL-9' },
    { jiraIssueKey: 'TEST-123', jiraIssueUrl: 'https://example.atlassian.net/browse/TEST-123' },
  ]) test(`manual exploratory Jira reference rejects before effects (${state}, ${refs.jiraIssueKey})`, async () => {
    await jiraFixture(async f => {
      Object.assign(f.run.exploratoryNotebook.notes[0], refs);
      if (state !== 'absent') f.records.set('own:note:note-1', {
        id: 1, state, projectId: 'pA', organizationId: 'A',
        ...(state === 'created' ? { issueKey: 'AUTO-1', issueUrl: 'https://example.atlassian.net/browse/AUTO-1' } : {}),
      });
      const before = structuredClone(f.run.exploratoryNotebook);
      const records = structuredClone([...f.records]);
      const [outcome] = await Promise.allSettled([controller.createIssue(f.ctx)]);
      assert.equal(f.requests.length, 0, 'manual references must never contact Jira');
      assert.deepEqual([...f.records], records, 'manual references must not create or claim exports');
      assert.equal(f.exportWrites.length, 0);
      assert.equal(f.writes.length, 0);
      assert.deepEqual(f.run.exploratoryNotebook, before);
      assert.equal(outcome.status, 'rejected');
      if (outcome.status === 'rejected') assert.equal(outcome.reason.name, 'ValidationError');
    });
  });
}

test('Jira persistence rereads fresh notebook and advances revision without losing concurrent notes', async () => {
  await jiraFixture(async f => {
    const fetch = global.fetch;
    global.fetch = (async (...args: any[]) => {
      const notebook = structuredClone(f.run.exploratoryNotebook);
      notebook.notes.push({ ...note(), id: 'note-2', type: 'Observación' });
      const save = { state: f.ctx.state, params: { documentId: 'own' }, request: { body: { data: { notebook, expectedRevision: 0 } } } };
      await f.controller.exploration(save);
      return fetch(...args as Parameters<typeof fetch>);
    }) as any;
    await controller.createIssue(f.ctx);
    assert.equal(f.run.exploratoryNotebook.revision, 2);
    assert.equal(f.run.exploratoryNotebook.notes.length, 2);
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, 'TEST-123');
    const stale = { state: f.ctx.state, params: { documentId: 'own' }, request: { body: { data: { notebook: { ...empty(), notes: [note()] }, expectedRevision: 0 } } } };
    const before = f.writes.length;
    await assert.rejects(f.controller.exploration(stale), { status: 409 });
    assert.equal(f.writes.length, before);
  });
});

for (const state of ['processing', 'uncertain', 'created']) test(`unlinked ${state} export protects original note from deletion`, async () => {
  await jiraFixture(async f => {
    f.records.set('own:note:note-1', { id: 1, state, projectId: 'pA', organizationId: 'A' });
    const notebook = { ...empty(), notes: [] };
    const save = { state: f.ctx.state, params: { documentId: 'own' }, request: { body: { data: { notebook, expectedRevision: 0 } } } };
    await assert.rejects(f.controller.exploration(save));
    assert.equal(f.writes.length, 0);
  });
});

for (const state of ['processing', 'uncertain', 'created']) test(`unlinked ${state} claim blocks source edits and completion but permits unrelated notes`, async () => {
  await jiraFixture(async f => {
    f.records.set('own:note:note-1', { id: 1, state, projectId: 'pA', organizationId: 'A' });
    for (const change of ['source', 'completion']) {
      const notebook = structuredClone(f.run.exploratoryNotebook);
      if (change === 'source') notebook.notes[0].title = 'Changed source';
      else notebook.state = 'completed';
      const save = { state: f.ctx.state, params: { documentId: 'own' }, request: { body: { data: { notebook, expectedRevision: 0 } } } };
      await assert.rejects(f.controller.exploration(save), /pending Jira/i);
      assert.equal(f.writes.length, 0);
    }
    const notebook = structuredClone(f.run.exploratoryNotebook);
    notebook.notes.push({ ...note(), id: 'unrelated', type: 'Pregunta' });
    await f.controller.exploration({ state: f.ctx.state, params: { documentId: 'own' }, request: { body: { data: { notebook, expectedRevision: 0 } } } });
    assert.equal(f.run.exploratoryNotebook.revision, 1);
    assert.equal(f.run.exploratoryNotebook.notes[1].id, 'unrelated');
  });
});

test('simultaneous exploratory Jira requests create at most one issue', async () => {
  await jiraFixture(async f => {
    const outcomes = await Promise.allSettled([controller.createIssue(f.ctx), controller.createIssue(structuredClone(f.ctx))]);
    assert.ok(outcomes.some(o => o.status === 'fulfilled'));
    // The second caller may replay a completed link or observe processing;
    // either outcome is safe provided only one external issue was created.
    assert.equal(f.requests.length, 1);
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, 'TEST-123');
    assert.equal(f.run.exploratoryNotebook.revision, 1);
    assert.equal(f.records.size, 1);
  });
});

test('uncertain exploratory sends are durable and cannot be retried', async () => {
  await jiraFixture(async f => {
    let calls = 0;
    global.fetch = (async () => { calls++; throw Error('lost response'); }) as any;
    await assert.rejects(controller.createIssue(f.ctx), /No se pudo confirmar/);
    assert.equal(f.records.get('own:note:note-1').state, 'uncertain');
    await assert.rejects(controller.createIssue(f.ctx), /incierto/);
    assert.equal(calls, 1);
    assert.equal(f.run.exploratoryNotebook.revision, 0);
  });
});

test('rejected exploratory sends retry once from the durable claim outside a transaction', async () => {
  await jiraFixture(async f => {
    let calls = 0;
    global.fetch = (async () => {
      calls++;
      assert.equal(f.strapi.db.inTransaction(), false, 'the claim transaction must finish before POST');
      assert.equal(f.records.get('own:note:note-1').state, 'processing');
      if (calls === 1) return new Response('{}', { status: 400 });
      return new Response(JSON.stringify({ key: 'TEST-123' }), { status: 201 });
    }) as any;
    await assert.rejects(controller.createIssue(f.ctx));
    assert.equal(f.records.get('own:note:note-1').state, 'rejected');
    await controller.createIssue(f.ctx);
    assert.equal(calls, 2);
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, 'TEST-123');
  });
});

test('created export recovers a failed notebook link without creating another issue', async () => {
  await jiraFixture(async f => {
    const documents = f.strapi.documents;
    let fail = true;
    f.strapi.documents = (uid: string) => ({ ...documents(uid), update: async (input: any) => {
      if (uid === 'api::test-run.test-run' && fail) { fail = false; throw Error('synthetic persistence failure'); }
      return documents(uid).update(input);
    } });
    await assert.rejects(controller.createIssue(f.ctx), /synthetic persistence/);
    assert.equal(f.records.get('own:note:note-1').state, 'created');
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, undefined);
    await controller.createIssue(f.ctx);
    assert.equal(f.requests.length, 1);
    assert.equal(f.run.exploratoryNotebook.revision, 1);
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, 'TEST-123');
  });
});

for (const entry of [
  { projectId: 'pA2', organizationId: 'A', issueUrl: 'https://example.atlassian.net/browse/TEST-123' },
  { projectId: 'pA', organizationId: 'X', issueUrl: 'https://example.atlassian.net/browse/TEST-123' },
  { projectId: 'pA', organizationId: 'A', issueUrl: 'https://foreign.atlassian.net/browse/TEST-123' },
  { projectId: 'pA', organizationId: 'A', issueUrl: 'javascript:alert(1)' },
]) test(`never replays a foreign or unsafe Jira origin ${entry.issueUrl}/${entry.organizationId}/${entry.projectId}`, async () => {
  await jiraFixture(async f => {
    f.records.set('own:note:note-1', { id: 1, state: 'created', issueKey: 'TEST-123', ...entry });
    await assert.rejects(controller.createIssue(f.ctx));
    assert.equal(f.writes.length, 0); assert.equal(f.requests.length, 0);
  });
});

test('saved exploratory Bug creates one issue and links the exact note without result writes', async () => {
  await jiraFixture(async f => {
    await controller.createIssue(f.ctx);
    assert.equal(f.ctx.body.data.key, 'TEST-123');
    assert.equal(f.run.exploratoryNotebook.notes[0].jiraIssueKey, 'TEST-123');
    assert.equal(f.run.exploratoryNotebook.revision, 1);
    assert.ok(f.writes.every((w: any) => w.uid === 'api::test-run.test-run' && w.tx));
    assert.deepEqual(f.run.results, [{ documentId: 'historical' }]);
    await controller.createIssue(f.ctx);
    assert.equal(f.requests.length, 1);
    assert.equal(f.run.exploratoryNotebook.revision, 1);
  });
});
