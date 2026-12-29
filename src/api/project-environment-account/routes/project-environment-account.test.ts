import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import tenantAccess from '../../../policies/tenant-access';
import { ENVIRONMENT_ACCOUNT_REVEAL_ROLES, EXPOSED_ACTIONS, MANAGE_ROLES, PROJECT_READ_ROLES, PROJECT_WRITE_ROLES } from '../../../utils/access';
import { encryptAccountPassword } from '../../../utils/environment-account-crypto';
import { createProjectEnvironmentAccountController } from '../controllers/project-environment-account';
import routeModule from './project-environment-account';

const env = { JIRA_CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64') };
process.env.JIRA_CREDENTIALS_ENCRYPTION_KEY = env.JIRA_CREDENTIALS_ENCRYPTION_KEY;

const routes = routeModule.routes;

test('routes expose list, replace and reveal on the project with tenant policies and registered actions', () => {
  assert.deepEqual(
    routes.map(route => [route.method, route.path, route.handler]),
    [
      ['GET', '/projects/:documentId/environment-accounts', 'project-environment-account.list'],
      ['PUT', '/projects/:documentId/environment-accounts', 'project-environment-account.replace'],
      ['POST', '/projects/:documentId/environment-accounts/:accountDocumentId/reveal', 'project-environment-account.reveal'],
    ],
  );

  const expectedRoles = [PROJECT_READ_ROLES, PROJECT_WRITE_ROLES, ENVIRONMENT_ACCOUNT_REVEAL_ROLES];

  routes.forEach((route, index) => {
    assert.notEqual(route.config.auth, false);
    assert.deepEqual(route.config.policies, [
      {
        name: 'global::tenant-access',
        // `reveal` solo lee: sigue permitido en un proyecto archivado.
        config: { contentTypeUid: 'api::project.project', allowedRoles: expectedRoles[index], ...(route.handler.endsWith('.reveal') ? { allowArchived: true } : {}) },
      },
    ]);
    assert.ok((EXPOSED_ACTIONS as readonly string[]).includes(`api::project-environment-account.${route.handler}`));
  });

  assert.equal(MANAGE_ROLES.includes('viewer'), false);
  assert.equal(ENVIRONMENT_ACCOUNT_REVEAL_ROLES.includes('viewer'), false);
  assert.deepEqual(
    readdirSync(resolve('src/api/project-environment-account/routes')).filter(name => !name.endsWith('.test.ts')),
    ['project-environment-account.ts'],
  );
  // Sin router ni controlador core: solo las rutas personalizadas.
  assert.deepEqual(readdirSync(resolve('src/api/project-environment-account/controllers')).filter(name => !name.endsWith('.test.ts')), [
    'project-environment-account.ts',
  ]);
  assert.equal(readFileSync(resolve('src/api/project-environment-account/controllers/project-environment-account.ts'), 'utf8').includes('createCoreController'), false);
});

test('schema has no relations, keeps the ciphertext private and is hidden from the admin panel', () => {
  const schema = JSON.parse(
    readFileSync(resolve('src/api/project-environment-account/content-types/project-environment-account/schema.json'), 'utf8'),
  );

  assert.equal(schema.collectionName, 'project_environment_accounts');
  assert.equal(schema.options.draftAndPublish, false);
  assert.deepEqual(Object.keys(schema.attributes).sort(), ['encryptedPassword', 'environmentId', 'position', 'projectDocumentId', 'role', 'username']);
  assert.equal(schema.attributes.encryptedPassword.private, true);
  assert.equal(schema.attributes.encryptedPassword.type, 'text');
  assert.ok(Object.values(schema.attributes).every((attribute: any) => attribute.type !== 'relation'));
  assert.equal(schema.pluginOptions['content-manager'].visible, false);
});

type Scenario = {
  name: string;
  role?: string;
  assigned?: boolean;
  otherOrganization?: boolean;
  anonymous?: boolean;
  allowed: [boolean, boolean, boolean];
};

const SCENARIOS: Scenario[] = [
  { name: 'owner', role: 'owner', allowed: [true, true, true] },
  { name: 'qa-lead', role: 'qa-lead', allowed: [true, true, true] },
  { name: 'qa-engineer', role: 'qa-engineer', allowed: [true, false, true] },
  { name: 'manager assigned', role: 'manager', assigned: true, allowed: [true, false, true] },
  { name: 'viewer assigned', role: 'viewer', assigned: true, allowed: [true, false, false] },
  // Developer y designer: las cuentas son compartidas, las ven y las revelan; solo el designer las reemplaza.
  { name: 'developer', role: 'developer', allowed: [true, false, true] },
  { name: 'designer', role: 'designer', allowed: [true, true, true] },
  { name: 'manager not assigned', role: 'manager', assigned: false, allowed: [false, false, false] },
  { name: 'viewer not assigned', role: 'viewer', assigned: false, allowed: [false, false, false] },
  { name: 'owner of another organization', role: 'owner', otherOrganization: true, allowed: [false, false, false] },
  { name: 'anonymous', anonymous: true, allowed: [false, false, false] },
];

// Política real + controlador real: solo la persistencia está simulada.
test('route pipeline enforces roles and project assignment with no body and no writes when denied', async () => {
  for (const scenario of SCENARIOS) {
    for (const [index, route] of routes.entries()) {
      const writes: string[] = [];
      const organization = { id: 2, documentId: 'org1' };
      const project = { id: 1, documentId: 'project1', organization, environments: [{ id: 'env-test-1', name: 'Test', url: 'https://t.example.com' }] };
      const memberships = [
        {
          documentId: 'm1',
          isActive: true,
          organization: scenario.otherOrganization ? { id: 99, documentId: 'org2' } : organization,
          organizationRole: { code: scenario.role ?? 'owner' },
        },
      ];
      const row = {
        id: 1,
        documentId: 'acc-1',
        projectDocumentId: 'project1',
        environmentId: 'env-test-1',
        role: 'Admin',
        username: 'admin',
        position: 0,
        encryptedPassword: encryptAccountPassword('pw-secret', 'project1', env),
      };
      const strapi: any = {
        log: { info: () => undefined, error: () => undefined },
        db: { query: () => ({ findOne: async () => ({ email: 'member@example.invalid' }) }) },
        documents: (uid: string) => {
          if (uid === 'api::organization-membership.organization-membership') return { findMany: async () => memberships };
          if (uid === 'api::organization-invitation.organization-invitation') {
            return {
              findMany: async () => [
                { organization, workspaceProjectDocumentIds: scenario.assigned === false ? ['other'] : ['project1'], restrictProjectAccess: true },
              ],
            };
          }
          if (uid === 'api::project.project') return { findOne: async () => project };
          if (uid === 'api::project-environment-account.project-environment-account') {
            return {
              findMany: async () => [{ ...row }],
              findOne: async () => ({ ...row }),
              create: async () => { writes.push('create'); return {}; },
              update: async () => { writes.push('update'); return {}; },
              delete: async () => { writes.push('delete'); return {}; },
            };
          }
          throw new Error(`Unexpected documents ${uid}`);
        },
      };
      const ctx: any = {
        state: scenario.anonymous ? {} : { user: { id: 1 } },
        params: { documentId: 'project1', ...(route.method === 'POST' ? { accountDocumentId: 'acc-1' } : {}) },
        request: { method: route.method, body: { data: route.method === 'PUT' ? { accounts: [] } : {} } },
        body: undefined,
        set: () => undefined,
        throw: (status: number, message: string) => { throw Object.assign(new Error(message), { status }); },
      };
      const handler = route.handler.split('.')[1];
      const invoke = async () => {
        await tenantAccess(ctx, route.config.policies[0].config as any, { strapi });
        await (createProjectEnvironmentAccountController({ strapi }) as any)[handler](ctx);
      };
      const label = `${scenario.name} -> ${route.handler}`;

      if (scenario.allowed[index]) {
        await invoke();
        assert.ok(ctx.body, label);
        assert.equal(writes.length, handler === 'replace' ? 1 : 0, label);
      } else {
        await assert.rejects(invoke, label);
        assert.equal(ctx.body, undefined, label);
        assert.deepEqual(writes, [], label);
      }
    }
  }
});
