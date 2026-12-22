import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createTenantAccessPolicy } from '../../../policies/tenant-access';
import { createWireframeSketchesService, SKETCH_AI_TIMEOUT_MS } from './wireframe-sketches';
import controller from '../controllers/ai';
import routes from '../routes/ai';
import { EXPOSED_ACTIONS } from '../../../utils/access';

const requestId = '00000000-0000-4000-8000-000000000001';
const goodRaw = () => ({ screens: [{ title: 'Login', blocks: [{ type: 'buttons', items: [{ label: 'Entrar', primary: true }] }] }] });

function fixture() {
  const f = {
    role: 'owner', events: [] as string[], aiCalls: 0, charges: 0, rows: [] as any[], creates: 0, failCreateAfterInsert: false,
    raw: goodRaw() as unknown, prompts: [] as string[], aiOptions: [] as any[],
    project: { id: 1, documentId: 'project1', name: 'Reservas', aiWireframeBrief: 'Una reserva con aprobación', organization: { id: 2, documentId: 'org1' } } as any,
  };
  const authorize = createTenantAccessPolicy({
    getUserMemberships: async () => [{ organization: { documentId: 'org1' }, organizationRole: { code: f.role } }],
    getAllowedOrganizationDocumentIds: () => ['org1'], getAllowedAccessRoleCodes: () => [f.role],
    getUserMembershipAccessError: async () => 'denied',
    getUserProjectAccessScope: async () => ({ restrictedOrganizationDocumentIds: [], unrestrictedOrganizationDocumentIds: ['org1'], allowedProjectDocumentIds: [] }),
    getOrganizationDocumentIdFromEntity: async () => 'org1', getProjectDocumentIdFromEntity: async () => 'project1',
    getOrganizationDocumentIdFromPayload: async () => null, getProjectDocumentIdFromPayload: async () => null,
  } as any);
  const match = (row: any, where: any) => Object.entries(where || {}).every(([k, v]) => row[k] === v);
  const repository = {
    findOne: async ({ where }: any) => structuredClone(f.rows.find(row => match(row, where)) || null),
    findMany: async ({ where, orderBy, limit }: any) => {
      const rows = f.rows.filter(row => match(row, where));
      if (orderBy?.generatedAt === 'desc') rows.sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
      return structuredClone(limit ? rows.slice(0, limit) : rows);
    },
    create: async ({ data }: any) => {
      f.creates++;
      f.events.push('create');
      if (f.rows.some(row => row.requestKey === data.requestKey && row.projectKey === data.projectKey && row.organizationKey === data.organizationKey)) throw new Error('unique');
      f.rows.push({ id: f.rows.length + 1, ...structuredClone(data) });
      if (f.failCreateAfterInsert) throw new Error('unique request');
      return structuredClone(f.rows[f.rows.length - 1]);
    },
    delete: async ({ where }: any) => {
      f.events.push('delete');
      const index = f.rows.findIndex(row => match(row, where));
      return index < 0 ? null : f.rows.splice(index, 1)[0];
    },
  };
  const strapi: any = {
    documents: () => ({ findOne: async () => structuredClone(f.project) }),
    db: { query: (uid: string) => { assert.equal(uid, 'api::wireframe-sketch.wireframe-sketch'); return repository; } },
    service: (uid: string) => {
      assert.equal(uid, 'api::plan-access.plan-access');
      return {
        authorizeAi: async () => { f.events.push('authorizeAi'); },
        consumeAiUsage: async (...args: any[]) => { f.events.push('consume'); f.charges++; assert.equal(args[2], 1); },
      };
    },
  };
  const requestJson = async (prompt: string, aiOptions?: any) => { f.events.push('ai'); f.aiCalls++; f.prompts.push(prompt); f.aiOptions.push(aiOptions); await new Promise(resolve => setTimeout(resolve, 5)); return f.raw; };
  return { f, options: { strapi, authorize, requestJson } };
}
const input = (id = requestId) => ({ projectId: 'project1', requestId: id });

test('camino feliz: autoriza el plan, llama a la IA, guarda y cobra una vez al final', async () => {
  const { f, options } = fixture();
  const version = await createWireframeSketchesService(options).generate(7, input());
  assert.deepEqual(f.events, ['authorizeAi', 'ai', 'create', 'consume']);
  assert.equal(version.id, requestId);
  assert.ok(!Number.isNaN(Date.parse(version.createdAt)));
  assert.equal(version.spec.screens[0].id, 's1');
  assert.equal(f.rows.length, 1);
  assert.equal(f.rows[0].projectKey, 'project1');
  assert.equal(f.rows[0].organizationKey, 'org1');
  assert.equal(f.rows[0].requestKey, requestId);
  assert.match(f.prompts[0], /<brief>\nUna reserva con aprobación\n<\/brief>/);
});

test('repetir el mismo requestId no vuelve a llamar a la IA ni a cobrar', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  const first = await service.generate(7, input());
  const second = await service.generate(7, input());
  assert.deepEqual(second, first);
  assert.equal(f.aiCalls, 1);
  assert.equal(f.charges, 1);
  assert.equal(f.rows.length, 1);
});

test('dos generate concurrentes con el mismo requestId hacen una sola llamada de IA', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  const [a, b] = await Promise.all([service.generate(7, input()), service.generate(7, input())]);
  assert.deepEqual(a, b);
  assert.equal(f.aiCalls, 1);
  assert.equal(f.charges, 1);
});

