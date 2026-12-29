import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createProjectController } from './project';
import { COMMERCIAL_KEYS } from '../../../utils/collaborator-redaction';

function createCtx(data: Record<string, unknown>, userId = 12) {
  return {
    state: {
      user: {
        id: userId,
      },
    },
    request: {
      body: {
        data,
      },
    },
    params: {},
    body: undefined as unknown,
  };
}

test('project create rejects non-admin roles before checking plan limits', async () => {
  let limitCheckCount = 0;

  const controller = createProjectController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::organization.organization') {
          return {
            findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active' }),
          };
        }

        if (uid === 'api::project.project') {
          return {
            create: async () => ({ documentId: 'proj-1' }),
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'viewer' } }] as any,
      assertOrganizationLimitAvailable: async () => {
        limitCheckCount += 1;
      },
    },
  });

  await assert.rejects(
    () => controller.create(createCtx({ name: 'Portal', organization: 'org-1' }) as any),
    (error: unknown) => {
      assert.ok(error instanceof errors.ForbiddenError);
      assert.equal((error as Error).message, 'Only Owner, QA Lead or Designer can create projects.');
      return true;
    },
  );

  assert.equal(limitCheckCount, 0);
});

test('project create blocks AI payloads when the plan does not include AI', async () => {
  let createCount = 0;

  const controller = createProjectController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::organization.organization') {
          return {
            findOne: async () => ({ documentId: 'org-1', plan: 'starter', planStatus: 'active' }),
          };
        }

        if (uid === 'api::project.project') {
          return {
            create: async () => {
              createCount += 1;
              return { documentId: 'proj-2' };
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'owner' } }] as any,
      assertOrganizationLimitAvailable: async () => ({ effectivePlan: 'starter' }),
      assertOrganizationFeatureAvailable: async () => {
        throw new errors.ForbiddenError('AI feature unavailable.');
      },
    },
  });

  await assert.rejects(
    () =>
      controller.create(
        createCtx({
          name: 'Portal',
          organization: 'org-1',
          aiProjectInsights: 'Resumen generado',
        }) as any,
      ),
    (error: unknown) => {
      assert.ok(error instanceof errors.ForbiddenError);
      assert.equal((error as Error).message, 'AI feature unavailable.');
      return true;
    },
  );

  assert.equal(createCount, 0);
});

test('project create persists normalized payload for authorized users', async () => {
  let createdPayload: Record<string, any> | null = null;

  const controller = createProjectController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::organization.organization') {
          return {
            findOne: async () => ({ documentId: 'org-1', plan: 'growth', planStatus: 'active' }),
          };
        }

        if (uid === 'api::project.project') {
          return {
            create: async (input: Record<string, unknown>) => {
              createdPayload = input;
              return { documentId: 'proj-3', name: 'Portal' };
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      assertOrganizationLimitAvailable: async () => ({ effectivePlan: 'growth' }),
      assertOrganizationFeatureAvailable: async () => ({ effectivePlan: 'growth' }),
    },
  });

  const ctx = createCtx({
    name: 'Portal',
    key: 'PORT',
    organization: 'org-1',
    teamMembers: ['kim', 'sam'],
    coreRequirements: ['auth', 'qa'],
    serviceBillingPhases: [{ name: 'descubrimiento' }],
    paymentTermsDays: 15,
    aiProjectInsights: 'Resumen',
  });

  await controller.create(ctx as any);

  assert.deepEqual(createdPayload?.data, {
    name: 'Portal',
    key: 'PORT',
    description: '',
    version: '',
    status: 'active',
    icon: '',
    logoDataUrl: null,
    teamMembers: ['kim', 'sam'],
    purpose: '',
    coreRequirements: ['auth', 'qa'],
    businessRules: '',
    aiProjectInsights: 'Resumen',
    aiWireframeBrief: '',
    aiProjectInsightsContextHash: '',
    aiWireframeBriefContextHash: '',
    applicationType: null,
    designSystem: null,
    serviceBillingPhases: JSON.stringify([{ name: 'descubrimiento' }]),
    proposalType: null,
    proposalSentAt: null,
    projectStartAt: null,
    applicationCreatedAt: null,
    environments: [],
    contractNumber: null,
    proposalNumber: null,
    currency: null,
    paymentTermsDays: 15,
    proposalOwner: null,
    organization: 'org-1',
  });
  assert.deepEqual(ctx.body, {
    data: { documentId: 'proj-3', name: 'Portal' },
  });
});

