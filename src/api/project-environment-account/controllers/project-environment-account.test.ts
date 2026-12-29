import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createProjectEnvironmentAccountController } from './project-environment-account';
import { decryptAccountPassword, encryptAccountPassword } from '../../../utils/environment-account-crypto';

const KEY = Buffer.alloc(32, 9).toString('base64');
process.env.JIRA_CREDENTIALS_ENCRYPTION_KEY = KEY;

const ENVIRONMENTS = [
  { id: 'env-test-1', name: 'Test', url: 'https://test.midominio.com' },
  { id: 'env-prod-1', name: 'Producción', url: 'https://app.midominio.com' },
];

function createFixture(
  options: {
    rows?: any[];
    environments?: any[];
    allowReveal?: (key: string) => boolean;
    role?: string;
    otherOrganization?: boolean;
  } = {},
) {
  const rows: any[] = (options.rows ?? []).map((row, index) => ({ id: index + 1, ...row }));
  const writes: string[] = [];
  const reads: string[] = [];
  const logs: string[] = [];
  let nextId = 100;

  const project = {
    id: 1,
    documentId: 'project1',
    organization: { id: 2, documentId: 'org1' },
    environments: options.environments ?? ENVIRONMENTS,
  };

  const strapi: any = {
    log: { info: (message: string) => logs.push(message), error: () => undefined },
    db: { query: () => ({ findOne: async () => ({ email: 'member@example.invalid' }) }) },
    documents(uid: string) {
      if (uid === 'api::organization-membership.organization-membership') {
        return {
          findMany: async () => [
            {
              documentId: 'm1',
              isActive: true,
              organization: options.otherOrganization ? { id: 99, documentId: 'org2' } : project.organization,
              organizationRole: { code: options.role ?? 'owner' },
            },
          ],
        };
      }
      if (uid === 'api::organization-invitation.organization-invitation') {
        return {
          findMany: async () => [
            { organization: project.organization, workspaceProjectDocumentIds: ['project1'], restrictProjectAccess: true },
          ],
        };
      }
      if (uid === 'api::project.project') {
        return { findOne: async ({ documentId }: any) => (documentId === 'project1' ? project : null) };
      }
      if (uid === 'api::project-environment-account.project-environment-account') {
        return {
          findMany: async ({ filters }: any) => {
            reads.push('findMany');
            return rows
              .filter(row => row.projectDocumentId === filters.projectDocumentId.$eq)
              .sort((a, b) => a.position - b.position || a.id - b.id)
              .map(row => ({ ...row }));
          },
          findOne: async ({ documentId }: any) => {
            reads.push('findOne');
            const row = rows.find(candidate => candidate.documentId === documentId);
            return row ? { ...row } : null;
          },
          create: async ({ data }: any) => {
            writes.push('create');
            const row = { id: nextId, documentId: `acc-${nextId++}`, position: 0, ...data };
            rows.push(row);
            return { ...row };
          },
          update: async ({ documentId, data }: any) => {
            writes.push('update');
            Object.assign(rows.find(candidate => candidate.documentId === documentId), data);
            return {};
          },
          delete: async ({ documentId }: any) => {
            writes.push('delete');
            rows.splice(rows.findIndex(candidate => candidate.documentId === documentId), 1);
            return {};
          },
        };
      }
      throw new Error(`Unexpected documents ${uid}`);
    },
  };

  const controller = createProjectEnvironmentAccountController({ strapi, allowReveal: options.allowReveal });

  const createCtx = (extra: { accounts?: unknown; accountDocumentId?: string; user?: boolean } = {}) => {
    const headers: Record<string, string> = {};

    return {
      headers,
      state: extra.user === false ? {} : { user: { id: 7 } },
      params: { documentId: 'project1', ...(extra.accountDocumentId ? { accountDocumentId: extra.accountDocumentId } : {}) },
      request: { body: { data: 'accounts' in extra ? { accounts: extra.accounts } : {} } },
      body: undefined as any,
      set(name: string, value: string) {
        headers[name] = value;
      },
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    };
  };

  return { controller, rows, writes, reads, logs, createCtx };
}

const validationError = (message: string) => (error: unknown) => {
  assert.ok(error instanceof errors.ValidationError, String((error as Error)?.message));
  assert.equal((error as Error).message, message);
  return true;
};