test('una respuesta basura de la IA da ApplicationError, no guarda y no cobra', async () => {
  const { f, options } = fixture();
  f.raw = { screens: [{ title: 'x', blocks: [] }], secreto: 'texto' };
  await assert.rejects(createWireframeSketchesService(options).generate(7, input()), (error: any) => {
    assert.ok(error instanceof errors.ApplicationError);
    assert.equal(error.message, 'La respuesta del proveedor IA no fue válida.');
    return true;
  });
  assert.equal(f.rows.length, 0);
  assert.equal(f.charges, 0);
});

test('un fallo del proveedor no guarda ni cobra y libera la cola del proyecto', async () => {
  const { f, options } = fixture();
  let fail = true;
  const service = createWireframeSketchesService({ ...options, requestJson: async () => { if (fail) throw new errors.ApplicationError('AI_PROVIDER_TIMEOUT'); return goodRaw(); } });
  await assert.rejects(service.generate(7, input()), /AI_PROVIDER_TIMEOUT/);
  assert.equal(f.rows.length, 0);
  assert.equal(f.charges, 0);
  fail = false;
  await service.generate(7, input());
  assert.equal(f.rows.length, 1);
  assert.equal(f.charges, 1);
});

test('sin brief guardado o con brief excesivo: ValidationError y sin llamada de IA', async () => {
  for (const brief of [undefined, null, '', '   ', 'x'.repeat(30001), 5]) {
    const { f, options } = fixture();
    f.project.aiWireframeBrief = brief;
    await assert.rejects(createWireframeSketchesService(options).generate(7, input()), (error: any) => {
      assert.ok(error instanceof errors.ValidationError);
      assert.equal(error.message, 'Guarda primero el brief de wireframe del proyecto.');
      return true;
    });
    assert.equal(f.aiCalls, 0);
    assert.equal(f.charges, 0);
  }
});

test('requestId inválido o claves extra dan ValidationError sin tocar IA ni base', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  for (const bad of [null, 'x', [], {}, { projectId: 'project1' }, { projectId: 'project1', requestId: 'no-uuid' }, { projectId: 'project1', requestId, confirmedExternalSend: true }, { projectId: 'project1', requestId: 5 }]) {
    await assert.rejects(service.generate(7, bad as any), errors.ValidationError);
  }
  assert.equal(f.aiCalls, 0);
  assert.equal(f.rows.length, 0);
});

test('la autorización denegada falla sin llamar a la IA', async () => {
  const { f, options } = fixture();
  f.role = 'viewer';
  await assert.rejects(createWireframeSketchesService(options).generate(7, input()), errors.ForbiddenError);
  assert.equal(f.aiCalls, 0);
  assert.equal(f.charges, 0);
  assert.equal(f.rows.length, 0);
});

test('si el create falla por carrera y la fila ya existe, la devuelve sin cobrar; si no, relanza', async () => {
  const { f, options } = fixture();
  f.failCreateAfterInsert = true;
  const version = await createWireframeSketchesService(options).generate(7, input());
  assert.equal(version.id, requestId);
  assert.equal(f.charges, 0);

  const other = fixture();
  const repo = other.options.strapi.db.query('api::wireframe-sketch.wireframe-sketch');
  repo.create = async () => { throw new Error('db caída'); };
  await assert.rejects(createWireframeSketchesService(other.options).generate(7, input()), /db caída/);
  assert.equal(other.f.charges, 0);
});

test('list filtra por organización y proyecto, ordena desc, limita a 10 y omite specs inválidas', async () => {
  const { f, options } = fixture();
  const spec = (title: string) => ({ version: 1, frame: 'desktop', screens: [{ id: 's1', title, blocks: [{ type: 'text', lines: 2 }] }] });
  const row = (n: number, extra: any = {}) => ({ id: n, projectKey: 'project1', organizationKey: 'org1', requestKey: `r${n}`, generatedAt: new Date(Date.UTC(2026, 0, n)).toISOString(), spec: spec(`T${n}`), ...extra });
  for (let n = 1; n <= 12; n++) f.rows.push(row(n));
  f.rows.push(row(20, { organizationKey: 'otra-org' }), row(21, { projectKey: 'otro-proyecto' }));
  const { versions } = await createWireframeSketchesService(options).list(7, 'project1');
  assert.deepEqual(versions.map(v => v.id), ['r12', 'r11', 'r10', 'r9', 'r8', 'r7', 'r6', 'r5', 'r4', 'r3']);
  assert.equal(versions[0].createdAt, '2026-01-12T00:00:00.000Z');
  assert.deepEqual(Object.keys(versions[0]).sort(), ['createdAt', 'id', 'spec']);
});

test('list omite filas con spec inválida dentro de la ventana y no expone su contenido', async () => {
  const { f, options } = fixture();
  f.rows.push(
    { id: 1, projectKey: 'project1', organizationKey: 'org1', requestKey: 'bad', generatedAt: '2026-02-01T00:00:00.000Z', spec: { screens: 'x' } },
    { id: 2, projectKey: 'project1', organizationKey: 'org1', requestKey: 'good', generatedAt: '2026-01-01T00:00:00.000Z', spec: goodRaw() },
  );
  const { versions } = await createWireframeSketchesService(options).list(7, 'project1');
  assert.deepEqual(versions.map(v => v.id), ['good']);
});

