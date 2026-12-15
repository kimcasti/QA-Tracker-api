import assert from 'node:assert/strict';
import { test } from 'node:test';
import pngjs from 'pngjs';
import { collectResults } from '../src/evidence.mjs';

// La prueba con navegador real de la fuente depende de utils/step-evidence.ts de
// Enfermedades Raras y de un navegador instalado; no se porta en este hito.
const { PNG } = pngjs;
const reportFor = attachments => ({
  suites: [
    {
      specs: [
        {
          file: 'edit.spec.ts',
          title: 'edit',
          tests: [{ results: [{ status: 'passed', attachments }] }],
        },
      ],
    },
  ],
});
function solid(color) {
  const png = new PNG({ width: 128, height: 40 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set(color, i);
  return PNG.sync.write(png).toString('base64');
}

test('comparison preserves both states in the single-image ingestion contract', async () => {
  const [result] = await collectResults(
    reportFor([
      { name: 'qa-evidence-before', contentType: 'image/png', body: solid([255, 0, 0, 255]) },
      { name: 'qa-evidence-after', contentType: 'image/png', body: solid([0, 0, 255, 255]) },
    ]),
    'report.json',
  );
  const png = PNG.sync.read(Buffer.from(result.evidenceImage.split(',')[1], 'base64'));
  assert.equal(png.height, 148);
  const pixel = y => [...png.data.subarray((y * png.width + 64) * 4, (y * png.width + 64) * 4 + 4)];
  assert.deepEqual(pixel(40), [255, 0, 0, 255]);
  assert.deepEqual(pixel(120), [0, 0, 255, 255]);
});

test('corrupt comparison input preserves the normal screenshot', async () => {
  const screenshot = solid([0, 0, 255, 255]);
  const [result] = await collectResults(
    reportFor([
      { name: 'qa-evidence-before', contentType: 'image/png', body: 'invalid' },
      { name: 'qa-evidence-after', contentType: 'image/png', body: screenshot },
      { name: 'screenshot', contentType: 'image/png', body: screenshot },
    ]),
    'report.json',
  );
  assert.equal(result.evidenceImage, `data:image/png;base64,${screenshot}`);
});
