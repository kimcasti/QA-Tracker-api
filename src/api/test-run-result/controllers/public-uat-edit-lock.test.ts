import test from 'node:test';
import { errors } from '@strapi/utils';
import assert from 'node:assert/strict';
import { fixture, context } from '../../../utils/tenant-test-fixture';
import resultController from './test-run-result';
import runController from '../../test-run/controllers/test-run';

const SESSION_UID = 'api::public-uat-session.public-uat-session';
const RESULT_UID = 'api::test-run-result.test-run-result';
const RUN_UID = 'api::test-run.test-run';

const SESSIONS: Record<string, any[]> = {
  none: [],
  active: [{ status: 'active', expiresAt: '2999-01-01T00:00:00.000Z' }],
  completed: [{ status: 'completed', expiresAt: '2999-01-01T00:00:00.000Z' }],
  expired: [{ status: 'active', expiresAt: '2000-01-01T00:00:00.000Z' }],
  revoked: [{ status: 'active', revokedAt: '2026-01-01T00:00:00.000Z' }],
};

function setup(sessions: any[]) {
  const f = fixture();
  const writes: string[] = [];
  const documents = f.strapi.documents;
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  f.strapi.db = {
    ...f.strapi.db,
    metadata: { get: () => ({ tableName: 'runs', attributes: {} }) },
    transaction: async (callback: any) => callback({
      trx: () => ({ where: () => ({ forUpdate: () => ({ first: async () => ({ document_id: 'own' }) }) }) }),
    }),
  };
  f.strapi.documents = (uid: string) => ({
    ...documents(uid),
    findMany: async (args: any) => uid === SESSION_UID ? sessions
      : uid === RESULT_UID ? [] : documents(uid).findMany(args),
    findOne: async (args: any) => {
      const found = await documents(uid).findOne(args);
      if (uid === RESULT_UID && found) return { ...found, testRun: { documentId: 'own-run' } };
      if (uid === RUN_UID && found) return { ...found, testType: 'functional', status: 'draft' };
      return found;
    },
    update: async (args: any) => { writes.push(`update:${uid}`); return { documentId: args.documentId, ...args.data }; },
    create: async (args: any) => { writes.push(`create:${uid}`); return { documentId: 'new', ...args.data }; },
    delete: async () => { writes.push(`delete:${uid}`); return {}; },
  });
  (globalThis as any).strapi = f.strapi;
  return { f, writes };
}

const base = { organization: 'A', project: 'pA' };
const callers: Record<string, (strapi: any) => Promise<any>> = {
  'test-run-result create': strapi => resultController({ strapi }).create(
    context(undefined, { ...base, testRun: 'own-run', result: 'passed' }, 'POST')),
  'test-run-result update': strapi => resultController({ strapi }).update(
    context('own', { ...base, result: 'passed' })),
  'test-run-result batchSync': strapi => resultController({ strapi }).batchSync(
    context(undefined, { ...base, testRun: 'own', items: [] }, 'POST')),
  'test-run update': strapi => runController({ strapi }).update(
    context('own', { ...base, title: 'Run' })),
};
const expectedWrite: Record<string, string> = {
  'test-run-result create': `create:${RESULT_UID}`,
  'test-run-result update': `update:${RESULT_UID}`,
  'test-run-result batchSync': 'get-synced-run',
  'test-run update': `update:${RUN_UID}`,
};

for (const [label, call] of Object.entries(callers)) {
  test(`${label} is rejected with an active public UAT session and does not write`, async () => {
    const previous = (globalThis as any).strapi;
    const { f, writes } = setup(SESSIONS.active);
    try {
      await assert.rejects(call(f.strapi), (error: any) => {
        assert.ok(error instanceof errors.PolicyError);
        assert.equal(error.details.code, 'PUBLIC_UAT_SESSION_ACTIVE');
        return true;
      });
      assert.deepEqual(writes, []);
    } finally { (globalThis as any).strapi = previous; }
  });

  for (const state of ['none', 'completed', 'expired', 'revoked']) {
    test(`${label} is allowed when the public UAT session is ${state}`, async () => {
      const previous = (globalThis as any).strapi;
      const { f, writes } = setup(SESSIONS[state]);
      try {
        await call(f.strapi);
        const written = expectedWrite[label];
        // batchSync with no items only deletes missing results; it must simply not be rejected.
        if (!written.startsWith('get-')) assert.ok(writes.includes(written), `expected ${written}, got ${writes}`);
      } finally { (globalThis as any).strapi = previous; }
    });
  }
}
