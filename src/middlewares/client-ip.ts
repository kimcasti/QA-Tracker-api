import { resolveClientIp } from '../utils/client-ip';

type ClientIpConfig = { header?: string; trustedHops?: number };

type ClientIpContext = {
  request: { headers: Record<string, string | string[] | undefined>; ip: string };
};

// Behind a reverse proxy `ctx.request.ip` is the proxy's internal address, so rate limits are not
// counted per client. This middleware overrides only `request.ip` with the address taken from a
// proxy header. `server.proxy.koa` is deliberately not used: it would also change
// `request.secure`/`protocol`/`host`, and with them the admin panel cookies.
// Enable it only when the application is reachable exclusively through the proxy, otherwise anyone
// can send the header. Env vars: CLIENT_IP_HEADER (empty = disabled, the default) and
// CLIENT_IP_TRUSTED_HOPS (proxies of ours that append an entry, default 1).
export default (config: ClientIpConfig = {}) => {
  const header = (config.header ?? '').trim().toLowerCase();

  return async (ctx: ClientIpContext, next: () => Promise<unknown>) => {
    if (header) {
      const clientIp = resolveClientIp(ctx.request.headers[header], config.trustedHops);
      if (clientIp !== null) ctx.request.ip = clientIp;
    }

    await next();
  };
};