test('controlador, rutas y acciones expuestas de los bocetos', async () => {
  const calls: any[] = [];
  (globalThis as any).strapi = { service: (uid: string) => { assert.equal(uid, 'api::ai.wireframe-sketches'); return { list: async (...a: any[]) => { calls.push(a); return { versions: [] }; }, generate: async (...a: any[]) => { calls.push(a); return { id: 'one' }; } }; } };
  for (const [method, action] of [['GET', 'listProjectWireframeSketches'], ['POST', 'generateProjectWireframeSketch']] as const) {
    const route = routes.routes.find(r => r.method === method && r.path === '/ai/project/wireframe-sketches');
    assert.ok(route, method);
    assert.equal(route.handler, `ai.${action}`);
    assert.deepEqual(route.config.auth, {});
    assert.deepEqual(route.config.policies, ['global::has-active-membership']);
    assert.ok((EXPOSED_ACTIONS as readonly string[]).includes(`api::ai.ai.${action}`));
    const ctx: any = { state: { user: { id: 7 } }, query: { projectId: 'project1' }, request: { body: { data: { projectId: 'project1', requestId } } } };
    await (controller as any)[action](ctx);
    assert.deepEqual(ctx.body, { data: method === 'GET' ? { versions: [] } : { id: 'one' } });
    await assert.rejects((controller as any)[action]({ ...ctx, state: {} }), /Authentication/);
  }
  assert.deepEqual(calls, [[7, 'project1'], [7, { projectId: 'project1', requestId }]]);
  assert.equal((EXPOSED_ACTIONS as readonly string[]).some(a => a.startsWith('api::wireframe-sketch.')), false);
});

test('el solicitante por defecto de bocetos espera 120 s a Gemini antes de caer a Groq', async t => {
  assert.equal(SKETCH_AI_TIMEOUT_MS, 120_000);
  const keys = ['GEMINI_API_KEY', 'VITE_GEMINI_API_KEY', 'GROQ_API_KEY', 'VITE_GROQ_API_KEY'];
  const env = keys.map(key => process.env[key]);
  keys.forEach(key => { delete process.env[key]; });
  process.env.GEMINI_API_KEY = 'synthetic-gemini';
  process.env.GROQ_API_KEY = 'synthetic-groq';
  const runtime = globalThis as unknown as { strapi: unknown };
  const previousStrapi = runtime.strapi;
  runtime.strapi = { log: { warn() {} } };
  t.after(() => {
    runtime.strapi = previousStrapi;
    keys.forEach((key, i) => { if (env[i] === undefined) delete process.env[key]; else process.env[key] = env[i]; });
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let geminiSignal: AbortSignal | undefined;
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    attempts++;
    if (attempts > 1) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(goodRaw()) } }] }));
    geminiSignal = init.signal!;
    return new Promise<Response>((_resolve, reject) => {
      geminiSignal!.addEventListener('abort', () => reject(new DOMException('Synthetic timeout', 'AbortError')), { once: true });
    });
  });
  const { f, options } = fixture();
  const { requestJson: _omitted, ...withoutRequester } = options;
  const result = createWireframeSketchesService(withoutRequester).generate(7, input());
  void result.catch(() => {});
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(geminiSignal);
  t.mock.timers.tick(60_000);
  assert.equal(geminiSignal.aborted, false);
  t.mock.timers.tick(59_999);
  assert.equal(geminiSignal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(geminiSignal.aborted, true);
  assert.equal((await result).id, requestId);
  assert.equal(attempts, 2);
  assert.equal(f.charges, 1);
});

const otherId = '00000000-0000-4000-8000-000000000002';

test('eliminar borra solo esa versión, no llama a la IA ni cobra', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  await service.generate(7, input());
  await service.generate(7, input(otherId));
  f.events.length = 0;
  assert.equal(await service.remove(7, 'project1', requestId), undefined);
  assert.deepEqual(f.events, ['delete']);
  assert.deepEqual(f.rows.map(row => row.requestKey), [otherId]);
  assert.deepEqual((await service.list(7, 'project1')).versions.map(version => version.id), [otherId]);
  assert.equal(f.aiCalls, 2);
  assert.equal(f.charges, 2);
});

test('eliminar: 404 si no existe o es de otro proyecto u organización; el id debe ser UUID', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  await service.generate(7, input());
  await assert.rejects(service.remove(7, 'project1', 'no-uuid'), { name: 'ValidationError' });
  await assert.rejects(service.remove(7, 'project1', otherId), { name: 'NotFoundError' });
  f.rows[0].projectKey = 'project2';
  await assert.rejects(service.remove(7, 'project1', requestId), { name: 'NotFoundError' });
  f.rows[0].projectKey = 'project1';
  f.rows[0].organizationKey = 'org2';
  await assert.rejects(service.remove(7, 'project1', requestId), { name: 'NotFoundError' });
  assert.equal(f.rows.length, 1);
});

test('eliminar exige el mismo permiso que generar (un viewer no puede)', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  await service.generate(7, input());
  f.role = 'viewer';
  await assert.rejects(service.remove(7, 'project1', requestId), /role/i);
  assert.equal(f.rows.length, 1);
});

test('el controlador responde 204 y la ruta DELETE está declarada con la política de membresía y la acción expuesta', async () => {
  const calls: any[] = [];
  const previous = (globalThis as any).strapi;
  (globalThis as any).strapi = { service: (uid: string) => ({ remove: async (...args: any[]) => { calls.push([uid, ...args]); } }) };
  try {
    for (const [action, uid, path] of [
      ['deleteProjectWireframeSketch', 'api::ai.wireframe-sketches', '/ai/project/wireframe-sketches/:versionId'],
      ['deleteProjectWireframe', 'api::ai.wireframes', '/ai/project/wireframes/:versionId'],
    ] as const) {
      const route = routes.routes.find(item => item.method === 'DELETE' && item.path === path)!;
      assert.ok(route, path);
      assert.equal(route.handler, `ai.${action}`);
      assert.deepEqual(route.config.policies, ['global::has-active-membership']);
      assert.deepEqual(route.config.auth, {});
      assert.ok((EXPOSED_ACTIONS as readonly string[]).includes(`api::ai.ai.${action}`));
      const ctx: any = { state: { user: { id: 7 } }, query: { projectId: 'project1' }, params: { versionId: requestId } };
      await (controller as any)[action](ctx);
      assert.equal(ctx.status, 204);
      assert.equal(ctx.body, null);
      await assert.rejects((controller as any)[action]({ ...ctx, state: {} }), /Authentication/);
    }
    assert.deepEqual(calls, [
      ['api::ai.wireframe-sketches', 7, 'project1', requestId],
      ['api::ai.wireframes', 7, 'project1', requestId],
    ]);
  } finally {
    (globalThis as any).strapi = previous;
  }
});

