import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import testPlan from './test-plan';

function setup(sprints: Record<string, any>) {
  const created: any[] = [];
  const strapi: any = {
    contentType: () => ({ kind: 'collectionType' }),
    documents: (uid: string) => {
      if (uid === 'api::organization-membership.organization-membership') {
        return { findMany: async () => [{ documentId: 'm1', isActive: true, organization: { documentId: 'A' }, organizationRole: { code: 'developer' } }] };
      }
      if (uid === 'api::project.project') return { findOne: async ({ documentId }: any) => ({ documentId, organization: { documentId: 'A' } }) };
      if (uid === 'api::sprint.sprint') return { findOne: async ({ documentId }: any) => sprints[documentId] ?? null };
      if (uid === 'api::test-plan.test-plan') return { create: async ({ data }: any) => { created.push(data); return { documentId: 'tp1', ...data }; } };
      return { findOne: async () => null, findMany: async () => [], findFirst: async () => null };
    },
  };
  (globalThis as any).strapi = strapi;
  const controller: any = (testPlan as any)({ strapi });
  const ctx = (data: Record<string, unknown>): any => ({ state: { user: { id: 1 } }, request: { body: { data } }, body: null });
  return { controller, ctx, created };
}

const sprintError = (error: any) => error instanceof errors.ValidationError && /Sprint must belong/.test(error.message);
const base = { eventType: 'test', title: 'Regresión', date: '2026-05-01', project: 'pA', organization: 'A' };

test('creating an event with a sprint of another project is a validation error and writes nothing', async () => {
  const { controller, ctx, created } = setup({ sOther: { documentId: 'sOther', project: { documentId: 'pB' } } });
  await assert.rejects(controller.create(ctx({ ...base, sprint: 'sOther' })), sprintError);
  assert.equal(created.length, 0);
});

test('creating an event with a sprint that does not exist is a validation error', async () => {
  const { controller, ctx, created } = setup({});
  await assert.rejects(controller.create(ctx({ ...base, sprint: { connect: [{ documentId: 'ghost' }] } })), sprintError);
  assert.equal(created.length, 0);
});

test('a sprint of the same project is accepted', async () => {
  const { controller, ctx, created } = setup({ s1: { documentId: 's1', project: { documentId: 'pA' } } });
  const c = ctx({ ...base, sprint: 's1' });
  await controller.create(c);
  assert.equal(created[0].sprint, 's1');
  assert.equal(created[0].project, 'pA');
});

test('events without a sprint and non-test events do not look the sprint up', async () => {
  const { controller, ctx, created } = setup({ sOther: { documentId: 'sOther', project: { documentId: 'pB' } } });
  await controller.create(ctx({ ...base }));
  await controller.create(ctx({ ...base, eventType: 'demo', sprint: 'sOther' }));
  assert.equal(created[0].sprint, null);
  assert.equal(created[1].sprint, null);
});