test('list and replace never expose the plain password or the ciphertext', async () => {
  const { controller, rows, createCtx } = createFixture();
  const secret = 'PlainSecret-ñ-123';

  const replaceCtx = createCtx({
    accounts: [{ environmentId: 'env-test-1', role: 'Administrador', username: 'admin@test.com', password: secret }],
  });
  await controller.replace(replaceCtx);

  assert.equal(rows.length, 1);
  assert.ok(rows[0].encryptedPassword.startsWith('v1.'));

  const listCtx = createCtx();
  await controller.list(listCtx);

  for (const ctx of [replaceCtx, listCtx]) {
    const serialized = JSON.stringify(ctx.body);

    assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes(rows[0].encryptedPassword), false);
    assert.equal(serialized.includes('encryptedPassword'), false);
    assert.equal(ctx.headers['Cache-Control'], 'no-store');
    assert.deepEqual(ctx.body, {
      data: [
        {
          documentId: rows[0].documentId,
          environmentId: 'env-test-1',
          role: 'Administrador',
          username: 'admin@test.com',
          hasPassword: true,
        },
      ],
    });
  }
});

test('the handlers require an authenticated user', async () => {
  const { controller, createCtx } = createFixture();

  for (const run of [
    () => controller.list(createCtx({ user: false })),
    () => controller.replace(createCtx({ user: false, accounts: [] })),
    () => controller.reveal(createCtx({ user: false, accountDocumentId: 'x' })),
  ]) {
    await assert.rejects(run, (error: unknown) => error instanceof errors.UnauthorizedError);
  }
});

test('replace rejects invalid payloads with the exact messages and writes nothing', async () => {
  const foreign = { documentId: 'acc-foreign', projectDocumentId: 'other-project', environmentId: 'env-test-1', role: 'X', username: 'x', position: 0 };
  const own = { documentId: 'acc-own', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'Admin', username: 'a', position: 0 };
  const base = { environmentId: 'env-test-1', role: 'Admin', username: 'admin' };
  const tooMany = Array.from({ length: 11 }, (_, index) => ({ ...base, username: `user-${index}` }));

  const cases: Array<[string, unknown, string]> = [
    ['accounts is not an array', 'x', 'Las cuentas de prueba no son válidas.'],
    ['accounts is missing', undefined, 'Las cuentas de prueba no son válidas.'],
    ['item is not an object', [5], 'Las cuentas de prueba no son válidas.'],
    ['item is an array', [[]], 'Las cuentas de prueba no son válidas.'],
    ['item is null', [null], 'Las cuentas de prueba no son válidas.'],
    ['repeated documentId', [{ ...base, documentId: 'acc-own' }, { ...base, documentId: 'acc-own' }], 'Las cuentas de prueba no son válidas.'],
    ['empty role', [{ ...base, role: '  ' }], 'Cada cuenta de prueba necesita un rol de hasta 60 caracteres.'],
    ['long role', [{ ...base, role: 'r'.repeat(61) }], 'Cada cuenta de prueba necesita un rol de hasta 60 caracteres.'],
    ['control char in role', [{ ...base, role: 'Ad\u0000min' }], 'Cada cuenta de prueba necesita un rol de hasta 60 caracteres.'],
    ['empty username', [{ ...base, username: '' }], 'Cada cuenta de prueba necesita un usuario de hasta 120 caracteres.'],
    ['long username', [{ ...base, username: 'u'.repeat(121) }], 'Cada cuenta de prueba necesita un usuario de hasta 120 caracteres.'],
    ['control char in username', [{ ...base, username: 'ad\u007fmin' }], 'Cada cuenta de prueba necesita un usuario de hasta 120 caracteres.'],
    ['unknown environment', [{ ...base, environmentId: 'env-nope-1' }], 'Una cuenta de prueba apunta a un entorno que no existe.'],
    ['missing environment', [{ role: 'Admin', username: 'admin' }], 'Una cuenta de prueba apunta a un entorno que no existe.'],
    ['too many accounts in one environment', tooMany, 'Cada entorno admite como máximo 10 cuentas de prueba.'],
    ['documentId of another project', [{ ...base, documentId: 'acc-foreign' }], 'Una cuenta de prueba no pertenece a este proyecto.'],
    ['unknown documentId', [{ ...base, documentId: 'acc-missing' }], 'Una cuenta de prueba no pertenece a este proyecto.'],
    ['password too long', [{ ...base, password: 'p'.repeat(201) }], 'La contraseña de una cuenta de prueba no es válida (máximo 200 caracteres).'],
    ['password with control char', [{ ...base, password: 'pa\nss' }], 'La contraseña de una cuenta de prueba no es válida (máximo 200 caracteres).'],
    ['password of another type', [{ ...base, password: 1234 }], 'La contraseña de una cuenta de prueba no es válida (máximo 200 caracteres).'],
  ];

  for (const [label, accounts, message] of cases) {
    const { controller, rows, writes, createCtx } = createFixture({ rows: [own, foreign] });
    const ctx = createCtx(accounts === undefined ? {} : { accounts });

    await assert.rejects(() => controller.replace(ctx), validationError(message), label);
    assert.deepEqual(writes, [], label);
    assert.equal(rows.length, 2, label);
    assert.equal(ctx.body, undefined, label);
  }
});

