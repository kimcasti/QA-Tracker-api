// developer y designer: minutas (ver y crear, no editar ni eliminar), cuentas de prueba (ver y
// revelar, no reemplazar), contactos externos (solo ver) y directorio sin correos.
import test from 'node:test';
import assert from 'node:assert/strict';
import policy from '../policies/tenant-access';
import { fixture, context } from '../utils/tenant-test-fixture';
import { schemaGetModel } from '../utils/collaborator-test-fixture';
import { assertCollaboratorQuery } from '../utils/collaborator-query-guard';
import meetingNoteController from './meeting-note/controllers/meeting-note';
import directoryService from './participant-directory/services/participant-directory';
import { MEETING_NOTE_CREATE_ROLES, PROJECT_READ_ROLES } from '../utils/access';

const NOTE = 'api::meeting-note.meeting-note';
const PARTICIPANT = 'api::external-participant.external-participant';

function routesOf(path: string): any[] {
  const old = (globalThis as any).strapi;
  const model = (uid: string) => ({ uid, kind: 'collectionType', info: { singularName: uid.split('.')[1], pluralName: `${uid.split('.')[1]}s` }, attributes: {} });
  (globalThis as any).strapi = { contentType: model, getModel: model, plugin: () => ({ service: () => ({ isLocalizedContentType: () => false }) }) };
  try { return require(path).default.routes; } finally { (globalThis as any).strapi = old; }
}
const noteRoute = (method: string) => routesOf('./meeting-note/routes/meeting-note').find(route => route.method === method);
const participantRoute = (method: string) => routesOf('./external-participant/routes/external-participant').filter(route => route.method === method);
const routeConfig = (route: any) => route.config.policies[0].config;

