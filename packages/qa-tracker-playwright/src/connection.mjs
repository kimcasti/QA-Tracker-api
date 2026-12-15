import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

export function safeUrl(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Usa una URL base HTTPS sin credenciales; HTTP solo está permitido en localhost.');
  }
  return url.origin;
}
export async function connectionPath(folder = process.cwd()) {
  let canonical = await fs.realpath(folder);
  if (process.platform === 'win32') canonical = canonical.toLowerCase();
  const id = createHash('sha256').update(canonical).digest('hex');
  const base = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')) : (process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
  return path.join(base, 'qa-tracker', 'connections', `${id}.json`);
}
function powershell(script, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.resume();
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => code === 0 ? resolve(output.trim()) : reject(new Error('No se pudo proteger o leer la credencial con tu usuario de Windows.')));
    child.stdin.end(input);
  });
}
export async function saveConnection(profile, folder) {
  const filename = await connectionPath(folder);
  await fs.mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  const stored = { ...profile };
  if (process.platform === 'win32') {
    stored.token = await powershell('$ErrorActionPreference="Stop"; [Console]::In.ReadToEnd() | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString', profile.token);
    stored.protection = 'windows-dpapi';
  } else { stored.protection = 'file-0600'; }
  const temp = `${filename}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(stored), { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, filename);
  } finally { await fs.rm(temp, { force: true }); }
}
export async function loadConnection(folder) {
  const filename = await connectionPath(folder);
  let profile;
  try { profile = JSON.parse(await fs.readFile(filename, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw new Error('No se pudo leer la conexión guardada.'); }
  profile.apiUrl = safeUrl(profile.apiUrl);
  if (profile.protection === 'windows-dpapi' && process.platform === 'win32') {
    profile.token = await powershell('$ErrorActionPreference="Stop"; $secure = ConvertTo-SecureString ([Console]::In.ReadToEnd()); [System.Net.NetworkCredential]::new("", $secure).Password', profile.token);
  } else if (profile.protection !== 'file-0600' || process.platform === 'win32') { throw new Error('La protección de la conexión no corresponde a este equipo.'); }
  if (!/^qat_[a-f0-9]{64}$/.test(profile.token) || !profile.projectKey) throw new Error('Conexión guardada inválida.');
  return profile;
}
export async function deleteConnection(folder) { await fs.rm(await connectionPath(folder), { force: true }); }
export async function connectionRequest(apiUrl, action, token, data) {
  const response = await fetch(`${safeUrl(apiUrl)}/api/automation-connections/${action}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data }),
  });
  if (!response.ok) {
    const error = new Error(`QA Tracker respondió ${response.status}. ${response.status === 401 ? 'Conexión vencida o revocada; ejecuta qa:disconnect y qa:connect.' : 'Revisa la configuración e intenta nuevamente.'}`);
    error.status = response.status;
    throw error;
  }
  return (await response.json()).data;
}
export async function openBrowser(url) {
  if (process.platform === 'win32') {
    await powershell('$ErrorActionPreference="Stop"; Start-Process -FilePath ([Console]::In.ReadToEnd())', url);
  } else {
    await new Promise((resolve, reject) => {
      const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error('No se pudo abrir el navegador.')));
    });
  }
}
