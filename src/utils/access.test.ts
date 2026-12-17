import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCESS_ROLE_CODES,
  ACCESS_ROLE_SEEDS,
  ADMIN_ROLES,
  COLLABORATOR_ROLES,
  ENGINEERING_ROLES,
  EVENT_CREATE_ROLES,
  MANAGE_ROLES,
  OWNER_ROLES,
  PROJECT_READ_ROLES,
  READ_ROLES,
  WIREFRAME_CREATE_ROLES,
} from './access';
import { PROJECT_ASSIGNED_ROLE_CODES } from './tenant';

test('access role groups stay aligned with the supported role codes', () => {
  const allRoles = new Set(ACCESS_ROLE_CODES);

  for (const role of READ_ROLES) {
    assert.ok(allRoles.has(role), `READ_ROLES contains unsupported role "${role}"`);
  }

  for (const role of MANAGE_ROLES) {
    assert.ok(allRoles.has(role), `MANAGE_ROLES contains unsupported role "${role}"`);
    assert.ok(READ_ROLES.includes(role), `MANAGE_ROLES role "${role}" must also be readable`);
  }

  for (const role of ENGINEERING_ROLES) {
    assert.ok(allRoles.has(role), `ENGINEERING_ROLES contains unsupported role "${role}"`);
    assert.ok(MANAGE_ROLES.includes(role), `ENGINEERING_ROLES role "${role}" must also be manageable`);
  }

  for (const role of ADMIN_ROLES) {
    assert.ok(allRoles.has(role), `ADMIN_ROLES contains unsupported role "${role}"`);
    assert.ok(MANAGE_ROLES.includes(role), `ADMIN_ROLES role "${role}" must also be manageable`);
  }

  for (const role of OWNER_ROLES) {
    assert.ok(allRoles.has(role), `OWNER_ROLES contains unsupported role "${role}"`);
    assert.ok(ADMIN_ROLES.includes(role), `OWNER_ROLES role "${role}" must also be administrative`);
  }
});

test('owner remains the only owner-level role', () => {
  assert.deepEqual(OWNER_ROLES, ['owner']);
});

test('the five historical role lists keep their exact literal values (deny by default)', () => {
  assert.deepEqual(READ_ROLES, ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer']);
  assert.deepEqual(MANAGE_ROLES, ['owner', 'qa-lead', 'qa-engineer', 'manager']);
  assert.deepEqual(ENGINEERING_ROLES, ['owner', 'qa-lead', 'qa-engineer']);
  assert.deepEqual(ADMIN_ROLES, ['owner', 'qa-lead']);
  assert.deepEqual(OWNER_ROLES, ['owner']);
});

test('collaborator roles are appended to the role codes and only enter the dedicated lists', () => {
  assert.deepEqual(ACCESS_ROLE_CODES, ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer', 'developer', 'designer']);
  assert.deepEqual(COLLABORATOR_ROLES, ['developer', 'designer']);
  assert.deepEqual(PROJECT_READ_ROLES, [...READ_ROLES, 'developer', 'designer']);
  assert.deepEqual(EVENT_CREATE_ROLES, [...MANAGE_ROLES, 'developer', 'designer']);
  assert.deepEqual(WIREFRAME_CREATE_ROLES, [...MANAGE_ROLES, 'designer']);
  for (const list of [READ_ROLES, MANAGE_ROLES, ENGINEERING_ROLES, ADMIN_ROLES, OWNER_ROLES]) {
    for (const role of COLLABORATOR_ROLES) assert.equal(list.includes(role), false);
  }
});

test('collaborators are not project-assigned roles: their project access is automatic', () => {
  for (const role of COLLABORATOR_ROLES) {
    assert.equal((PROJECT_ASSIGNED_ROLE_CODES as readonly string[]).includes(role), false);
  }
});

test('every role code has exactly one seed, including developer and designer', () => {
  assert.deepEqual(ACCESS_ROLE_SEEDS.map(seed => seed.code), [...ACCESS_ROLE_CODES]);
  assert.deepEqual(
    ACCESS_ROLE_SEEDS.filter(seed => COLLABORATOR_ROLES.includes(seed.code)).map(seed => seed.name),
    ['Developer', 'Designer'],
  );
});
