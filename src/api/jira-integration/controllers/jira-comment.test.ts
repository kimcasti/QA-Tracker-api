import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import controller from './jira-integration';
import { setup, empty, note } from '../../../utils/exploration-test-fixture';

const SITE = 'https://example.atlassian.net';
const SEND = '3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f';
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 1)]);
const TICKET_404 = 'No encontramos ese ticket en Jira o tu cuenta no puede verlo.';
type Call = { url: string; method: string; body: any; timeout?: number };
type Options = { role?: string; run?: any; destination?: any | null; account?: any; writes?: boolean };

async function scenario(options: Options, action: (f: any) => Promise<void>) {
  const previousEnv = { ...process.env }, previousFetch = global.fetch, previousStrapi = (globalThis as any).strapi;
  const dir = mkdtempSync(join(tmpdir(), 'jira-comment-'));
  const calls: Call[] = [], logs: string[] = [], rows = new Map<string, any>();
  let count = 0;
  const destination = options.destination === undefined ? { site: SITE, projectId: '100', issueTypeId: '200' } : options.destination;
  const project = { documentId: 'project', organization: { documentId: 'org' } };
  const run = options.run || { documentId: 'run1', testType: 'exploratory', status: 'draft', project: { documentId: 'project' }, organization: { documentId: 'org' } };
  const memberships = [{ isActive: true, organization: { documentId: 'org', status: 'active' }, organizationRole: { code: options.role || 'qa-engineer' } }];
  (globalThis as any).strapi = {
    documents: (uid: string) => ({
      findFirst: async () => project,
      findMany: async () => memberships,
      findOne: async ({ documentId }: any) => uid.includes('test-run') && documentId === run.documentId ? run : null,
    }),
    db: { query: (uid: string) => uid.includes('jira-account') || uid.includes('jira-oauth') ? { findOne: async () => null }
      : uid.includes('jira-connection') ? { findOne: async () => (destination ? { destination } : null) }
      : {
        findOne: async ({ where }: any) => { await Promise.resolve(); return rows.get(where.exportKey) || null; },
        create: async ({ data }: any) => { if (rows.has(data.exportKey)) throw new Error('duplicate'); const row = { id: ++count, updatedAt: new Date(2026, 0, count), ...data }; rows.set(data.exportKey, row); return row; },
        update: async ({ where, data }: any) => { const row = [...rows.values()].find(r => r.id === where.id); Object.assign(row, data); return row; },
        updateMany: async ({ where, data }: any) => { const row = [...rows.values()].find(r => r.id === where.id && r.state === where.state); if (!row) return { count: 0 }; Object.assign(row, data); return { count: 1 }; },
        findMany: async ({ where, limit }: any) => [...rows.values()].filter(r => r.state === where.state && r.projectId === where.projectId && r.organizationId === where.organizationId && r.exportKey.startsWith(where.exportKey.$startsWith)).reverse().slice(0, limit),
      } },
  };
  Object.assign(process.env, { JIRA_ENABLE_WRITES: options.writes === false ? 'false' : 'true', JIRA_SITE_URL: options.account?.site || SITE, JIRA_EMAIL: 'secret-user@example.test', JIRA_API_TOKEN: 'secret-token', JIRA_QA_USER_ID: '2' });
  delete process.env.JIRA_CLOUD_ID;
  const originalLog = [console.log, console.error, console.warn];
  for (const name of ['log', 'error', 'warn'] as const) console[name] = (...args: any[]) => { logs.push(args.join(' ')); };
  const handlers: { attach: (n: number) => Response; comment: (n: number) => Response; issue: () => Response } = {
    attach: () => new Response(JSON.stringify([{ id: '1' }]), { status: 200 }),
    comment: () => new Response(JSON.stringify({ id: '10042' }), { status: 201 }),
    issue: () => new Response(JSON.stringify({ key: 'ABC-7', fields: { summary: 'Login falla', status: { name: 'En curso' }, project: { key: 'ABC', name: 'Alfa' } } }), { status: 200 }),
  };
  let attachCount = 0, commentCount = 0;
  global.fetch = (async (url: any, init: any) => {
    const target = String(url);
    calls.push({ url: target, method: init?.method || 'GET', body: init?.body, timeout: undefined });
    if (target.endsWith('/attachments')) return handlers.attach(++attachCount);
    if (target.endsWith('/comment')) return handlers.comment(++commentCount);
    return handlers.issue();
  }) as typeof fetch;
  const file = (bytes: Buffer, name = 'Exploración.pdf') => {
    const filepath = join(dir, `${Math.random().toString(36).slice(2)}.tmp`);
    writeFileSync(filepath, bytes);
    return { filepath, size: bytes.length, originalFilename: name, mimetype: 'application/pdf' };
  };
  const ctx = (extra: { body?: any; files?: any; key?: string } = {}): any => ({
    state: { user: { id: 2 } }, params: { projectKey: 'LPAS', issueKey: extra.key ?? 'abc-7' }, query: {},
    request: { body: { testRunId: 'run1', sendId: SEND, comment: 'Resumen\n- uno', ...extra.body }, files: extra.files },
  });
  try { await action({ calls, rows, run, handlers, file, ctx, logs, dir, memberships, destination: () => destination }); }
  finally {
    global.fetch = previousFetch; (globalThis as any).strapi = previousStrapi;
    [console.log, console.error, console.warn] = originalLog as any;
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
    rmSync(dir, { recursive: true, force: true });
  }
}

