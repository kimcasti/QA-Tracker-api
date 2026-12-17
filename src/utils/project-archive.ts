import createError from 'http-errors';

export const PROJECT_ARCHIVED_CODE = 'PROJECT_ARCHIVED';
export const PROJECT_ARCHIVED_MESSAGE = 'Este proyecto está archivado. Recupéralo para hacer cambios.';
export const PROJECT_HAS_RUNNING_JOB_CODE = 'PROJECT_HAS_RUNNING_JOB';
export const PROJECT_HAS_RUNNING_JOB_MESSAGE =
  'No se puede archivar el proyecto mientras hay un trabajo de automatización en cola o en ejecución. Espera a que termine o interrúmpelo.';

const PROJECT = 'api::project.project';

export function createProjectArchivedError() {
  return createError(409, PROJECT_ARCHIVED_MESSAGE, { details: { code: PROJECT_ARCHIVED_CODE } });
}

export function isProjectArchived(project: { archivedAt?: unknown } | null | undefined) {
  return Boolean(project?.archivedAt);
}

// Para quien ya cargó el proyecto: no hace otra consulta.
export function assertProjectLoadedWritable(project: { archivedAt?: unknown } | null | undefined) {
  if (isProjectArchived(project)) throw createProjectArchivedError();
}

// Proyectos ya comprobados como editables dentro de una misma petición. `ctx.state` es el mismo
// objeto aunque cada controlador copie el contexto, así un lote de 100 resultados consulta una vez.
const checkedByRequest = new WeakMap<object, Set<string>>();

export async function assertProjectWritable(strapi: any, projectDocumentId: string, request?: object) {
  const checked = request ? (checkedByRequest.get(request) ?? checkedByRequest.set(request, new Set()).get(request)!) : null;
  if (checked?.has(projectDocumentId)) return;
  const project = await strapi.documents(PROJECT).findOne({ documentId: projectDocumentId, fields: ['archivedAt'] });
  assertProjectLoadedWritable(project);
  checked?.add(projectDocumentId);
}

// Serializa, por organización, las operaciones que dependen del cupo de proyectos (crear y
// recuperar). Bloquea la fila de la organización con FOR UPDATE antes de contar: el conteo que
// sigue ya ve lo confirmado por la operación que tenía el bloqueo. Sin `db.transaction` (dobles de
// prueba) ejecuta directamente.
export async function withOrganizationLock<T>(strapi: any, organizationDocumentId: string, action: () => Promise<T>): Promise<T> {
  if (typeof strapi?.db?.transaction !== 'function') return action();
  return strapi.db.transaction(async ({ trx }: { trx: any }) => {
    const meta = strapi.db.metadata.get('api::organization.organization');
    await trx(meta.tableName).where({ [meta.attributes.documentId.columnName]: organizationDocumentId }).forUpdate().first();
    return action();
  });
}

// Trabajos de automatización de ese proyecto que aún no terminaron.
export async function hasRunningAutomationJob(strapi: any, projectDocumentId: string) {
  const count = await strapi.db.query('api::automation-job.automation-job').count({
    where: { projectId: projectDocumentId, state: { $in: ['pending', 'running'] } },
  });
  return count > 0;
}

export function createProjectHasRunningJobError() {
  return createError(409, PROJECT_HAS_RUNNING_JOB_MESSAGE, { details: { code: PROJECT_HAS_RUNNING_JOB_CODE } });
}
