import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createProjectController } from './project';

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
      assert.equal((error as Error).message, 'Only Owner or QA Lead can create projects.');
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
