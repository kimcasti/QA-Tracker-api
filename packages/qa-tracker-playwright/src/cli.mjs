import { clientVersion, mergeEnv, resolveConfig } from './config.mjs';

const USAGE = `Uso: qa-tracker <comando> [opciones]

Comandos:
  connect [--api <url>] [--no-browser]   Autoriza esta carpeta en QA Tracker
  status                                 Muestra la conexión guardada
  disconnect                             Revoca y elimina la conexión
  runner [--resend <id>]                 Ejecutor a demanda y detección de referencias
  run [--env local|test] [-- <args>]     Ejecuta Playwright y publica en una ejecución nueva
  publish [<reporte.json>] [--run <id>]  Publica un reporte ya generado
  references [--out <archivo>]           Lista las referencias que ve QA Tracker
  doctor [--online]                      Diagnostica la configuración sin ejecutar pruebas
  init [--local <url>] [--test <url>] [--dry-run]
                                         Prepara el proyecto: configuración, scripts y .gitignore
  help                                   Muestra esta ayuda
  --version                              Muestra la versión
`;

// Los comandos se cargan bajo demanda para que importar el CLI no cargue nada más.
const commands = {
  connect: async () => (await import('./commands/connect.mjs')).connect,
  status: async () => (await import('./commands/connect.mjs')).status,
  disconnect: async () => (await import('./commands/connect.mjs')).disconnect,
  runner: async () => (await import('./commands/runner.mjs')).runner,
  run: async () => (await import('./commands/run.mjs')).run,
  publish: async () => (await import('./commands/publish.mjs')).publish,
  references: async () => (await import('./commands/references.mjs')).references,
  doctor: async () => (await import('./commands/doctor.mjs')).doctor,
  init: async () => (await import('./commands/init.mjs')).init,
};
// doctor e init resuelven la configuración ellos mismos para poder informar de un archivo inválido.
const selfConfiguring = new Set(['doctor', 'init']);

export async function main(argv = process.argv.slice(2)) {
  const [name, ...rest] = argv;
  if (name === '--version' || name === '-v') { console.log(clientVersion()); return 0; }
  if (name === 'help' || name === '--help' || name === '-h') { console.log(USAGE); return 0; }
  if (!name || !Object.hasOwn(commands, name)) {
    if (name) console.error(`Comando desconocido: ${name}\n`);
    console.error(USAGE);
    return 1;
  }
  try {
    const command = await commands[name]();
    const config = selfConfiguring.has(name)
      ? { root: process.cwd(), env: mergeEnv() }
      : await resolveConfig();
    const code = await command({ ...config, argv: rest });
    return typeof code === 'number' ? code : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
