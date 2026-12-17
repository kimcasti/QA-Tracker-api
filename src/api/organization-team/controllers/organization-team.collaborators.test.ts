// developer y designer en el equipo: se pueden invitar y asignar sin proyectos, pero no ven el
// equipo (expone correos e invitaciones); manager y viewer siguen exigiendo proyectos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import controller, { createInviteHandler, createUpdateMemberRoleHandler } from './organization-team';

function setupCurrent(role: string) {
  const memberships = [{
    documentId: 'm1', isActive: true, organization: { documentId: 'org-1', name: 'Org' },
    organizationRole: { documentId: 'r1', code: role, name: role }, user: { id: 7, email: 'me@example.test' },
  }];
  (globalThis as any).strapi = {
    documents: () => ({ findMany: async (query: any) => (query?.populate?.user ? memberships : memberships), findFirst: async () => null }),
  };
  const ctx: any = { state: { user: { id: 7 } }, body: undefined };
  return ctx;
}

for (const role of ['developer', 'designer']) {
  test(`${role} gets ROLE_NOT_ALLOWED when reading the team`, async () => {
    const previous = (globalThis as any).strapi;
    try {
      const ctx = setupCurrent(role);
      await assert.rejects(() => (controller as any).current(ctx), (error: any) => {
        assert.ok(error instanceof errors.ForbiddenError);
        assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
        return true;
      });
      assert.equal(ctx.body, undefined);
    } finally {
      (globalThis as any).strapi = previous;
    }
  });
}

test('the other roles still read the team', async () => {
  const previous = (globalThis as any).strapi;
  try {
    for (const role of ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer']) {
      const ctx = setupCurrent(role);
      await (controller as any).current(ctx);
      assert.equal(ctx.body.currentMembership.roleCode, role);
    }
  } finally {
    (globalThis as any).strapi = previous;
  }
});

function inviteHandler(roleCode: string, created: any[]) {
  return createInviteHandler({
    strapi: {
      db: { query: (uid: string) => uid === 'plugin::users-permissions.user' ? { findOne: async () => null } : { create: async ({ data }: any) => { created.push(data); return { documentId: 'inv-1', ...data }; } } },
      documents: () => ({ findFirst: async () => null, delete: async () => undefined }),
      log: { error() {} },
    } as any,
    dependencies: {
      ensureOwnerAccess: async () => ({ organizationDocumentId: 'org-1', organizationName: 'Workspace', membershipDocumentId: 'mem-1', currentRoleCode: 'owner', canManage: true }),
      getRoleDbRecord: async () => ({ id: 10, documentId: `role-${roleCode}`, code: roleCode, name: roleCode }),
      assertOrganizationLimitAvailable: async () => ({ effectivePlan: 'growth' }) as any,
      getOrganizationDbId: async () => 88,
      resolveWorkspaceBranding: async (_org: string, ids: string[]) => ({ workspaceProjectDocumentIds: ids }),
      sendInvitationEmail: async () => undefined,
      buildTeamPayload: async () => ({ ok: true }) as any,
      getNowIso: () => '2026-05-13T15:30:00.000Z',
    },
  });
}
const inviteCtx = (data: Record<string, unknown>): any => ({ state: { user: { id: 21, email: 'o@example.test' } }, request: { body: { data } }, body: undefined });

for (const role of ['developer', 'designer']) {
  test(`inviting a ${role} works without projects and stores no project restriction`, async () => {
    const created: any[] = [];
    await inviteHandler(role, created)(inviteCtx({ email: `${role}@example.test`, roleDocumentId: `role-${role}` }));
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].workspaceProjectDocumentIds, []);
  });

  test(`inviting a ${role} with projects accepted still grants automatic access (nothing limits it)`, async () => {
    const created: any[] = [];
    await inviteHandler(role, created)(inviteCtx({ email: `${role}@example.test`, roleDocumentId: `role-${role}`, workspaceProjectDocumentIds: ['p1'] }));
    assert.equal(created.length, 1);
    // El rol no esta en PROJECT_ASSIGNED_ROLE_CODES: da igual lo que se guarde, no limita el acceso.
    const { isProjectAssignmentRoleCode } = await import('../../../utils/tenant');
    assert.equal(isProjectAssignmentRoleCode(role), false);
  });
}

for (const role of ['manager', 'viewer']) {
  test(`inviting a ${role} still requires at least one project`, async () => {
    await assert.rejects(inviteHandler(role, [])(inviteCtx({ email: 'x@example.test', roleDocumentId: `role-${role}` })),
      /require at least one project assignment/);
  });
}

for (const role of ['developer', 'designer']) {
  test(`changing a member to ${role} needs no project assignment`, async () => {
    const updates: any[] = [];
    const handler = createUpdateMemberRoleHandler({
      strapi: { documents: () => ({ findOne: async () => ({ documentId: 'mem-2', organization: { documentId: 'org-1' }, user: { id: 44 } }), update: async (input: any) => { updates.push(input); } }) } as any,
      dependencies: {
        ensureOwnerAccess: async () => ({ organizationDocumentId: 'org-1', organizationName: 'W', membershipDocumentId: 'mem-1', currentRoleCode: 'owner', canManage: true }),
        getRoleDbRecord: async () => ({ id: 14, documentId: `role-${role}`, code: role, name: role }),
        buildTeamPayload: async () => ({ ok: true }) as any,
      },
    });
    const ctx: any = { state: { user: { id: 21 } }, params: { documentId: 'mem-2' }, request: { body: { data: { roleDocumentId: `role-${role}` } } } };
    await handler(ctx);
    assert.equal(updates[0].data.organizationRole, `role-${role}`);
  });
}