const row = (f: any) => [...f.rows.values()][0];
const steps = (f: any) => f.calls.map((c: Call) => c.url.endsWith('/attachments') ? 'attach' : c.url.endsWith('/comment') ? 'comment' : 'issue');
const rejection = (pattern: RegExp, code?: string) => (error: any) => error.name === 'ApplicationError' && pattern.test(error.message) && (!code || error.details?.code === code);

test('attaches the PDF first, then comments, and stores the result without schema changes', async () => {
  await scenario({}, async f => {
    const upload = f.file(PDF, '../../etc/Exploración "Q4".pdf');
    const ctx = f.ctx({ files: { files: upload } });
    await controller.commentIssue(ctx);
    assert.deepEqual(steps(f), ['attach', 'comment']);
    assert.match(f.calls[0].url, /\/rest\/api\/3\/issue\/ABC-7\/attachments$/);
    const sent = f.calls[0].body.get('file');
    assert.equal(sent.name, 'Exploración Q4.pdf');
    assert.equal(sent.type, 'application/pdf');
    const adf = JSON.parse(f.calls[1].body).body;
    assert.equal(adf.type, 'doc');
    assert.deepEqual(adf.content[0].content[0].marks, [{ type: 'strong' }]);
    assert.equal(adf.content[1].type, 'bulletList');
    assert.deepEqual(ctx.body, { data: { key: 'ABC-7', url: `${SITE}/browse/ABC-7?focusedCommentId=10042`, commentId: '10042', attachment: true, warning: null } });
    assert.equal(row(f).exportKey, `run1:comment:ABC-7:${SEND}`);
    assert.equal(row(f).state, 'created');
    assert.ok(row(f).exportKey.length <= 255);
    assert.equal(existsSync(upload.filepath), false, 'temp file removed');
  });
});

test('a comment without a file skips the attachment call', async () => {
  await scenario({}, async f => {
    const ctx = f.ctx();
    await controller.commentIssue(ctx);
    assert.deepEqual(steps(f), ['comment']);
    assert.equal(ctx.body.data.attachment, false);
  });
});

test('finished exploratory runs are accepted (read-only for the notebook)', async () => {
  await scenario({ run: { documentId: 'run1', testType: 'exploratory', status: 'final', exploratoryNotebook: { state: 'completed' }, project: { documentId: 'project' }, organization: { documentId: 'org' } } }, async f => {
    await controller.commentIssue(f.ctx());
    assert.deepEqual(steps(f), ['comment']);
  });
});

test('the same sendId completed returns the stored result without calling Jira', async () => {
  await scenario({}, async f => {
    const first = f.ctx({ files: { files: f.file(PDF) } });
    await controller.commentIssue(first);
    f.calls.length = 0;
    const again = f.ctx({ files: { files: f.file(PDF) } });
    await controller.commentIssue(again);
    assert.equal(f.calls.length, 0);
    assert.deepEqual(again.body, first.body);
  });
});

test('simultaneous sends with one sendId reach Jira once and the other is told it is in progress', async () => {
  await scenario({}, async f => {
    const results = await Promise.allSettled([controller.commentIssue(f.ctx()), controller.commentIssue(f.ctx()), controller.commentIssue(f.ctx())]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    for (const r of results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]) { assert.equal(r.reason.message, 'Este envío está en curso.'); assert.equal(r.reason.details.code, 'JIRA_SEND_IN_PROGRESS'); }
    assert.equal(steps(f).filter((s: string) => s === 'comment').length, 1);
  });
});

