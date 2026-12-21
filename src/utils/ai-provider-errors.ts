export function normalizeGeminiError(error: unknown): never {
  const raw: any = (error as any)?.error ?? error;
  const reason = raw?.details?.[0]?.reason;
  const message = (raw?.message || raw?.error?.message || (error as any)?.message || '').toString();

  if (reason === 'API_KEY_INVALID' || /api key not valid/i.test(message)) {
    throw new Error('GEMINI_API_KEY_INVALID');
  }

  if (/reported as leaked/i.test(message)) {
    throw new Error('GEMINI_API_KEY_LEAKED');
  }

  // Un 403 genérico (clave bloqueada, referer no permitido) se trata como clave rechazada.
  if (raw?.code === 403 || raw?.status === 'PERMISSION_DENIED') {
    throw new Error('GEMINI_API_KEY_INVALID');
  }

  throw error instanceof Error ? error : new Error(message || 'AI_PROVIDER_ERROR');
}
