import { COLLABORATOR_REDACTION_STATE_KEY, redactCommercialData } from '../utils/collaborator-redaction';

// Quita los datos comerciales del cuerpo de la respuesta cuando `tenant-access` marco la peticion
// como de un rol colaborador. Sin la marca el cuerpo no se toca en absoluto.
export default () => {
  return async (ctx: any, next: () => Promise<unknown>) => {
    await next();
    if (ctx.state?.[COLLABORATOR_REDACTION_STATE_KEY] !== true) return;
    const body = ctx.body;
    if (Array.isArray(body) || (body && typeof body === 'object' && Object.getPrototypeOf(body) === Object.prototype)) {
      ctx.body = redactCommercialData(body);
    }
  };
};