const antd = { library: 'antd', version: '5.x', customLibrary: null };

test('sin librería: spec guardado sin clave nueva y versión sin designSystem (POST y GET)', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, input());
  assert.equal('designSystem' in created, false);
  assert.equal('designSystem' in f.rows[0].spec, false);
  const listed = (await service.list(7, 'project1')).versions[0];
  assert.deepEqual(listed, created);
  const withNull = fixture();
  await createWireframeSketchesService(withNull.options).generate(7, { ...input(), designSystem: null });
  assert.equal('designSystem' in withNull.f.rows[0].spec, false);
  assert.equal(withNull.f.prompts[0], f.prompts[0]);
});

test('con librería: llega al prompt, se guarda en spec y se expone en primer nivel con la misma forma en POST y GET', async () => {
  const { f, options } = fixture();
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, { ...input(), designSystem: { library: 'antd', version: ' 5.x ' } });
  assert.match(f.prompts[0], /SISTEMA DE DISEÑO DE REFERENCIA[\s\S]*"Ant Design"[\s\S]*"5\.x"[\s\S]*Proyecto: Reservas/);
  assert.ok(f.prompts[0].indexOf('SISTEMA DE DISEÑO DE REFERENCIA') < f.prompts[0].indexOf('<brief>'));
  assert.deepEqual(f.rows[0].spec.designSystem, antd);
  assert.deepEqual(created.designSystem, antd);
  assert.equal('designSystem' in created.spec, false);
  const listed = (await service.list(7, 'project1')).versions[0];
  assert.deepEqual(listed, created);
  // El replay devuelve la versión guardada con su configuración y no cobra otra vez.
  const replay = await service.generate(7, input());
  assert.deepEqual(replay, created);
  assert.equal(f.aiCalls, 1);
  assert.equal(f.charges, 1);
});

test('la IA no puede inyectar designSystem en el spec; filas antiguas o corruptas se leen sin librería', async () => {
  const { f, options } = fixture();
  f.raw = { ...goodRaw(), designSystem: { library: 'mui', version: null, customLibrary: null } };
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, input());
  assert.equal('designSystem' in created, false);
  assert.equal('designSystem' in f.rows[0].spec, false);
  const old = { ...f.rows[0], id: 9, requestKey: '00000000-0000-4000-8000-000000000009', spec: { ...f.rows[0].spec, designSystem: { library: 'bootstrap' } } };
  f.rows.push(old);
  const listed = (await service.list(7, 'project1')).versions;
  assert.equal(listed.length, 2);
  assert.ok(listed.every(version => !('designSystem' in version) && !('designSystem' in version.spec)));
});

test('configuración inválida: no consulta plan, no llama a la IA, no guarda ni cobra', async () => {
  for (const designSystem of ['antd', { library: 'bootstrap' }, { library: 'antd', extra: 1 }, { library: 'antd', version: 'a\nb' }, { library: 'custom' }, { library: 'antd', customLibrary: 'X' }]) {
    const { f, options } = fixture();
    await assert.rejects(createWireframeSketchesService(options).generate(7, { ...input(), designSystem }), (error: any) => error instanceof errors.ValidationError);
    assert.deepEqual(f.events, []);
    assert.equal(f.aiCalls, 0);
    assert.equal(f.charges, 0);
    assert.equal(f.rows.length, 0);
  }
});

test('librería personalizada llega al prompt con su nombre', async () => {
  const { f, options } = fixture();
  const created = await createWireframeSketchesService(options).generate(7, { ...input(), designSystem: { library: 'custom', customLibrary: 'Sistema Interno' } });
  assert.deepEqual(created.designSystem, { library: 'custom', version: null, customLibrary: 'Sistema Interno' });
  assert.match(f.prompts[0], /"Sistema Interno"/);
});

// ---- Ampliar boceto ----
const sourceId = '00000000-0000-4000-8000-0000000000aa';
const expandId = '00000000-0000-4000-8000-0000000000bb';
const mkScreen = (title: string, nav?: { items: string[]; active: number }, extra: any = {}) => ({
  title, ...(extra.module ? { module: extra.module } : {}), ...(nav ? { nav } : {}),
  blocks: [{ type: 'heading', text: title }, { type: 'buttons', items: [{ label: 'Guardar', primary: true }] }],
});
const mkSpec = (screens: any[], pending?: string[]) => ({
  version: 1, frame: 'desktop',
  screens: screens.map((screen, index) => ({ id: `s${index + 1}`, ...screen })),
  ...(pending ? { pending } : {}),
});
const seedSource = (f: any, spec: any, extra: any = {}) =>
  f.rows.push({ id: 99, projectKey: 'project1', organizationKey: 'org1', requestKey: sourceId, generatedAt: '2026-01-01T00:00:00.000Z', spec, ...extra });
const expandInput = (extra: any = {}) => ({ projectId: 'project1', requestId: expandId, sourceVersionId: sourceId, request: 'Añadir reportes', ...extra });
const menu = ['Inicio', 'Reservas'];
const baseSource = () => mkSpec([
  mkScreen('Acceso'),
  mkScreen('Inicio', { items: menu, active: 0 }),
  mkScreen('Reservas', { items: menu, active: 1 }, { module: 'Reservas' }),
], ['Reportes', 'Pagos']);

