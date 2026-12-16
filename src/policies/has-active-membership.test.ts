import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createHasActiveMembershipPolicy } from './has-active-membership';

test('has-active-membership rejects unauthenticated requests', async () => {
  const policy = createHasActiveMembershipPolicy({
    getUserMemberships: async () => [],
    getUserMembershipAccessError: async () => 'unused',
  });

  await assert.rejects(
    () =>
      policy(
        { state: {} },
        undefined,
        { strapi: {} as any },
      ),
    (error: Error) => {
      assert.equal(error.name, 'UnauthorizedError');
      assert.match(error.message, /Authentication is required/);
      return true;
    },
  );
});

test('has-active-membership rejects users without active memberships', async () => {
  const policy = createHasActiveMembershipPolicy({
    getUserMemberships: async () => [],
    getUserMembershipAccessError: async () => 'Your organization membership is inactive.',
  });

  await assert.rejects(
    () =>
      policy(
        { state: { user: { id: 7 } } },
        undefined,
        { strapi: {} as any },
      ),
    (error: Error) => {
      assert.ok(error instanceof errors.PolicyError);
      assert.equal((error as any).details.code, 'MEMBERSHIP_INACTIVE');
      assert.match(error.message, /membership is inactive/i);
      return true;
    },
  );
});

test('has-active-membership allows users with active memberships', async () => {
  const policy = createHasActiveMembershipPolicy({
    getUserMemberships: async () => [{ documentId: 'membership-1' } as any],
    getUserMembershipAccessError: async () => 'unused',
  });

  const result = await policy(
    { state: { user: { id: 9 } } },
    undefined,
    { strapi: {} as any },
  );

  assert.equal(result, true);
});

for (const [message, code] of [
  ['Your organization is inactive.', 'ORGANIZATION_INACTIVE'],
  ['An active organization membership is required.', 'MEMBERSHIP_REQUIRED'],
] as const) {
  test(`has-active-membership exposes ${code} with the original message`, async () => {
    const policy = createHasActiveMembershipPolicy({
      getUserMemberships: async () => [],
      getUserMembershipAccessError: async () => message,
    });

    await assert.rejects(
      () => policy({ state: { user: { id: 7 } } }, undefined, { strapi: {} as any }),
      (error: Error) => {
        assert.ok(error instanceof errors.PolicyError);
        assert.equal((error as any).details.code, code);
        assert.equal(error.message, message);
        return true;
      },
    );
  });
}