function createDateTestController(captured: { create?: any; update?: any; accounts?: any }) {
  return createProjectController({
    strapi: {
      documents(uid: string) {
        if (uid === 'api::organization-membership.organization-membership') {
          return {
            findMany: async () => [
              { documentId: 'm-1', isActive: true, organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } },
            ],
          };
        }

        if (uid === 'api::organization.organization') {
          return { findOne: async () => ({ documentId: 'org-1', plan: 'growth', planStatus: 'active' }) };
        }

        if (uid === 'api::project-environment-account.project-environment-account') {
          return captured.accounts ?? { findMany: async () => [], delete: async () => ({}) };
        }

        if (uid === 'api::project.project') {
          return {
            findOne: async () => ({ documentId: 'proj-1', organization: { documentId: 'org-1' } }),
            create: async (input: Record<string, unknown>) => {
              captured.create = input;
              return { documentId: 'proj-1' };
            },
            update: async (input: Record<string, unknown>) => {
              captured.update = input;
              return { documentId: 'proj-1' };
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
    } as any,
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      assertOrganizationLimitAvailable: async () => ({ effectivePlan: 'growth' }),
    },
  });
}

function createUpdateCtx(data: Record<string, unknown>) {
  return { ...createCtx(data), params: { documentId: 'proj-1' } };
}

test('project create stores applicationCreatedAt when provided', async () => {
  const captured: { create?: any } = {};
  const controller = createDateTestController(captured);

  await controller.create(
    createCtx({ name: 'Portal', organization: 'org-1', applicationCreatedAt: '2024-03-15' }) as any,
  );

  assert.equal(captured.create.data.applicationCreatedAt, '2024-03-15');
});

test('project update sets, clears and normalizes applicationCreatedAt', async () => {
  const captured: { update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal', applicationCreatedAt: '2023-01-31' }) as any);
  assert.equal(captured.update.data.applicationCreatedAt, '2023-01-31');

  await controller.update(createUpdateCtx({ name: 'Portal', applicationCreatedAt: '' }) as any);
  assert.equal(captured.update.data.applicationCreatedAt, null);

  await controller.update(createUpdateCtx({ name: 'Portal', applicationCreatedAt: null }) as any);
  assert.equal(captured.update.data.applicationCreatedAt, null);
});

test('project rejects future applicationCreatedAt with a 400 error', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);
  const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  for (const run of [
    () => controller.create(createCtx({ name: 'Portal', applicationCreatedAt: future }) as any),
    () => controller.update(createUpdateCtx({ name: 'Portal', applicationCreatedAt: future }) as any),
  ]) {
    await assert.rejects(run, (error: unknown) => {
      assert.ok(error instanceof errors.ValidationError);
      assert.equal((error as Error).message, 'La fecha de creación de la aplicación no puede ser futura.');
      return true;
    });
  }

  assert.equal(captured.create, undefined);
  assert.equal(captured.update, undefined);
});

test('project rejects malformed applicationCreatedAt with a 400 error', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);

  for (const value of ['15/03/2024', '2024-13-01', '2023-02-30', 'not-a-date', '2024-03-15T10:00:00Z']) {
    for (const run of [
      () => controller.create(createCtx({ name: 'Portal', applicationCreatedAt: value }) as any),
      () => controller.update(createUpdateCtx({ name: 'Portal', applicationCreatedAt: value }) as any),
    ]) {
      await assert.rejects(run, (error: unknown) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.equal((error as Error).message, 'La fecha de creación de la aplicación no es válida.');
        return true;
      });
    }
  }

  assert.equal(captured.create, undefined);
  assert.equal(captured.update, undefined);
});

