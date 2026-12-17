import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapRolesForExistingOrganizations } from './bootstrap';
import { ACCESS_ROLE_SEEDS } from './access';

function fixture(count: number, options: { failFor?: string; failList?: boolean } = {}) {
  const organizations = Array.from({ length: count }, (_, index) => ({ id: index + 1, documentId: `org-${index + 1}` }));
  const roles: Array<{ code: string; org: string; name: string; description?: string }> = [];
  const errors: string[] = [];
  let listCalls = 0;
  const strapi: any = {
    log: { error: (message: string) => errors.push(message) },
    db: {
      query: () => ({
        findMany: async ({ where, orderBy, limit }: any) => {
          listCalls++;
          if (options.failList) throw new Error('db down');
          assert.deepEqual(orderBy, { id: 'asc' });
          assert.ok(Number.isInteger(limit) && limit > 0 && limit <= 100);
          return organizations.filter(item => item.id > where.id.$gt).slice(0, limit);
        },
      }),
    },
    documents: () => ({
      findFirst: async ({ filters }: any) => {
        if (options.failFor === filters.organization.documentId) throw new Error('boom');
        return roles.find(role => role.code === filters.code && role.org === filters.organization.documentId) ?? null;
      },
      create: async ({ data }: any) => { roles.push({ code: data.code, org: data.organization, name: data.name, description: data.description }); return data; },
    }),
  };
  return { strapi, roles, errors, listCalls: () => listCalls };
}

test('seeds every role in every existing organization, including more than 100 organizations', async () => {
  const { strapi, roles, listCalls } = fixture(250);
  await bootstrapRolesForExistingOrganizations(strapi);
  assert.equal(roles.length, 250 * ACCESS_ROLE_SEEDS.length);
  assert.ok(listCalls() >= 3);
  for (const org of ['org-1', 'org-100', 'org-101', 'org-250']) {
    assert.deepEqual(roles.filter(role => role.org === org).map(role => role.code), ACCESS_ROLE_SEEDS.map(seed => seed.code));
  }
  assert.ok(roles.some(role => role.org === 'org-250' && role.code === 'developer' && role.name === 'Developer'));
  assert.ok(roles.some(role => role.org === 'org-250' && role.code === 'designer' && role.name === 'Designer'));
});

test('is idempotent and never modifies or duplicates existing roles', async () => {
  const { strapi, roles } = fixture(120);
  // Una organizacion antigua con roles propios (incluido uno renombrado).
  roles.push({ code: 'owner', org: 'org-7', name: 'Propietario' }, { code: 'viewer', org: 'org-7', name: 'Lector' });
  await bootstrapRolesForExistingOrganizations(strapi);
  const afterFirst = structuredClone(roles);
  await bootstrapRolesForExistingOrganizations(strapi);
  assert.deepEqual(roles, afterFirst);
  assert.equal(roles.filter(role => role.org === 'org-7' && role.code === 'owner').length, 1);
  assert.equal(roles.find(role => role.org === 'org-7' && role.code === 'owner')!.name, 'Propietario');
  assert.equal(roles.filter(role => role.org === 'org-7').length, ACCESS_ROLE_SEEDS.length);
  const unique = new Set(roles.map(role => `${role.org}:${role.code}`));
  assert.equal(unique.size, roles.length);
});

test('a failure in one organization is logged and the rest are still seeded', async () => {
  const { strapi, roles, errors } = fixture(5, { failFor: 'org-2' });
  await bootstrapRolesForExistingOrganizations(strapi);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /org-2/);
  assert.equal(roles.filter(role => role.org === 'org-2').length, 0);
  assert.equal(roles.length, 4 * ACCESS_ROLE_SEEDS.length);
});

test('a failure listing organizations is logged and does not stop startup', async () => {
  const { strapi, errors } = fixture(3, { failList: true });
  await assert.doesNotReject(bootstrapRolesForExistingOrganizations(strapi));
  assert.equal(errors.length, 1);
});

test('with no organizations it does nothing', async () => {
  const { strapi, roles } = fixture(0);
  await bootstrapRolesForExistingOrganizations(strapi);
  assert.equal(roles.length, 0);
});