test('ampliar: validación de entrada', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  const service = createWireframeSketchesService(options);
  const bad: any[] = [
    { projectId: 'project1', requestId: expandId, request: 'Añadir reportes' }, // request en generación
    expandInput({ request: undefined }), expandInput({ request: 5 }), expandInput({ request: ' a ' }), expandInput({ request: 'x'.repeat(501) }),
    expandInput({ request: 'hola\u0000mundo' }), expandInput({ sourceVersionId: 'no-uuid' }), expandInput({ sourceVersionId: expandId }),
    expandInput({ extra: 1 }), expandInput({ sourceVersionId: 5 }),
  ];
  for (const item of bad) await assert.rejects(service.generate(7, item), errors.ValidationError);
  assert.equal(f.aiCalls, 0);
  assert.equal(f.charges, 0);
  assert.equal(f.rows.length, 1);
});

test('ampliar: la petición se normaliza y el límite se mide recortada', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.raw = { screens: [mkScreen('Reportes')] };
  const version = await createWireframeSketchesService(options).generate(7, expandInput({ request: '  Añadir \t  reportes\r\n\r\n\r\n\r\n  con   filtros  ' }));
  assert.equal(version.spec.expansion?.request, 'Añadir reportes\n\ncon filtros');
  assert.match(f.prompts[0], /<solicitud>\nAñadir reportes\n\ncon filtros\n<\/solicitud>/);
});

test('ampliar: camino feliz, orden de eventos, expansion y fuente sin cambios', async () => {
  const { f, options } = fixture();
  const source = baseSource();
  seedSource(f, source);
  f.raw = { screens: [mkScreen('Reportes', { items: menu, active: 1 })] };
  const version = await createWireframeSketchesService(options).generate(7, expandInput());
  assert.deepEqual(f.events, ['authorizeAi', 'ai', 'create', 'consume']);
  assert.equal(version.id, expandId);
  assert.deepEqual(version.spec.expansion, { sourceVersionId: sourceId, request: 'Añadir reportes', addedScreens: 1 });
  assert.deepEqual(version.spec.screens.map(s => s.id), ['s1', 's2', 's3', 's4']);
  assert.equal(f.rows.length, 2);
  assert.deepEqual(f.rows[0].spec, source); // la fuente no se toca
  assert.deepEqual(f.rows[1].spec.expansion, version.spec.expansion);
});

test('ampliar: las pantallas existentes se copian idénticas byte a byte y las nuevas van al final', async () => {
  const { f, options } = fixture();
  const source = baseSource();
  seedSource(f, source);
  f.raw = { screens: [mkScreen('Reportes', { items: menu, active: 1 })] };
  const version = await createWireframeSketchesService(options).generate(7, expandInput());
  assert.equal(JSON.stringify(version.spec.screens.slice(0, 3)), JSON.stringify(source.screens));
  assert.equal(version.spec.screens[3].title, 'Reportes');
});

test('ampliar: el menú se une sin duplicar, se aplica a todas y active se recalcula por nombre; sin nav sigue sin nav', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.raw = { screens: [
    mkScreen('Reportes', { items: ['inicio ', 'Reservas', 'Reportes'], active: 2 }),
    mkScreen('Ajustes', { items: ['Ajustes'], active: 0 }),
    mkScreen('Bienvenida'),
  ] };
  const { spec } = await createWireframeSketchesService(options).generate(7, expandInput());
  const expected = ['Inicio', 'Reservas', 'Reportes', 'Ajustes'];
  const byTitle = Object.fromEntries(spec.screens.map(s => [s.title, s]));
  assert.equal(byTitle.Acceso.nav, undefined);
  assert.equal(byTitle.Bienvenida.nav, undefined);
  assert.deepEqual(byTitle.Inicio.nav, { items: expected, active: 0 });
  assert.deepEqual(byTitle.Reservas.nav, { items: expected, active: 1 });
  assert.deepEqual(byTitle.Reportes.nav, { items: expected, active: 2 });
  assert.deepEqual(byTitle.Ajustes.nav, { items: expected, active: 3 });
});

test('ampliar: el menú se limita a 10 y un active que ya no cabe pasa a -1', async () => {
  const { f, options } = fixture();
  const items = Array.from({ length: 10 }, (_, i) => `M${i}`);
  seedSource(f, mkSpec([mkScreen('Inicio', { items, active: 0 })]));
  f.raw = { screens: [mkScreen('Nueva', { items: ['Extra'], active: 0 })] };
  const { spec } = await createWireframeSketchesService(options).generate(7, expandInput());
  assert.deepEqual(spec.screens[0].nav?.items, items);
  assert.equal(spec.screens[1].nav?.active, -1);
});

test('ampliar: si la fuente no tiene menú, las nuevas conservan el suyo', async () => {
  const { f, options } = fixture();
  seedSource(f, mkSpec([mkScreen('Acceso')]));
  f.raw = { screens: [mkScreen('Panel', { items: ['A', 'B'], active: 1 })] };
  const { spec } = await createWireframeSketchesService(options).generate(7, expandInput());
  assert.equal(spec.screens[0].nav, undefined);
  assert.deepEqual(spec.screens[1].nav, { items: ['A', 'B'], active: 1 });
});

