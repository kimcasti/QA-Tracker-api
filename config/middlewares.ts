import type { Core } from '@strapi/strapi';
import { JSON_BODY_LIMIT } from '../src/utils/body-limit';
import { getWidgetOrigins, isOpenCorsPath, resolveCorsOrigins } from '../src/utils/observation-origins';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Middlewares => {
  const clientUrls = env.array('CLIENT_URLS', ['http://localhost:3000']);
  // Widget origins are NOT added to CLIENT_URLS: they only get CORS on the ingest route.
  const widgetOrigins = getWidgetOrigins(env);

  return [
    'strapi::logger',
    'strapi::errors',
    {
      name: 'global::client-ip',
      config: { header: env('CLIENT_IP_HEADER', ''), trustedHops: env.int('CLIENT_IP_TRUSTED_HOPS', 1) },
    },
    'global::request-context',
    'global::collaborator-redaction',
    'strapi::security',
    {
      name: 'strapi::cors',
      config: {
        // strapi::cors (@strapi/core/dist/middlewares/cors.js, matchOrigin) awaits `origin(ctx)`
        // and accepts an array or a comma-separated string.
        origin: (ctx: { path: string }) => resolveCorsOrigins(ctx.path, clientUrls, widgetOrigins),
        headers: ['Content-Type', 'Authorization', 'Origin', 'Accept', 'X-Invitation-Token'],
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        // The config route is open to any origin, so it must never allow credentials
        // (koa-cors accepts a function(ctx) here; strapi::cors passes it through untouched).
        credentials: (ctx: { path: string }) => !isOpenCorsPath(ctx.path),
      },
    },
    'strapi::poweredBy',
    'strapi::query',
    {
      name: 'strapi::body',
      config: {
        formLimit: '5mb',
        // 10 MB: a note plus a recording at their field maximums (~5.5M chars) does not fit in 5 MB.
        jsonLimit: JSON_BODY_LIMIT,
        textLimit: '5mb',
      },
    },
    'strapi::session',
    'strapi::favicon',
    'strapi::public',
  ];
};

export default config;