function setup(...roles: Array<[string, string]>) {
  const f = fixture();
  f.memberships.length = 0;
  for (const [organization, role] of roles) {
    f.memberships.push({ documentId: `m${organization}`, isActive: true, organization: { documentId: organization }, organizationRole: { code: role } } as any);
  }
  (f.strapi as any).getModel = schemaGetModel;
  f.strapi.contentType = () => ({ kind: 'collectionType' });
  (globalThis as any).strapi = f.strapi;
  return f;
}
const roleNotAllowed = (error: any) => { assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED'); return true; };
const body = (project: string, extra: Record<string, unknown> = {}) => ({
  title: 'Daily', date: '2026-12-18', time: '10:00', participants: 'Ana', notes: 'Notas', project, ...extra,
});

for (const role of ['developer', 'designer']) {
  test(`${role} lists and reads meeting notes of its organization, filtered by project`, async () => {
    const f = setup(['A', role]);
    const ctx: any = context(undefined, {}, 'GET');
    ctx.query = { populate: 'project', sort: 'date:desc', filters: { project: { documentId: { $eq: 'pA' } } } };
    assert.equal(await policy(ctx, routeConfig(noteRoute('GET')), f), true);
    // Conserva el filtro por proyecto y añade el alcance de la organización.
    assert.ok(JSON.stringify(ctx.query.filters).includes('"$eq":"pA"'));
    assert.ok(JSON.stringify(ctx.query.filters).includes('"organization":{"documentId":{"$in":["A"]}}'));
    assert.equal(await policy(context('own', {}, 'GET') as any, routeConfig(routesOf('./meeting-note/routes/meeting-note').find(r => r.method === 'GET' && r.path.includes('/:'))), f), true);
  });

  test(`${role} cannot reach other relations from a meeting note, nor meeting notes from a project`, () => {
    const f = setup(['A', role]);
    assert.doesNotThrow(() => assertCollaboratorQuery(f.strapi as any, NOTE, { populate: 'project', filters: { project: { documentId: 'pA' } } }));
    assert.throws(() => assertCollaboratorQuery(f.strapi as any, NOTE, { populate: { project: { populate: 'meetingNotes' } } }), roleNotAllowed);
    assert.throws(() => assertCollaboratorQuery(f.strapi as any, 'api::project.project', { populate: 'meetingNotes' }), roleNotAllowed);
    assert.throws(() => assertCollaboratorQuery(f.strapi as any, 'api::project.project', { filters: { meetingNotes: { title: 'x' } } }), roleNotAllowed);
    assert.throws(() => assertCollaboratorQuery(f.strapi as any, 'api::bug.bug', {}), roleNotAllowed);
    assert.throws(() => assertCollaboratorQuery(f.strapi as any, PARTICIPANT, { populate: 'publicUatSession' }), roleNotAllowed);
  });

  test(`${role} creates a meeting note in its organization and the organization is the project's`, async () => {
    const f = setup(['A', role]);
    const ctx: any = context(undefined, body('pA', { organization: 'A' }), 'POST');
    await (meetingNoteController as any)({ strapi: f.strapi }).create(ctx);
    assert.ok(f.calls.includes('create'));
    assert.equal(ctx.body.data.organization, 'A');
    assert.equal(ctx.body.data.project, 'pA');
  });

  test(`${role} cannot update or delete a meeting note`, async () => {
    const f = setup(['A', role]);
    for (const method of ['PUT', 'DELETE']) {
      const route = noteRoute(method);
      const ctx: any = context('own', {}, method);
      ctx.params = { id: 'own' };
      await assert.rejects(policy(ctx, routeConfig(route), f), roleNotAllowed, method);
    }
    assert.ok(!f.calls.includes('update'));
  });

  test(`${role} cannot create a note in another organization, in a foreign project or reassign the organization`, async () => {
    const f = setup(['A', role]);
    await assert.rejects(policy(context(undefined, body('pX'), 'POST') as any, routeConfig(noteRoute('POST')), f), /Cross-organization/);
    await assert.rejects(policy(context(undefined, body('pA', { organization: 'X' }), 'POST') as any, routeConfig(noteRoute('POST')), f), /Cross-organization|Organization reassignment|do not match/);
    const two = setup(['A', role], ['B', role]);
    // Proyecto de B con la organizacion A en el cuerpo: la politica o el controlador lo frenan y no se crea nada.
    await assert.rejects(async () => {
      const ctx: any = context(undefined, body('pB', { organization: 'A' }), 'POST');
      await (meetingNoteController as any)({ strapi: two.strapi }).create(ctx);
    });
    assert.ok(!two.calls.includes('create'));
  });

  test(`${role} cannot create a meeting note in an archived project`, async () => {
    const f = setup(['A', role]);
    f.projects.pArch = { documentId: 'pArch', organization: { documentId: 'A' }, archivedAt: '2026-12-01T00:00:00.000Z' };
    await assert.rejects(async () => {
      const ctx: any = context(undefined, body('pArch', { organization: 'A' }), 'POST');
      await (meetingNoteController as any)({ strapi: f.strapi }).create(ctx);
    }, /archiv/i);
    assert.ok(!f.calls.includes('create'));
  });

  test(`${role} reads external contacts but cannot create, edit or delete them`, async () => {
    const f = setup(['A', role]);
    const ctx: any = context(undefined, {}, 'GET');
    ctx.query = { filters: { organization: { documentId: { $eq: 'A' } }, $or: [{ sourceProject: { documentId: { $eq: 'pA' } } }, { sourceProject: { documentId: { $null: true } } }] } };
    for (const route of participantRoute('GET')) {
      const current: any = route.path.includes('/:') ? context('own', {}, 'GET') : ctx;
      if (route.path.includes('/:')) { f.entities.own.organization = { documentId: 'A' }; }
      assert.equal(await policy(current, routeConfig(route), f), true, route.path);
    }
    for (const method of ['POST', 'PUT', 'DELETE']) {
      for (const route of participantRoute(method)) {
        await assert.rejects(policy(context(route.path.includes('/:') ? 'own' : undefined, {}, method) as any, routeConfig(route), f), roleNotAllowed, `${method} ${route.path}`);
      }
    }
  });

  test(`${role} gets the participant directory without member emails`, async () => {
    const memberships = [
      { documentId: 'm1', user: { id: 1, username: 'ana', email: 'ana@example.test' }, organizationRole: { name: 'Owner' }, organization: { documentId: 'A' } },
    ];
    const run = async (code: string) => {
      (globalThis as any).strapi = {
        documents: (uid: string) => ({
          findMany: async () => uid.includes('external-participant')
            ? [{ documentId: 'e1', name: 'Cliente', email: 'cliente@example.test', role: 'UAT', organization: { documentId: 'A' } }]
            : uid.includes('organization-membership')
              ? memberships.map(item => ({ ...item, organizationRole: { ...item.organizationRole, code } }))
              : [],
        }),
      };
      return (directoryService() as any).members(1);
    };
    const asCollaborator = await run(role);
    assert.equal(asCollaborator.find((item: any) => !item.isExternal).email, undefined);
    assert.equal(asCollaborator.find((item: any) => item.isExternal).email, 'cliente@example.test');
    assert.equal((await run('manager')).find((item: any) => !item.isExternal).email, 'ana@example.test');
  });
}

test('viewer sigue sin crear minutas y las listas dedicadas excluyen al viewer solo donde debe', async () => {
  const f = setup(['A', 'viewer']);
  await assert.rejects(policy(context(undefined, body('pA'), 'POST') as any, routeConfig(noteRoute('POST')), f), roleNotAllowed);
  assert.equal(MEETING_NOTE_CREATE_ROLES.includes('viewer'), false);
  assert.equal(PROJECT_READ_ROLES.includes('viewer'), true);
});
