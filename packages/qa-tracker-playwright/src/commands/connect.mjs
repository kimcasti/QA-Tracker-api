import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout } from 'node:timers/promises';
import { connectionRequest, deleteConnection, loadConnection, openBrowser, safeUrl, saveConnection } from '../connection.mjs';

export async function disconnect({ root }) {
  const existing = await loadConnection(root);
  if (existing) {
    try { await connectionRequest(existing.apiUrl, 'disconnect', existing.token); }
    catch (error) { if (error.status !== 401) throw error; }
    await deleteConnection(root);
  }
  console.log('Conexión eliminada de esta carpeta.');
  return 0;
}

export async function status({ root }) {
  const existing = await loadConnection(root);
  if (!existing) { console.log('Esta carpeta no tiene conexión. Ejecuta npm run qa:connect.'); return 0; }
  const current = await connectionRequest(existing.apiUrl, 'poll', existing.token);
  console.log(`QA Tracker: ${existing.apiUrl}\nProyecto: ${current.projectName} (${current.projectKey})\nVence: ${current.expiresAt}`);
  return 0;
}

export async function connect({ root, env = process.env, argv = [] }) {
  const { values } = parseArgs({ args: argv, options: { 'no-browser': { type: 'boolean' }, api: { type: 'string' } }, allowPositionals: false });
  const existing = await loadConnection(root);
  if (existing) throw new Error(`Esta carpeta ya está conectada a ${existing.projectKey}. Usa qa:status o qa:disconnect antes de cambiarla.`);
  const apiUrl = safeUrl(values.api || env.QA_TRACKER_API_URL || 'http://127.0.0.1:1337');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(apiUrl).hostname);
  if (!local && !env.QA_TRACKER_WEB_URL) throw new Error('Configura QA_TRACKER_WEB_URL con la URL HTTPS del frontend de QA Tracker.');
  const webUrl = safeUrl(env.QA_TRACKER_WEB_URL || (local ? 'http://localhost:3000' : ''));
  const request = await connectionRequest(apiUrl, 'request', null, { label: `${os.hostname()} / ${path.basename(root)}`.slice(0, 100) });
  const link = `${webUrl}/automation/connect?code=${encodeURIComponent(request.code)}`;
  console.log(`QA Tracker API: ${apiUrl}\nCódigo: ${request.code}\nAbre: ${link}\nSelecciona y autoriza el proyecto en el navegador. Esta solicitud vence en 10 minutos.`);
  if (!values['no-browser']) {
    try { await openBrowser(link); } catch { console.log('Abre el enlace anterior manualmente.'); }
  }
  let saved = false;
  try {
    const deadline = Date.now() + request.expiresIn * 1000;
    while (Date.now() < deadline) {
      await setTimeout(request.interval * 1000);
      const current = await connectionRequest(apiUrl, 'poll', request.token);
      if (current.state !== 'active') continue;
      if (env.QA_TRACKER_PROJECT_KEY && env.QA_TRACKER_PROJECT_KEY.trim() !== current.projectKey) {
        throw new Error('El proyecto autorizado no coincide con QA_TRACKER_PROJECT_KEY. Revisa la configuración de esta carpeta y vuelve a conectar.');
      }
      await saveConnection({ apiUrl, token: request.token, projectKey: current.projectKey, projectName: current.projectName, expiresAt: current.expiresAt }, root);
      saved = true;
      console.log(`Conectado a ${current.projectName} (${current.projectKey}). Credencial guardada fuera del repositorio.\nYa puedes ejecutar y publicar con los comandos habituales.`);
      return 0;
    }
    throw new Error('La autorización venció. Ejecuta qa:connect nuevamente.');
  } finally {
    if (!saved) { try { await connectionRequest(apiUrl, 'disconnect', request.token); } catch { /* expires automatically */ } }
  }
}