test('project update without applicationCreatedAt key leaves the stored value untouched', async () => {
  const captured: { update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal' }) as any);

  assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'applicationCreatedAt'), false);
  assert.equal(captured.update.data.name, 'Portal');
});

test('project update with applicationCreatedAt null sends null', async () => {
  const captured: { update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal', applicationCreatedAt: null }) as any);

  assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'applicationCreatedAt'), true);
  assert.equal(captured.update.data.applicationCreatedAt, null);
});

test('project stores a valid applicationType on create and update', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);

  for (const value of ['web', 'mobile', 'web_mobile', 'api', 'desktop']) {
    await controller.create(createCtx({ name: 'Portal', organization: 'org-1', applicationType: value }) as any);
    assert.equal(captured.create.data.applicationType, value);
    await controller.update(createUpdateCtx({ name: 'Portal', applicationType: value }) as any);
    assert.equal(captured.update.data.applicationType, value);
  }
});

test('project rejects an invalid applicationType with the exact message', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);

  for (const value of ['tablet', 'WEB', 7, {}]) {
    for (const run of [
      () => controller.create(createCtx({ name: 'Portal', applicationType: value }) as any),
      () => controller.update(createUpdateCtx({ name: 'Portal', applicationType: value }) as any),
    ]) {
      await assert.rejects(run, (error: unknown) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.equal((error as Error).message, 'El tipo de aplicación no es válido.');
        return true;
      });
    }
  }

  assert.equal(captured.create, undefined);
  assert.equal(captured.update, undefined);
});

test('project update without applicationType key keeps it; null or empty clears it', async () => {
  const captured: { update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal' }) as any);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'applicationType'), false);

  await controller.update(createUpdateCtx({ name: 'Portal', applicationType: null }) as any);
  assert.equal(captured.update.data.applicationType, null);

  await controller.update(createUpdateCtx({ name: 'Portal', applicationType: '' }) as any);
  assert.equal(captured.update.data.applicationType, null);
});

test('project stores the normalized environments list on create and update', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);
  const environments = [
    { name: '  Test   QA ', url: ' test.midominio.com ', extra: 'x' },
    { name: 'Local', url: 'http://localhost:3000' },
    { name: '', url: '' },
  ];
  const expected = [
    { name: 'Test QA', url: 'https://test.midominio.com' },
    { name: 'Local', url: 'http://localhost:3000' },
  ];

  await controller.create(createCtx({ name: 'Portal', organization: 'org-1', environments }) as any);
  const withoutIds = (list: any[]) => list.map(({ id, ...rest }) => rest);
  assert.deepEqual(withoutIds(captured.create.data.environments), expected);
  for (const entry of captured.create.data.environments) assert.match(entry.id, /^[A-Za-z0-9_-]{8,40}$/);
  await controller.update(createUpdateCtx({ name: 'Portal', environments }) as any);
  assert.deepEqual(withoutIds(captured.update.data.environments), expected);

  // Los ids ya generados se conservan en guardados posteriores.
  const stored = captured.update.data.environments;
  await controller.update(createUpdateCtx({ name: 'Portal', environments: stored }) as any);
  assert.deepEqual(captured.update.data.environments, stored);
});

test('project create without the environments key stores an empty list', async () => {
  const captured: { create?: any } = {};
  const controller = createDateTestController(captured);

  await controller.create(createCtx({ name: 'Portal', organization: 'org-1' }) as any);

  assert.deepEqual(captured.create.data.environments, []);
});