test('replace accepts exactly 10 accounts per environment and ignores fully empty rows', async () => {
  const { controller, rows, createCtx } = createFixture();
  const ten = Array.from({ length: 10 }, (_, index) => ({ environmentId: 'env-test-1', role: 'Rol', username: `user-${index}` }));

  await controller.replace(
    createCtx({
      accounts: [{ role: '', username: '  ' }, ...ten, { role: '', username: '', password: '' }, { role: '', username: '', password: null }],
    }),
  );

  assert.equal(rows.length, 10);
});

test('role is trimmed and collapsed, username is trimmed, password is not', async () => {
  const { controller, rows, createCtx } = createFixture();

  await controller.replace(
    createCtx({
      accounts: [{ environmentId: 'env-test-1', role: '  QA   Lead ', username: '  kim  ', password: '  con espacios  ' }],
    }),
  );

  assert.equal(rows[0].role, 'QA Lead');
  assert.equal(rows[0].username, 'kim');
  assert.equal(decryptAccountPassword(rows[0].encryptedPassword, 'project1'), '  con espacios  ');
});

test('password semantics: absent keeps, null or empty clears, string encrypts', async () => {
  const { controller, rows, createCtx } = createFixture();

  // Cuenta nueva sin clave password: sin contraseña.
  await controller.replace(createCtx({ accounts: [{ environmentId: 'env-test-1', role: 'A', username: 'a' }] }));
  assert.equal(rows[0].encryptedPassword, null);
  const documentId = rows[0].documentId;
  const item = { documentId, environmentId: 'env-test-1', role: 'A', username: 'a' };

  // String: cifra y hasPassword pasa a true.
  let ctx = createCtx({ accounts: [{ ...item, password: 'primera' }] });
  await controller.replace(ctx);
  assert.equal(ctx.body.data[0].hasPassword, true);
  const stored = rows[0].encryptedPassword;
  assert.equal(decryptAccountPassword(stored, 'project1'), 'primera');

  // Ausente: conserva.
  ctx = createCtx({ accounts: [{ ...item, role: 'Renombrado' }] });
  await controller.replace(ctx);
  assert.equal(rows[0].encryptedPassword, stored);
  assert.equal(rows[0].role, 'Renombrado');
  assert.equal(ctx.body.data[0].hasPassword, true);

  // null: borra.
  ctx = createCtx({ accounts: [{ ...item, password: null }] });
  await controller.replace(ctx);
  assert.equal(rows[0].encryptedPassword, null);
  assert.equal(ctx.body.data[0].hasPassword, false);

  // '' borra también.
  await controller.replace(createCtx({ accounts: [{ ...item, password: 'otra' }] }));
  assert.ok(rows[0].encryptedPassword);
  ctx = createCtx({ accounts: [{ ...item, password: '' }] });
  await controller.replace(ctx);
  assert.equal(rows[0].encryptedPassword, null);
  assert.equal(ctx.body.data[0].hasPassword, false);
});

test('replace is a total replacement: deletes, updates, creates and sets position', async () => {
  const own = (documentId: string, username: string, position: number) => ({
    documentId, projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'Rol', username, position, encryptedPassword: null,
  });
  const { controller, rows, createCtx } = createFixture({
    rows: [own('acc-a', 'a', 0), own('acc-b', 'b', 1), own('acc-c', 'c', 2)],
  });

  const ctx = createCtx({
    accounts: [
      { environmentId: 'env-prod-1', role: 'Nueva', username: 'nueva' },
      { documentId: 'acc-c', environmentId: 'env-test-1', role: 'Rol', username: 'c2' },
      { documentId: 'acc-a', environmentId: 'env-prod-1', role: 'Rol', username: 'a2' },
    ],
  });
  await controller.replace(ctx);

  assert.equal(rows.some(row => row.documentId === 'acc-b'), false);
  assert.deepEqual(
    ctx.body.data.map((account: any) => [account.username, account.environmentId]),
    [['nueva', 'env-prod-1'], ['c2', 'env-test-1'], ['a2', 'env-prod-1']],
  );
  assert.deepEqual(rows.map(row => [row.username, row.position]).sort(), [['a2', 2], ['c2', 1], ['nueva', 0]]);
  assert.ok(rows.every(row => row.projectDocumentId === 'project1'));
});

