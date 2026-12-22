import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { errors } from '@strapi/utils';
import createAiService from './ai';
import controller from '../controllers/ai';
import routes from '../routes/ai';
import { EXPOSED_ACTIONS } from '../../../utils/access';
import { setup, empty, note } from '../../../utils/exploration-test-fixture';

const reply = { objective: 'Validar el acceso', results: ['Un bug'], pending: [], nextSteps: ['Corregir'] };
const gemini = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }));
const groq = (content: unknown = reply) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));

function fixture(t: TestContext) {
  const runtime = globalThis as any;
  const previous = runtime.strapi;
  const keys = ['GEMINI_API_KEY', 'VITE_GEMINI_API_KEY', 'GROQ_API_KEY', 'VITE_GROQ_API_KEY', 'GROQ_MODEL'];
  const env = keys.map(key => process.env[key]);
  keys.forEach(key => { delete process.env[key]; });
  process.env.GEMINI_API_KEY = 'synthetic-gemini';
  process.env.GROQ_API_KEY = 'synthetic-groq';
  t.after(() => {
    runtime.strapi = previous;
    keys.forEach((key, i) => { if (env[i] === undefined) delete process.env[key]; else process.env[key] = env[i]; });
  });

  const f = setup();
  f.run.title = 'Exploración sintética';
  f.run.exploratoryNotebook = { ...empty(), notes: [note()] };
  Object.assign(f.functionality, { name: 'Inicio de sesión' });
  const usage = { authorized: 0, charged: 0 };
  const service = createAiService();
  Object.assign(f.strapi, {
    log: { warn() {} },
    service: (uid: string) => uid === 'api::ai.ai' ? service : {
      authorizeAi: async () => { usage.authorized++; },
      consumeAiUsage: async () => { usage.charged++; },
    },
  });

  const prompts: string[] = [];
  const hosts: string[] = [];
  const provider = { respond: async (_host: string) => gemini() };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const host = new URL(url).hostname;
    const body = JSON.parse(String(init.body));
    hosts.push(host);
    prompts.push(body.contents ? body.contents[0].parts[0].text : body.messages[1].content);
    return provider.respond(host);
  });

  const call = async (data: Record<string, unknown> = {}) => {
    const ctx: any = { state: { user: { id: 1 } }, request: { body: { data: { projectId: 'pA', testRunId: 'own', ...data } } } };
    await controller.generateExploratoryConclusion(ctx);
    return ctx.body;
  };
  const untouched = () => {
    assert.equal(hosts.length, 0);
    assert.equal(usage.charged, 0);
    assert.equal(f.writes.length, 0);
  };
  return { ...f, call, usage, prompts, hosts, provider, untouched };
}

test('genera la conclusión con Gemini, cobra un uso y no bloquea ni escribe la ejecución', async t => {
  const f = fixture(t);
  assert.deepEqual(await f.call(), { data: { ...reply, notesUsed: 1, notesTotal: 1 } });
  assert.deepEqual(f.hosts, ['generativelanguage.googleapis.com']);
  assert.deepEqual(f.usage, { authorized: 1, charged: 1 });
  assert.equal(f.locks.length, 0);
  assert.equal(f.writes.length, 0);
  assert.match(f.prompts[0], /Redacta en español/);
  assert.match(f.prompts[0], /"funcionalidad":"FUN-1 Inicio de sesión"/);
  assert.match(f.prompts[0], /Ejecución: Exploración sintética/);
});

test('ignora las notas que envíe el cliente', async t => {
  const f = fixture(t);
  await f.call({ notes: [{ title: 'INYECTADA' }] });
  assert.doesNotMatch(f.prompts[0], /INYECTADA/);
});

test('cae a Groq cuando Gemini falla', async t => {
  const f = fixture(t);
  f.provider.respond = async host => host === 'api.groq.com'
    ? groq()
    : new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota exceeded' } }), { status: 429 });
  assert.equal((await f.call()).data.objective, reply.objective);
  assert.equal(f.hosts.at(-1), 'api.groq.com');
  assert.equal(f.usage.charged, 1);
});

test('una respuesta vacía del modelo es un error y no cobra uso', async t => {
  const f = fixture(t);
  delete process.env.GEMINI_API_KEY;
  f.provider.respond = async () => groq({ objective: '', results: [], pending: [], nextSteps: [] });
  await assert.rejects(f.call(), { name: 'ApplicationError', message: 'La respuesta del proveedor IA no fue válida.' });
  assert.equal(f.usage.charged, 0);
});