test('project rejects invalid environments with the exact message', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);
  const cases: Array<[unknown, string]> = [
    ['not-a-list', 'Los entornos del proyecto no son válidos.'],
    [[{ name: 'Test', url: 'javascript:alert(1)' }], 'La URL del entorno «Test» no es válida.'],
    [[{ name: 'Test', url: '' }], 'La URL del entorno «Test» no es válida.'],
    [[{ name: '', url: 'a.com' }], 'Cada entorno necesita un nombre de hasta 40 caracteres.'],
    [
      [{ name: 'Test', url: 'a.com' }, { name: 'TEST', url: 'b.com' }],
      'Hay dos entornos con el mismo nombre: «TEST».',
    ],
  ];

  for (const [value, message] of cases) {
    for (const run of [
      () => controller.create(createCtx({ name: 'Portal', organization: 'org-1', environments: value }) as any),
      () => controller.update(createUpdateCtx({ name: 'Portal', environments: value }) as any),
    ]) {
      await assert.rejects(run, (error: unknown) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.equal((error as Error).message, message);
        return true;
      });
    }
  }

  assert.equal(captured.create, undefined);
  assert.equal(captured.update, undefined);
});

test('project update without the environments key keeps it; null or [] clears it', async () => {
  const captured: { update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal' }) as any);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'environments'), false);

  for (const value of [null, []]) {
    await controller.update(createUpdateCtx({ name: 'Portal', environments: value }) as any);
    assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'environments'), true);
    assert.deepEqual(captured.update.data.environments, []);
  }
});

test('project update removes only the accounts of environments that no longer exist', async () => {
  const deleted: string[] = [];
  const captured: { update?: any; accounts?: any } = {
    accounts: {
      findMany: async () => [
        { documentId: 'acc-keep', environmentId: 'env-keep-1' },
        { documentId: 'acc-gone', environmentId: 'env-gone-1' },
        { documentId: 'acc-gone-2', environmentId: 'env-gone-2' },
      ],
      delete: async ({ documentId }: { documentId: string }) => {
        deleted.push(documentId);
        return {};
      },
    },
  };
  const controller = createDateTestController(captured);

  await controller.update(
    createUpdateCtx({
      name: 'Portal',
      environments: [{ id: 'env-keep-1', name: 'Test', url: 'test.midominio.com' }],
    }) as any,
  );

  assert.deepEqual(deleted, ['acc-gone', 'acc-gone-2']);
});

test('project update without the environments key deletes no accounts', async () => {
  let touched = false;
  const captured: { update?: any; accounts?: any } = {
    accounts: {
      findMany: async () => {
        touched = true;
        return [{ documentId: 'acc-1', environmentId: 'env-x-123' }];
      },
      delete: async () => {
        touched = true;
        return {};
      },
    },
  };
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal' }) as any);

  assert.equal(touched, false);
});

test('project AI context hashes are kept only when valid and the AI text exists', async () => {
  const captured: { create?: any } = {};
  const controller = createProjectController({
    strapi: ({
      documents(uid: string) {
        if (uid === 'api::organization.organization') {
          return { findOne: async () => ({ documentId: 'org-1', plan: 'growth', planStatus: 'active' }) };
        }
        return { create: async (input: Record<string, unknown>) => { captured.create = input; return { documentId: 'p' }; } };
      },
    } as any),
    dependencies: {
      getUserMemberships: async () =>
        [{ organization: { documentId: 'org-1' }, organizationRole: { code: 'qa-lead' } }] as any,
      assertOrganizationLimitAvailable: async () => ({ effectivePlan: 'growth' }),
      assertOrganizationFeatureAvailable: async () => ({ effectivePlan: 'growth' }),
    },
  });
  const hash = 'abcdef0123456789';

  await controller.create(createCtx({
    name: 'P', organization: 'org-1',
    aiProjectInsights: 'texto', aiProjectInsightsContextHash: hash,
    aiWireframeBrief: 'brief', aiWireframeBriefContextHash: 'ZZ-no-valido',
  }) as any);
  assert.equal(captured.create.data.aiProjectInsightsContextHash, hash);
  assert.equal(captured.create.data.aiWireframeBriefContextHash, '');

  await controller.create(createCtx({
    name: 'P', organization: 'org-1',
    aiProjectInsights: '', aiProjectInsightsContextHash: hash,
    aiWireframeBrief: 'brief', aiWireframeBriefContextHash: 123,
  }) as any);
  assert.equal(captured.create.data.aiProjectInsightsContextHash, '');
  assert.equal(captured.create.data.aiWireframeBriefContextHash, '');

  await controller.create(createCtx({ name: 'P', organization: 'org-1', aiWireframeBrief: 'b', aiWireframeBriefContextHash: 'abc' }) as any);
  assert.equal(captured.create.data.aiWireframeBriefContextHash, '');
});

