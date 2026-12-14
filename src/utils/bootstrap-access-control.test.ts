import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPOSED_ACTIONS } from './access';
import { bootstrapAccessControl } from './bootstrap';

const EXTRA = 'api::legacy-thing';

function buildStrapi() {
  const roles: Record<number, any> = {
    1: { id: 1, type: 'authenticated', name: 'Authenticated', description: 'Auth desc', permissions: {} },
    2: { id: 2, type: 'public', name: 'Public', description: 'Public desc', permissions: {} },
    3: {
      id: 3,
      type: 'admin',
      name: 'admin',
      description: 'Custom admin',
      permissions: { [EXTRA]: { controllers: { thing: { find: { enabled: true, policy: '' } } } } },
    },
  };
  const updates: Array<{ id: number; value: any }> = [];
  const strapi = {
    log: { warn: () => {} },
    db: { query: () => ({ findOne: async () => null }) },
    service: () => ({
      find: async () => Object.values(roles).map(({ id, type }) => ({ id, type })),
      findOne: async (id: number) => structuredClone(roles[id]),
      updateRole: async (id: number, value: any) => {
        updates.push({ id, value });
      },
    }),
  } as any;
  return { strapi, updates };
}

function isEnabled(permissions: any, action: string) {
  const [namespace, controller, name] = action.split('.').slice(0, 3);
  return permissions?.[namespace]?.controllers?.[controller]?.[name]?.enabled === true;
}

async function run() {
  const old = process.env.JIRA_QA_USER_ID;
  delete process.env.JIRA_QA_USER_ID;
  try {
    const ctx = buildStrapi();
    await bootstrapAccessControl(ctx.strapi);
    return ctx;
  } finally {
    if (old !== undefined) process.env.JIRA_QA_USER_ID = old;
  }
}

test('bootstrap grants every EXPOSED_ACTION (incl. test-run exploration) to a custom role', async () => {
  const { updates } = await run();
  const custom = updates.find(u => u.id === 3);
  assert.ok(custom, 'custom role must be updated');
  assert.equal(
    custom.value.permissions['api::test-run'].controllers['test-run'].exploration.enabled,
    true,
  );
  for (const action of EXPOSED_ACTIONS) assert.ok(isEnabled(custom.value.permissions, action), action);
});

test('bootstrap keeps custom role extra permissions, name and description intact', async () => {
  const { updates } = await run();
  const custom = updates.find(u => u.id === 3)!;
  assert.equal(custom.value.permissions[EXTRA].controllers.thing.find.enabled, true);
  assert.equal(custom.value.name, 'admin');
  assert.equal(custom.value.description, 'Custom admin');
});

test('bootstrap never updates the public role', async () => {
  const { updates } = await run();
  assert.equal(updates.some(u => u.id === 2), false);
});

test('bootstrap still grants every EXPOSED_ACTION to the authenticated role', async () => {
  const { updates } = await run();
  const auth = updates.filter(u => u.id === 1);
  assert.equal(auth.length, 1);
  for (const action of EXPOSED_ACTIONS) assert.ok(isEnabled(auth[0].value.permissions, action), action);
  assert.equal(auth[0].value.name, 'Authenticated');
});
