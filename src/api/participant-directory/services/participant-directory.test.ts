import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDirectoryOrganization } from '../../../utils/participant-directory';
import createService from './participant-directory';

const memberships = [
  { org: 'orgA', userId: 1, name: 'Luis' },
  { org: 'orgB', userId: 1, name: 'Luis' },
  { org: 'orgA', userId: 2, name: 'Ana' },
  { org: 'orgB', userId: 3, name: 'Beto' },
  { org: 'orgC', userId: 4, name: 'Carla' },
];
const externals = [
  { org: 'orgA', documentId: 'ea', name: 'Cliente A' },
  { org: 'orgB', documentId: 'eb', name: 'Cliente B' },
  { org: 'orgC', documentId: 'ec', name: 'Cliente C' },
];

function installStrapi() {
  const runtime = globalThis as unknown as { strapi: unknown };
  const previous = runtime.strapi;
  runtime.strapi = {
    documents: (uid: string) => ({
      findMany: async (params: any) => {
        const filters = params.filters || {};
        if (uid === 'api::organization-membership.organization-membership') {
          if (filters.user) {
            return memberships
              .filter(row => row.userId === filters.user.id && row.org !== 'orgC')
              .map(row => ({ organization: { documentId: row.org } }));
          }
          const allowed: string[] = filters.organization.documentId.$in;
          return memberships
            .filter(row => allowed.includes(row.org))
            .map(row => ({
              user: { id: row.userId, username: row.name, email: `${row.name}@example.test` },
              organizationRole: { name: 'QA' },
            }));
        }
        const allowed: string[] = filters.organization.documentId.$in;
        return externals.filter(row => allowed.includes(row.org));
      },
    }),
  };
  return () => {
    runtime.strapi = previous;
  };
}

const service = () => (createService as any)();
const names = (list: any[]) => list.map(item => item.fullName).sort();

test('without the parameter the directory covers every organization of the user', async () => {
  const restore = installStrapi();
  try {
    const result = await service().members(1);
    assert.deepEqual(names(result), ['Ana', 'Beto', 'Cliente A', 'Cliente B', 'Luis']);
    assert.deepEqual(names(await service().members(1, undefined)), names(result));
  } finally {
    restore();
  }
});

test('with the parameter only people of that organization appear, externals included', async () => {
  const restore = installStrapi();
  try {
    assert.deepEqual(names(await service().members(1, 'orgA')), ['Ana', 'Cliente A', 'Luis']);
    assert.deepEqual(names(await service().members(1, 'orgB')), ['Beto', 'Cliente B', 'Luis']);
  } finally {
    restore();
  }
});

test('foreign and nonexistent organizations fail with the same error', async () => {
  const restore = installStrapi();
  try {
    const failures: any[] = [];
    for (const org of ['orgC', 'missing']) {
      await service().members(1, org).then(
        () => assert.fail('should have been rejected'),
        (error: any) => failures.push(error),
      );
    }
    assert.equal(failures[0].name, 'ForbiddenError');
    assert.equal(failures[1].name, 'ForbiddenError');
    assert.equal(failures[0].message, failures[1].message);
  } finally {
    restore();
  }
});

test('parseDirectoryOrganization accepts absent and valid values', () => {
  assert.equal(parseDirectoryOrganization({}), undefined);
  assert.equal(parseDirectoryOrganization(undefined), undefined);
  assert.equal(parseDirectoryOrganization({ organization: 'abc_DEF-123' }), 'abc_DEF-123');
});

test('parseDirectoryOrganization rejects repeated, object, empty and malformed values', () => {
  const bad: unknown[] = [['a', 'b'], { $ne: 'a' }, '', 'a b', 'a'.repeat(65), 'a/../b', 5, null];
  for (const value of bad) {
    assert.throws(
      () => parseDirectoryOrganization({ organization: value }),
      (error: any) => error.name === 'ValidationError',
      JSON.stringify(value),
    );
  }
});
