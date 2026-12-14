import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationFromWidget } from './observation';

test('creation takes scope from the verified source, forces pending and ignores body overrides', async () => {
  let input: any;
  const strapi = { documents: () => ({ create: async (arg: any) => { input = arg; return { documentId: 'd1', createdAt: 'now' }; } }) };
  await createObservationFromWidget(strapi, { projectDocumentId: 'p1', organizationDocumentId: 'o1', origin: 'https://app.ejemplo.com' }, {
    reporterName: 'Ana', reporterEmail: 'a@b.co', result: 'ok', status: 'resolved', project: 'evil', organization: 'evil', sourceOrigin: 'evil', conclusion: 'x',
  });
  assert.equal(input.data.project, 'p1');
  assert.equal(input.data.organization, 'o1');
  assert.equal(input.data.status, 'pending');
  assert.equal(input.data.sourceOrigin, 'https://app.ejemplo.com');
  assert.equal('conclusion' in input.data, false);
  assert.equal('ip' in input.data, false);
  assert.deepEqual(input.fields, ['documentId', 'createdAt']);
});

test('recordingEnabled comes only from the verified source, never from the body', async () => {
  const webm = `data:video/webm;base64,${Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64')}`;
  const body = { reporterName: 'Ana', reporterEmail: 'a@b.co', result: 'ok', recording: webm, recordingEnabled: true };
  const make = (extra: object) => {
    const calls: any[] = [];
    const strapi = { documents: () => ({ create: async (arg: any) => { calls.push(arg); return { documentId: 'd1', createdAt: 'now' }; } }) };
    return { calls, run: () => createObservationFromWidget(strapi, { projectDocumentId: 'p1', organizationDocumentId: 'o1', origin: 'https://app.ejemplo.com', ...extra }, body) };
  };
  for (const extra of [{}, { recordingEnabled: false }]) {
    const { run, calls } = make(extra);
    await assert.rejects(run, /Screen recording is not enabled for this project\./);
    assert.equal(calls.length, 0);
  }
  const on = make({ recordingEnabled: true });
  await on.run();
  assert.equal(on.calls[0].data.recording, webm);
  assert.equal(on.calls[0].data.hasRecording, true);
  assert.equal('recordingEnabled' in on.calls[0].data, false);
});