for (const [language, pattern] of [['en', /in English/], ['fr', /Redacta en español/], [undefined, /Redacta en español/]] as const) {
  test(`idioma ${language}`, async t => {
    const f = fixture(t);
    await f.call({ language });
    assert.match(f.prompts[0], pattern);
  });
}

for (const data of [{ projectId: '' }, { testRunId: undefined }, { testRunId: 'no válido' }, { projectId: 'a'.repeat(129) }, { testRunId: 7 }]) {
  test(`identificadores inválidos ${JSON.stringify(data)}`, async t => {
    const f = fixture(t);
    await assert.rejects(f.call(data), { name: 'ValidationError' });
    f.untouched();
  });
}

for (const [label, mutate] of [
  ['sin notas', (f: any) => { f.run.exploratoryNotebook = empty(); }],
  ['sin cuaderno', (f: any) => { delete f.run.exploratoryNotebook; }],
  ['solo imagen', (f: any) => { Object.assign(f.run.exploratoryNotebook.notes[0], { title: '', contentHtml: '<img src="https://example.test/a.png">' }); }],
] as const) test(`400 sin IA: ${label}`, async t => {
  const f = fixture(t); mutate(f);
  await assert.rejects(f.call(), {
    name: 'ValidationError',
    message: 'No saved notes with text to generate the conclusions from.',
    details: { code: 'EXPLORATORY_CONCLUSION_NO_NOTES' },
  });
  f.untouched();
  assert.equal(f.usage.authorized, 0);
});

for (const [label, mutate, data] of [
  ['otro proyecto', () => {}, { projectId: 'pA2' }],
  ['no exploratoria', (f: any) => { f.run.testType = 'functional'; }, {}],
] as const) test(`400 sin IA: ${label}`, async t => {
  const f = fixture(t); mutate(f);
  await assert.rejects(f.call(data), { name: 'ValidationError' });
  f.untouched();
  assert.equal(f.usage.authorized, 0);
});

for (const [label, mutate] of [
  ['en pausa', (f: any) => { f.run.exploratoryNotebook.state = 'paused'; }],
  ['cuaderno completado', (f: any) => { f.run.exploratoryNotebook.state = 'completed'; }],
  ['ejecución final', (f: any) => { f.run.status = 'final'; }],
  ['ejecución completada', (f: any) => { f.run.status = 'completed'; }],
] as const) test(`403 sin IA: ${label}`, async t => {
  const f = fixture(t); mutate(f);
  await assert.rejects(f.call(), (error: any) => {
    // Solo un PolicyError conserva mensaje y detalles al salir del controlador en Strapi.
    assert.ok(error instanceof errors.PolicyError);
    assert.equal(error.name, 'ForbiddenError');
    assert.equal(error.message, 'The conclusions of this exploratory run cannot be edited.');
    assert.deepEqual(error.details, { code: 'EXPLORATORY_CONCLUSION_NOT_ACTIVE' });
    return true;
  });
  f.untouched();
});

for (const target of ['viewer', 'foreign', 'restricted', 'missing']) {
  test(`${target}: mismo error que al guardar la exploración`, async t => {
    const f = fixture(t);
    if (target === 'missing') {
      f.strapi.db.transaction = async (callback: any) => callback({ trx: () => ({ where: () => ({ forUpdate: () => ({ first: async () => undefined }) }) }) });
    }
    f.ctx.params.documentId = target;
    const expected: any = await f.controller.exploration(f.ctx).then(() => null, (error: unknown) => error);
    const actual: any = await f.call({ testRunId: target }).then(() => null, (error: unknown) => error);
    assert.ok(expected && actual);
    assert.deepEqual([actual.name, actual.message], [expected.name, expected.message]);
    f.untouched();
  });
}

test('la ruta exige sesión y membresía activa, y su acción está expuesta', () => {
  const route = routes.routes.find(r => r.path === '/ai/exploratory-conclusion/generate')!;
  assert.equal(route.method, 'POST');
  assert.equal(route.handler, 'ai.generateExploratoryConclusion');
  assert.deepEqual(route.config, { auth: {}, policies: ['global::has-active-membership'] });
  assert.ok((EXPOSED_ACTIONS as readonly string[]).includes('api::ai.ai.generateExploratoryConclusion'));
});
