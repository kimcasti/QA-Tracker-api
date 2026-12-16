import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createTenantAccessPolicy } from './tenant-access';

function createPolicyContext(method: string, documentId: string) {
  return {
    state: { user: { id: 1 } },
    params: { documentId },
    query: undefined,
    request: { method, body: undefined },
  };
}

function createMembership(roleCode: string, organizationDocumentId: string) {
  return {
    documentId: `membership-${organizationDocumentId}-${roleCode}`,
    organization: { documentId: organizationDocumentId },
    organizationRole: { code: roleCode },
  } as any;
}

function createPolicy(input: {
  recordOrganization: string;
  recordProject?: string | null;
  restricted?: boolean;
  allowedProjects?: string[];
  projectLookup: () => Promise<string | null>;
}) {
  const restricted = input.restricted ?? false;
  return createTenantAccessPolicy({
    getUserMembershipAccessError: async () => 'unused',
    getAllowedAccessRoleCodes: () => ['qa-lead'],
    getAllowedOrganizationDocumentIds: () => ['org-1'],
    getOrganizationDocumentIdFromEntity: async () => input.recordOrganization,
    getOrganizationDocumentIdFromPayload: async () => null,
    getProjectDocumentIdFromEntity: input.projectLookup,
    getProjectDocumentIdFromPayload: async () => null,
    getUserProjectAccessScope: async () => ({
      allowedOrganizationDocumentIds: ['org-1'],
      unrestrictedOrganizationDocumentIds: restricted ? [] : ['org-1'],
      restrictedOrganizationDocumentIds: restricted ? ['org-1'] : [],
      allowedProjectDocumentIds: input.allowedProjects ?? [],
      hasProjectRestrictions: restricted,
    }),
    getUserMemberships: async () => [createMembership('qa-lead', 'org-1')],
  });
}

const NOTE_CONFIG = { contentTypeUid: 'api::personal-note.personal-note', allowedRoles: ['qa-lead'] };

for (const method of ['PUT', 'DELETE', 'GET']) {
  test(`tenant-access does not resolve a project for personal notes (${method} by id)`, async () => {
    let calls = 0;
    const policy = createPolicy({
      recordOrganization: 'org-1',
      projectLookup: async () => {
        calls += 1;
        throw new errors.ValidationError('Invalid key project');
      },
    });

    const result = await policy(createPolicyContext(method, 'note-1'), NOTE_CONFIG, { strapi: {} as any });

    assert.equal(result, true);
    assert.equal(calls, 0);
  });
}

test('tenant-access still blocks personal notes from another organization', async () => {
  let calls = 0;
  const policy = createPolicy({
    recordOrganization: 'org-2',
    projectLookup: async () => {
      calls += 1;
      throw new errors.ValidationError('Invalid key project');
    },
  });

  await assert.rejects(
    () => policy(createPolicyContext('PUT', 'note-1'), NOTE_CONFIG, { strapi: {} as any }),
    (error: Error) => {
      assert.equal(error.name, 'ForbiddenError');
      assert.ok(!(error instanceof errors.PolicyError));
      assert.match(error.message, /Cross-organization access is not allowed\./);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('tenant-access still resolves the project for project-scoped types and enforces assignment', async () => {
  let calls = 0;
  const policy = createPolicy({
    recordOrganization: 'org-1',
    restricted: true,
    allowedProjects: ['proj-1'],
    projectLookup: async () => {
      calls += 1;
      return 'proj-2';
    },
  });

  await assert.rejects(
    () => policy(
      createPolicyContext('PUT', 'sprint-1'),
      { contentTypeUid: 'api::sprint.sprint', allowedRoles: ['qa-lead'] },
      { strapi: {} as any },
    ),
    (error: Error) => {
      assert.ok(error instanceof errors.PolicyError);
      assert.equal((error as any).details.code, 'PROJECT_NOT_ASSIGNED');
      assert.match(error.message, /Your role is not assigned to this project\./);
      return true;
    },
  );
  assert.equal(calls, 1);
});
