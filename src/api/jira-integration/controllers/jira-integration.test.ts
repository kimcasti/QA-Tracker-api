import assert from 'node:assert/strict';
import { test } from 'node:test';
import controller from './jira-integration';
import { encryptToken } from '../../../utils/jira-crypto';

test('disabled creation rejects before database access or any external request', async () => {
  const previous = process.env.JIRA_ENABLE_WRITES;
  delete process.env.JIRA_ENABLE_WRITES;
  try { await assert.rejects(controller.createIssue({}), /deshabilitado/); }
  finally { if (previous === undefined) delete process.env.JIRA_ENABLE_WRITES; else process.env.JIRA_ENABLE_WRITES = previous; }
});

test('title-only creation saves link once; attachment failure and retry never duplicate a ticket', async () => {
  const previousEnv = { ...process.env };
  const originalFetch = global.fetch;
  const originalStrapi = (global as any).strapi;
  const externalCalls: string[] = [];
  const saved: any[] = [];
  let record: any;
  const project = { documentId: 'project', organization: { documentId: 'org' }, jiraIntegration: { site: 'https://example.atlassian.net', userId: 2, projectId: '100', issueTypeId: '200' } };
  (global as any).strapi = {
    documents: (uid: string) => ({
      findFirst: async () => uid.includes('test-run-result') ? { documentId: 'result' } : project,
      findMany: async () => [{ isActive: true, organization: { documentId: 'org', status: 'active' }, organizationRole: { code: 'owner' } }],
      update: async value => { saved.push(value); return value; },
    }),
    db: { query: (uid: string) => uid.includes('jira-account') || uid.includes('jira-oauth') ? { findOne: async () => null } : uid.includes('jira-connection') ? { findOne: async () => ({ destination: project.jiraIntegration }) } : ({
      findOne: async () => record,
      create: async ({ data }) => { if (record) throw new Error('duplicate'); record = { id: 1, ...data }; return record; },
      update: async ({ data }) => { record = { ...record, ...data }; return record; },
    }) },
  };
  Object.assign(process.env, { JIRA_ENABLE_WRITES: 'true', JIRA_SITE_URL: 'https://example.atlassian.net', JIRA_EMAIL: 'fake@example.com', JIRA_API_TOKEN: 'fake', JIRA_QA_USER_ID: '2' });
  delete process.env.JIRA_CLOUD_ID;
  global.fetch = (async (url, options) => {
    externalCalls.push(String(url));
    if (String(url).endsWith('/attachments')) return new Response('{}', { status: 403 });
    const body = JSON.parse(String(options.body));
    assert.equal(body.fields.summary, 'Prueba controlada');
    assert.deepEqual(body.fields.project, { id: '100' });
    assert.deepEqual(body.fields.issuetype, { id: '200' });
    assert.equal(body.fields.description, undefined);
    return new Response(JSON.stringify({ key: 'LPAS-123' }), { status: 201 });
  }) as typeof fetch;
  const ctx: any = { state: { user: { id: 2 } }, params: { projectKey: 'LPAS' }, request: { body: { data: { title: 'Prueba controlada', testRunId: 'run', testCaseId: 'case', evidenceImage: 'data:image/png;base64,aGVsbG8=' } } } };
  try {
    await controller.createIssue(ctx);
    assert.equal(ctx.body.data.key, 'LPAS-123');
    assert.match(ctx.body.data.warning, /captura/);
    assert.equal(saved[0].data.bugLink, 'https://example.atlassian.net/browse/LPAS-123');
    await controller.createIssue(ctx);
    assert.equal(externalCalls.filter(url => url.endsWith('/issue')).length, 1);
    assert.equal(externalCalls.length, 2);
    assert.equal(record.state, 'created');
    record = undefined;
    let uncertainCalls = 0;
    global.fetch = (async () => { uncertainCalls++; throw new Error('Connection lost after request'); }) as typeof fetch;
    await assert.rejects(controller.createIssue(ctx), /No se pudo confirmar/);
    assert.equal(record.state, 'uncertain');
    await assert.rejects(controller.createIssue(ctx), /incierto/);
    assert.equal(uncertainCalls, 1);
  } finally {
    global.fetch = originalFetch;
    (global as any).strapi = originalStrapi;
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
  }
});

// Member-scoped credentials against a destination saved by someone else.
const SITE = 'https://example.atlassian.net';
const encryptionTestKey = Buffer.alloc(32, 9).toString('base64');

