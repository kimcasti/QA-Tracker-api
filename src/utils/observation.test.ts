import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INGEST_KEY_PATTERN, buildObservationUpdate, generateIngestKey, normalizeObservationPayload, sanitizeObservationContext,
} from './observation';

const valid = (extra: Record<string, unknown> = {}) => ({
  reporterName: '  Ana Perez ', reporterEmail: 'ANA@Example.com', result: 'observation', noteHtml: '<p>No encuentro mi pedido</p>', ...extra,
});

test('generateIngestKey follows the qao_ + 48 hex format and is random', () => {
  const [a, b] = [generateIngestKey(), generateIngestKey()];
  assert.match(a, INGEST_KEY_PATTERN);
  assert.notEqual(a, b);
});

test('normalizeObservationPayload accepts a valid observation and derives text and flags', () => {
  const out = normalizeObservationPayload(valid({ category: 'not_found', reporterExternalId: 'u-1' }));
  assert.equal(out.reporterName, 'Ana Perez');
  assert.equal(out.reporterEmail, 'ana@example.com');
  assert.equal(out.noteText, 'No encuentro mi pedido');
  assert.equal(out.hasScreenshot, false);
  assert.equal(out.category, 'not_found');
  assert.equal(out.reporterExternalId, 'u-1');
  assert.equal(out.context, null);
});

test('normalizeObservationPayload rejects invalid name, email, result, category and non-object data', () => {
  assert.throws(() => normalizeObservationPayload(null), /required/);
  assert.throws(() => normalizeObservationPayload(valid({ reporterName: '   ' })), /reporterName/);
  assert.throws(() => normalizeObservationPayload(valid({ reporterName: 'x'.repeat(121) })), /reporterName/);
  for (const reporterEmail of ['', 'nope', 'a@b', 'a b@c.com', 123, `${'a'.repeat(250)}@x.com`]) {
    assert.throws(() => normalizeObservationPayload(valid({ reporterEmail })), /reporterEmail/);
  }
  assert.throws(() => normalizeObservationPayload(valid({ result: 'pending' })), /result/);
  assert.throws(() => normalizeObservationPayload(valid({ category: 'Bad Cat' })), /category/);
  assert.throws(() => normalizeObservationPayload(valid({ reporterExternalId: 'x'.repeat(121) })), /reporterExternalId/);
});

test('an observation needs a note (text or image) but an ok result does not', () => {
  assert.throws(() => normalizeObservationPayload(valid({ noteHtml: '' })), /note/);
  assert.throws(() => normalizeObservationPayload(valid({ noteHtml: '<p> &nbsp; </p>' })), /note/);
  assert.throws(() => normalizeObservationPayload(valid({ noteHtml: undefined })), /note/);
  assert.doesNotThrow(() => normalizeObservationPayload(valid({ noteHtml: '<p><img src="https://x.test/a.png"></p>' })));
  const ok = normalizeObservationPayload(valid({ result: 'ok', noteHtml: undefined }));
  assert.equal(ok.noteText, '');
});

test('screenshots must be small png/jpeg/webp data URLs', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const out = normalizeObservationPayload(valid({ screenshot: png }));
  assert.equal(out.screenshot, png);
  assert.equal(out.hasScreenshot, true);
  assert.equal(normalizeObservationPayload(valid({ screenshot: null })).hasScreenshot, false);
  assert.throws(() => normalizeObservationPayload(valid({ screenshot: 'data:image/svg+xml;base64,AAAA' })), /screenshot/);
  assert.throws(() => normalizeObservationPayload(valid({ screenshot: 'data:image/gif;base64,AAAA' })), /screenshot/);
  assert.throws(() => normalizeObservationPayload(valid({ screenshot: 'https://x.test/a.png' })), /screenshot/);
  assert.throws(() => normalizeObservationPayload(valid({ screenshot: `data:image/png;base64,${'A'.repeat(2_800_000)}` })), /screenshot/);
});

test('noteHtml is sanitized (script, on* handlers, javascript: links) and text is derived without tags', () => {
  const out = normalizeObservationPayload(valid({
    noteHtml: '<p onclick="x()">Hola &amp; <b>adios</b></p><script>alert(1)</script><a href="javascript:alert(1)">l</a><img src="x" onerror="y()"><p>dos</p>',
  }));
  assert.doesNotMatch(out.noteHtml, /script|onclick|onerror|javascript:/i);
  assert.equal(out.noteText, 'Hola & adios l dos');
  const long = normalizeObservationPayload(valid({ noteHtml: `<p>${'a '.repeat(600)}</p>` }));
  assert.equal(long.noteText.length <= 500, true);
  assert.throws(() => normalizeObservationPayload(valid({ noteHtml: 'a'.repeat(2_000_001) })), /noteHtml/);
});