test('replace with an empty list removes every account of the project but not of others', async () => {
  const { controller, rows, createCtx } = createFixture({
    rows: [
      { documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0 },
      { documentId: 'acc-o', projectDocumentId: 'other', environmentId: 'env-test-1', role: 'R', username: 'o', position: 0 },
    ],
  });

  const ctx = createCtx({ accounts: [] });
  await controller.replace(ctx);

  assert.deepEqual(rows.map(row => row.documentId), ['acc-o']);
  assert.deepEqual(ctx.body, { data: [] });
});

test('replace fails before writing when the encryption key is not configured', async () => {
  const { controller, rows, writes, createCtx } = createFixture({
    rows: [{ documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0 }],
  });

  delete process.env.JIRA_CREDENTIALS_ENCRYPTION_KEY;

  try {
    await assert.rejects(
      () =>
        controller.replace(
          createCtx({ accounts: [{ environmentId: 'env-test-1', role: 'Nueva', username: 'n', password: 'secreto' }] }),
        ),
      (error: unknown) => {
        assert.ok(error instanceof errors.ApplicationError);
        assert.match((error as Error).message, /clave de cifrado/);
        assert.equal((error as Error).message.includes('secreto'), false);
        return true;
      },
    );
  } finally {
    process.env.JIRA_CREDENTIALS_ENCRYPTION_KEY = KEY;
  }

  assert.deepEqual(writes, []);
  assert.equal(rows.length, 1);
});

test('reveal returns the password with no-store and logs a line without secrets', async () => {
  const secret = 'Reveal-Me-ñ-42';
  const { controller, rows, logs, createCtx } = createFixture();

  await controller.replace(
    createCtx({ accounts: [{ environmentId: 'env-test-1', role: 'Admin', username: 'admin', password: secret }] }),
  );

  const ctx = createCtx({ accountDocumentId: rows[0].documentId });
  await controller.reveal(ctx);

  assert.deepEqual(ctx.body, { data: { password: secret } });
  assert.equal(ctx.headers['Cache-Control'], 'no-store');
  assert.deepEqual(logs, [`environment-account.reveal user=7 project=project1 account=${rows[0].documentId}`]);
  assert.equal(logs.join('\n').includes(secret), false);
  assert.equal(logs.join('\n').includes(rows[0].encryptedPassword), false);
});

test('reveal gives the same 404 for a missing account and for an account of another project', async () => {
  const { controller, createCtx } = createFixture({
    rows: [{ documentId: 'acc-foreign', projectDocumentId: 'other', environmentId: 'env-test-1', role: 'R', username: 'x', position: 0, encryptedPassword: 'v1.a.b.c' }],
  });
  const messages: string[] = [];

  for (const accountDocumentId of ['acc-missing', 'acc-foreign']) {
    const ctx = createCtx({ accountDocumentId });

    await assert.rejects(() => controller.reveal(ctx), (error: unknown) => {
      assert.ok(error instanceof errors.NotFoundError);
      messages.push((error as Error).message);
      return true;
    });
    assert.equal(ctx.body, undefined);
  }

  assert.deepEqual(messages, ['Cuenta de prueba no encontrada.', 'Cuenta de prueba no encontrada.']);
});

test('reveal rejects an account without a stored password', async () => {
  const { controller, createCtx } = createFixture({
    rows: [{ documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0, encryptedPassword: null }],
  });

  await assert.rejects(
    () => controller.reveal(createCtx({ accountDocumentId: 'acc-a' })),
    validationError('Esta cuenta no tiene contraseña guardada.'),
  );
});

test('reveal fails with a safe message when the stored ciphertext cannot be read', async () => {
  const { controller, createCtx } = createFixture({
    rows: [{ documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0, encryptedPassword: 'v1.AAAA.BBBB.CCCC' }],
  });

  await assert.rejects(
    () => controller.reveal(createCtx({ accountDocumentId: 'acc-a' })),
    (error: unknown) => {
      assert.ok(error instanceof errors.ApplicationError);
      assert.equal((error as Error).message, 'No se pudo leer la contraseña guardada. Vuelve a guardarla.');
      return true;
    },
  );
});