test('ampliar: pending de la IA o, si no, el de la fuente; se quitan los que coinciden con la petición', async () => {
  const a = fixture();
  seedSource(a.f, baseSource());
  a.f.raw = { screens: [mkScreen('Reportes')], pending: ['Pagos', ' ADD ' ] };
  let version = await createWireframeSketchesService(a.options).generate(7, expandInput());
  assert.deepEqual(version.spec.pending, ['Pagos', 'ADD']);

  const b = fixture();
  seedSource(b.f, baseSource());
  b.f.raw = { screens: [mkScreen('Reportes')] };
  version = await createWireframeSketchesService(b.options).generate(7, expandInput({ request: ' reportes ' }));
  assert.deepEqual(version.spec.pending, ['Pagos']);

  const c = fixture();
  seedSource(c.f, mkSpec([mkScreen('Inicio')], ['Pagos']));
  c.f.raw = { screens: [mkScreen('Reportes')], pending: ['pagos'] };
  version = await createWireframeSketchesService(c.options).generate(7, expandInput({ request: 'PAGOS' }));
  assert.equal(version.spec.pending, undefined);
});

test('ampliar: pending vacío de la IA se respeta; ausente o no-array usa el de la fuente', async () => {
  const run = async (pending?: unknown, withKey = true) => {
    const { f, options } = fixture();
    seedSource(f, baseSource());
    f.raw = { screens: [mkScreen('Reportes')], ...(withKey ? { pending } : {}) };
    return (await createWireframeSketchesService(options).generate(7, expandInput())).spec.pending;
  };
  assert.equal(await run([]), undefined);
  assert.deepEqual(await run(undefined, false), ['Reportes', 'Pagos']);
  assert.deepEqual(await run('Pagos'), ['Reportes', 'Pagos']);
  assert.deepEqual(await run(['Pagos']), ['Pagos']);
});

test('ampliar: tope de 4 por ampliación y de 20 en total', async () => {
  const a = fixture();
  seedSource(a.f, baseSource());
  a.f.raw = { screens: Array.from({ length: 9 }, (_, i) => mkScreen(`N${i}`)) };
  let version = await createWireframeSketchesService(a.options).generate(7, expandInput());
  assert.equal(version.spec.screens.length, 7);
  assert.equal(version.spec.expansion?.addedScreens, 4);

  const b = fixture();
  seedSource(b.f, mkSpec(Array.from({ length: 18 }, (_, i) => mkScreen(`S${i}`))));
  b.f.raw = { screens: Array.from({ length: 4 }, (_, i) => mkScreen(`N${i}`)) };
  version = await createWireframeSketchesService(b.options).generate(7, expandInput());
  assert.equal(version.spec.screens.length, 20);
  assert.equal(version.spec.expansion?.addedScreens, 2);
  assert.match(b.f.prompts[0], /entre 1 y 2\./);
  // la lectura no recorta a 12
  const { versions } = await createWireframeSketchesService(b.options).list(7, 'project1');
  assert.equal(versions.find(v => v.id === expandId)?.spec.screens.length, 20);
  assert.equal(versions.find(v => v.id === sourceId)?.spec.screens.length, 18);
});

test('ampliar: con 20 pantallas falla antes de la IA y sin cobrar', async () => {
  const { f, options } = fixture();
  seedSource(f, mkSpec(Array.from({ length: 20 }, (_, i) => mkScreen(`S${i}`))));
  await assert.rejects(createWireframeSketchesService(options).generate(7, expandInput()), (error: any) => {
    assert.ok(error instanceof errors.ValidationError);
    assert.match(error.message, /20 pantallas/);
    return true;
  });
  assert.equal(f.aiCalls, 0);
  assert.equal(f.charges, 0);
  assert.equal(f.rows.length, 1);
});

test('generar sigue limitado a 12 pantallas', async () => {
  const { f, options } = fixture();
  f.raw = { screens: Array.from({ length: 15 }, (_, i) => mkScreen(`S${i}`)) };
  const version = await createWireframeSketchesService(options).generate(7, input());
  assert.equal(version.spec.screens.length, 12);
  assert.equal(version.spec.expansion, undefined);
});

test('ampliar: fuente de otro proyecto u organización o inexistente da NotFound sin IA ni cobro', async () => {
  for (const extra of [{ projectKey: 'otro' }, { organizationKey: 'otra-org' }, { requestKey: 'zzz' }]) {
    const { f, options } = fixture();
    seedSource(f, baseSource(), extra);
    await assert.rejects(createWireframeSketchesService(options).generate(7, expandInput()), (error: any) => {
      assert.ok(error instanceof errors.NotFoundError);
      assert.equal(error.message, 'Boceto no encontrado.');
      return true;
    });
    assert.equal(f.aiCalls, 0);
    assert.equal(f.charges, 0);
  }
});

test('ampliar: la fuente puede ser cualquier versión, no solo la última', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.rows.push({ id: 100, projectKey: 'project1', organizationKey: 'org1', requestKey: 'later', generatedAt: '2026-06-01T00:00:00.000Z', spec: mkSpec([mkScreen('Otra')]) });
  f.raw = { screens: [mkScreen('Reportes')] };
  const { spec } = await createWireframeSketchesService(options).generate(7, expandInput());
  assert.equal(spec.screens[0].title, 'Acceso');
});

test('ampliar: IA sin pantallas válidas da ApplicationError sin guardar ni cobrar', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.raw = { screens: [{ title: 'x', blocks: [] }] };
  await assert.rejects(createWireframeSketchesService(options).generate(7, expandInput()), (error: any) => {
    assert.ok(error instanceof errors.ApplicationError);
    assert.equal(error.message, 'La respuesta del proveedor IA no fue válida.');
    return true;
  });
  assert.equal(f.rows.length, 1);
  assert.equal(f.charges, 0);
});