test('fields that are not allowed in the body are ignored', () => {
  const out: any = normalizeObservationPayload(valid({ status: 'resolved', project: 'other', organization: 'o', conclusion: 'c', sourceOrigin: 'x', resolvedBy: 1 }));
  for (const key of ['status', 'project', 'organization', 'conclusion', 'sourceOrigin', 'resolvedBy']) assert.equal(key in out, false);
});

test('denormalized route/module/sourceApp come from the sanitized context', () => {
  const out = normalizeObservationPayload(valid({ context: { app: { name: 'Tienda' }, page: { path: '/pedidos', module: 'Pedidos' } } }));
  assert.deepEqual([out.route, out.module, out.sourceApp], ['/pedidos', 'Pedidos', 'Tienda']);
});

test('sanitizeObservationContext drops unknown keys, trims and removes sensitive keys', () => {
  const out: any = sanitizeObservationContext({
    schemaVersion: 7, evil: 'x', app: { name: ` ${'n'.repeat(600)} `, version: '1', extra: 1 },
    page: { path: '/a', query: { q: 'ok', token: 'abc', Api_Key: 'k', session_id: 's', n: 5 }, title: 'T', hash: '#h', other: 1 },
    filters: { status: ['a', 'b', 3], page: 2, flag: true, password: 'p', nested: { a: 1 } },
    state: { tab: 'x', zip: 1, authToken: 'z', arr: ['no'] },
    device: { viewport: { width: 10, height: 20 }, screen: { width: NaN, height: 1 }, userAgent: 'u'.repeat(900), pixelRatio: 2 },
    secondsOnPage: 12, capturedAt: '2026-01-01T00:00:00Z',
  });
  assert.equal(out.schemaVersion, 1);
  assert.equal('evil' in out, false);
  assert.equal(out.app.name.length, 500);
  assert.equal('extra' in out.app, false);
  assert.deepEqual(out.page.query, { q: 'ok' });
  assert.deepEqual(out.filters, { status: ['a', 'b'], page: 2, flag: true });
  assert.deepEqual(out.state, { tab: 'x', zip: 1 });
  assert.equal(out.device.userAgent.length, 400);
  assert.equal('screen' in out.device, false);
  assert.deepEqual(out.device.viewport, { width: 10, height: 20 });
  assert.equal(out.capturedAt, '2026-01-01T00:00:00.000Z');
  assert.equal('other' in out.page, false);
});

test('sanitizeObservationContext limits keys, arrays and trail and rejects oversized or non-object input', () => {
  const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'v']));
  const out: any = sanitizeObservationContext({
    app: { name: 'a' }, page: { path: '/p', query: { ...many, ['x'.repeat(61)]: 'long' } },
    filters: { list: Array.from({ length: 40 }, (_, i) => `v${i}`) },
    trail: Array.from({ length: 15 }, (_, i) => ({ path: `/${i}`, enteredAt: '2026-01-01T00:00:00Z', secondsOnPage: i })).concat([{ path: '', enteredAt: 'bad', secondsOnPage: 1 }] as any),
  });
  assert.equal(Object.keys(out.page.query).length, 30);
  assert.equal(out.filters.list.length, 20);
  assert.equal(out.trail.length, 10);
  assert.throws(() => sanitizeObservationContext('x'), /object/);
  assert.throws(() => sanitizeObservationContext([]), /object/);
  const big = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, Array.from({ length: 20 }, () => 'y'.repeat(500))]));
  assert.throws(() => sanitizeObservationContext({ filters: big }), /too large/);
  const proto = sanitizeObservationContext(JSON.parse('{"state":{"__proto__":"x","a":"b"}}')) as any;
  assert.deepEqual(proto.state, { a: 'b' });
});

test('update rule: resolved requires a conclusion and stamps resolvedAt/resolvedBy; other statuses clear them', () => {
  const now = new Date('2026-05-01T10:00:00Z');
  assert.throws(() => buildObservationUpdate({ status: 'resolved' }, 7, now), /conclusion/);
  assert.throws(() => buildObservationUpdate({ status: 'resolved', conclusion: '   ' }, 7, now), /conclusion/);
  assert.throws(() => buildObservationUpdate({ status: 'resolved', conclusion: 'x'.repeat(5001) }, 7, now), /too long/);
  assert.throws(() => buildObservationUpdate({ status: 'done' }, 7, now), /status/);
  assert.throws(() => buildObservationUpdate(null, 7, now), /required/);
  assert.deepEqual(buildObservationUpdate({ status: 'resolved', conclusion: '  Arreglado ', project: 'x', noteHtml: 'y' }, 7, now),
    { status: 'resolved', conclusion: 'Arreglado', resolvedAt: '2026-05-01T10:00:00.000Z', resolvedBy: 7 });
  assert.deepEqual(buildObservationUpdate({ status: 'pending' }, 7, now), { status: 'pending', resolvedAt: null, resolvedBy: null });
  assert.deepEqual(buildObservationUpdate({ status: 'in_progress', conclusion: 'nota' }, 7, now),
    { status: 'in_progress', conclusion: 'nota', resolvedAt: null, resolvedBy: null });
});