test('a processing record answers "Este envío está en curso." without calling Jira', async () => {
  await scenario({}, async f => {
    f.rows.set(`run1:comment:ABC-7:${SEND}`, { id: 1, exportKey: `run1:comment:ABC-7:${SEND}`, projectId: 'project', organizationId: 'org', userId: 2, state: 'processing' });
    await assert.rejects(controller.commentIssue(f.ctx()), rejection(/^Este envío está en curso\.$/, 'JIRA_SEND_IN_PROGRESS'));
    assert.equal(f.calls.length, 0);
  });
});

for (const status of [400, 401, 403, 404, 413, 422, 429]) {
  test(`attachment rejected with ${status}: no comment, rejected state and retry with the same sendId`, async () => {
    await scenario({}, async f => {
      f.handlers.attach = n => n === 1 ? new Response('{"secret":"jira-body"}', { status }) : new Response(JSON.stringify([{ id: '1' }]), { status: 200 });
      await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), (error: any) => {
        assert.equal(error.name, 'ApplicationError');
        assert.deepEqual(status === 404 ? error.details : { code: error.details.code, attachment: error.details.attachment }, { code: 'JIRA_SEND_REJECTED', attachment: false });
        assert.doesNotMatch(error.message, /jira-body|secret-token|Resumen/);
        if (status === 413) assert.equal(error.message, 'Jira no acepta un archivo de este tamaño.');
        if (status === 404) assert.equal(error.message, TICKET_404);
        return true;
      });
      assert.deepEqual(steps(f), ['attach']);
      assert.equal(row(f).state, 'rejected');
      assert.equal(row(f).attachmentState, 'none');
      const retry = f.ctx({ files: { files: f.file(PDF) } });
      await controller.commentIssue(retry);
      assert.deepEqual(steps(f), ['attach', 'attach', 'comment']);
      assert.equal(row(f).state, 'created');
      assert.equal(retry.body.data.attachment, true);
    });
  });
}

for (const [label, fail] of [['5xx', () => new Response('boom', { status: 503 })], ['network', () => { throw new TypeError('fetch failed'); }], ['timeout', () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }]] as const) {
  test(`attachment ${label}: uncertain, blocked and no automatic retry`, async () => {
    await scenario({}, async f => {
      f.handlers.attach = fail as any;
      await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), rejection(/Revisa el ticket en Jira antes de volver a enviarlo/, 'JIRA_SEND_UNCERTAIN'));
      assert.deepEqual(steps(f), ['attach']);
      assert.equal(row(f).state, 'uncertain');
      await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), rejection(/Revisa el ticket en Jira/, 'JIRA_SEND_UNCERTAIN'));
      assert.deepEqual(steps(f), ['attach']);
    });
  });
}

test('comment rejected after the PDF was uploaded: retry only comments and says the PDF is already there', async () => {
  await scenario({}, async f => {
    f.handlers.comment = n => n === 1 ? new Response('{"detail":"jira-body"}', { status: 400 }) : new Response(JSON.stringify({ id: '77' }), { status: 201 });
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), rejection(/El PDF ya está en el ticket/, 'JIRA_SEND_REJECTED'));
    assert.equal(row(f).state, 'rejected');
    assert.equal(row(f).attachmentState, 'uploaded');
    const retry = f.ctx({ files: { files: f.file(PDF) } });
    await controller.commentIssue(retry);
    assert.deepEqual(steps(f), ['attach', 'comment', 'comment']);
    assert.equal(retry.body.data.attachment, true);
    assert.equal(retry.body.data.commentId, '77');
  });
});

for (const [label, fail] of [['5xx', () => new Response('boom', { status: 502 })], ['network', () => { throw new TypeError('fetch failed'); }], ['invalid reply', () => new Response('{}', { status: 201 })]] as const) {
  test(`comment ${label}: uncertain, blocked, keeps the uploaded PDF`, async () => {
    await scenario({}, async f => {
      f.handlers.comment = fail as any;
      await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), rejection(/Revisa el ticket en Jira antes de volver a enviarlo/, 'JIRA_SEND_UNCERTAIN'));
      assert.equal(row(f).state, 'uncertain');
      assert.equal(row(f).attachmentState, 'uploaded');
      await assert.rejects(controller.commentIssue(f.ctx()), rejection(/Revisa el ticket en Jira/, 'JIRA_SEND_UNCERTAIN'));
      assert.deepEqual(steps(f), ['attach', 'comment']);
    });
  });
}

