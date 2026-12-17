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
    raw: goodRaw() as unknown, prompts: [] as string[],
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
  const requestJson = async (prompt: string) => { f.events.push('ai'); f.aiCalls++; f.prompts.push(prompt); await new Promise(resolve => setTimeout(resolve, 5)); return f.raw; };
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
