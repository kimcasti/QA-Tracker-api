import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeProjectEnvironments,
  PROJECT_ENVIRONMENTS_MAX,
  PROJECT_ENVIRONMENT_NAME_MAX,
} from './project-environments';

const GENERIC = 'Los entornos del proyecto no son válidos.';
const NAME_ERROR = 'Cada entorno necesita un nombre de hasta 40 caracteres.';

function sequence() {
  let counter = 0;
  return () => `gen-${String(++counter).padStart(4, '0')}`;
}

test('constants match the contract', () => {
  assert.equal(PROJECT_ENVIRONMENTS_MAX, 20);
  assert.equal(PROJECT_ENVIRONMENT_NAME_MAX, 40);
});

test('null and undefined normalize to an empty list', () => {
  assert.deepEqual(normalizeProjectEnvironments(undefined), { ok: true, value: [] });
  assert.deepEqual(normalizeProjectEnvironments(null), { ok: true, value: [] });
  assert.deepEqual(normalizeProjectEnvironments([]), { ok: true, value: [] });
});

test('a valid list is normalized and unknown keys are dropped', () => {
  assert.deepEqual(
    normalizeProjectEnvironments(
      [
        { name: '  Test   QA  ', url: ' test.midominio.com ', extra: 'x' },
        { id: 'env-prod-1', name: 'Producción', url: 'https://app.midominio.com/login?x=1' },
      ],
      sequence(),
    ),
    {
      ok: true,
      value: [
        { id: 'gen-0001', name: 'Test QA', url: 'https://test.midominio.com' },
        { id: 'env-prod-1', name: 'Producción', url: 'https://app.midominio.com/login?x=1' },
      ],
    },
  );
});

test('existing ids are kept and missing, null or empty ids are generated', () => {
  const result = normalizeProjectEnvironments(
    [
      { id: 'keep_this-id', name: 'A', url: 'a.com' },
      { name: 'B', url: 'b.com' },
      { id: null, name: 'C', url: 'c.com' },
      { id: '', name: 'D', url: 'd.com' },
      { id: undefined, name: 'E', url: 'e.com' },
    ],
    sequence(),
  );

  assert.deepEqual(result, {
    ok: true,
    value: [
      { id: 'keep_this-id', name: 'A', url: 'https://a.com' },
      { id: 'gen-0001', name: 'B', url: 'https://b.com' },
      { id: 'gen-0002', name: 'C', url: 'https://c.com' },
      { id: 'gen-0003', name: 'D', url: 'https://d.com' },
      { id: 'gen-0004', name: 'E', url: 'https://e.com' },
    ],
  });
});

test('generated ids use randomUUID by default and are unique', () => {
  const result = normalizeProjectEnvironments([
    { name: 'A', url: 'a.com' },
    { name: 'B', url: 'b.com' },
  ]);

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.match(result.value[0].id, /^[A-Za-z0-9_-]{8,40}$/);
    assert.notEqual(result.value[0].id, result.value[1].id);
  }
});

test('invalid ids give the generic error', () => {
  for (const id of ['short', 'a'.repeat(41), 'has space id', 'ñandú-ñandú', 'bad.id.value', 12345678, {}, true]) {
    assert.deepEqual(normalizeProjectEnvironments([{ id, name: 'Test', url: 'a.com' }], sequence()), {
      ok: false,
      message: GENERIC,
    });
  }
  assert.equal(
    normalizeProjectEnvironments([{ id: 'a'.repeat(40), name: 'Test', url: 'a.com' }]).ok,
    true,
  );
  assert.equal(
    normalizeProjectEnvironments([{ id: 'a'.repeat(8), name: 'Test', url: 'a.com' }]).ok,
    true,
  );
});

test('repeated ids give the generic error', () => {
  assert.deepEqual(
    normalizeProjectEnvironments([
      { id: 'same-id-1', name: 'A', url: 'a.com' },
      { id: 'same-id-1', name: 'B', url: 'b.com' },
    ]),
    { ok: false, message: GENERIC },
  );
});

test('a generated id that collides or is malformed is rejected', () => {
  assert.deepEqual(
    normalizeProjectEnvironments(
      [{ id: 'taken-id-1', name: 'A', url: 'a.com' }, { name: 'B', url: 'b.com' }],
      () => 'taken-id-1',
    ),
    { ok: false, message: GENERIC },
  );
  assert.deepEqual(normalizeProjectEnvironments([{ name: 'B', url: 'b.com' }], () => 'x'), {
    ok: false,
    message: GENERIC,
  });
});

test('completely empty rows are discarded', () => {
  assert.deepEqual(
    normalizeProjectEnvironments(
      [
        { name: '', url: '' },
        { name: '   ', url: '   ' },
        {},
        { name: null, url: null },
        { name: 'Test', url: 'a.com' },
      ],
      sequence(),
    ),
    { ok: true, value: [{ id: 'gen-0001', name: 'Test', url: 'https://a.com' }] },
  );
});

test('non-array values and non-object items give the generic error', () => {
  for (const value of ['x', 5, {}, true]) {
    assert.deepEqual(normalizeProjectEnvironments(value), { ok: false, message: GENERIC });
  }
  for (const item of ['x', 5, null, ['a'], undefined]) {
    assert.deepEqual(normalizeProjectEnvironments([item]), { ok: false, message: GENERIC });
  }
});

test('at most 20 environments are accepted', () => {
  const build = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ name: `Env ${index}`, url: `e${index}.com` }));

  assert.equal(normalizeProjectEnvironments(build(20)).ok, true);
  assert.deepEqual(normalizeProjectEnvironments(build(21)), {
    ok: false,
    message: 'Un proyecto admite como máximo 20 entornos.',
  });
  // Las filas vacías no cuentan.
  assert.equal(normalizeProjectEnvironments([...build(20), { name: '', url: '' }]).ok, true);
});

test('invalid names give the name error', () => {
  for (const name of ['', 'a'.repeat(41), 'Te\u0000st', 'Te\u007fst', 5]) {
    assert.deepEqual(normalizeProjectEnvironments([{ name, url: 'a.com' }]), {
      ok: false,
      message: NAME_ERROR,
    });
  }
  assert.equal(normalizeProjectEnvironments([{ name: 'a'.repeat(40), url: 'a.com' }]).ok, true);
});

test('invalid or empty URLs give the URL error with the name', () => {
  for (const url of ['javascript:alert(1)', 'pendiente', '', '   ', undefined, null, 7]) {
    assert.deepEqual(normalizeProjectEnvironments([{ name: 'Test', url }]), {
      ok: false,
      message: 'La URL del entorno «Test» no es válida.',
    });
  }
});

test('duplicate names are rejected regardless of case', () => {
  assert.deepEqual(
    normalizeProjectEnvironments([
      { name: 'Test', url: 'a.com' },
      { name: 'TEST', url: 'b.com' },
    ]),
    { ok: false, message: 'Hay dos entornos con el mismo nombre: «TEST».' },
  );
  assert.deepEqual(
    normalizeProjectEnvironments([
      { name: 'Test  QA', url: 'a.com' },
      { name: 'test qa', url: 'b.com' },
    ]),
    { ok: false, message: 'Hay dos entornos con el mismo nombre: «test qa».' },
  );
});