test('reveal answers 429 once the per-user limit is exceeded', async () => {
  const { controller, rows, createCtx } = createFixture();

  await controller.replace(
    createCtx({ accounts: [{ environmentId: 'env-test-1', role: 'Admin', username: 'admin', password: 'x-secret' }] }),
  );

  const outcomes: Array<number | 'ok'> = [];

  for (let attempt = 0; attempt < 22; attempt += 1) {
    try {
      await controller.reveal(createCtx({ accountDocumentId: rows[0].documentId }));
      outcomes.push('ok');
    } catch (error) {
      assert.equal((error as Error).message, 'Demasiadas solicitudes. Espera un momento.');
      outcomes.push((error as { status: number }).status);
    }
  }

  assert.equal(outcomes.filter(outcome => outcome === 'ok').length, 20);
  assert.deepEqual(outcomes.slice(20), [429, 429]);
});

// Llamadas directas al handler, sin pasar por la política de la ruta: el rol se comprueba en el controlador.
test('controller denies reveal to a viewer before reading, decrypting, rate limiting or logging', async () => {
  let limiterCalls = 0;
  const { controller, logs, reads, createCtx } = createFixture({
    role: 'viewer',
    allowReveal: () => {
      limiterCalls += 1;
      return true;
    },
    rows: [{ documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0, encryptedPassword: 'v1.AAAA.BBBB.CCCC' }],
  });
  const ctx = createCtx({ accountDocumentId: 'acc-a' });

  await assert.rejects(() => controller.reveal(ctx), (error: unknown) => error instanceof errors.ForbiddenError);

  assert.equal(ctx.body, undefined);
  assert.deepEqual(logs, []);
  assert.deepEqual(reads, []);
  assert.equal(limiterCalls, 0);
});

test('controller lets a designer replace the accounts', async () => {
  const { controller, rows, createCtx } = createFixture({ role: 'designer' });

  await controller.replace(
    createCtx({ accounts: [{ environmentId: 'env-test-1', role: 'Admin', username: 'admin', password: 'pw' }] }),
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].username, 'admin');
});

test('controller denies replace to viewer, manager, qa-engineer and developer without writes', async () => {
  for (const role of ['viewer', 'manager', 'qa-engineer', 'developer']) {
    const { controller, rows, writes, reads, createCtx } = createFixture({
      role,
      rows: [{ documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0 }],
    });
    const ctx = createCtx({ accounts: [] });

    await assert.rejects(() => controller.replace(ctx), (error: unknown) => error instanceof errors.ForbiddenError, role);

    assert.deepEqual(writes, [], role);
    assert.deepEqual(reads, [], role);
    assert.equal(rows.length, 1, role);
    assert.equal(ctx.body, undefined, role);
  }
});

test('controller allows list to a viewer and reveal to manager and qa-engineer', async () => {
  const row = { documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0 };
  const viewer = createFixture({ role: 'viewer', rows: [row] });
  const listCtx = viewer.createCtx();

  await viewer.controller.list(listCtx);
  assert.equal(listCtx.body.data.length, 1);

  for (const role of ['manager', 'qa-engineer']) {
    const fixture = createFixture({
      role,
      rows: [{ ...row, encryptedPassword: encryptAccountPassword('pw-direct', 'project1') }],
    });
    const ctx = fixture.createCtx({ accountDocumentId: 'acc-a' });

    await fixture.controller.reveal(ctx);
    assert.deepEqual(ctx.body, { data: { password: 'pw-direct' } }, role);
  }
});

test('controller denies a member of another organization in all three handlers', async () => {
  const { controller, writes, reads, logs, createCtx } = createFixture({
    otherOrganization: true,
    rows: [{ documentId: 'acc-a', projectDocumentId: 'project1', environmentId: 'env-test-1', role: 'R', username: 'a', position: 0, encryptedPassword: 'v1.AAAA.BBBB.CCCC' }],
  });

  for (const run of [
    () => controller.list(createCtx()),
    () => controller.replace(createCtx({ accounts: [] })),
    () => controller.reveal(createCtx({ accountDocumentId: 'acc-a' })),
  ]) {
    await assert.rejects(run, (error: unknown) => error instanceof errors.ForbiddenError);
  }

  assert.deepEqual(writes, []);
  assert.deepEqual(reads, []);
  assert.deepEqual(logs, []);
});
