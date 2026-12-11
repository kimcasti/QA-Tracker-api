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
