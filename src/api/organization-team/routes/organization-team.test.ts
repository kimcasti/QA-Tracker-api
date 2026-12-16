import test from 'node:test';
import assert from 'node:assert/strict';
import routes from './organization-team';

test('every authenticated organization-team route runs has-active-membership; only the public one does not', () => {
  const list = routes.routes as any[];
  assert.equal(list.length, 9);

  for (const route of list) {
    if (route.path === '/organization-team/invitations/:documentId/public') {
      assert.equal(route.config.auth, false);
      assert.equal(route.config.policies, undefined);
    } else {
      assert.deepEqual(route.config.policies, ['global::has-active-membership'], `${route.method} ${route.path}`);
    }
  }
});
