import type { Core } from '@strapi/strapi';
import { getWidgetOrigins, resolveCorsOrigins } from '../src/utils/observation-origins';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Middlewares => {
  const clientUrls = env.array('CLIENT_URLS', ['http://localhost:3000']);
  // Widget origins are NOT added to CLIENT_URLS: they only get CORS on the ingest route.
  const widgetOrigins = getWidgetOrigins(env);

  return [
    'strapi::logger',
    'strapi::errors',
    'global::request-context',
    'strapi::security',
    {
      name: 'strapi::cors',
      config: {
        // strapi::cors (@strapi/core/dist/middlewares/cors.js, matchOrigin) awaits `origin(ctx)`
        // and accepts an array or a comma-separated string.
        origin: (ctx: { path: string }) => resolveCorsOrigins(ctx.path, clientUrls, widgetOrigins),
        headers: ['Content-Type', 'Authorization', 'Origin', 'Accept', 'X-Invitation-Token'],
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        credentials: true,
      },
    },
    'strapi::poweredBy',
    'strapi::query',
    {
      name: 'strapi::body',
      config: {
        formLimit: '5mb',
        jsonLimit: '5mb',
        textLimit: '5mb',
      },
    },
    'strapi::session',
    'strapi::favicon',
    'strapi::public',
  ];
};

export default config;
