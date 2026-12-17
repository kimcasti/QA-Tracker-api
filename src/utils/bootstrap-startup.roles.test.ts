import assert from 'node:assert/strict';
import test from 'node:test';
import app from '../index';
import { ACCESS_ROLE_SEEDS } from './access';

const keys = ['INITIAL_USER_EMAIL', 'INITIAL_USER_USERNAME', 'INITIAL_USER_PASSWORD', 'INITIAL_USER_IS_SUPERADMIN', 'SUPERADMIN_EMAIL', 'SUPERADMIN_USERNAME', 'SUPERADMIN_PASSWORD'];

test('startup seeds the roles of organizations that already exist, even a failing one', async () => {
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  const created: string[] = [];
  const logged: string[] = [];
  const strapi: any = {
    store: () => ({ get: async () => ({ allow_register: false }) }),
    service: () => ({ find: async () => [] }),
    log: { warn: () => undefined, error: (message: string) => logged.push(message) },
    db: {
      query: (uid: string) => ({
        findMany: async ({ where }: any) => uid !== 'api::organization.organization' ? [] : [{ id: 1, documentId: 'org-ok' }, { id: 2, documentId: 'org-bad' }].filter(item => item.id > where.id.$gt),
      }),
    },
    documents: () => ({
      findFirst: async ({ filters }: any) => {
        if (filters.organization.documentId === 'org-bad') throw new Error('boom');
        return null;
      },
      create: async ({ data }: any) => { created.push(`${data.organization}:${data.code}`); return data; },
    }),
  };
  try {
    await app.bootstrap({ strapi });
    assert.deepEqual(created, ACCESS_ROLE_SEEDS.map(seed => `org-ok:${seed.code}`));
    assert.equal(logged.length, 1);
  } finally {
    app.destroy();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
