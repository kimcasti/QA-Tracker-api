import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { requestAiJson } from './ai';

const MAIN = '/models/gemini-3.5-flash:generateContent';
const LITE = '/models/gemini-3.5-flash-lite:generateContent';

function fixture(t: TestContext, options: { groq?: boolean } = {}) {
  const runtime = globalThis as unknown as { strapi: unknown };
  const previous = runtime.strapi;
  const keys = ['GEMINI_API_KEY', 'VITE_GEMINI_API_KEY', 'GROQ_API_KEY', 'VITE_GROQ_API_KEY'];
  const env = keys.map(key => process.env[key]);
  keys.forEach(key => { delete process.env[key]; });
  process.env.GEMINI_API_KEY = 'synthetic-gemini';
  if (options.groq !== false) process.env.GROQ_API_KEY = 'synthetic-groq';
  const warn = t.mock.fn((_message: string) => {});
  runtime.strapi = {
    log: { warn },
    service: () => ({ authorizeAi: async () => {}, consumeAiUsage: async () => {} }),
  };
  t.after(() => {
    runtime.strapi = previous;
    keys.forEach((key, i) => {
      if (env[i] === undefined) delete process.env[key];
      else process.env[key] = env[i];
    });
  });
  return { warn };
}

const geminiError = (status: number, message: string, statusText?: string) => new Response(
  JSON.stringify({ error: { code: status, message, status: statusText } }),
  { status },
);
const quota = (message = 'Quota exceeded') => geminiError(429, message, 'RESOURCE_EXHAUSTED');
const geminiOk = (text: string, finishReason = 'STOP') => new Response(JSON.stringify({
  candidates: [{ finishReason, content: { parts: [{ text }] } }],
}));
const groqOk = (content: string) => new Response(JSON.stringify({
  choices: [{ finish_reason: 'stop', message: { content } }],
}));

type Route = (kind: 'main' | 'lite' | 'groq') => Response | Promise<Response>;

function mockFetch(t: TestContext, route: Route) {
  const calls: string[] = [];
  const mock = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const href = String(url);
    const kind = href.includes(LITE) ? 'lite' : href.includes(MAIN) ? 'main' : 'groq';
    calls.push(kind);
    return route(kind);
  });
  return { calls, mock };
}

test('cuota en el principal y Flash-Lite responde: devuelve el resultado sin tocar Groq', async t => {
  const { warn } = fixture(t);
  const { calls, mock } = mockFetch(t, kind => (kind === 'main' ? quota() : geminiOk('{"ok":"lite"}')));
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'lite' });
  assert.equal(mock.mock.callCount(), 2);
  assert.deepEqual(calls, ['main', 'lite']);

  // El aviso no expone la clave ni el texto del error.
  assert.equal(warn.mock.callCount(), 1);
  const message = String(warn.mock.calls[0].arguments[0]);
  assert.doesNotMatch(message, /synthetic-gemini/);
  assert.doesNotMatch(message, /Quota/);
  assert.equal(message, 'Gemini principal no disponible (motivo: cuota), probando con el modelo de respaldo de Gemini.');
});

test('saturación en principal y Flash-Lite: dos avisos con motivo y sin datos sensibles', async t => {
  const { warn } = fixture(t);
  const overloaded = () => geminiError(503, 'The model is overloaded. Please try again later.', 'UNAVAILABLE');
  mockFetch(t, kind => (kind === 'groq' ? groqOk('{"ok":"groq"}') : overloaded()));
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });

  const messages = warn.mock.calls.map(call => String(call.arguments[0]));
  assert.deepEqual(messages, [
    'Gemini principal no disponible (motivo: saturación), probando con el modelo de respaldo de Gemini.',
    'Gemini no disponible (motivo: saturación), usando fallback Groq.',
  ]);
  messages.forEach(message => {
    assert.doesNotMatch(message, /synthetic-gemini/);
    assert.doesNotMatch(message, /overloaded/i);
  });
});

test('timeout del principal: un único aviso con motivo timeout', async t => {
  const { warn } = fixture(t);
  mockFetch(t, kind => {
    if (kind === 'main') throw new DOMException('timeout', 'AbortError');
    return groqOk('{"ok":"groq"}');
  });
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });

  assert.equal(warn.mock.callCount(), 1);
  const message = String(warn.mock.calls[0].arguments[0]);
  assert.equal(message, 'Gemini no disponible (motivo: timeout), usando fallback Groq.');
  assert.doesNotMatch(message, /synthetic-gemini/);
});

