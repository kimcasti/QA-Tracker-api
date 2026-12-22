import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import createController from './public-uat-session';

async function withSession(
  permissions: { allowResultEditing?: boolean; allowCommentEditing?: boolean; allowEvidenceUpload?: boolean },
  body: Record<string, unknown>,
  action: (f: { controller: any; ctx: any; writes: any[] }) => Promise<void>,
) {
  const previousSecret = process.env.PUBLIC_UAT_TOKEN_SECRET;
  const previousStrapi = (globalThis as any).strapi;
  process.env.PUBLIC_UAT_TOKEN_SECRET = 'isolated-uat-validation-secret';
  const activatedAt = '2026-01-01T00:00:00.000Z';
  const base = `session-valid.${Date.parse(activatedAt)}`;
  const token = `${base}.${crypto.createHmac('sha256', process.env.PUBLIC_UAT_TOKEN_SECRET).update(base).digest('base64url')}`;
  const organization = { documentId: 'org' };
  const project = { documentId: 'project', organization };
  const result = { documentId: 'r1', result: 'not_executed' };
  const run = { documentId: 'run', results: [result], organization, project, testType: 'uat', status: 'draft' };
  const session: any = {
    documentId: 'session-valid', activatedAt, status: 'active', completionLocked: false, organization, project,
    updatedAt: activatedAt, tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: '2999-01-01T00:00:00.000Z', allowResultEditing: true, allowCommentEditing: true, allowEvidenceUpload: true,
    participantNameSnapshot: 'Cliente Externo', testRun: run, ...permissions,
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
      ctx: { params: { token, resultDocumentId: 'r1' }, request: { body: { data: body } }, body: undefined },
    });
  } finally {
    (globalThis as any).strapi = previousStrapi;
    if (previousSecret === undefined) delete process.env.PUBLIC_UAT_TOKEN_SECRET;
    else process.env.PUBLIC_UAT_TOKEN_SECRET = previousSecret;
  }
}

const resultWrites = (writes: any[]) => writes.filter(w => w.uid === 'api::test-run-result.test-run-result');

test('an invalid evidenceImage is rejected and nothing is written', async () => {
  for (const evidenceImage of ['javascript:alert(1)', 'x" onerror="alert(1)', 'http://a.test/a.png', { a: 1 }]) {
    await withSession({}, { evidenceImage }, async ({ controller, ctx, writes }) => {
      await assert.rejects(controller.submitPublicResult(ctx), (e: any) => e.name === 'ValidationError');
      assert.equal(resultWrites(writes).length, 0);
    });
  }
});

test('notes that are not a string are rejected and nothing is written', async () => {
  await withSession({}, { notes: { html: '<p>x</p>' } }, async ({ controller, ctx, writes }) => {
    await assert.rejects(controller.submitPublicResult(ctx), (e: any) => e.name === 'ValidationError');
    assert.equal(resultWrites(writes).length, 0);
  });
});

test('a field that is not allowed stays forbidden even with an invalid value', async () => {
  await withSession({ allowEvidenceUpload: false }, { evidenceImage: 'javascript:alert(1)' }, async ({ controller, ctx, writes }) => {
    await assert.rejects(controller.submitPublicResult(ctx), (e: any) => e.name === 'ForbiddenError');
    assert.equal(resultWrites(writes).length, 0);
  });
  await withSession({ allowCommentEditing: false }, { notes: 5 }, async ({ controller, ctx }) => {
    await assert.rejects(controller.submitPublicResult(ctx), (e: any) => e.name === 'ForbiddenError');
  });
  await withSession({ allowEvidenceUpload: false }, { evidenceImage: null }, async ({ controller, ctx }) => {
    await assert.rejects(controller.submitPublicResult(ctx), (e: any) => e.name === 'ForbiddenError');
  });
});

test('valid input is written exactly as before', async () => {
  const notes = '<p>a &amp; b</p>';
  const evidenceImage = 'https://res.cloudinary.com/demo/image/upload/a.png';
  await withSession({}, { notes, evidenceImage }, async ({ controller, ctx, writes }) => {
    await controller.submitPublicResult(ctx);
    const data = resultWrites(writes)[0].data;
    assert.equal(data.notes, notes);
    assert.equal(data.evidenceImage, evidenceImage);
    assert.equal('result' in data, false);
  });
  await withSession({}, { notes: '', evidenceImage: null }, async ({ controller, ctx, writes }) => {
    await controller.submitPublicResult(ctx);
    const data = resultWrites(writes)[0].data;
    assert.equal(data.notes, null);
    assert.equal(data.evidenceImage, null);
  });
});
