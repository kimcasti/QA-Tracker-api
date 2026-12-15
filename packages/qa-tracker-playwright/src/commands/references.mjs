import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { discoverCatalog } from '../discovery.mjs';

export async function references({ root, env = process.env, argv = [], project = 'chromium', playwrightConfig = null, runnerEnv = {} }) {
  const { values } = parseArgs({ args: argv, options: { out: { type: 'string' } }, allowPositionals: false });
  const catalog = await discoverCatalog({ root, env, project, playwrightConfig, runnerEnv });
  const list = [...new Set(catalog.map(test => test.reference))].sort();
  const content = list.length ? list.join('\n') + '\n' : '';
  process.stdout.write(content);
  if (values.out) {
    const outputPath = path.resolve(root, values.out);
    await fs.writeFile(outputPath, content, 'utf8');
    console.error(`\n${list.length} referencias actualizadas en ${outputPath}`);
  } else {
    console.error(`\n${list.length} referencias`);
  }
  return 0;
}
