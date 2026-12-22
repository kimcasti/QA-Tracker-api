import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_PUBLIC_UAT_EVIDENCE_IMAGE_LENGTH,
  MAX_PUBLIC_UAT_NOTES_LENGTH,
  validatePublicUatEvidenceImage,
  validatePublicUatNotes,
} from './public-uat-evidence';

const isValidation = (error: any) => error?.name === 'ValidationError';

test('notes: null and empty string clear the value', () => {
  assert.equal(validatePublicUatNotes(null), null);
  assert.equal(validatePublicUatNotes(''), null);
});

test('notes: valid strings are returned unmodified', () => {
  assert.equal(validatePublicUatNotes('Todo bien'), 'Todo bien');
  const html = '<p>a &amp; b &lt;c&gt; <img src="data:image/png;base64,AAAA"></p>';
  assert.equal(validatePublicUatNotes(html), html);
  const atLimit = 'x'.repeat(MAX_PUBLIC_UAT_NOTES_LENGTH);
  assert.equal(validatePublicUatNotes(atLimit), atLimit);
});

test('notes: other types and oversized strings are rejected', () => {
  for (const value of [5, {}, [], ['a'], true, { a: 1 }]) {
    assert.throws(() => validatePublicUatNotes(value), isValidation);
  }
  assert.throws(() => validatePublicUatNotes('x'.repeat(MAX_PUBLIC_UAT_NOTES_LENGTH + 1)), isValidation);
});

test('evidenceImage: null and empty string clear the value', () => {
  assert.equal(validatePublicUatEvidenceImage(null), null);
  assert.equal(validatePublicUatEvidenceImage(''), null);
});

test('evidenceImage: image data URLs are accepted', () => {
  for (const type of ['png', 'jpeg', 'jpg', 'gif', 'webp']) {
    const value = `data:image/${type};base64,iVBORw0KGgo=`;
    assert.equal(validatePublicUatEvidenceImage(value), value);
  }
});

test('evidenceImage: https URLs are accepted', () => {
  for (const value of [
    'https://res.cloudinary.com/demo/image/upload/v1/qa/a.png',
    'https://a.test/img.jpg?x=1&y=2',
  ]) {
    assert.equal(validatePublicUatEvidenceImage(value), value);
  }
});

test('evidenceImage: unsafe or unsupported values are rejected', () => {
  const bad: unknown[] = [
    'http://a.test/a.png',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'data:text/html;base64,PGgxPg==',
    'x" onerror="alert(1)',
    'https://a.test/a.png" onerror="x',
    'https://user:pass@a.test/a.png',
    'https://a.test/a b.png',
    'https://a.test/a.png\n',
    {},
    5,
    ['https://a.test/a.png'],
    `https://a.test/${'a'.repeat(2100)}`,
    'x'.repeat(MAX_PUBLIC_UAT_EVIDENCE_IMAGE_LENGTH + 1),
  ];
  for (const value of bad.slice(0, -1)) {
    if (value === 'https://a.test/a.png\n') continue; // trailing whitespace is trimmed, covered below
    assert.throws(() => validatePublicUatEvidenceImage(value), isValidation, String(value));
  }
  assert.throws(() => validatePublicUatEvidenceImage(bad[bad.length - 1]), isValidation);
  assert.equal(validatePublicUatEvidenceImage(' https://a.test/a.png\n'), 'https://a.test/a.png');
});