test('ampliar: sistema de diseño heredado, limpiado con null o sustituido', async () => {
  const antd = { library: 'antd', version: null, customLibrary: null };
  const run = async (extra: any) => {
    const { f, options } = fixture();
    seedSource(f, { ...baseSource(), designSystem: antd });
    f.raw = { screens: [mkScreen('Reportes')] };
    const version = await createWireframeSketchesService(options).generate(7, expandInput(extra));
    return { f, version };
  };
  let r = await run({});
  assert.deepEqual(r.version.designSystem, antd);
  assert.deepEqual(r.f.rows[1].spec.designSystem, antd);
  assert.match(r.f.prompts[0], /Ant Design/);
  r = await run({ designSystem: null });
  assert.equal(r.version.designSystem, undefined);
  assert.equal(r.f.rows[1].spec.designSystem, undefined);
  assert.doesNotMatch(r.f.prompts[0], /Ant Design/);
  r = await run({ designSystem: { library: 'mui', version: '5' } });
  assert.equal(r.version.designSystem?.library, 'mui');
  assert.match(r.f.prompts[0], /Material UI/);
  await assert.rejects(createWireframeSketchesService(fixture().options).generate(7, expandInput({ designSystem: { library: 'nope' } })), errors.ValidationError);
});

test('ampliar: no exige brief y, si existe, lo pasa como contexto', async () => {
  const a = fixture();
  a.f.project.aiWireframeBrief = null;
  seedSource(a.f, baseSource());
  a.f.raw = { screens: [mkScreen('Reportes')] };
  await createWireframeSketchesService(a.options).generate(7, expandInput());
  assert.doesNotMatch(a.f.prompts[0], /<brief>\n/);
  const b = fixture();
  seedSource(b.f, baseSource());
  b.f.raw = { screens: [mkScreen('Reportes')] };
  await createWireframeSketchesService(b.options).generate(7, expandInput());
  assert.match(b.f.prompts[0], /<brief>\nUna reserva con aprobación\n<\/brief>/);
});

test('ampliar: idempotencia y requestId reutilizado con otro propósito sin cobrar', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.raw = { screens: [mkScreen('Reportes')] };
  const service = createWireframeSketchesService(options);
  const first = await service.generate(7, expandInput());
  assert.deepEqual(await service.generate(7, expandInput()), first);
  assert.equal(f.aiCalls, 1);
  assert.equal(f.charges, 1);
  for (const other of [expandInput({ request: 'Otra cosa' }), expandInput({ sourceVersionId: '00000000-0000-4000-8000-0000000000cc' }), { projectId: 'project1', requestId: expandId }]) {
    await assert.rejects(service.generate(7, other), (error: any) => {
      assert.ok(error instanceof errors.ValidationError);
      assert.equal(error.message, 'requestId was already used for a different purpose.');
      return true;
    });
  }
  // y al revés: un requestId de generación no sirve para ampliar
  const gen = await service.generate(7, input());
  await assert.rejects(service.generate(7, expandInput({ requestId: gen.id })), /different purpose/);
  assert.equal(f.aiCalls, 2);
  assert.equal(f.charges, 2);
});

test('ampliar: dos peticiones concurrentes con el mismo requestId hacen una sola llamada', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.raw = { screens: [mkScreen('Reportes')] };
  const service = createWireframeSketchesService(options);
  const [a, b] = await Promise.all([service.generate(7, expandInput()), service.generate(7, expandInput())]);
  assert.deepEqual(a, b);
  assert.equal(f.aiCalls, 1);
  assert.equal(f.charges, 1);
});

test('list devuelve expansion de versiones ampliadas y descarta una expansion corrupta', async () => {
  const { f, options } = fixture();
  seedSource(f, baseSource());
  f.raw = { screens: [mkScreen('Reportes')] };
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, expandInput());
  f.rows.push({ id: 101, projectKey: 'project1', organizationKey: 'org1', requestKey: 'corrupta', generatedAt: '2026-01-02T00:00:00.000Z', spec: { ...baseSource(), expansion: { sourceVersionId: 'x', request: 5, addedScreens: 'y' } } });
  const { versions } = await service.list(7, 'project1');
  assert.deepEqual(versions.find(v => v.id === expandId), created);
  assert.equal(versions.find(v => v.id === 'corrupta')?.spec.expansion, undefined);
  assert.equal(versions.find(v => v.id === sourceId)?.spec.expansion, undefined);
});

test('la IA no puede inyectar expansion en una generación normal', async () => {
  const { f, options } = fixture();
  f.raw = { ...goodRaw(), expansion: { sourceVersionId: sourceId, request: 'x', addedScreens: 1 } };
  const version = await createWireframeSketchesService(options).generate(7, input());
  assert.equal(version.spec.expansion, undefined);
  assert.equal(f.rows[0].spec.expansion, undefined);
});


test('sistema de diseño del proyecto: generación nueva sin clave lo usa; con clave explícita (objeto o null) la respeta', async () => {
  const projectDs = { library: 'mui', version: null, customLibrary: null };
  const run = async (extra: any, project: any = projectDs) => {
    const { f, options } = fixture();
    if (project) f.project.designSystem = project;
    const version = await createWireframeSketchesService(options).generate(7, { ...input(), ...extra });
    return { f, version };
  };
  let r = await run({});
  assert.deepEqual(r.version.designSystem, projectDs);
  assert.deepEqual(r.f.rows[0].spec.designSystem, projectDs);
  assert.match(r.f.prompts[0], /Material UI/);

  r = await run({ designSystem: { library: 'antd' } });
  assert.equal(r.version.designSystem?.library, 'antd');
  assert.doesNotMatch(r.f.prompts[0], /Material UI/);

  r = await run({ designSystem: null });
  assert.equal('designSystem' in r.version, false);
  assert.doesNotMatch(r.f.prompts[0], /SISTEMA DE DISEÑO DE REFERENCIA/);

  r = await run({}, { library: 'bootstrap' });
  assert.equal('designSystem' in r.version, false);
});

