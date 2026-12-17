import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createProjectController, buildProjectUpdateData } from './project';
import archiveRoutes from '../routes/archive';
import { ADMIN_ROLES } from '../../../utils/access';

type State = {
  project: Record<string, any>;
  jobs: number;
  updates: any[];
  creates: any[];
  limitChecks: number;
  limitError?: Error;
  order: string[];
  actor: string | null;
};

function harness(initial: Record<string, any> = {}) {
  const state: State = {
    project: { documentId: 'proj-1', name: 'Portal', status: 'paused', organization: { documentId: 'org-1' }, ...initial },
    jobs: 0, updates: [], creates: [], limitChecks: 0, order: [], actor: 'kim',
  };
  const strapi: any = {
    documents(uid: string) {
      if (uid === 'api::project.project') {
        return {
          findOne: async () => structuredClone(state.project),
          update: async (input: any) => {
            state.order.push('update');
            state.updates.push(input);
            Object.assign(state.project, input.data);
            return structuredClone(state.project);
          },
          create: async (input: any) => {
            state.order.push('create');
            state.creates.push(input);
            return { documentId: 'proj-new', ...input.data };
          },
        };
      }
      if (uid === 'api::organization.organization') {
        return { findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active' }) };
      }
      throw new Error(`Unexpected uid: ${uid}`);
    },
    db: {
      metadata: { get: () => ({ tableName: 'organizations', attributes: { documentId: { columnName: 'document_id' } } }) },
      query: (uid: string) => {
        assert.equal(uid, 'api::automation-job.automation-job');
        return { count: async (input: any) => { state.order.push(`jobs:${JSON.stringify(input.where.state)}`); return state.jobs; } };
      },
      transaction: async (callback: any) => {
        state.order.push('begin');
        const trx = (table: string) => ({
          where: (where: any) => ({ forUpdate: () => ({ first: async () => { state.order.push(`lock:${table}:${where.document_id}`); } }) }),
        });
        try { return await callback({ trx }); } finally { state.order.push('commit'); }
      },
    },
  };
  const controller = createProjectController({
    strapi,
    dependencies: {
      getUserMemberships: async () => [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      getAllowedOrganizationDocumentIds: () => ['org-1'],
      getUserProjectAccessScope: async () => ({
        allowedOrganizationDocumentIds: ['org-1'], unrestrictedOrganizationDocumentIds: ['org-1'],
        restrictedOrganizationDocumentIds: [], allowedProjectDocumentIds: [], hasProjectRestrictions: false,
      }) as any,
      resolveActorName: async () => state.actor,
      assertOrganizationLimitAvailable: async () => {
        state.limitChecks += 1;
        state.order.push('limit');
        if (state.limitError) throw state.limitError;
        return {} as any;
      },
    },
  });
  const call = async (action: 'archive' | 'unarchive') => {
    const ctx: any = { state: { user: { id: 7 } }, params: { documentId: 'proj-1' }, request: { body: {} } };
    await (controller as any)[action](ctx);
    return ctx;
  };
  return { state, controller, call };
}

test('archive guarda fecha y autor (username), no toca status y responde { data: proyecto }', async () => {
  const { state, call } = harness();
  const ctx = await call('archive');
  assert.equal(state.updates.length, 1);
  assert.deepEqual(Object.keys(state.updates[0].data).sort(), ['archivedAt', 'archivedByName']);
  assert.equal(state.updates[0].data.archivedByName, 'kim');
  assert.ok(!Number.isNaN(Date.parse(state.updates[0].data.archivedAt)));
  assert.deepEqual(state.updates[0].populate, { organization: true });
  assert.equal(ctx.body.data.status, 'paused');
  assert.equal(ctx.body.data.archivedByName, 'kim');
});

test('archive es idempotente: no cambia fecha ni autor si ya estaba archivado', async () => {
  const { state, call } = harness({ archivedAt: '2026-01-01T00:00:00.000Z', archivedByName: 'ana' });
  state.actor = 'otra';
  const ctx = await call('archive');
  assert.equal(state.updates.length, 0);
  assert.equal(ctx.body.data.archivedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(ctx.body.data.archivedByName, 'ana');
});

test('archive responde 409 PROJECT_HAS_RUNNING_JOB si hay un trabajo en cola o en ejecución', async () => {
  const { state, call } = harness();
  state.jobs = 1;
  await assert.rejects(call('archive'), (error: any) => {
    assert.equal(error.status, 409);
    assert.equal(error.details.code, 'PROJECT_HAS_RUNNING_JOB');
    assert.match(error.message, /trabajo de automatización en cola o en ejecución/);
    return true;
  });
  assert.equal(state.updates.length, 0);
  assert.ok(state.order.some(entry => entry === 'jobs:{"$in":["pending","running"]}'));
});

test('archive sin nombre de usuario guarda null, nunca un correo', async () => {
  const { state, call } = harness();
  state.actor = null;
  await call('archive');
  assert.equal(state.updates[0].data.archivedByName, null);
});

test('unarchive comprueba el cupo con la organización bloqueada y limpia los dos campos', async () => {
  const { state, call } = harness({ archivedAt: '2026-01-01T00:00:00.000Z', archivedByName: 'ana' });
  const ctx = await call('unarchive');
  assert.equal(state.limitChecks, 1);
  assert.deepEqual(state.updates[0].data, { archivedAt: null, archivedByName: null });
  assert.equal(ctx.body.data.status, 'paused');
  assert.deepEqual(state.order, ['begin', 'lock:organizations:org-1', 'limit', 'update', 'commit']);
});

test('unarchive sin cupo libre devuelve el error del plan y no cambia nada', async () => {
  const { state, call } = harness({ archivedAt: '2026-01-01T00:00:00.000Z', archivedByName: 'ana' });
  state.limitError = new errors.PolicyError('Tu organización alcanzó el límite de 1 proyectos del plan Starter.', { code: 'PLAN_LIMIT_REACHED' });
  await assert.rejects(call('unarchive'), /alcanzó el límite/);
  assert.equal(state.updates.length, 0);
  assert.ok(state.project.archivedAt);
});

test('unarchive es idempotente: un proyecto no archivado no consume cupo ni se actualiza', async () => {
  const { state, call } = harness();
  const ctx = await call('unarchive');
  assert.equal(state.limitChecks, 0);
  assert.equal(state.updates.length, 0);
  assert.equal(ctx.body.data.documentId, 'proj-1');
});

test('crear comprueba el cupo otra vez con la organización bloqueada (carrera con recuperar)', async () => {
  const { state, controller } = harness();
  const ctx: any = { state: { user: { id: 7 } }, request: { body: { data: { name: 'Nuevo', organization: 'org-1' } } }, params: {} };
  await controller.create(ctx);
  assert.deepEqual(state.order, ['limit', 'begin', 'lock:organizations:org-1', 'limit', 'create', 'commit']);
});

test('archivedAt y archivedByName son del servidor: se ignoran al crear y al actualizar', async () => {
  const { state, controller } = harness();
  const forged = { archivedAt: '2020-01-01T00:00:00.000Z', archivedByName: 'intruso' };
  await controller.create({ state: { user: { id: 7 } }, request: { body: { data: { name: 'Nuevo', organization: 'org-1', ...forged } } }, params: {} } as any);
  assert.equal('archivedAt' in state.creates[0].data, false);
  assert.equal('archivedByName' in state.creates[0].data, false);
  const update = buildProjectUpdateData({ name: 'Portal', ...forged } as any);
  assert.equal('archivedAt' in update, false);
  assert.equal('archivedByName' in update, false);
});

test('las rutas: archive y unarchive son POST de ADMIN_ROLES con tenant-access y allowArchived', () => {
  assert.deepEqual(archiveRoutes.routes.map(route => [route.method, route.path, route.handler]), [
    ['POST', '/projects/:documentId/archive', 'project.archive'],
    ['POST', '/projects/:documentId/unarchive', 'project.unarchive'],
  ]);
  for (const route of archiveRoutes.routes) {
    assert.notEqual(route.config.auth, false);
    assert.deepEqual(route.config.policies, [{ name: 'global::tenant-access', config: { contentTypeUid: 'api::project.project', allowedRoles: ADMIN_ROLES, allowArchived: true } }]);
  }
});

// Vaciar el análisis y el brief de IA (H-43): null debe guardarse vacío, también sin IA en el plan.
test('buildProjectUpdateData vacía el análisis, el brief y sus hash con null', () => {
  const data = buildProjectUpdateData(
    { aiProjectInsights: null, aiWireframeBrief: null, aiProjectInsightsContextHash: null, aiWireframeBriefContextHash: null },
    { aiProjectInsights: 'texto', aiWireframeBrief: 'brief' },
  );
  assert.deepEqual(data, { aiProjectInsights: '', aiWireframeBrief: '', aiProjectInsightsContextHash: '', aiWireframeBriefContextHash: '' });
});

test('PUT con la IA en null guarda vacío aunque el plan no incluya IA (no exige la función)', async () => {
  let featureChecks = 0;
  const saved: any[] = [];
  const controller = createProjectController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::organization-membership.organization-membership') {
          return { findMany: async () => [{ documentId: 'm', isActive: true, organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] };
        }
        if (uid === 'api::organization.organization') return { findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active' }) };
        if (uid === 'api::project-environment-account.project-environment-account') return { findMany: async () => [], delete: async () => ({}) };
        return {
          findOne: async () => ({ documentId: 'proj-1', aiProjectInsights: 'viejo', aiWireframeBrief: 'viejo', organization: { documentId: 'org-1' } }),
          update: async (input: any) => { saved.push(input.data); return { documentId: 'proj-1' }; },
        };
      },
    } as any,
    dependencies: {
      getUserMemberships: async () => [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      assertOrganizationFeatureAvailable: async () => { featureChecks += 1; throw new errors.ForbiddenError('sin IA'); },
    },
  });
  const ctx: any = {
    state: { user: { id: 3 } }, params: { documentId: 'proj-1' },
    request: { body: { data: { aiProjectInsights: null, aiWireframeBrief: null, aiProjectInsightsContextHash: null, aiWireframeBriefContextHash: null } } },
  };
  await controller.update(ctx);
  assert.equal(featureChecks, 0);
  assert.equal(saved[0].aiProjectInsights, '');
  assert.equal(saved[0].aiWireframeBrief, '');
  assert.equal(saved[0].aiProjectInsightsContextHash, '');
  assert.equal(saved[0].aiWireframeBriefContextHash, '');
  // Y con texto nuevo sí exige la función de IA del plan.
  ctx.request.body.data = { aiProjectInsights: 'nuevo' };
  await assert.rejects(controller.update(ctx), /sin IA/);
  assert.equal(featureChecks, 1);
});
