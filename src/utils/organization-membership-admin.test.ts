import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { ensureOrganizationKeepsOwner } from './organization-membership-admin';

test('ensureOrganizationKeepsOwner sends LAST_ACTIVE_OWNER when no other active owner remains', async () => {
  (globalThis as any).strapi = {
    documents: () => ({
      findMany: async () => [{ documentId: 'mem-1', organizationRole: { code: 'owner' } }],
    }),
  };

  try {
    await assert.rejects(
      () => ensureOrganizationKeepsOwner('org-1', 'mem-1'),
      (error: unknown) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.equal((error as any).details.code, 'LAST_ACTIVE_OWNER');
        assert.equal((error as Error).message, 'La organización debe conservar al menos un Owner activo.');
        return true;
      },
    );
  } finally {
    delete (globalThis as any).strapi;
  }
});
