import { errors } from '@strapi/utils';
import tenantAccess from '../policies/tenant-access';

type TenantScopedFindConfig = {
  contentTypeUid: string;
  allowedRoles?: string[];
  // Solo para controladores que reciben su `strapi` por inyeccion; por defecto, el global.
  strapi?: any;
};

function hasOrganizationScope(filters: any): boolean {
  const isScope = (value: any) => Array.isArray(value?.organization?.documentId?.$in);
  if (isScope(filters)) return true;
  // La politica deja el alcance como ultimo elemento cuando lo combina con filtros del cliente.
  const conditions = Array.isArray(filters?.$and) ? filters.$and : [];
  return conditions.length > 0 && isScope(conditions[conditions.length - 1]);
}

// La politica de ruta recibe una copia del contexto y su asignacion de `query` no llega al
// controlador. Ademas, el filtro obligatorio no puede pasar por validateQuery/sanitizeQuery
// (rechazan o eliminan filtros sobre relaciones sin permiso `find`). Por eso se valida y sanea
// primero la consulta del cliente y el alcance de organizacion/proyecto se aplica al final.
export async function buildTenantScopedQuery(controller: any, ctx: any, config: TenantScopedFindConfig) {
  await controller.validateQuery(ctx);
  const sanitizedQuery = await controller.sanitizeQuery(ctx);
  const scopedContext = { ...ctx, query: sanitizedQuery };
  const { strapi: injectedStrapi, ...policyConfig } = config;
  await tenantAccess(scopedContext, policyConfig, { strapi: injectedStrapi ?? (globalThis as any).strapi });

  // Falla cerrado: nunca consultar sin el filtro de organizacion.
  if (!hasOrganizationScope(scopedContext.query?.filters)) {
    throw new errors.ForbiddenError('Tenant scope could not be applied to this listing.');
  }
  return scopedContext.query as Record<string, any>;
}

export async function findTenantScoped(
  controller: any,
  ctx: any,
  config: TenantScopedFindConfig,
  extraQuery: Record<string, unknown> = {},
) {
  const query = await buildTenantScopedQuery(controller, ctx, config);
  const activeStrapi = config.strapi ?? (globalThis as any).strapi;
  const { results, pagination } = await activeStrapi
    .service(config.contentTypeUid)
    .find({ ...query, ...extraQuery });
  const sanitizedResults = await controller.sanitizeOutput(results, ctx);
  return controller.transformResponse(sanitizedResults, { pagination });
}
