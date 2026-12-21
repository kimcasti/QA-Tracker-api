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
const groqOk = (content: string) => new Response(JSON.stringify({
  choices: [{ finish_reason: 'stop', message: { content } }],
}));

function mockFetch(t: TestContext, gemini: () => Response) {
  const calls: string[] = [];
  const mock = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const href = String(url);
    const kind = href.includes(LITE) ? 'lite' : href.includes(MAIN) ? 'main' : 'groq';
    calls.push(kind);
    return kind === 'groq' ? groqOk('{"ok":"groq"}') : gemini();
  });
  return { calls, mock };
}

const cases = [
  {
    name: 'clave filtrada (403)',
    response: () => geminiError(403, 'Your API key was reported as leaked. Please use another API key.', 'PERMISSION_DENIED'),
    expected: 'GEMINI_API_KEY_LEAKED',
  },
  {
    name: 'clave inválida (400)',
    response: () => geminiError(400, 'API key not valid. Please pass a valid API key.', 'INVALID_ARGUMENT'),
    expected: 'GEMINI_API_KEY_INVALID',
  },
  {
    name: '403 genérico',
    response: () => geminiError(403, 'Requests from referer <empty> are blocked.', 'PERMISSION_DENIED'),
    expected: 'GEMINI_API_KEY_INVALID',
  },
];

for (const { name, response, expected } of cases) {
  test(`${name} con Groq: pasa a Groq sin Flash-Lite y avisa solo el motivo`, async t => {
    const { warn } = fixture(t);
    const { calls } = mockFetch(t, response);
    assert.deepEqual(await requestAiJson('prompt'), { ok: 'groq' });
    assert.deepEqual(calls, ['main', 'groq']);
    assert.equal(warn.mock.callCount(), 1);
    const message = String(warn.mock.calls[0].arguments[0]);
    assert.equal(message, 'Gemini no disponible (motivo: clave), usando fallback Groq.');
    assert.doesNotMatch(message, /referer|synthetic/);
  });

  test(`${name} sin Groq: el usuario recibe ${expected}`, async t => {
    fixture(t, { groq: false });
    const { mock } = mockFetch(t, response);
    await assert.rejects(requestAiJson('prompt'), (error: Error) => {
      assert.equal(error.message, expected);
      return true;
    });
    assert.equal(mock.mock.callCount(), 1);
  });
}

test('400 con otro mensaje no pasa a Groq', async t => {
  fixture(t);
  const { mock } = mockFetch(t, () => geminiError(400, 'Invalid argument: contents', 'INVALID_ARGUMENT'));
  await assert.rejects(requestAiJson('prompt'), (error: Error) => {
    assert.equal(error.message, 'Invalid argument: contents');
    return true;
  });
  assert.equal(mock.mock.callCount(), 1);
});
