import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import createController from './public-uat-session';

async function withSession(
  result: any,
  body: Record<string, unknown>,
  action: (f: { controller: any; ctx: any; writes: any[] }) => Promise<void>,
) {
  const previousSecret = process.env.PUBLIC_UAT_TOKEN_SECRET;
  const previousStrapi = (globalThis as any).strapi;
  process.env.PUBLIC_UAT_TOKEN_SECRET = 'isolated-uat-stamp-secret';
  const activatedAt = '2026-01-01T00:00:00.000Z';
  const base = `session-stamp.${Date.parse(activatedAt)}`;
  const token = `${base}.${crypto.createHmac('sha256', process.env.PUBLIC_UAT_TOKEN_SECRET).update(base).digest('base64url')}`;
  const organization = { documentId: 'org' };
  const project = { documentId: 'project', organization };
  const run = { documentId: 'run', results: [result], organization, project, testType: 'uat', status: 'draft' };
  const session: any = {
    documentId: 'session-stamp', activatedAt, status: 'active', completionLocked: false, organization, project,
    updatedAt: activatedAt, tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: '2999-01-01T00:00:00.000Z', allowResultEditing: true, allowCommentEditing: true, allowEvidenceUpload: true,
    participantNameSnapshot: 'Cliente Externo', testRun: run,
  };
  const writes: any[] = [];
  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    db: { metadata: { get: (uid: string) => ({ tableName: uid, attributes: {} }) } },
    documents: (uid: string) => ({
      findOne: async () => (uid === 'api::test-run.test-run' ? run : session),
      findFirst: async () => session,
      update: async (input: any) => {
        writes.push({ uid, ...input });
        if (uid === 'api::test-run-result.test-run-result') return { ...result, ...input.data };
        return { ...session, ...input.data };
      },
    }),
  };
  (globalThis as any).strapi = strapi;
  try {
    await action({
      controller: createController({ strapi }), writes,
      ctx: { params: { token, resultDocumentId: result.documentId }, request: { body: { data: body } }, body: undefined },
    });
  } finally {
    (globalThis as any).strapi = previousStrapi;
    if (previousSecret === undefined) delete process.env.PUBLIC_UAT_TOKEN_SECRET;
    else process.env.PUBLIC_UAT_TOKEN_SECRET = previousSecret;
  }
}

const internal = { executedAt: '2026-02-01T00:00:00.000Z', executedByName: 'Persona Interna' };

test('a public result change is stamped with the participant name, ignoring forged fields', async () => {
  const stored = { documentId: 'r1', result: 'not_executed' };
  await withSession(stored, { result: 'passed', executedAt: '2000-01-01T00:00:00.000Z', executedByName: 'Impostor' },
    async ({ controller, ctx, writes }) => {
      await controller.submitPublicResult(ctx);
      const data = writes[0].data;
      assert.equal(data.executedByName, 'Cliente Externo');
      assert.notEqual(data.executedAt, '2000-01-01T00:00:00.000Z');
      assert.ok(Number.isFinite(Date.parse(data.executedAt)));
    });
});

test('public notes or the same result do not touch the stamp', async () => {
  for (const body of [{ notes: 'x' }, { result: 'passed' }]) {
    await withSession({ documentId: 'r1', result: 'passed', ...internal }, body, async ({ controller, ctx, writes }) => {
      await controller.submitPublicResult(ctx);
      assert.equal('executedAt' in writes[0].data, false);
      assert.equal('executedByName' in writes[0].data, false);
    });
  }
});

test('public UAT responses never expose who executed a result', async () => {
  const stored = { documentId: 'r1', result: 'passed', notes: 'ok', ...internal };
  await withSession(stored, { notes: 'x' }, async ({ controller, ctx }) => {
    await controller.submitPublicResult(ctx);
    const serialized = JSON.stringify(ctx.body);
    assert.equal(serialized.includes('executedByName'), false);
    assert.equal(serialized.includes('Persona Interna'), false);
    assert.equal(serialized.includes('executedAt'), false);
  });
  await withSession(stored, {}, async ({ controller, ctx }) => {
    await controller.publicSession(ctx);
    const serialized = JSON.stringify(ctx.body);
    assert.equal(serialized.includes('executedByName'), false);
    assert.equal(serialized.includes('Persona Interna'), false);
    assert.equal(serialized.includes('executedAt'), false);
    assert.equal(ctx.body.data.testRun.results[0].documentId, 'r1');
  });
});
