// developer y designer: acceso automatico a todos los proyectos de su organizacion (sin invitacion
// ni asignacion), nada fuera de ella, y consultas acotadas por el guard de relaciones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { errors, policy as strapiPolicy } from '@strapi/utils';
import policy from './tenant-access';
import { fixture, context } from '../utils/tenant-test-fixture';
import { schemaGetModel } from '../utils/collaborator-test-fixture';
import { EVENT_CREATE_ROLES, MANAGE_ROLES, PROJECT_READ_ROLES } from '../utils/access';

const READ = { contentTypeUid: 'api::sprint.sprint', allowedRoles: PROJECT_READ_ROLES };
const PROJECT_READ = { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_READ_ROLES };
const MANAGE = { contentTypeUid: 'api::sprint.sprint', allowedRoles: MANAGE_ROLES };
const EVENT_CREATE = { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: EVENT_CREATE_ROLES };
const EVENT_MANAGE = { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: MANAGE_ROLES };

function setup(...roles: Array<[string, string]>) {
  const f = fixture();
  f.memberships.length = 0;
  for (const [organization, code] of roles) {
    f.memberships.push({ documentId: `m${organization}`, isActive: true, organization: { documentId: organization }, organizationRole: { code } } as any);
  }
  (f.strapi as any).getModel = schemaGetModel;
  return f;
}
const code = (error: any) => error.details?.code;
const roleNotAllowed = (error: any) => { assert.equal(code(error), 'ROLE_NOT_ALLOWED'); return true; };

for (const role of ['developer', 'designer']) {
  test(`${role} reads any project entity of its organization without invitation or assignment`, async () => {
    const f = setup(['A', role]);
    assert.equal(await policy(context('own', {}, 'GET') as any, READ, f), true);
    assert.equal(await policy(context('pA2', {}, 'GET') as any, PROJECT_READ, f), true);
  });

  test(`${role} also reads a project created after the membership`, async () => {
    const f = setup(['A', role]);
    f.projects.pNew = { documentId: 'pNew', organization: { documentId: 'A' } };
    f.entities.later = { documentId: 'later', organization: { documentId: 'A' }, project: { documentId: 'pNew' } };
    assert.equal(await policy(context('later', {}, 'GET') as any, READ, f), true);
    assert.equal(await policy(context('pNew', {}, 'GET') as any, PROJECT_READ, f), true);
  });

  test(`${role} cannot reach another organization`, async () => {
    const f = setup(['A', role]);
    await assert.rejects(policy(context('foreign', {}, 'GET') as any, READ, f), /Cross-organization/);
    await assert.rejects(policy(context('viewer', {}, 'GET') as any, READ, f), /Cross-organization/);
    await assert.rejects(policy(context('pX', {}, 'GET') as any, PROJECT_READ, f), /Cross-organization/);
  });

  test(`${role} listings are limited to its own organization without a project filter`, async () => {
    const f = setup(['A', role]);
    const ctx: any = context(undefined, {}, 'GET');
    assert.equal(await policy(ctx, READ, f), true);
    assert.deepEqual(ctx.query.filters, { organization: { documentId: { $in: ['A'] } } });
  });

  test(`${role} is denied every action that needs MANAGE_ROLES`, async () => {
    const f = setup(['A', role]);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      await assert.rejects(policy(context(method === 'POST' ? undefined : 'own', {}, method) as any, MANAGE, f), roleNotAllowed);
    }
  });

  test(`${role} can create a test-plan event but never update or delete one`, async () => {
    const f = setup(['A', role]);
    assert.equal(await policy(context(undefined, { project: 'pA', organization: 'A' }, 'POST') as any, EVENT_CREATE, f), true);
    await assert.rejects(policy(context('own', {}, 'PUT') as any, EVENT_MANAGE, f), roleNotAllowed);
    await assert.rejects(policy(context('own', {}, 'DELETE') as any, EVENT_MANAGE, f), roleNotAllowed);
  });

  test(`${role} cannot create an event in a project of another organization`, async () => {
    const f = setup(['A', role]);
    await assert.rejects(policy(context(undefined, { project: 'pX' }, 'POST') as any, EVENT_CREATE, f), /Cross-organization/);
    await assert.rejects(policy(context(undefined, { project: 'pB' }, 'POST') as any, EVENT_CREATE, f), /Cross-organization/);
    await assert.rejects(policy(context(undefined, { project: 'pA', organization: 'B' }, 'POST') as any, EVENT_CREATE, f));
  });

  test(`${role} cannot create an event in an archived project`, async () => {
    const f = setup(['A', role]);
    f.projects.pA.archivedAt = '2026-01-02T03:04:05.000Z';
    await assert.rejects(policy(context(undefined, { project: 'pA' }, 'POST') as any, EVENT_CREATE, f), (error: any) => {
      assert.equal(code(error), 'PROJECT_ARCHIVED');
      return true;
    });
  });
}

