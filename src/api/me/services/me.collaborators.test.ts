// me.ts con roles distintos por organizacion: la asignacion de proyectos solo limita las
// organizaciones donde el rol la exige, y los datos comerciales se quitan solo donde el rol es
// colaborador.
import test from 'node:test';
import assert from 'node:assert/strict';
import createMeService from './me';
import { COMMERCIAL_KEYS } from '../../../utils/collaborator-redaction';

const commercial = { contractNumber: 'C-1', proposalNumber: 'P-1', proposalOwner: 'Ana', proposalType: 'new', proposalSentAt: '2026-01-01', paymentTermsDays: 30, currency: 'COP', serviceBillingPhases: '[]' };
const orgA = { documentId: 'A', name: 'Org A', slug: 'a', plan: 'growth', planStatus: 'active', billingNotes: 'nota A' };
const orgB = { documentId: 'B', name: 'Org B', slug: 'b', plan: 'growth', planStatus: 'active', billingNotes: 'nota B' };
const project = (documentId: string, organization: any) => ({ documentId, key: documentId, name: documentId, archivedAt: null, ...commercial, organization: { ...organization } });

function setup(roles: Array<[any, string]>) {
  const memberships = roles.map(([organization, code], index) => ({
    documentId: `m${index}`, isActive: true, organization, organizationRole: { documentId: `r${index}`, code, name: code },
  }));
  const projects = [project('pA1', orgA), project('pA2', orgA), project('pB1', orgB), project('pB2', orgB)];
  (globalThis as any).strapi = {
    db: { query: () => ({ findOne: async () => ({ id: 1, email: 'u@example.test', username: 'u', role: { id: 1 } }) }) },
    documents: (uid: string) => ({
      findMany: async (query: any) => {
        if (uid.includes('organization-membership')) return memberships;
        if (uid.includes('organization-invitation')) return [{ workspaceProjectDocumentIds: ['pA1'] }];
        if (uid === 'api::project.project') {
          const ids: string[] = query.filters.organization.documentId.$in;
          return projects.filter(item => ids.includes(item.organization.documentId));
        }
        return [];
      },
    }),
    service: () => ({ currentForOrganization: async () => null }),
  };
  return { me: createMeService() as any, projects };
}

test('a viewer in A and a developer in B sees the assigned projects of A and every project of B', async () => {
  const previous = (globalThis as any).strapi;
  try {
    const { me } = setup([[orgA, 'viewer'], [orgB, 'developer']]);
    const contexts = await me.projectContexts(1);
    assert.deepEqual(contexts.projects.map((item: any) => item.documentId).sort(), ['pA1', 'pB1', 'pB2']);
    const workspace = await me.workspace(1);
    assert.deepEqual(workspace.projects.map((item: any) => item.documentId).sort(), ['pA1', 'pB1', 'pB2']);
  } finally { (globalThis as any).strapi = previous; }
});

test('the order of the memberships does not change what each organization shows', async () => {
  const previous = (globalThis as any).strapi;
  try {
    const { me } = setup([[orgB, 'developer'], [orgA, 'viewer']]);
    const contexts = await me.projectContexts(1);
    assert.deepEqual(contexts.projects.map((item: any) => item.documentId).sort(), ['pA1', 'pB1', 'pB2']);
  } finally { (globalThis as any).strapi = previous; }
});

test('a manager in A and an owner in B: the owner organization is no longer hidden by the manager assignment', async () => {
  const previous = (globalThis as any).strapi;
  try {
    const { me } = setup([[orgA, 'manager'], [orgB, 'owner']]);
    const contexts = await me.projectContexts(1);
    assert.deepEqual(contexts.projects.map((item: any) => item.documentId).sort(), ['pA1', 'pB1', 'pB2']);
  } finally { (globalThis as any).strapi = previous; }
});

test('workspace removes commercial data only in the organizations where the role is a collaborator', async () => {
  const previous = (globalThis as any).strapi;
  try {
    const { me } = setup([[orgA, 'viewer'], [orgB, 'developer']]);
    const workspace = await me.workspace(1);
    const byId = Object.fromEntries(workspace.projects.map((item: any) => [item.documentId, item]));
    // A (viewer): sin cambios.
    for (const key of Object.keys(commercial)) assert.equal(byId.pA1[key], (commercial as any)[key]);
    assert.equal(byId.pA1.organization.billingNotes, 'nota A');
    // B (developer): ni las claves.
    for (const id of ['pB1', 'pB2']) {
      for (const key of COMMERCIAL_KEYS) {
        assert.equal(key in byId[id], false, `${id}.${key}`);
        assert.equal(key in byId[id].organization, false, `${id}.organization.${key}`);
      }
      assert.equal(byId[id].name, id);
    }
    const memberships = Object.fromEntries(workspace.memberships.map((item: any) => [item.organization.documentId, item]));
    assert.equal(memberships.A.organization.billingNotes, 'nota A');
    assert.equal('billingNotes' in memberships.B.organization, false);
    assert.equal(memberships.B.organization.name, 'Org B');
    // La organizacion activa es A (viewer): conserva las notas.
    assert.equal(workspace.projectQuota.billing.billingNotes, 'nota A');
  } finally { (globalThis as any).strapi = previous; }
});

test('billingNotes is null in the quota when the active role is a collaborator', async () => {
  const previous = (globalThis as any).strapi;
  try {
    for (const role of ['developer', 'designer']) {
      const { me } = setup([[orgB, role], [orgA, 'viewer']]);
      const workspace = await me.workspace(1);
      assert.equal(workspace.projectQuota.billing.billingNotes, null);
    }
  } finally { (globalThis as any).strapi = previous; }
});

test('the other roles receive exactly the same workspace as before (nothing is removed)', async () => {
  const previous = (globalThis as any).strapi;
  try {
    for (const role of ['owner', 'qa-lead', 'qa-engineer']) {
      const { me, projects } = setup([[orgA, role]]);
      const workspace = await me.workspace(1);
      assert.deepEqual(workspace.projects, projects.filter(item => item.organization.documentId === 'A'));
      assert.equal(workspace.memberships[0].organization.billingNotes, 'nota A');
      assert.equal(workspace.projectQuota.billing.billingNotes, 'nota A');
    }
  } finally { (globalThis as any).strapi = previous; }
});

test('projectQuota lets a designer create projects, but not a developer', async () => {
  const previous = (globalThis as any).strapi;
  try {
    for (const [role, allowed] of [['designer', true], ['developer', false]] as Array<[string, boolean]>) {
      const { me } = setup([[orgA, role]]);
      const { projectQuota } = await me.workspace(1);
      assert.equal(projectQuota.allowedByRole, allowed, role);
      assert.equal(projectQuota.canCreate, allowed && !projectQuota.limitReached, role);
    }
  } finally { (globalThis as any).strapi = previous; }
});