test('cuota en principal y Flash-Lite: cae a Groq', async t => {
  fixture(t);
  const { calls } = mockFetch(t, kind => (kind === 'groq' ? groqOk('{"ok":"groq"}') : quota()));
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });
  assert.deepEqual(calls, ['main', 'lite', 'groq']);
});

test('timeout del principal no prueba Flash-Lite y cae a Groq', async t => {
  fixture(t);
  const { calls } = mockFetch(t, kind => {
    if (kind === 'main') throw new DOMException('timeout', 'AbortError');
    return groqOk('{"ok":"groq"}');
  });
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });
  assert.deepEqual(calls, ['main', 'groq']);
});

test('clave inválida en el principal no reintenta con Flash-Lite y pasa a Groq', async t => {
  fixture(t);
  const { calls } = mockFetch(t, kind => (
    kind === 'groq' ? groqOk('{"ok":"groq"}') : geminiError(400, 'API key not valid. Please pass a valid API key.', 'INVALID_ARGUMENT')
  ));
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });
  assert.deepEqual(calls, ['main', 'groq']);
});

test('Flash-Lite con 400 igualmente cae a Groq', async t => {
  fixture(t);
  const { calls } = mockFetch(t, kind => {
    if (kind === 'main') return quota();
    if (kind === 'lite') return geminiError(400, 'Invalid argument', 'INVALID_ARGUMENT');
    return groqOk('{"ok":"groq"}');
  });
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });
  assert.deepEqual(calls, ['main', 'lite', 'groq']);
});

test('Flash-Lite truncado (MAX_TOKENS) cae a Groq', async t => {
  fixture(t);
  const { calls } = mockFetch(t, kind => {
    if (kind === 'main') return quota();
    if (kind === 'lite') return geminiOk('{"ok":"a', 'MAX_TOKENS');
    return groqOk('{"ok":"groq"}');
  });
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });
  assert.deepEqual(calls, ['main', 'lite', 'groq']);
});

test('el principal responde bien: una sola llamada', async t => {
  fixture(t);
  const { mock } = mockFetch(t, () => geminiOk('{"ok":"main"}'));
  assert.deepEqual(await requestAiJson('prompt'), { ok: 'main' });
  assert.equal(mock.mock.callCount(), 1);
});

test('sin Groq y respaldo también sin cuota: se relanza el error original del principal', async t => {
  fixture(t, { groq: false });
  const { mock } = mockFetch(t, kind => quota(kind === 'main' ? 'Quota exceeded' : 'Quota exceeded for lite'));
  await assert.rejects(requestAiJson('prompt'), (error: Error) => {
    assert.match(error.message, /Quota exceeded/);
    assert.doesNotMatch(error.message, /for lite/);
    return true;
  });
  assert.equal(mock.mock.callCount(), 2);
});

test('groqReasoningEffort low añade reasoning_effort solo con un modelo gpt-oss', async t => {
  const previousModel = process.env.GROQ_MODEL;
  t.after(() => { if (previousModel === undefined) delete process.env.GROQ_MODEL; else process.env.GROQ_MODEL = previousModel; });
  const groqBody = async (model: string | undefined, options: { groqReasoningEffort?: 'low' }) => {
    fixture(t);
    if (model === undefined) delete process.env.GROQ_MODEL; else process.env.GROQ_MODEL = model;
    let body: any;
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      if (!String(url).includes('groq')) return quota();
      body = JSON.parse(String(init.body));
      return groqOk('{"ok":"groq"}');
    });
    assert.deepEqual(await requestAiJson('prompt', options), { ok: 'groq' });
    t.mock.restoreAll();
    return body;
  };
  assert.equal((await groqBody(undefined, { groqReasoningEffort: 'low' })).reasoning_effort, 'low');
  assert.equal((await groqBody('openai/gpt-oss-120b', { groqReasoningEffort: 'low' })).reasoning_effort, 'low');
  assert.equal('reasoning_effort' in await groqBody(undefined, {}), false);
  assert.equal('reasoning_effort' in await groqBody('llama-3.3-70b-versatile', { groqReasoningEffort: 'low' }), false);
});