test('project accepts tomorrow (UTC) but rejects the day after tomorrow', async () => {
  const captured: { create?: any } = {};
  const controller = createDateTestController(captured);
  const day = (offset: number) =>
    new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  await controller.create(createCtx({ name: 'Portal', applicationCreatedAt: day(1) }) as any);
  assert.equal(captured.create.data.applicationCreatedAt, day(1));

  await assert.rejects(
    () => controller.create(createCtx({ name: 'Portal', applicationCreatedAt: day(2) }) as any),
    (error: unknown) => {
      assert.ok(error instanceof errors.ValidationError);
      assert.equal((error as Error).message, 'La fecha de creación de la aplicación no puede ser futura.');
      return true;
    },
  );
});


test('project designSystem: create acepta objeto válido (normalizado), ausente o null; rechaza inválido', async () => {
  const captured: { create?: any; update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.create(createCtx({ name: 'Portal', organization: 'org-1', designSystem: { library: 'antd', version: ' 5.x ' } }) as any);
  assert.deepEqual(captured.create.data.designSystem, { library: 'antd', version: '5.x', customLibrary: null });
  await controller.create(createCtx({ name: 'Portal', organization: 'org-1' }) as any);
  assert.equal(captured.create.data.designSystem, null);
  await controller.create(createCtx({ name: 'Portal', organization: 'org-1', designSystem: null }) as any);
  assert.equal(captured.create.data.designSystem, null);

  captured.create = undefined;
  for (const value of ['antd', { library: 'bootstrap' }, { library: 'custom' }, { library: 'antd', extra: 1 }]) {
    await assert.rejects(
      () => controller.create(createCtx({ name: 'Portal', organization: 'org-1', designSystem: value }) as any),
      (error: unknown) => error instanceof errors.ValidationError && /sistema de diseño|librería/.test((error as Error).message),
    );
  }
  assert.equal(captured.create, undefined);
});

test('project designSystem: update ausente conserva, null limpia, objeto normaliza e inválido rechaza', async () => {
  const captured: { update?: any } = {};
  const controller = createDateTestController(captured);

  await controller.update(createUpdateCtx({ name: 'Portal' }) as any);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'designSystem'), false);

  await controller.update(createUpdateCtx({ name: 'Portal', designSystem: null }) as any);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.update.data, 'designSystem'), true);
  assert.equal(captured.update.data.designSystem, null);

  await controller.update(createUpdateCtx({ name: 'Portal', designSystem: { library: 'custom', customLibrary: ' Sistema Interno ' } }) as any);
  assert.deepEqual(captured.update.data.designSystem, { library: 'custom', version: null, customLibrary: 'Sistema Interno' });

  captured.update = undefined;
  await assert.rejects(
    () => controller.update(createUpdateCtx({ name: 'Portal', designSystem: { library: 'bootstrap' } }) as any),
    (error: unknown) => error instanceof errors.ValidationError && (error as Error).message === 'Configuración del sistema de diseño no válida.',
  );
  assert.equal(captured.update, undefined);
});

// --- Escritura de proyectos por rol (designer) ---

type RoleHarnessOptions = { limitReached?: boolean; archived?: boolean };