// Real container headers: EBML magic for webm, `....ftyp` for mp4.
const webm = `data:video/webm;base64,${Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64')}`;
const mp4 = `data:video/mp4;base64,${Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).toString('base64')}`;
const enabled = { recordingEnabled: true };

test('a valid webm or mp4 recording is stored with hasRecording when the project enables it', () => {
  for (const recording of [webm, mp4]) {
    const out = normalizeObservationPayload(valid({ recording }), enabled);
    assert.equal(out.recording, recording);
    assert.equal(out.hasRecording, true);
  }
});

test('empty, null or missing recording means no recording (even when disabled)', () => {
  for (const recording of [undefined, null, '']) {
    for (const options of [{}, enabled]) {
      const out = normalizeObservationPayload(valid({ recording }), options);
      assert.equal(out.recording, null);
      assert.equal(out.hasRecording, false);
    }
  }
});

test('recording is rejected when the project has not enabled it', () => {
  assert.throws(() => normalizeObservationPayload(valid({ recording: webm })), /Screen recording is not enabled for this project\./);
  assert.throws(() => normalizeObservationPayload(valid({ recording: webm }), { recordingEnabled: false }), /not enabled/);
  assert.throws(() => normalizeObservationPayload(valid({ recording: webm }), { recordingEnabled: 'true' as any }), /not enabled/);
});

test('recording only accepts exact webm/mp4 data URLs, a matching signature and a bounded size', () => {
  const b64 = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64');
  for (const recording of [
    `data:video/quicktime;base64,${b64}`, `data:image/png;base64,${b64}`, `data:video/webm;codecs=vp8;base64,${b64}`,
    `data:video/webm;codecs=vp9,opus;base64,${b64}`, 'https://x.test/a.webm', `data:video/webm;base64,${b64}!`, 123,
  ]) {
    assert.throws(() => normalizeObservationPayload(valid({ recording }), enabled), /recording/);
  }
  // declared type does not match the bytes
  assert.throws(() => normalizeObservationPayload(valid({ recording: webm.replace('video/webm', 'video/mp4') }), enabled), /does not match/);
  assert.throws(() => normalizeObservationPayload(valid({ recording: mp4.replace('video/mp4', 'video/webm') }), enabled), /does not match/);
  assert.throws(() => normalizeObservationPayload(valid({ recording: `data:video/webm;base64,${Buffer.from('hello world!!').toString('base64')}` }), enabled), /does not match/);
  assert.throws(() => normalizeObservationPayload(valid({ recording: 'data:video/webm;base64,AAAA' }), enabled), /does not match/);
  // length: the limit is on the whole data URL string
  const big = webm + 'A'.repeat(3_500_001 - webm.length);
  assert.equal(big.length, 3_500_001);
  assert.throws(() => normalizeObservationPayload(valid({ recording: big }), enabled), /too large/);
  const edge = webm + 'A'.repeat(3_500_000 - webm.length);
  assert.equal(edge.length, 3_500_000);
  assert.doesNotThrow(() => normalizeObservationPayload(valid({ recording: edge }), enabled));
});

test('recording and screenshot are mutually exclusive and the recording does not replace the note', () => {
  assert.throws(() => normalizeObservationPayload(valid({ recording: webm, screenshot: 'data:image/png;base64,iVBORw0KGgo=' }), enabled), /cannot be sent together/);
  assert.throws(() => normalizeObservationPayload(valid({ recording: webm, noteHtml: '' }), enabled), /note/);
  assert.equal(normalizeObservationPayload(valid({ recording: webm, screenshot: '' }), enabled).hasRecording, true);
  assert.equal(normalizeObservationPayload(valid({ result: 'ok', noteHtml: undefined, recording: mp4 }), enabled).hasRecording, true);
});

test('list fields include hasRecording and never the recording itself', async () => {
  const { OBSERVATION_LIST_FIELDS } = await import('./observation');
  assert.ok(OBSERVATION_LIST_FIELDS.includes('hasRecording'));
  assert.equal(OBSERVATION_LIST_FIELDS.includes('recording'), false);
});

test('the status update rule ignores recording fields', () => {
  const out: any = buildObservationUpdate({ status: 'pending', recording: webm, hasRecording: true, screenshot: 'x' }, 1);
  assert.deepEqual(Object.keys(out).sort(), ['resolvedAt', 'resolvedBy', 'status']);
});