async function withScenario(options: { role: string; userId?: number; account?: { site: string } | null; destination?: any | null; legacyUserId?: string }, run: (env: { ctx: any; calls: { url: string; auth: string }[]; exports: any[]; ctrl: typeof controller }) => Promise<void>) {
  const previousEnv = { ...process.env };
  const originalFetch = global.fetch;
  const originalStrapi = (global as any).strapi;
  const userId = options.userId ?? 7;
  const calls: { url: string; auth: string }[] = [];
  const exports: any[] = [];
  const destination = options.destination === undefined ? { site: SITE, userId: 2, projectId: '100', issueTypeId: '200' } : options.destination;
  const project = { documentId: 'project', organization: { documentId: 'org' } };
  Object.assign(process.env, { JIRA_ENABLE_WRITES: 'true', JIRA_CREDENTIALS_ENCRYPTION_KEY: encryptionTestKey });
  delete process.env.JIRA_CLOUD_ID;
  for (const name of ['JIRA_SITE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JIRA_QA_USER_ID']) delete process.env[name];
  if (options.legacyUserId) Object.assign(process.env, { JIRA_SITE_URL: SITE, JIRA_EMAIL: 'owner@example.com', JIRA_API_TOKEN: 'owner-token', JIRA_QA_USER_ID: options.legacyUserId });
  const row = options.account ? { id: 1, userId, enabled: true, site: options.account.site, email: 'member@example.com', cloudId: null, encryptedToken: encryptToken('member-token', userId) } : null;
  (global as any).strapi = {
    documents: (uid: string) => ({
      findFirst: async () => uid.includes('test-run-result') ? { documentId: 'result' } : project,
      findMany: async () => [{ isActive: true, organization: { documentId: 'org', status: 'active' }, organizationRole: { code: options.role } }],
      update: async value => value,
    }),
    db: { query: (uid: string) => uid.includes('jira-oauth') ? { findOne: async () => null }
      : uid.includes('jira-account') ? { findOne: async () => row }
      : uid.includes('jira-connection') ? { findOne: async () => (destination ? { destination } : null) }
      : { findOne: async () => exports[0], create: async ({ data }) => { const created = { id: exports.length + 1, ...data }; exports.push(created); return created; },
          update: async ({ data }) => { exports[0] = { ...exports[0], ...data }; return exports[0]; } } },
  };
  global.fetch = (async (url, options) => {
    calls.push({ url: String(url), auth: String((options?.headers as any)?.Authorization) });
    return new Response(JSON.stringify({ key: 'LPAS-7' }), { status: 201 });
  }) as typeof fetch;
  const ctx: any = { state: { user: { id: userId } }, params: { projectKey: 'LPAS' }, request: { body: { data: { title: 'Fallo de login', testRunId: 'run', testCaseId: 'case' } } } };
  try { await run({ ctx, calls, exports, ctrl: controller }); }
  finally {
    global.fetch = originalFetch;
    (global as any).strapi = originalStrapi;
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
  }
}

test('a qa-engineer with their own account creates a ticket against a destination saved by another user', async () => {
  await withScenario({ role: 'qa-engineer', account: { site: SITE }, legacyUserId: '2' }, async ({ ctx, calls, exports, ctrl }) => {
    await ctrl.createIssue(ctx);
    const issueCalls = calls.filter(call => call.url.endsWith('/rest/api/3/issue'));
    assert.equal(issueCalls.length, 1);
    assert.equal(issueCalls[0].auth, `Basic ${Buffer.from('member@example.com:member-token').toString('base64')}`);
    assert.notEqual(issueCalls[0].auth, `Basic ${Buffer.from('owner@example.com:owner-token').toString('base64')}`);
    assert.equal(exports.length, 1);
    assert.equal(exports[0].state, 'created');
    assert.equal(exports[0].userId, 7);
    assert.equal(ctx.body.data.key, 'LPAS-7');
    assert.equal(ctx.body.data.url, `${SITE}/browse/LPAS-7`);
  });
});

test('a qa-engineer without any credential is sent to Mis integraciones before any Jira call or export record', async () => {
  await withScenario({ role: 'qa-engineer', account: null, legacyUserId: '2' }, async ({ ctx, calls, exports, ctrl }) => {
    await assert.rejects(ctrl.createIssue(ctx), error => error.name === 'ValidationError' && /Mis integraciones/.test(error.message));
    assert.equal(calls.length, 0);
    assert.equal(exports.length, 0);
  });
});

test('an account on a different site than the destination is rejected before any Jira call or export record', async () => {
  await withScenario({ role: 'qa-engineer', account: { site: 'https://otro.atlassian.net' } }, async ({ ctx, calls, exports, ctrl }) => {
    await assert.rejects(ctrl.createIssue(ctx), error => error.name === 'ValidationError' && error.message === `Tu cuenta de Jira está conectada a otro sitio. Este proyecto envía a ${SITE}; reconecta tu cuenta con ese sitio en Mis integraciones.`);
    assert.equal(calls.length, 0);
    assert.equal(exports.length, 0);
  });
});

test('a project without destination is rejected before any Jira call or export record', async () => {
  await withScenario({ role: 'qa-engineer', account: { site: SITE }, destination: null }, async ({ ctx, calls, exports, ctrl }) => {
    await assert.rejects(ctrl.createIssue(ctx), error => error.name === 'ValidationError' && error.message === 'Este proyecto aún no tiene destino de Jira. Pide a un propietario o QA Lead que lo configure.');
    assert.equal(calls.length, 0);
    assert.equal(exports.length, 0);
  });
});

test('role errors say what the role cannot do: manager cannot use status or createIssue, qa-engineer cannot configure', async () => {
  await withScenario({ role: 'manager', account: { site: SITE } }, async ({ ctx, calls, exports, ctrl }) => {
    const createReports = (error: any) => error.name === 'ForbiddenError' && error.message === 'Tu rol en esta organización no permite crear reportes en Jira.';
    await assert.rejects(ctrl.status(ctx), createReports);
    await assert.rejects(ctrl.createIssue(ctx), createReports);
    assert.equal(calls.length, 0);
    assert.equal(exports.length, 0);
  });
  await withScenario({ role: 'qa-engineer', account: { site: SITE } }, async ({ ctx, calls, ctrl }) => {
    ctx.request.body = { data: { projectId: '100', issueTypeId: '200' } };
    await assert.rejects(ctrl.configure(ctx), error => error.name === 'ForbiddenError' && error.message === 'Tu rol en esta organización no permite configurar el destino de Jira.');
    assert.equal(calls.length, 0);
  });
});
