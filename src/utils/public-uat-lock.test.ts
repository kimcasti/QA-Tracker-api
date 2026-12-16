import test from 'node:test';
import { errors } from '@strapi/utils';
import assert from 'node:assert/strict';
import { assertTestRunNotLockedByPublicUat, isPublicUatSessionActive } from './public-uat-lock';

const now = Date.parse('2026-06-01T00:00:00.000Z');

test('isPublicUatSessionActive only accepts active, unrevoked and unexpired sessions', () => {
  assert.equal(isPublicUatSessionActive({ status: 'active', expiresAt: '2026-06-02T00:00:00.000Z' }, now), true);
  assert.equal(isPublicUatSessionActive({ status: 'active', expiresAt: null }, now), true);
  assert.equal(isPublicUatSessionActive({ status: 'active' }, now), true);
  assert.equal(isPublicUatSessionActive({ status: 'active', expiresAt: '2026-05-31T00:00:00.000Z' }, now), false);
  assert.equal(isPublicUatSessionActive({ status: 'active', expiresAt: '2026-06-01T00:00:00.000Z' }, now), false);
  assert.equal(isPublicUatSessionActive({ status: 'active', revokedAt: '2026-05-30T00:00:00.000Z' }, now), false);
  assert.equal(isPublicUatSessionActive({ status: 'completed' }, now), false);
  assert.equal(isPublicUatSessionActive({ status: 'expired' }, now), false);
  assert.equal(isPublicUatSessionActive({ status: 'draft' }, now), false);
  assert.equal(isPublicUatSessionActive(null, now), false);
  assert.equal(isPublicUatSessionActive(undefined, now), false);
});

function strapiWith(sessions: any[]) {
  const queries: any[] = [];
  return {
    queries,
    strapi: {
      documents: (uid: string) => ({
        findMany: async (args: any) => { queries.push({ uid, args }); return sessions; },
      }),
    },
  };
}

test('assertTestRunNotLockedByPublicUat rejects an active session with the lock code', async () => {
  const { strapi, queries } = strapiWith([{ status: 'active', expiresAt: '2999-01-01T00:00:00.000Z' }]);
  await assert.rejects(assertTestRunNotLockedByPublicUat(strapi, 'run-1'), (error: any) => {
    assert.ok(error instanceof errors.PolicyError);
    assert.ok(error instanceof errors.ForbiddenError); // Strapi maps ForbiddenError subclasses to 403
    assert.equal(error.name, 'PolicyError');
    assert.equal(error.message, 'This test run has an active public UAT session. Internal editing is locked until the session ends.');
    assert.equal(error.details.code, 'PUBLIC_UAT_SESSION_ACTIVE');
    return true;
  });
  assert.equal(queries[0].uid, 'api::public-uat-session.public-uat-session');
  assert.deepEqual(queries[0].args.filters, { testRun: { documentId: 'run-1' } });
  assert.deepEqual(queries[0].args.fields, ['status', 'expiresAt', 'revokedAt']);
});

test('assertTestRunNotLockedByPublicUat allows runs without an active session', async () => {
  for (const sessions of [
    [],
    [{ status: 'completed' }],
    [{ status: 'draft' }],
    [{ status: 'active', expiresAt: '2000-01-01T00:00:00.000Z' }],
    [{ status: 'active', revokedAt: '2026-01-01T00:00:00.000Z' }],
  ]) {
    await assertTestRunNotLockedByPublicUat(strapiWith(sessions).strapi, 'run-1');
  }
});

test('assertTestRunNotLockedByPublicUat does nothing without a run id', async () => {
  const { strapi, queries } = strapiWith([{ status: 'active' }]);
  await assertTestRunNotLockedByPublicUat(strapi, '');
  await assertTestRunNotLockedByPublicUat(strapi, null);
  await assertTestRunNotLockedByPublicUat(strapi, undefined);
  assert.equal(queries.length, 0);
});

test('assertTestRunNotLockedByPublicUat scopes the lookup to the organization when given', async () => {
  // A foreign organization's active session is filtered out by the query, so nothing is revealed.
  const { strapi, queries } = strapiWith([]);
  await assertTestRunNotLockedByPublicUat(strapi, 'foreign-run', 'org-own');
  assert.deepEqual(queries[0].args.filters, {
    testRun: { documentId: 'foreign-run' },
    organization: { documentId: 'org-own' },
  });
});

test('publicUatSession populates in test-run-result files always list fields without tokenHash', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { PUBLIC_UAT_SESSION_RESPONSE_FIELDS } = await import('./public-uat-lock');
  assert.ok(!PUBLIC_UAT_SESSION_RESPONSE_FIELDS.includes('tokenHash'));
  for (const file of ['controllers/test-run-result.ts', 'services/test-run-result.ts']) {
    const source = readFileSync(join(__dirname, '..', 'api', 'test-run-result', file), 'utf8');
    const populates = [...source.matchAll(/publicUatSession:\s*\{([^}]*)/g)];
    assert.ok(populates.length > 0, file);
    for (const [, body] of populates) assert.match(body, /fields:\s*PUBLIC_UAT_SESSION_RESPONSE_FIELDS/, file);
    assert.doesNotMatch(source, /tokenHash/, file);
  }
});
