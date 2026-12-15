export const ENVIRONMENT_ACCOUNT_UID = 'api::project-environment-account.project-environment-account';

// Margen holgado: el máximo es 20 entornos x 10 cuentas, y el servicio de documentos pagina por defecto.
const ACCOUNT_QUERY_LIMIT = 1000;

export async function listProjectAccountRows(strapi: any, projectDocumentId: string) {
  return (await strapi.documents(ENVIRONMENT_ACCOUNT_UID).findMany({
    filters: { projectDocumentId: { $eq: projectDocumentId } },
    sort: ['position:asc', 'id:asc'],
    limit: ACCOUNT_QUERY_LIMIT,
  })) as Array<Record<string, any>>;
}

/** Borra las cuentas del proyecto cuyo entorno ya no está en la lista guardada. */
export async function deleteOrphanedAccounts(
  strapi: any,
  projectDocumentId: string,
  keptEnvironmentIds: readonly string[],
) {
  const kept = new Set(keptEnvironmentIds);
  const rows = await listProjectAccountRows(strapi, projectDocumentId);

  for (const row of rows) {
    if (!kept.has(row.environmentId)) {
      await strapi.documents(ENVIRONMENT_ACCOUNT_UID).delete({ documentId: row.documentId });
    }
  }
}

/** Borra todas las cuentas de prueba de un proyecto. */
export async function deleteProjectAccounts(strapi: any, projectDocumentId: string) {
  await deleteOrphanedAccounts(strapi, projectDocumentId, []);
}

/**
 * Middleware del servicio de documentos: tras borrar un proyecto elimina sus cuentas de prueba.
 * Un fallo de limpieza se registra, sin datos sensibles, y no convierte en error un borrado ya hecho.
 */
export function createProjectAccountCleanupMiddleware(strapi: any) {
  return async (context: any, next: () => Promise<any>) => {
    if (context.uid !== 'api::project.project' || context.action !== 'delete') {
      return next();
    }

    const projectDocumentId = context.params?.documentId;
    const result = await next();

    if (typeof projectDocumentId !== 'string' || !projectDocumentId) {
      return result;
    }

    // Si el servicio informa de que no borró ninguna entrada, el proyecto sigue existiendo.
    if (Array.isArray(result?.entries) && result.entries.length === 0) {
      return result;
    }

    try {
      await deleteProjectAccounts(strapi, projectDocumentId);
    } catch {
      strapi.log.error('No se pudieron limpiar las cuentas de prueba de un proyecto eliminado.');
    }

    return result;
  };
}

export function registerEnvironmentAccountCleanup(strapi: any) {
  strapi.documents.use(createProjectAccountCleanupMiddleware(strapi));
}
