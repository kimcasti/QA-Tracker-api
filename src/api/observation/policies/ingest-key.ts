import createError from 'http-errors';
import { env, errors } from '@strapi/utils';
import { INGEST_KEY_PATTERN, OBSERVATION_SOURCE_UID } from '../../../utils/observation';
import { isIngestOriginAllowed, getWidgetOrigins, normalizeOrigin } from '../../../utils/observation-origins';
import { createRateLimiter } from '../../../utils/rate-limit';
import { isProjectArchived } from '../../../utils/project-archive';

type Dependencies = {
  getOrigins: () => { clientUrls: string[]; widgetOrigins: string[] };
  allow: (key: string) => boolean;
  allowConfig: (key: string) => boolean;
};

const defaults = (): Dependencies => ({
  getOrigins: () => ({
    clientUrls: env.array('CLIENT_URLS', ['http://localhost:3000']),
    widgetOrigins: getWidgetOrigins(env),
  }),
  // DECISION: 30 requests/minute per IP + key, in memory (per process). Behind a reverse proxy
  // (there is no `proxy: true` in config/server.ts) every person shares the proxy IP, so in practice
  // the limit is per project key; 10/min was too low for a UAT session with several people at once.
  allow: createRateLimiter({ max: 30, windowMs: 60_000 }),
  // Separate bucket for GET /observation-widget/config (every widget open calls it), so it can
  // never use up the submit quota.
  allowConfig: createRateLimiter({ max: 120, windowMs: 60_000 }),
});

export function createIngestKeyPolicy(dependencies: Dependencies = defaults()) {
  return async (ctx: any, config: { bucket?: string } | undefined, { strapi }: { strapi: any }) => {
    const header = String(ctx.request?.headers?.authorization ?? ctx.get?.('Authorization') ?? '');
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    const key = match?.[1] ?? '';
    if (!INGEST_KEY_PATTERN.test(key)) throw new errors.UnauthorizedError('Invalid ingest key.');

    const source = await strapi.documents(OBSERVATION_SOURCE_UID).findFirst({
      filters: { ingestKey: { $eq: key } },
      populate: { project: { fields: ['documentId', 'archivedAt'] }, organization: { fields: ['documentId'] } },
    });
    if (!source || !source.project?.documentId || !source.organization?.documentId) {
      throw new errors.UnauthorizedError('Invalid ingest key.');
    }

    // CORS only protects browsers; this is the server-side second barrier.
    const origin = String(ctx.request?.headers?.origin ?? ctx.get?.('Origin') ?? '').trim();
    const { clientUrls, widgetOrigins } = dependencies.getOrigins();
    if (!origin || !isIngestOriginAllowed(origin, clientUrls, widgetOrigins)) {
      throw new errors.ForbiddenError('Origin not allowed for this widget.');
    }

    // The IP is only used as a rate-limit key in memory; it is never persisted.
    const rateKey = `${ctx.request?.ip ?? ctx.ip ?? 'unknown'}:${key}`;
    if (config?.bucket === 'config') {
      if (!dependencies.allowConfig(rateKey)) throw new errors.RateLimitError('Too many requests. Try again in a minute.');
    } else if (!dependencies.allow(rateKey)) {
      throw new errors.RateLimitError('Too many observations. Try again in a minute.');
    }

    // Un proyecto archivado es de solo lectura. El widget es público: el mensaje no menciona el
    // archivado ni la organización, solo que el formulario ya no recibe observaciones. La
    // configuración (GET) se sigue sirviendo.
    const method = String(ctx.request?.method ?? ctx.method ?? '').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && isProjectArchived(source.project)) {
      throw createError(409, 'Este formulario ya no recibe observaciones.', { details: { code: 'OBSERVATIONS_CLOSED' } });
    }

    ctx.state.observationSource = {
      projectDocumentId: source.project.documentId,
      organizationDocumentId: source.organization.documentId,
      origin: normalizeOrigin(origin),
      recordingEnabled: source.recordingEnabled === true,
      uatEnabled: source.uatEnabled === true,
    };
    return true;
  };
}

export default createIngestKeyPolicy();
