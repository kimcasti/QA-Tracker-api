import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CONFIG_FILE } from '../config.mjs';

const SCRIPTS = {
  'qa:connect': 'qa-tracker connect',
  'qa:status': 'qa-tracker status',
  'qa:disconnect': 'qa-tracker disconnect',
  'qa:runner': 'qa-tracker runner',
  'qa:doctor': 'qa-tracker doctor',
  'qa:references': 'qa-tracker references --out qa-references.txt',
  'test:local:publish': 'qa-tracker run --env local',
  'test:test:publish': 'qa-tracker run --env test',
};
const IGNORED = ['test-results/', 'qa-references.txt'];

async function readIfExists(file) {
  try { return await fs.readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function checkUrl(label, value) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`La URL de ${label} no es válida: ${value}`); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`La URL de ${label} debe usar http: o https:.`);
  return value;
}

function configContent(urls) {
  const entries = Object.entries(urls);
  const header = `/** @type {import('@qa-tracker/playwright/config').QaTrackerConfig} */\nexport default {\n`;
  if (!entries.length) {
    return header + `  // Completa al menos un ambiente, por ejemplo:\n  //   local: 'http://localhost:3001',\n  //   test: 'https://app-test.example.com',\n  environments: {},\n};\n`;
  }
  return header + `  environments: {\n${entries.map(([name, url]) => `    ${name}: ${JSON.stringify(url)},`).join('\n')}\n  },\n};\n`;
}

function ignoredPatterns(content) {
  return new Set(content.split(/\r?\n/).map(line => line.trim().replace(/^\//, '')));
}

export async function init({ root, env = process.env, argv = [] }) {
  const { values } = parseArgs({
    args: argv, allowPositionals: false,
    options: { local: { type: 'string' }, test: { type: 'string' }, 'dry-run': { type: 'boolean' } },
  });
  const dryRun = Boolean(values['dry-run']);
  const done = [];
  const notes = [];
  const writes = [];

  // Todo se valida y se planifica antes de escribir nada.
  const flagged = { local: values.local, test: values.test };
  for (const [name, value] of Object.entries(flagged)) if (value !== undefined) checkUrl(`--${name}`, value);

  const packagePath = path.join(root, 'package.json');
  const packageRaw = await readIfExists(packagePath);
  if (packageRaw === null) throw new Error('No hay package.json en esta carpeta. Ejecuta qa-tracker init en la carpeta del proyecto de pruebas.');
  let manifest;
  try { manifest = JSON.parse(packageRaw); } catch { throw new Error('package.json no es un JSON válido.'); }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('package.json debe contener un objeto.');
  if (manifest.scripts !== undefined && (manifest.scripts === null || typeof manifest.scripts !== 'object' || Array.isArray(manifest.scripts))) {
    throw new Error('"scripts" de package.json debe ser un objeto.');
  }

  // qa-tracker.config.mjs
  const configPath = path.join(root, CONFIG_FILE);
  let needsEnvironments = false;
  if (await readIfExists(configPath) !== null) {
    notes.push(`${CONFIG_FILE} ya existe, no se modifica.`);
  } else {
    const urls = {};
    for (const name of ['local', 'test']) {
      const value = flagged[name] ?? env[`PLAYWRIGHT_${name.toUpperCase()}_BASE_URL`];
      if (value) urls[name] = checkUrl(flagged[name] !== undefined ? `--${name}` : `PLAYWRIGHT_${name.toUpperCase()}_BASE_URL`, value);
    }
    needsEnvironments = !Object.keys(urls).length;
    writes.push({ file: configPath, content: configContent(urls) });
    done.push(`Crea ${CONFIG_FILE}${needsEnvironments ? ' (sin ambientes)' : ` con los ambientes ${Object.keys(urls).join(', ')}`}.`);
  }

  // package.json
  const scripts = { ...manifest.scripts };
  const added = [];
  for (const [name, command] of Object.entries(SCRIPTS)) {
    if (!(name in scripts)) { scripts[name] = command; added.push(name); }
    else if (scripts[name] !== command) notes.push(`El script ${name} ya existe con otro valor ("${scripts[name]}"); no se modifica.`);
  }
  if (added.length) {
    const indent = /^([ \t]+)"/m.exec(packageRaw)?.[1] ?? '  ';
    const eol = packageRaw.includes('\r\n') ? '\r\n' : '\n';
    const text = JSON.stringify({ ...manifest, scripts }, null, indent).replace(/\n/g, eol) + (/\n$/.test(packageRaw) ? eol : '');
    writes.push({ file: packagePath, content: text });
    done.push(`Añade a package.json los scripts: ${added.join(', ')}.`);
  }

  // .gitignore
  const gitignorePath = path.join(root, '.gitignore');
  const gitignore = await readIfExists(gitignorePath);
  const present = ignoredPatterns(gitignore ?? '');
  const missing = IGNORED.filter(pattern => !present.has(pattern) && !present.has(pattern.replace(/\/$/, '')));
  if (missing.length) {
    const eol = gitignore?.includes('\r\n') ? '\r\n' : '\n';
    const base = !gitignore ? '' : /\n$/.test(gitignore) ? gitignore : gitignore + eol;
    writes.push({ file: gitignorePath, content: base + missing.join(eol) + eol });
    done.push(`${gitignore === null ? 'Crea' : 'Actualiza'} .gitignore con: ${missing.join(', ')}.`);
  }

  const prefix = dryRun ? '[dry-run] ' : '';
  if (!dryRun) for (const { file, content } of writes) await fs.writeFile(file, content, 'utf8');
  for (const line of done) console.log(prefix + (dryRun ? line.replace(/^(Crea|Añade|Actualiza)/, match => ({ Crea: 'Crearía', Añade: 'Añadiría', Actualiza: 'Actualizaría' })[match]) : line));
  for (const line of notes) console.log(line);
  if (!done.length) console.log('No hay nada que cambiar: la carpeta ya está preparada.');
  if (needsEnvironments) console.log(`Completa "environments" en ${CONFIG_FILE} con la URL de tu ambiente local y/o test antes de usar run o runner.`);
  console.log('\nSiguientes pasos:\n  npm run qa:connect\n  npm run qa:doctor');
  return 0;
}