// `roles` es el rol por organización; el proyecto existente (`proj-1`) pertenece a `projectOrganization`.
function roleHarness(
  roles: Record<string, string>,
  projectOrganization = 'org-1',
  options: RoleHarnessOptions = {},
) {
  const writes: Array<{ action: 'create' | 'update'; input: any }> = [];
  const deletedAccounts: string[] = [];
  let limitChecks = 0;
  const memberships = Object.entries(roles).map(([organization, code], index) => ({
    documentId: `m-${index}`, isActive: true, organization: { documentId: organization }, organizationRole: { code },
  }));
  const project = {
    documentId: 'proj-1',
    organization: { documentId: projectOrganization },
    archivedAt: options.archived ? '2026-01-01T00:00:00.000Z' : null,
  };

  const controller = createProjectController({
    strapi: {
      db: { query: () => ({ findOne: async () => ({ email: 'member@example.invalid' }) }) },
      documents(uid: string) {
        if (uid === 'api::organization-membership.organization-membership') return { findMany: async () => memberships };
        if (uid === 'api::organization-invitation.organization-invitation') return { findMany: async () => [] };
        if (uid === 'api::organization.organization') {
          return { findOne: async ({ documentId }: any) => ({ documentId, plan: 'growth', planStatus: 'active' }) };
        }
        if (uid === 'api::project-environment-account.project-environment-account') {
          return {
            findMany: async () => [
              { documentId: 'acc-keep', environmentId: 'env-keep-1' },
              { documentId: 'acc-gone', environmentId: 'env-gone-1' },
            ],
            delete: async ({ documentId }: any) => { deletedAccounts.push(documentId); return {}; },
          };
        }
        if (uid === 'api::project.project') {
          return {
            findOne: async () => project,
            create: async (input: any) => { writes.push({ action: 'create', input }); return { documentId: 'proj-new' }; },
            update: async (input: any) => { writes.push({ action: 'update', input }); return { documentId: 'proj-1' }; },
          };
        }
        throw new Error(`Unexpected uid: ${uid}`);
      },
    } as any,
    dependencies: {
      getUserMemberships: async () => memberships as any,
      assertOrganizationLimitAvailable: async () => {
        limitChecks += 1;
        if (options.limitReached) throw new errors.ForbiddenError('Project limit reached.');
        return { effectivePlan: 'growth' } as any;
      },
    },
  });

  return { controller, writes, deletedAccounts, limitChecks: () => limitChecks };
}

const roleNotAllowed = (error: any) => {
  assert.ok(error instanceof errors.ForbiddenError, String(error?.message));
  assert.equal((error.details as any)?.code, 'ROLE_NOT_ALLOWED');
  return true;
};

const createRequest = (data: Record<string, unknown>) => ({
  ...createCtx({ name: 'Portal', organization: 'org-1', ...data }),
  request: { method: 'POST', body: { data: { name: 'Portal', organization: 'org-1', ...data } } },
});
const updateRequest = (data: Record<string, unknown>) => ({
  ...createCtx(data),
  request: { method: 'PUT', body: { data } },
  params: { documentId: 'proj-1' },
});

test('project create lets a designer create, checking the plan limit', async () => {
  const { controller, writes, limitChecks } = roleHarness({ 'org-1': 'designer' });

  await controller.create(createRequest({ key: 'PORT' }) as any);

  assert.equal(writes.length, 1);
  assert.equal(writes[0].input.data.organization, 'org-1');
  assert.equal(limitChecks(), 2);
});

test('project create rejects a designer when the plan limit is reached', async () => {
  const { controller, writes, limitChecks } = roleHarness({ 'org-1': 'designer' }, 'org-1', { limitReached: true });

  await assert.rejects(() => controller.create(createRequest({}) as any), /Project limit reached/);

  assert.equal(limitChecks(), 1);
  assert.deepEqual(writes, []);
});

test('project create and update reject developer and viewer with ROLE_NOT_ALLOWED', async () => {
  for (const role of ['developer', 'viewer']) {
    const { controller, writes, limitChecks } = roleHarness({ 'org-1': role });

    await assert.rejects(() => controller.create(createRequest({}) as any), roleNotAllowed, role);
    await assert.rejects(() => controller.update(updateRequest({ name: 'Nuevo' }) as any), roleNotAllowed, role);

    assert.equal(limitChecks(), 0, role);
    assert.deepEqual(writes, [], role);
  }
});

test('project update lets a designer save the allowed fields', async () => {
  const { controller, writes } = roleHarness({ 'org-1': 'designer' });

  await controller.update(updateRequest({ name: 'Nuevo', version: '2', status: 'paused' }) as any);

  assert.deepEqual(writes.map(write => write.input.data), [
    { name: 'Nuevo', version: '2', status: 'paused', organization: 'org-1' },
  ]);
});

