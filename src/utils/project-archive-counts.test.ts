import test from 'node:test';
import assert from 'node:assert/strict';
import { countOrganizationUsageForLimit } from './plan-enforcement';
import { recomputeOrganizationUsageSnapshot } from './organization-usage';
import superadminService from '../api/superadmin/services/superadmin';
import meService from '../api/me/services/me';

type Where = Record<string, any>;

function install(projects: any[] = []) {
  const projectCounts: Where[] = [];
  const membership = {
    documentId: 'm1', isActive: true,
    organization: { documentId: 'org-1', name: 'Org', plan: 'starter', planStatus: 'active' },
    organizationRole: { code: 'owner' },
  };
  (globalThis as any).strapi = {
    documents: (uid: string) => ({
      findMany: async () => (uid === 'api::project.project' ? projects : uid.includes('organization-membership') ? [membership] : uid === 'api::organization.organization' ? [{ documentId: 'org-1', name: 'Org' }] : []),
      findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active' }),
      findFirst: async () => null,
      create: async ({ data }: any) => data,
      update: async ({ data }: any) => data,
    }),
    db: {
      query: (uid: string) => ({
        count: async ({ where }: { where: Where }) => { if (uid === 'api::project.project') projectCounts.push(where); return 0; },
        findOne: async () => ({ id: 1, username: 'kim', email: 'kim@example.test' }),
      }),
    },
    service: () => ({ currentForOrganization: async () => ({ projectsCount: 0 }) }),
  };
  return projectCounts;
}

const onlyActive = (where: Where) => {
  assert.deepEqual(where, { organization: { documentId: 'org-1' }, archivedAt: { $null: true } });
};

test('el límite de proyectos del plan no cuenta los archivados', async () => {
  const counts = install();
  await countOrganizationUsageForLimit('org-1', 'projects');
  assert.equal(counts.length, 1);
  onlyActive(counts[0]);
});

test('el snapshot de uso de la organización no cuenta los archivados', async () => {
  const counts = install();
  await recomputeOrganizationUsageSnapshot('org-1');
  assert.equal(counts.length, 1);
  onlyActive(counts[0]);
});

test('el conteo de proyectos de superadmin no cuenta los archivados', async () => {
  const counts = install();
  await (superadminService() as any).organizations();
  assert.equal(counts.length, 1);
  onlyActive(counts[0]);
});

test('/me/workspace devuelve los archivados pero projectQuota solo cuenta los activos', async () => {
  install([
    { documentId: 'p1', key: 'A', name: 'A', archivedAt: null, archivedByName: null, organization: { documentId: 'org-1' } },
    { documentId: 'p2', key: 'B', name: 'B', archivedAt: '2026-01-01T00:00:00.000Z', archivedByName: 'kim', organization: { documentId: 'org-1' } },
  ]);
  const workspace = await (meService() as any).workspace(1);
  assert.deepEqual(workspace.projects.map((project: any) => project.documentId), ['p1', 'p2']);
  assert.equal(workspace.projects[1].archivedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(workspace.projects[1].archivedByName, 'kim');
  assert.equal(workspace.projectQuota.currentCount, 1);
  assert.equal(workspace.projectQuota.limitReached, false);
});

test('con el cupo lleno solo por proyectos archivados, canCreate sigue siendo true', async () => {
  const many = Array.from({ length: 8 }, (_, index) => ({
    documentId: `a${index}`, key: `A${index}`, archivedAt: '2026-01-01T00:00:00.000Z', organization: { documentId: 'org-1' },
  }));
  install(many);
  const workspace = await (meService() as any).workspace(1);
  assert.equal(workspace.projects.length, 8);
  assert.equal(workspace.projectQuota.currentCount, 0);
  assert.equal(workspace.projectQuota.canCreate, true);
});

test('/me/project-contexts incluye archivedAt (null si está activo)', async () => {
  install([
    { documentId: 'p1', key: 'A', archivedAt: null, organization: { documentId: 'org-1', name: 'Org' } },
    { documentId: 'p2', key: 'B', archivedAt: '2026-01-01T00:00:00.000Z', organization: { documentId: 'org-1', name: 'Org' } },
  ]);
  const contexts = await (meService() as any).projectContexts(1);
  assert.deepEqual(contexts.projects.map((project: any) => [project.documentId, project.archivedAt]), [
    ['p1', null], ['p2', '2026-01-01T00:00:00.000Z'],
  ]);
});
