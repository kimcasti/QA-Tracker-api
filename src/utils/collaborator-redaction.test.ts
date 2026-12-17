import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMERCIAL_KEYS, redactCommercialData } from './collaborator-redaction';
import collaboratorRedaction from '../middlewares/collaborator-redaction';

const commercial = {
  contractNumber: 'C-1', proposalNumber: 'P-1', proposalOwner: 'Ana', proposalType: 'new', proposalSentAt: '2026-01-01',
  paymentTermsDays: 30, currency: 'COP', serviceBillingPhases: '[{"a":1}]', billingNotes: 'secreto',
};

test('the commercial keys are exactly the nine sensitive ones', () => {
  assert.deepEqual([...COMMERCIAL_KEYS].sort(), Object.keys(commercial).sort());
});

test('removes the keys at any depth, in objects and arrays, without mutating the input', () => {
  const when = new Date('2026-02-03T00:00:00Z');
  const input = {
    data: [{ id: 1, name: 'P', ...commercial, organization: { name: 'O', billingNotes: 'x', nested: [{ currency: 'USD', keep: 1 }] } }],
    meta: { when },
    nothing: null,
  };
  const snapshot = structuredClone(input);
  const output: any = redactCommercialData(input);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(output.data[0], { id: 1, name: 'P', organization: { name: 'O', nested: [{ keep: 1 }] } });
  assert.equal(output.meta.when, when);
  assert.ok(output.meta.when instanceof Date);
  assert.equal(output.nothing, null);
  assert.notEqual(output.data, input.data);
});

test('the key is removed even when its value is null (no null with a real value elsewhere)', () => {
  const output: any = redactCommercialData({ contractNumber: null, name: 'x' });
  assert.equal('contractNumber' in output, false);
});

test('handles primitives, empty values and cycles', () => {
  assert.equal(redactCommercialData('x'), 'x');
  assert.equal(redactCommercialData(undefined), undefined);
  assert.deepEqual(redactCommercialData([]), []);
  const cyclic: any = { name: 'a', currency: 'COP' };
  cyclic.self = cyclic;
  const output: any = redactCommercialData(cyclic);
  assert.equal(output.self, output);
  assert.equal('currency' in output, false);
});

test('the middleware only touches the body when the request was marked', async () => {
  const run = async (state: Record<string, unknown>, body: unknown) => {
    const ctx: any = { state, body: undefined };
    await collaboratorRedaction()(ctx, async () => { ctx.body = body; });
    return ctx;
  };
  const body = { data: { name: 'P', ...commercial } };
  const untouched = await run({}, body);
  assert.equal(untouched.body, body);
  assert.equal((await run({ collaboratorRedaction: 'yes' }, body)).body, body);
  const marked = await run({ collaboratorRedaction: true }, body);
  assert.deepEqual(marked.body, { data: { name: 'P' } });
  assert.equal(body.data.contractNumber, 'C-1');
  // Cuerpos que no son JSON plano (streams, buffers, texto) pasan tal cual.
  const buffer = Buffer.from('x');
  assert.equal((await run({ collaboratorRedaction: true }, buffer)).body, buffer);
  assert.equal((await run({ collaboratorRedaction: true }, null)).body, null);
});