test('the attachment request is allowed more time than the default 20 s', async () => {
  await scenario({}, async f => {
    const timeouts: number[] = [];
    const original = AbortSignal.timeout;
    AbortSignal.timeout = ((ms: number) => { timeouts.push(ms); return original.call(AbortSignal, ms); }) as any;
    try { await controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })); } finally { AbortSignal.timeout = original; }
    assert.deepEqual(timeouts, [90000, 20000]);
  });
});

test('error messages and logs never include Jira bodies, tokens or the comment text', async () => {
  await scenario({}, async f => {
    f.handlers.comment = () => new Response('{"echo":"TEXTO-PRIVADO secret-token"}', { status: 400 });
    await assert.rejects(controller.commentIssue(f.ctx({ body: { comment: 'TEXTO-PRIVADO' } })), (error: any) => !/TEXTO-PRIVADO|secret-token|echo/.test(error.message));
    assert.ok(f.logs.every((line: string) => !/TEXTO-PRIVADO|secret-token/.test(line)));
  });
});

for (const role of ['viewer', 'manager']) test(`role ${role} is rejected before anything else`, async () => {
  await scenario({ role }, async f => {
    const upload = f.file(PDF);
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: upload } })), { name: 'ForbiddenError' });
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
    assert.equal(existsSync(upload.filepath), false);
  });
});

for (const [label, run] of [
  ['another organization', { documentId: 'run1', testType: 'exploratory', project: { documentId: 'project' }, organization: { documentId: 'other' } }],
  ['another project', { documentId: 'run1', testType: 'exploratory', project: { documentId: 'other' }, organization: { documentId: 'org' } }],
] as const) test(`a run from ${label} is rejected as not found`, async () => {
  await scenario({ run }, async f => {
    await assert.rejects(controller.commentIssue(f.ctx()), { name: 'NotFoundError' });
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
  });
});

test('missing and non-exploratory runs are rejected', async () => {
  await scenario({ run: { documentId: 'run1', testType: 'functional', project: { documentId: 'project' }, organization: { documentId: 'org' } } }, async f => {
    await assert.rejects(controller.commentIssue(f.ctx()), { name: 'ValidationError' });
    await assert.rejects(controller.commentIssue(f.ctx({ body: { testRunId: 'missing' } })), { name: 'NotFoundError' });
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
  });
});

for (const [label, bytes, name] of [['a text file renamed .pdf', Buffer.from('hola mundo'), 'x.pdf'], ['an empty file', Buffer.alloc(0), 'x.pdf'], ['a header not at byte 0', Buffer.concat([Buffer.from(' '), PDF]), 'x.pdf']] as const) {
  test(`${label} is rejected from its bytes and the temp file is deleted`, async () => {
    await scenario({}, async f => {
      const upload = f.file(bytes as Buffer, name);
      await assert.rejects(controller.commentIssue(f.ctx({ files: { files: upload } })), { name: 'ValidationError' });
      assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
      assert.equal(existsSync(upload.filepath), false);
    });
  });
}

test('a file larger than 25 MB, or more than one file, is rejected and every temp file is deleted', async () => {
  await scenario({}, async f => {
    const big = f.file(PDF); big.size = 25 * 1024 * 1024 + 1;
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: big } })), /25 MB/);
    const a = f.file(PDF), b = f.file(PDF);
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: [a, b] } })), /un solo archivo/);
    assert.equal(existsSync(big.filepath) || existsSync(a.filepath) || existsSync(b.filepath), false);
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
  });
});

test('the temp file is deleted after a Jira failure too', async () => {
  await scenario({}, async f => {
    f.handlers.attach = () => new Response('', { status: 500 });
    const upload = f.file(PDF);
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: upload } })));
    assert.equal(existsSync(upload.filepath), false);
  });
});

