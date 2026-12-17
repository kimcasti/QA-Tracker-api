import test from 'node:test';
import assert from 'node:assert/strict';
import policy, { createTenantAccessPolicy } from './tenant-access';
import { fixture, context } from '../utils/tenant-test-fixture';

const ANY = { contentTypeUid: 'api::test-case.test-case', allowedRoles: [] as string[] };
const archive = (f: ReturnType<typeof fixture>, ...ids: string[]) => {
  for (const id of ids) f.projects[id].archivedAt = '2026-01-02T03:04:05.000Z';
};
const isArchivedError = (error: any) => {
  assert.equal(error.status, 409);
  assert.equal(error.message, 'Este proyecto está archivado. Recupéralo para hacer cambios.');
  assert.equal(error.details.code, 'PROJECT_ARCHIVED');
  return true;
};

for (const method of ['PUT', 'DELETE', 'POST', 'PATCH']) {
  test(`${method} sobre un hijo de un proyecto archivado se rechaza con PROJECT_ARCHIVED`, async () => {
    const f = fixture();
    archive(f, 'pA');
    const ctx: any = context('own', {}, method);
    await assert.rejects(policy(ctx, ANY, f), isArchivedError);
  });
}

test('GET sobre un proyecto archivado sigue permitido', async () => {
  const f = fixture();
  archive(f, 'pA');
  assert.equal(await policy(context('own', {}, 'GET') as any, ANY, f), true);
  assert.equal(await policy(context('own', {}, 'HEAD') as any, ANY, f), true);
});

test('un proyecto no archivado deja escribir', async () => {
  const f = fixture();
  assert.equal(await policy(context('own', {}, 'PUT') as any, ANY, f), true);
});

test('el PUT del propio proyecto archivado también se rechaza', async () => {
  const f = fixture();
  archive(f, 'pA');
  await assert.rejects(
    policy(context('pA', {}, 'PUT') as any, { contentTypeUid: 'api::project.project', allowedRoles: [] }, f),
    isArchivedError,
  );
});

test('allowArchived deja pasar archivar, recuperar y las rutas que solo leen', async () => {
  const f = fixture();
  archive(f, 'pA');
  const config = { contentTypeUid: 'api::project.project', allowedRoles: [] as string[], allowArchived: true };
  assert.equal(await policy(context('pA', {}, 'POST') as any, config, f), true);
});

test('el proyecto de destino también cuenta: no se puede mover algo a un proyecto archivado', async () => {
  const f = fixture();
  archive(f, 'pA2');
  const ctx: any = context('own', { project: 'pA2', organization: 'A' }, 'PUT');
  await assert.rejects(policy(ctx, { ...ANY, contentTypeUid: 'api::test-case.test-case' }, {
    strapi: f.strapi,
  }), isArchivedError);
  // y un POST de creación con el proyecto archivado como destino
  await assert.rejects(policy(context(undefined, { project: 'pA2', organization: 'A' }, 'POST') as any, ANY, f), isArchivedError);
});

test('el proyecto de origen archivado bloquea aunque el destino no lo esté', async () => {
  const f = fixture();
  archive(f, 'pA');
  const ctx: any = context('own', { project: 'pA2', organization: 'A' }, 'PUT');
  await assert.rejects(policy(ctx, ANY, f), isArchivedError);
});

test('autoriza antes de mirar el archivado: otra organización no averigua que el proyecto existe ni su estado', async () => {
  const f = fixture();
  archive(f, 'pX');
  await assert.rejects(policy(context('foreign', {}, 'PUT') as any, ANY, f), /Cross-organization/);
});

test('un rol sin permiso recibe ROLE_NOT_ALLOWED, no el aviso de archivado', async () => {
  const f = fixture();
  archive(f, 'pA');
  await assert.rejects(
    policy(context('own', {}, 'PUT') as any, { ...ANY, allowedRoles: ['viewer'] }, f),
    /role cannot perform/,
  );
});

test('los participantes externos y los tipos sin proyecto no se bloquean', async () => {
  const f = fixture();
  archive(f, 'pA');
  f.entities.note = { documentId: 'note', organization: { documentId: 'A' } };
  assert.equal(await policy(context('note', {}, 'PUT') as any,
    { contentTypeUid: 'api::personal-note.personal-note', allowedRoles: [] }, f), true);
  f.entities.person = { documentId: 'person', organization: { documentId: 'A' }, sourceProject: { documentId: 'pA' } };
  assert.equal(await policy(context('person', {}, 'PUT') as any,
    { contentTypeUid: 'api::external-participant.external-participant', allowedRoles: [] }, f), true);
});

test('los tipos con proyecto que no están en el conjunto de alcance (plantillas de actividades, historial de importación) también se bloquean', async () => {
  const f = fixture();
  archive(f, 'pA');
  for (const uid of ['api::delivery-activity-template.delivery-activity-template', 'api::automation-import-history.automation-import-history']) {
    await assert.rejects(policy(context('own', {}, 'PUT') as any, { contentTypeUid: uid, allowedRoles: [] }, f), isArchivedError);
  }
});

test('un lote consulta el proyecto una sola vez por petición (state compartido)', async () => {
  const f = fixture();
  const state = { user: { id: 1 } };
  for (let index = 0; index < 5; index += 1) {
    const ctx: any = { ...context('own', {}, 'PUT'), state };
    await policy(ctx, ANY, f);
  }
  assert.equal(f.calls.filter(call => call === 'api::project.project:pA').length, 1);
});

test('dependencias parciales sin assertProjectWritable no rompen la política', async () => {
  const f = fixture();
  archive(f, 'pA');
  const partial = createTenantAccessPolicy({
    getUserMembershipAccessError: async () => 'unused',
    getAllowedAccessRoleCodes: () => ['owner'],
    getAllowedOrganizationDocumentIds: () => ['A'],
    getOrganizationDocumentIdFromEntity: async () => 'A',
    getOrganizationDocumentIdFromPayload: async () => null,
    getProjectDocumentIdFromEntity: async () => 'pA',
    getProjectDocumentIdFromPayload: async () => null,
    getUserProjectAccessScope: async () => ({
      allowedOrganizationDocumentIds: ['A'], unrestrictedOrganizationDocumentIds: ['A'],
      restrictedOrganizationDocumentIds: [], allowedProjectDocumentIds: [], hasProjectRestrictions: false,
    }),
    getUserMemberships: async () => [{ organization: { documentId: 'A' }, organizationRole: { code: 'owner' } }] as any,
  });
  assert.equal(await partial(context('own', {}, 'PUT') as any, ANY, f), true);
});
