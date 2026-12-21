import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import createAiService, { requestAiJson } from './ai';

const INCOMPLETE = 'La respuesta de la IA llegó incompleta. Inténtalo de nuevo.';
const INVALID = 'La respuesta del proveedor IA no fue válida.';
const TRUNCATED_JSON = '{"screens":[{"title":"a"},{"title":"b';

function fixture(t: TestContext) {
  const runtime = globalThis as unknown as { strapi: unknown };
  const previous = runtime.strapi;
  const keys = ['GEMINI_API_KEY', 'VITE_GEMINI_API_KEY', 'GROQ_API_KEY', 'VITE_GROQ_API_KEY', 'GROQ_MAX_COMPLETION_TOKENS'];
  const env = keys.map(key => process.env[key]);
  keys.forEach(key => { delete process.env[key]; });
  process.env.GEMINI_API_KEY = 'synthetic-gemini';
  process.env.GROQ_API_KEY = 'synthetic-groq';
  runtime.strapi = {
    log: { warn() {} },
    service: () => ({ authorizeAi: async () => {}, consumeAiUsage: async () => {} }),
  };
  t.after(() => {
    runtime.strapi = previous;
    keys.forEach((key, i) => {
      if (env[i] === undefined) delete process.env[key];
      else process.env[key] = env[i];
    });
  });
}

const quotaResponse = () => new Response(
  JSON.stringify({ error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } }),
  { status: 429 },
);
const geminiResponse = (text: string, finishReason: string) => new Response(JSON.stringify({
  candidates: [{ finishReason, content: { parts: [{ text }] } }],
}));
const groqResponse = (content: string, finishReason = 'stop') => new Response(JSON.stringify({
  choices: [{ finish_reason: finishReason, message: { content } }],
}));
const isGemini = (url: string) => new URL(url).hostname === 'generativelanguage.googleapis.com';

test('Gemini sin cuota y Groq truncado devuelve el mensaje de respuesta incompleta', async t => {
  fixture(t);
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    isGemini(url) ? quotaResponse() : groqResponse(TRUNCATED_JSON, 'length'));
  await assert.rejects(requestAiJson('prompt'), (error: Error) => {
    assert.equal(error.message, INCOMPLETE);
    return true;
  });
});

test('Gemini truncado (MAX_TOKENS) no cae a Groq y devuelve el mensaje de respuesta incompleta', async t => {
  fixture(t);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => geminiResponse(TRUNCATED_JSON, 'MAX_TOKENS'));
  await assert.rejects(requestAiJson('prompt'), (error: Error) => {
    assert.equal(error.message, INCOMPLETE);
    return true;
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('JSON recortado e inválido nunca expone el SyntaxError crudo', async t => {
  fixture(t);
  t.mock.method(globalThis, 'fetch', async () => geminiResponse(TRUNCATED_JSON, 'STOP'));
  await assert.rejects(requestAiJson('prompt'), (error: Error) => {
    assert.equal(error.message, INVALID);
    assert.doesNotMatch(error.message, /Expected|position/);
    return true;
  });
});

test('el JSON válido sigue funcionando plano, en bloque ```json y con texto alrededor', async t => {
  fixture(t);
  const texts = [
    '{"ok":"a"}',
    '```json\n{"ok":"a"}\n```',
    'Aquí tienes el resultado: {"ok":"a"} Espero que sirva.',
  ];
  let index = 0;
  t.mock.method(globalThis, 'fetch', async () => geminiResponse(texts[index++], 'STOP'));
  for (let i = 0; i < texts.length; i++) {
    assert.deepEqual(await requestAiJson('prompt'), { ok: 'a' });
  }
});

async function groqBodyWith(t: TestContext, envValue: string | undefined) {
  fixture(t);
  if (envValue === undefined) delete process.env.GROQ_MAX_COMPLETION_TOKENS;
  else process.env.GROQ_MAX_COMPLETION_TOKENS = envValue;
  let body: any;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (isGemini(url)) return quotaResponse();
    body = JSON.parse(String(init.body));
    return groqResponse('{"ok":"a"}');
  });
  await requestAiJson('prompt');
  return body;
}

test('Groq recibe max_completion_tokens 4096 por defecto', async t => {
  assert.equal((await groqBodyWith(t, undefined)).max_completion_tokens, 4096);
});

test('GROQ_MAX_COMPLETION_TOKENS válido se respeta', async t => {
  assert.equal((await groqBodyWith(t, '6000')).max_completion_tokens, 6000);
});

for (const invalid of ['abc', '0', '100', '70000', '1024.5']) {
  test(`GROQ_MAX_COMPLETION_TOKENS inválido (${invalid}) usa 4096`, async t => {
    assert.equal((await groqBodyWith(t, invalid)).max_completion_tokens, 4096);
  });
}

test('sin json: true un finish_reason length con contenido válido sigue devolviendo resultado', async t => {
  fixture(t);
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    isGemini(url)
      ? quotaResponse()
      : groqResponse(JSON.stringify({ paragraph: 'Resultado completo.' }), 'length'));
  const result = await createAiService().interpretExecutionEvidence(7, {
    projectId: 'synthetic-project', notes: 'Synthetic failure', context: 'Synthetic flow', hasEvidence: false,
  });
  assert.equal(result?.paragraph, 'Resultado completo.');
});