test('a malicious file name is sanitized on the server', async () => {
  await scenario({}, async f => {
    await controller.commentIssue(f.ctx({ files: { files: f.file(PDF, 'C:\\temp\\..\\"evil"\u0000\n<Ñandú>.PDF') } }));
    const name = f.calls[0].body.get('file').name;
    assert.equal(name, 'evilÑandú.pdf');
    assert.doesNotMatch(name, /[\\/"\u0000-\u001f]/);
  });
});

test('invalid issue keys, send ids, comments and run ids are rejected before any lookup', async () => {
  await scenario({}, async f => {
    for (const key of ['abc', 'ABC-', '1ABC-1', 'ABC-1/../x', 'ABC-12 3', `A${'B'.repeat(60)}-1`]) await assert.rejects(controller.commentIssue(f.ctx({ key })), { name: 'ValidationError' }, key);
    for (const sendId of ['', 'not-a-uuid', SEND + 'x', undefined, 7]) await assert.rejects(controller.commentIssue(f.ctx({ body: { sendId } })), { name: 'ValidationError' });
    for (const comment of ['', '   \n ', undefined, 'x'.repeat(16001)]) await assert.rejects(controller.commentIssue(f.ctx({ body: { comment } })), { name: 'ValidationError' });
    await assert.rejects(controller.commentIssue(f.ctx({ body: { testRunId: 'a:b' } })), { name: 'ValidationError' });
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
    await controller.commentIssue(f.ctx({ key: ' abc-7 ', body: { comment: 'x'.repeat(16000) } }));
    assert.match(f.calls[0].url, /issue\/ABC-7\/comment$/);
  });
});

test('disabled writes, missing destination and a different site stop before any Jira call or record', async () => {
  await scenario({ writes: false }, async f => {
    await assert.rejects(controller.commentIssue(f.ctx()), { name: 'ForbiddenError' });
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
  });
  await scenario({ destination: null }, async f => {
    await assert.rejects(controller.commentIssue(f.ctx()), /no tiene destino de Jira/);
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
  });
  await scenario({ destination: { site: 'https://otro.atlassian.net', projectId: '1', issueTypeId: '2' } }, async f => {
    await assert.rejects(controller.commentIssue(f.ctx()), /conectada a otro sitio/);
    assert.equal(f.calls.length, 0); assert.equal(f.rows.size, 0);
  });
});

test('GET returns the ticket and previous completed sends of the run, newest first', async () => {
  await scenario({}, async f => {
    for (const id of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']) {
      await controller.commentIssue(f.ctx({ body: { sendId: id }, files: id.startsWith('2') ? undefined : { files: f.file(PDF) } }));
    }
    f.rows.set('run1:comment:ABC-7:rej', { id: 99, exportKey: 'run1:comment:ABC-7:rej', projectId: 'project', organizationId: 'org', state: 'rejected', updatedAt: new Date() });
    f.calls.length = 0;
    const ctx: any = { state: { user: { id: 2 } }, params: { projectKey: 'LPAS', issueKey: 'abc-7' }, query: { testRunId: 'run1' } };
    await controller.getIssue(ctx);
    assert.match(f.calls[0].url, /\/rest\/api\/3\/issue\/ABC-7\?fields=summary,status,project$/);
    assert.equal(f.calls.length, 1);
    const { previousSends, ...issue } = ctx.body.data;
    assert.deepEqual(issue, { key: 'ABC-7', summary: 'Login falla', status: 'En curso', projectKey: 'ABC', projectName: 'Alfa', url: `${SITE}/browse/ABC-7` });
    assert.deepEqual(previousSends.map((s: any) => s.attachment), [false, true]);
    assert.ok(previousSends.every((s: any) => !Number.isNaN(Date.parse(s.sentAt))));
    assert.ok(Date.parse(previousSends[0].sentAt) > Date.parse(previousSends[1].sentAt));
    const bare: any = { ...ctx, query: {} };
    await controller.getIssue(bare);
    assert.deepEqual(bare.body.data.previousSends, []);
  });
});

test('GET maps a Jira 404 to the friendly message and keeps the role/tenant rules', async () => {
  await scenario({}, async f => {
    f.handlers.issue = () => new Response('{"errorMessages":["secret"]}', { status: 404 });
    const ctx: any = { state: { user: { id: 2 } }, params: { projectKey: 'LPAS', issueKey: 'ABC-9' }, query: {} };
    await assert.rejects(controller.getIssue(ctx), rejection(new RegExp(`^${TICKET_404}$`)));
    await assert.rejects(controller.getIssue({ ...ctx, params: { ...ctx.params, issueKey: 'bad' } }), { name: 'ValidationError' });
    await assert.rejects(controller.getIssue({ ...ctx, query: { testRunId: 'missing' } }), { name: 'NotFoundError' });
    f.memberships[0].organizationRole.code = 'viewer';
    await assert.rejects(controller.getIssue(ctx), { name: 'ForbiddenError' });
  });
});

test('comment rows do not affect notebook saves or the manual-link provenance lookups', async () => {
  const f: any = setup();
  const query = f.strapi.db.query;
  const exportRows = new Map<string, any>([[`own:comment:ABC-7:${SEND}`, { exportKey: `own:comment:ABC-7:${SEND}`, state: 'processing', issueKey: 'ABC-7', issueUrl: `${SITE}/browse/ABC-7` }]]);
  f.strapi.db.query = (uid: string) => uid === 'api::jira-export.jira-export' ? { findOne: async ({ where }: any) => exportRows.get(where.exportKey) || null } : query(uid);
  f.run.exploratoryNotebook = { ...empty(), notes: [{ ...note(), type: 'Bug', jiraIssueKey: 'ABC-7', jiraIssueUrl: `${SITE}/browse/ABC-7` }] };
  f.ctx.request.body.data.notebook = { ...f.run.exploratoryNotebook, notes: [{ ...f.run.exploratoryNotebook.notes[0], title: 'Edited' }] };
  await f.controller.exploration(f.ctx);
  assert.equal(f.run.exploratoryNotebook.notes[0].title, 'Edited');
});

test('a rejected row accepts an edited comment, and no PDF, under the same sendId without re-uploading', async () => {
  await scenario({}, async f => {
    f.handlers.attach = n => n === 1 ? new Response('', { status: 413 }) : new Response(JSON.stringify([{ id: '1' }]), { status: 200 });
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), rejection(/tamaño/, 'JIRA_SEND_REJECTED'));
    const retry = f.ctx({ body: { comment: 'Texto editado' } });
    await controller.commentIssue(retry);
    assert.deepEqual(steps(f), ['attach', 'comment']);
    assert.equal(JSON.parse(f.calls[1].body).body.content[0].content[0].text, 'Texto editado');
    assert.equal(retry.body.data.attachment, false);
  });
  await scenario({}, async f => {
    f.handlers.comment = n => n === 1 ? new Response('', { status: 400 }) : new Response(JSON.stringify({ id: '5' }), { status: 201 });
    await assert.rejects(controller.commentIssue(f.ctx({ files: { files: f.file(PDF) } })), (error: any) => error.details.code === 'JIRA_SEND_REJECTED' && error.details.attachment === true);
    const retry = f.ctx({ body: { comment: 'Comentario corregido' } });
    await controller.commentIssue(retry);
    assert.deepEqual(steps(f), ['attach', 'comment', 'comment']);
    assert.equal(JSON.parse(f.calls[2].body).body.content[0].content[0].text, 'Comentario corregido');
    assert.equal(retry.body.data.attachment, true);
  });
});

