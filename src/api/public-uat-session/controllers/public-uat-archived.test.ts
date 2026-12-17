import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import createController from './public-uat-session';

// Una sesión pública de un proyecto archivado no admite cambios: se informa como una sesión cerrada.
async function withSession(archivedAt: string | null, action: (f: any) => Promise<void>) {
  const previousSecret = process.env.PUBLIC_UAT_TOKEN_SECRET;
  const previousStrapi = (globalThis as any).strapi;
  process.env.PUBLIC_UAT_TOKEN_SECRET = 'isolated-uat-archived-secret';
  const activatedAt = '2026-01-01T00:00:00.000Z';
  const base = `session-archived.${Date.parse(activatedAt)}`;
  const token = `${base}.${crypto.createHmac('sha256', process.env.PUBLIC_UAT_TOKEN_SECRET).update(base).digest('base64url')}`;
  const result = { documentId: 'result-archived', result: 'passed' };
  const organization = { documentId: 'org-archived' };
  const project = { documentId: 'project-archived', archivedAt, organization };
  const run = { documentId: 'run-archived', results: [result], organization, project, testType: 'uat',
    status: 'draft', publicUatSession: { documentId: 'session-archived' } };
  const session: any = {
    documentId: 'session-archived', activatedAt, status: 'active', completionLocked: false,
    organization, project, updatedAt: activatedAt,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: '2999-01-01T00:00:00.000Z',
    allowResultEditing: true, allowCommentEditing: true, allowEvidenceUpload: true, testRun: run,
  };
  const writes: any[] = [];
  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    db: {
      metadata: { get: (uid: string) => ({ tableName: uid, attributes: { updatedAt: { columnName: 'updated_at' } } }) },
      transaction: async (callback: any) => callback({
        trx: () => ({ where: () => ({ forUpdate: () => ({ first: async () => ({ status: session.status, updated_at: session.updatedAt }) }) }) }),
      }),
    },
    documents: (uid: string) => ({
      findOne: async () => uid === 'api::test-run.test-run' ? run : uid === 'api::project.project' ? project : session,
      findFirst: async () => session,
      update: async (input: any) => {
        writes.push({ uid, ...input });
        return uid === 'api::test-run-result.test-run-result' ? { ...result, ...input.data } : { ...session, ...input.data };
      },
    }),
  };
  (globalThis as any).strapi = strapi;
  try {
    await action({ controller: createController({ strapi }), writes,
      ctx: () => ({ params: { token, resultDocumentId: result.documentId }, request: { body: { data: { notes: 'Observación' } } }, body: undefined as any }) });
  } finally {
    (globalThis as any).strapi = previousStrapi;
    if (previousSecret === undefined) delete process.env.PUBLIC_UAT_TOKEN_SECRET;
    else process.env.PUBLIC_UAT_TOKEN_SECRET = previousSecret;
  }
}

const ARCHIVED = '2026-03-01T00:00:00.000Z';

test('actualizar un resultado en un proyecto archivado se rechaza como sesión de solo lectura, sin escrituras', async () => {
  await withSession(ARCHIVED, async ({ controller, ctx, writes }) => {
    await assert.rejects(controller.submitPublicResult(ctx()), { name: 'ForbiddenError', message: 'This public UAT session is read-only.' });
    assert.equal(writes.length, 0);
  });
});

test('finalizar la sesión de un proyecto archivado se rechaza como sesión cerrada, sin escrituras', async () => {
  await withSession(ARCHIVED, async ({ controller, ctx, writes }) => {
    await assert.rejects(controller.completePublicSession(ctx()), { name: 'ForbiddenError', message: 'This public UAT session is already closed.' });
    assert.equal(writes.length, 0);
  });
});

test('la lectura de un proyecto archivado informa readOnly igual que una sesión cerrada', async () => {
  await withSession(ARCHIVED, async ({ controller, ctx }) => {
    const read = ctx();
    await controller.publicSession(read);
    assert.equal(read.body.data.session.readOnly, true);
  });
  await withSession(null, async ({ controller, ctx }) => {
    const read = ctx();
    await controller.publicSession(read);
    assert.equal(read.body.data.session.readOnly, false);
  });
});

test('un proyecto no archivado sigue admitiendo escribir y finalizar', async () => {
  await withSession(null, async ({ controller, ctx, writes }) => {
    const submit = ctx();
    await controller.submitPublicResult(submit);
    assert.equal(writes.length, 1);
    await controller.completePublicSession(ctx());
    assert.ok(writes.length > 1);
  });
});