test('sistema de diseño del proyecto: la ampliación sin clave hereda la de la fuente aunque el proyecto tenga otra', async () => {
  const antd = { library: 'antd', version: null, customLibrary: null };
  const { f, options } = fixture();
  f.project.designSystem = { library: 'mui', version: null, customLibrary: null };
  seedSource(f, { ...baseSource(), designSystem: antd });
  f.raw = { screens: [mkScreen('Reportes')] };
  const version = await createWireframeSketchesService(options).generate(7, expandInput());
  assert.deepEqual(version.designSystem, antd);
  assert.match(f.prompts[0], /Ant Design/);
  assert.doesNotMatch(f.prompts[0], /Material UI/);
});

test('ampliar: el designer amplía un boceto y el developer recibe 403 sin llamar a la IA', async () => {
  const designer = fixture();
  designer.f.role = 'designer';
  seedSource(designer.f, baseSource());
  designer.f.raw = { screens: [mkScreen('Reportes', { items: menu, active: 1 })] };
  const version = await createWireframeSketchesService(designer.options).generate(7, expandInput());
  assert.equal(version.spec.expansion?.addedScreens, 1);
  assert.equal(designer.f.charges, 1);

  const developer = fixture();
  developer.f.role = 'developer';
  seedSource(developer.f, baseSource());
  await assert.rejects(createWireframeSketchesService(developer.options).generate(7, expandInput()), (error: any) => {
    assert.ok(error instanceof errors.ForbiddenError);
    assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
    return true;
  });
  assert.equal(developer.f.aiCalls, 0);
  assert.equal(developer.f.charges, 0);
  assert.equal(developer.f.rows.length, 1);
});

test('con librería: los bloques anotados se devuelven, se guardan y list los devuelve; la IA no salta la lista blanca', async () => {
  const { f, options } = fixture();
  f.raw = { screens: [{ title: 'Login', nav: { items: ['Inicio'], active: 0, component: 'layout.sider + menu' }, blocks: [
    { type: 'table', columns: ['A', 'B'], rows: 2, component: 'table' },
    { type: 'buttons', items: [{ label: 'Entrar', primary: true }], component: '<script>' },
  ] }] };
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, { ...input(), designSystem: { library: 'antd', version: null } });
  assert.match(f.prompts[0], /ANOTACIÓN DE COMPONENTES/);
  const check = (spec: any) => {
    assert.equal(spec.screens[0].nav.component, 'Layout.Sider + Menu');
    assert.equal(spec.screens[0].blocks[0].component, 'Table');
    assert.equal('component' in spec.screens[0].blocks[1], false);
  };
  check(created.spec);
  check(f.rows[0].spec);
  check((await service.list(7, 'project1')).versions[0].spec);
});

test('sin librería: no hay component aunque la IA lo envíe', async () => {
  const { f, options } = fixture();
  f.raw = { screens: [{ title: 'Login', nav: { items: ['Inicio'], active: 0, component: 'Menu' }, blocks: [{ type: 'table', columns: ['A', 'B'], rows: 2, component: 'Table' }] }] };
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, input());
  assert.doesNotMatch(f.prompts[0], /ANOTACIÓN DE COMPONENTES/);
  assert.equal(JSON.stringify(created.spec).includes('component'), false);
  assert.equal(JSON.stringify(f.rows[0].spec).includes('component'), false);
  assert.equal(JSON.stringify((await service.list(7, 'project1')).versions).includes('component'), false);
});

test('la llamada a la IA indica annotated solo cuando hay librería', async () => {
  const withLibrary = fixture();
  await createWireframeSketchesService(withLibrary.options).generate(7, { ...input(), designSystem: { library: 'antd', version: null } });
  assert.deepEqual(withLibrary.f.aiOptions, [{ annotated: true }]);
  const without = fixture();
  await createWireframeSketchesService(without.options).generate(7, input());
  assert.deepEqual(without.f.aiOptions, [{ annotated: false }]);
});

test('fase 2: overlay, pagination y bloques nuevos se guardan y se leen de nuevo', async () => {
  const { f, options } = fixture();
  f.raw = { screens: [
    { title: 'Listado', nav: { items: ['Inicio'], active: 0 }, blocks: [
      { type: 'breadcrumb', items: ['Inicio', 'Listado'], component: 'Breadcrumb' },
      { type: 'stats', items: ['Total'] },
      { type: 'table', columns: ['A', 'B'], rows: 2, pagination: true, component: 'Table' },
    ] },
    { title: 'Confirmar', overlay: { kind: 'modal', component: 'Modal' }, nav: { items: ['Inicio'], active: 0 }, blocks: [{ type: 'steps', items: ['Uno', 'Dos'], active: 1 }] },
  ] };
  const service = createWireframeSketchesService(options);
  const created = await service.generate(7, { ...input(), designSystem: { library: 'antd', version: null } });
  const check = (spec: any) => {
    assert.equal(spec.screens[0].blocks[2].pagination, true);
    assert.equal(spec.screens[0].blocks[0].type, 'breadcrumb');
    assert.deepEqual(spec.screens[1].overlay, { kind: 'modal', component: 'Modal' });
    assert.equal('nav' in spec.screens[1], false);
  };
  check(created.spec);
  check(f.rows[0].spec);
  check((await service.list(7, 'project1')).versions[0].spec);
});