test('a moved ticket answers with its canonical key in key, url and previous sends', async () => {
  await scenario({}, async f => {
    await controller.commentIssue(f.ctx({ key: 'NEW-9' }));
    f.handlers.issue = () => new Response(JSON.stringify({ key: 'NEW-9', fields: { summary: 's', status: { name: 'x' }, project: { key: 'NEW', name: 'Nuevo' } } }), { status: 200 });
    const ctx: any = { state: { user: { id: 2 } }, params: { projectKey: 'LPAS', issueKey: 'old-1' }, query: { testRunId: 'run1' } };
    await controller.getIssue(ctx);
    assert.equal(ctx.body.data.key, 'NEW-9');
    assert.equal(ctx.body.data.url, `${SITE}/browse/NEW-9`);
    assert.equal(ctx.body.data.previousSends.length, 1);
    f.handlers.issue = () => new Response(JSON.stringify({ key: '../evil', fields: {} }), { status: 200 });
    await controller.getIssue(ctx);
    assert.equal(ctx.body.data.key, 'OLD-1');
  });
});

test('a 16000-character comment whose line breaks arrive as CRLF is accepted and sent without carriage returns', async () => {
  await scenario({}, async f => {
    const typed = `Exploración: título\n${'- línea\n'.repeat(1999)}fin`.slice(0, 16000).padEnd(16000, 'x');
    assert.equal(typed.length, 16000);
    await controller.commentIssue(f.ctx({ body: { comment: typed.replace(/\n/g, '\r\n') } }));
    const body = f.calls[0].body;
    assert.ok(!body.includes('\\r'), 'no carriage returns in the ADF');
    const adf = JSON.parse(body).body;
    assert.deepEqual(adf.content[0].content[0].marks, [{ type: 'strong' }]);
    assert.equal(adf.content[1].type, 'bulletList');
    // One character over the limit is still refused after normalising.
    await assert.rejects(controller.commentIssue(f.ctx({ body: { sendId: '9f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f', comment: `${typed}x`.replace(/\n/g, '\r\n') } })), { name: 'ValidationError' });
  });
});
