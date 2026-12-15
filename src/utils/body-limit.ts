// JSON body cap of strapi::body (config/middlewares.ts). The widget sends one JSON with the note
// (up to MAX_NOTE_HTML) plus a recording or a screenshot (mutually exclusive), so the cap must
// hold the worst valid submission; see body-limit.test.ts.
export const JSON_BODY_LIMIT_MB = 10;
export const JSON_BODY_LIMIT = `${JSON_BODY_LIMIT_MB}mb`;
// The `bytes` parser used by koa-body counts 1 mb as 1024 * 1024 bytes.
export const JSON_BODY_LIMIT_BYTES = JSON_BODY_LIMIT_MB * 1024 * 1024;
