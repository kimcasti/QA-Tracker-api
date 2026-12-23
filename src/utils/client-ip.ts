import { isIP } from 'node:net';

/**
 * Picks the client IP from a proxy header. `trustedHops` is the number of our own proxies that
 * append an entry, so the entry is counted from the right: the leftmost ones are client-controlled.
 */
export function resolveClientIp(headerValue: string | string[] | undefined, trustedHops: number): string | null {
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue ?? '';
  const entries = raw.split(',').map(entry => entry.trim()).filter(Boolean);
  const hops = Number.isInteger(trustedHops) && trustedHops >= 1 ? trustedHops : 1;
  const candidate = entries[entries.length - hops];
  if (!candidate || !isIP(candidate)) return null;
  return candidate.toLowerCase();
}
