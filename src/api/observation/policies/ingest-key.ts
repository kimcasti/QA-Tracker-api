import { env, errors } from '@strapi/utils';
import { INGEST_KEY_PATTERN, OBSERVATION_SOURCE_UID } from '../../../utils/observation';
import { isIngestOriginAllowed, getWidgetOrigins, normalizeOrigin } from '../../../utils/observation-origins';
import { createRateLimiter } from '../../../utils/rate-limit';

type Dependencies = {
  getOrigins: () => { clientUrls: string[]; widgetOrigins: string[] };
  allow: (key: string) => boolean;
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
});

export function createIngestKeyPolicy(dependencies: Dependencies = defaults()) {
  return async (ctx: any, _config: unknown, { strapi }: { strapi: any }) => {
    const header = String(ctx.request?.headers?.authorization ?? ctx.get?.('Authorization') ?? '');
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    const key = match?.[1] ?? '';
    if (!INGEST_KEY_PATTERN.test(key)) throw new errors.UnauthorizedError('Invalid ingest key.');

    const source = await strapi.documents(OBSERVATION_SOURCE_UID).findFirst({
      filters: { ingestKey: { $eq: key } },
      populate: { project: { fields: ['documentId'] }, organization: { fields: ['documentId'] } },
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
    if (!dependencies.allow(`${ctx.request?.ip ?? ctx.ip ?? 'unknown'}:${key}`)) {
      throw new errors.RateLimitError('Too many observations. Try again in a minute.');
    }

    ctx.state.observationSource = {
      projectDocumentId: source.project.documentId,
      organizationDocumentId: source.organization.documentId,
      origin: normalizeOrigin(origin),
    };
    return true;
  };
}

export default createIngestKeyPolicy();