test('a user with different roles in two organizations is limited per organization', async () => {
  // Viewer (con asignacion de proyectos) en A y developer (acceso automatico) en B.
  const f = setup(['A', 'viewer'], ['B', 'developer']);
  const list: any = context(undefined, {}, 'GET');
  await policy(list, READ, f);
  assert.deepEqual(list.query.filters.$or, [
    { organization: { documentId: { $in: ['B'] } } },
    { organization: { documentId: { $in: ['A'] } }, project: { documentId: { $in: ['pB'] } } },
  ]);
  // Cualquier proyecto de B, asignado o no.
  assert.equal(await policy(context('viewer', {}, 'GET') as any, READ, f), true);
  assert.equal(await policy(context('restricted', {}, 'GET') as any, READ, f), true);
  // En A sigue mandando la asignacion del viewer.
  await assert.rejects(policy(context('own', {}, 'GET') as any, READ, f), (error: any) => {
    assert.equal(code(error), 'PROJECT_NOT_ASSIGNED');
    return true;
  });
});

test('owner in A and developer in B: writes are allowed only where the role allows them', async () => {
  const f = setup(['A', 'owner'], ['B', 'developer']);
  assert.equal(await policy(context('own', {}, 'PUT') as any, MANAGE, f), true);
  await assert.rejects(policy(context('viewer', {}, 'PUT') as any, MANAGE, f), roleNotAllowed);
});

// ---- guard de relaciones desde la politica ----

function routeLikeContext(query: Record<string, unknown>, method = 'GET', documentId?: string) {
  // En una ruta real `ctx.query` es un acceso del prototipo hacia `ctx.request.query` y no se copia
  // a la copia superficial que recibe la politica: ahi `policyContext.query` es undefined.
  const proto = { get query() { return (this as any).request.query; } };
  const ctx: any = Object.assign(Object.create(proto), {
    state: { user: { id: 1 } }, params: { documentId }, request: { method, query, body: { data: {} } },
  });
  return strapiPolicy.createPolicyContext('koa', ctx) as any;
}

test('the real route copy of the context has no query, so the request query is the one checked', async () => {
  const f = setup(['A', 'developer']);
  const copy = routeLikeContext({ populate: 'bugs' });
  assert.equal(copy.query, undefined);
  await assert.rejects(policy(copy, READ, f), roleNotAllowed);
  await assert.rejects(policy(routeLikeContext({ filters: { testRuns: { id: 1 } } }), READ, f), roleNotAllowed);
  await assert.rejects(policy(routeLikeContext({ sort: 'bugs.title:asc' }), PROJECT_READ, f), roleNotAllowed);
  await assert.rejects(policy(routeLikeContext({ populate: 'bugs' }, 'GET', 'pA'), PROJECT_READ, f), roleNotAllowed);
});

test('the query of the scoped copy built by findTenantScoped is checked as well', async () => {
  const f = setup(['A', 'designer']);
  const ctx: any = context(undefined, {}, 'GET');
  ctx.query = { populate: { bugs: true } };
  await assert.rejects(policy(ctx, READ, f), roleNotAllowed);
});

test('legitimate canvas and calendar queries from a collaborator pass', async () => {
  const f = setup(['A', 'developer']);
  const query = {
    populate: { project: { fields: ['name'] }, organization: { fields: ['name'] }, sprint: { fields: ['name'] } },
    filters: { project: { documentId: { $eq: 'pA' } } },
    sort: ['date:asc'],
  };
  assert.equal(await policy(routeLikeContext(query), { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: PROJECT_READ_ROLES }, f), true);
  assert.equal(await policy(routeLikeContext({ populate: { module: { fields: ['name'] }, sprint: true, project: true } }, 'GET', 'own'),
    { contentTypeUid: 'api::functionality.functionality', allowedRoles: PROJECT_READ_ROLES }, f), true);
});

test('other roles are not affected by the collaborator query guard', async () => {
  for (const role of ['owner', 'qa-lead', 'qa-engineer', 'manager', 'viewer']) {
    const f = setup(['A', role]);
    f.strapi.getModel = () => { throw new Error('the guard must not even look at the schema'); };
    const query = { populate: 'bugs,testRuns', filters: { bugs: { id: 1 } }, sort: 'bugs.title:asc' };
    assert.equal(await policy(routeLikeContext(query), { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_READ_ROLES }, f), true, role);
    // Un viewer o manager solo ve los proyectos asignados: el caso de una entidad sin asignar no aplica.
    if (role !== 'viewer' && role !== 'manager') {
      assert.equal(await policy(routeLikeContext(query, 'GET', 'pA'), { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_READ_ROLES }, f), true, role);
    }
  }
});

test('with a collaborator role in any authorized organization the whole listing is checked', async () => {
  const f = setup(['A', 'owner'], ['B', 'developer']);
  await assert.rejects(policy(routeLikeContext({ populate: 'bugs' }), PROJECT_READ, f), roleNotAllowed);
});

test('for a single entity only the role in that entity organization decides', async () => {
  const f = setup(['A', 'owner'], ['B', 'developer']);
  assert.equal(await policy(routeLikeContext({ populate: 'bugs' }, 'GET', 'pA'), PROJECT_READ, f), true);
  await assert.rejects(policy(routeLikeContext({ populate: 'bugs' }, 'GET', 'pB'), PROJECT_READ, f), roleNotAllowed);
});

test('the guard error is a ForbiddenError with the ROLE_NOT_ALLOWED code', async () => {
  const f = setup(['A', 'developer']);
  await assert.rejects(policy(routeLikeContext({ populate: '*' }), READ, f), (error: any) => {
    assert.ok(error instanceof errors.ForbiddenError);
    assert.equal(code(error), 'ROLE_NOT_ALLOWED');
    return true;
  });
});