test('a designer cannot send any commercial key, even empty, on create or update', async () => {
  for (const key of COMMERCIAL_KEYS) {
    for (const value of ['x', '', null]) {
      const { controller, writes } = roleHarness({ 'org-1': 'designer' });

      await assert.rejects(() => controller.create(createRequest({ [key]: value }) as any), roleNotAllowed, key);
      await assert.rejects(() => controller.update(updateRequest({ name: 'N', [key]: value }) as any), roleNotAllowed, key);

      assert.deepEqual(writes, [], key);
    }
  }
});

test('owner and QA Lead keep writing commercial data', async () => {
  for (const role of ['owner', 'qa-lead']) {
    const { controller, writes } = roleHarness({ 'org-1': role });
    const commercial = { contractNumber: 'C-1', currency: 'COP', paymentTermsDays: 30 };

    await controller.create(createRequest(commercial) as any);
    await controller.update(updateRequest(commercial) as any);

    assert.deepEqual(writes.map(write => write.action), ['create', 'update']);
    for (const write of writes) assert.equal(write.input.data.contractNumber, 'C-1', role);
  }
});

test('the designer restriction applies only in the organization where the role is designer', async () => {
  const roles = { 'org-1': 'designer', 'org-2': 'owner' };
  const commercial = { contractNumber: 'C-1' };

  const own = roleHarness(roles, 'org-2');
  await own.controller.create(createRequest({ organization: 'org-2', ...commercial }) as any);
  await own.controller.update(updateRequest(commercial) as any);
  assert.deepEqual(own.writes.map(write => write.action), ['create', 'update']);

  const restricted = roleHarness(roles, 'org-1');
  await assert.rejects(() => restricted.controller.create(createRequest(commercial) as any), roleNotAllowed);
  await assert.rejects(() => restricted.controller.update(updateRequest(commercial) as any), roleNotAllowed);
  assert.deepEqual(restricted.writes, []);
});

test('a designer removing an environment deletes its orphaned accounts like an admin', async () => {
  for (const role of ['designer', 'qa-lead']) {
    const { controller, deletedAccounts } = roleHarness({ 'org-1': role });

    await controller.update(
      updateRequest({ environments: [{ id: 'env-keep-1', name: 'Test', url: 'test.midominio.com' }] }) as any,
    );

    assert.deepEqual(deletedAccounts, ['acc-gone'], role);
  }
});

test('a designer cannot update an archived project', async () => {
  const { controller, writes } = roleHarness({ 'org-1': 'designer' }, 'org-1', { archived: true });

  await assert.rejects(
    () => controller.update(updateRequest({ name: 'Nuevo' }) as any),
    (error: any) => error.details?.code === 'PROJECT_ARCHIVED',
  );
  assert.deepEqual(writes, []);
});

// Un campo nuevo del proyecto no se abre al designer sin decidirlo: o va aquí o a COMMERCIAL_KEYS.
const DESIGNER_WRITABLE_FIELDS = [
  'name', 'key', 'description', 'version', 'status', 'icon', 'logoDataUrl', 'teamMembers', 'purpose',
  'coreRequirements', 'businessRules', 'aiProjectInsights', 'aiWireframeBrief',
  'aiProjectInsightsContextHash', 'aiWireframeBriefContextHash', 'applicationType', 'designSystem',
  'projectStartAt', 'applicationCreatedAt', 'environments',
];

test('every project field is classified as designer-writable or commercial', async () => {
  const { controller, writes } = roleHarness({ 'org-1': 'owner' });

  await controller.create(createRequest({}) as any);

  // `organization` la fija el controlador, no sale de la normalización.
  const fields = Object.keys(writes[0].input.data).filter(field => field !== 'organization');
  for (const field of fields) {
    assert.notEqual(DESIGNER_WRITABLE_FIELDS.includes(field), COMMERCIAL_KEYS.has(field), `unclassified field: ${field}`);
  }
});
