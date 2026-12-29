import { errors } from '@strapi/utils';
import tenantAccess from '../../../policies/tenant-access';
import { ENVIRONMENT_ACCOUNT_REVEAL_ROLES, PROJECT_READ_ROLES, PROJECT_WRITE_ROLES } from '../../../utils/access';
import { ensureProjectAccess } from '../../project/controllers/project';
import { createRateLimiter } from '../../../utils/rate-limit';
import { decryptAccountPassword, encryptAccountPassword } from '../../../utils/environment-account-crypto';
import { ENVIRONMENT_ACCOUNT_UID, listProjectAccountRows } from '../cleanup';

export const ACCOUNT_ROLE_MAX = 60;
export const ACCOUNT_USERNAME_MAX = 120;
export const ACCOUNT_PASSWORD_MAX = 200;
export const ACCOUNTS_PER_ENVIRONMENT_MAX = 10;

const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f]/;

const INVALID_ACCOUNTS = 'Las cuentas de prueba no son válidas.';
const INVALID_ROLE = `Cada cuenta de prueba necesita un rol de hasta ${ACCOUNT_ROLE_MAX} caracteres.`;
const INVALID_USERNAME = `Cada cuenta de prueba necesita un usuario de hasta ${ACCOUNT_USERNAME_MAX} caracteres.`;
const UNKNOWN_ENVIRONMENT = 'Una cuenta de prueba apunta a un entorno que no existe.';
const TOO_MANY_ACCOUNTS = `Cada entorno admite como máximo ${ACCOUNTS_PER_ENVIRONMENT_MAX} cuentas de prueba.`;
const FOREIGN_ACCOUNT = 'Una cuenta de prueba no pertenece a este proyecto.';
const INVALID_PASSWORD = `La contraseña de una cuenta de prueba no es válida (máximo ${ACCOUNT_PASSWORD_MAX} caracteres).`;

type ControllerInput = {
  strapi: any;
  allowReveal?: (key: string) => boolean;
  // Misma política que usan las rutas; inyectable para pruebas.
  authorizeRole?: typeof tenantAccess;
};

type PreparedAccount = {
  documentId: string | null;
  environmentId: string;
  role: string;
  username: string;
  // undefined: conservar la guardada; null: borrarla; string: contraseña en claro a cifrar.
  password: string | null | undefined;
  encryptedPassword?: string | null;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Única forma pública de una cuenta: se construye campo a campo, sin copiar la fila.
function toPublicAccount(row: Record<string, any>) {
  return {
    documentId: row.documentId as string,
    environmentId: row.environmentId as string,
    role: row.role as string,
    username: row.username as string,
    hasPassword: Boolean(row.encryptedPassword),
  };
}

function requireUser(ctx: any) {
  const userId = ctx.state?.user?.id;

  if (!userId) {
    throw new errors.UnauthorizedError('Authentication is required.');
  }

  return userId as number;
}

function requireProjectDocumentId(ctx: any) {
  const projectDocumentId = ctx.params?.documentId;

  if (typeof projectDocumentId !== 'string' || !projectDocumentId) {
    throw new errors.ValidationError('Project documentId is required.');
  }

  return projectDocumentId;
}

function readProjectEnvironmentIds(project: Record<string, any>) {
  const environments = Array.isArray(project.environments) ? project.environments : [];

  return new Set<string>(
    environments
      .map((environment: any) => environment?.id)
      .filter((id: unknown): id is string => typeof id === 'string'),
  );
}

export function createProjectEnvironmentAccountController({
  strapi,
  allowReveal = createRateLimiter({ max: 20, windowMs: 60_000 }),
  authorizeRole = tenantAccess,
}: ControllerInput) {
  const accounts = () => strapi.documents(ENVIRONMENT_ACCOUNT_UID);

  // Defensa en profundidad: el rol se comprueba aquí aunque la política de la ruta cambie.
  async function authorize(ctx: any, method: string, allowedRoles: string[]) {
    const userId = requireUser(ctx);
    const projectDocumentId = requireProjectDocumentId(ctx);
    ctx.set('Cache-Control', 'no-store');
    await authorizeRole(
      { ...ctx, request: { method, body: { data: {} } } },
      { contentTypeUid: 'api::project.project', allowedRoles },
      { strapi },
    );
    const project = await ensureProjectAccess({ strapi }, userId, projectDocumentId);

    return { userId, projectDocumentId, project };
  }

  async function respondWithList(ctx: any, projectDocumentId: string) {
    const rows = await listProjectAccountRows(strapi, projectDocumentId);
    ctx.body = { data: rows.map(toPublicAccount) };
  }

  return {
    async list(ctx) {
      const { projectDocumentId } = await authorize(ctx, 'GET', PROJECT_READ_ROLES);

      await respondWithList(ctx, projectDocumentId);
    },

    async replace(ctx) {
      const { projectDocumentId, project } = await authorize(ctx, 'PUT', PROJECT_WRITE_ROLES);
      const rawAccounts = ctx.request?.body?.data?.accounts;

      if (!Array.isArray(rawAccounts)) {
        throw new errors.ValidationError(INVALID_ACCOUNTS);
      }

      // 1. Forma general y documentId repetidos.
      const seenDocumentIds = new Set<string>();

      for (const item of rawAccounts) {
        if (!isPlainObject(item)) {
          throw new errors.ValidationError(INVALID_ACCOUNTS);
        }

        const { documentId } = item;

        if (documentId === undefined || documentId === null || documentId === '') {
          continue;
        }

        if (typeof documentId !== 'string' || seenDocumentIds.has(documentId)) {
          throw new errors.ValidationError(INVALID_ACCOUNTS);
        }

        seenDocumentIds.add(documentId);
      }

      // 2. Reglas de cada fila (las filas totalmente vacías se descartan).
      const environmentIds = readProjectEnvironmentIds(project);
      const prepared: PreparedAccount[] = [];
      const perEnvironment = new Map<string, number>();

      for (const item of rawAccounts as Array<Record<string, unknown>>) {
        const role = typeof item.role === 'string' ? item.role.trim().replace(/\s+/g, ' ') : '';
        const username = typeof item.username === 'string' ? item.username.trim() : '';
        const passwordIsAbsent = item.password === undefined || item.password === null || item.password === '';

        if (!role && !username && passwordIsAbsent) {
          continue;
        }

        if (!role || role.length > ACCOUNT_ROLE_MAX || CONTROL_CHARS_PATTERN.test(role)) {
          throw new errors.ValidationError(INVALID_ROLE);
        }

        if (!username || username.length > ACCOUNT_USERNAME_MAX || CONTROL_CHARS_PATTERN.test(username)) {
          throw new errors.ValidationError(INVALID_USERNAME);
        }

        if (typeof item.environmentId !== 'string' || !environmentIds.has(item.environmentId)) {
          throw new errors.ValidationError(UNKNOWN_ENVIRONMENT);
        }

        let password: string | null | undefined;

        if (item.password === undefined) {
          password = undefined;
        } else if (item.password === null || item.password === '') {
          password = null;
        } else if (
          typeof item.password === 'string' &&
          item.password.length <= ACCOUNT_PASSWORD_MAX &&
          !CONTROL_CHARS_PATTERN.test(item.password)
        ) {
          password = item.password;
        } else {
          throw new errors.ValidationError(INVALID_PASSWORD);
        }

        perEnvironment.set(item.environmentId, (perEnvironment.get(item.environmentId) ?? 0) + 1);

        prepared.push({
          documentId: typeof item.documentId === 'string' && item.documentId ? item.documentId : null,
          environmentId: item.environmentId,
          role,
          username,
          password,
        });
      }

      for (const count of perEnvironment.values()) {
        if (count > ACCOUNTS_PER_ENVIRONMENT_MAX) {
          throw new errors.ValidationError(TOO_MANY_ACCOUNTS);
        }
      }

      // 3. Pertenencia de los documentId al proyecto.
      const existingRows = await listProjectAccountRows(strapi, projectDocumentId);
      const existingIds = new Set<string>(existingRows.map(row => row.documentId));

      for (const account of prepared) {
        if (account.documentId && !existingIds.has(account.documentId)) {
          throw new errors.ValidationError(FOREIGN_ACCOUNT);
        }
      }

      // 4. Cifrado antes de escribir: si la clave no está configurada, no se escribe nada.
      for (const account of prepared) {
        if (typeof account.password === 'string') {
          account.encryptedPassword = encryptAccountPassword(account.password, projectDocumentId);
        } else if (account.password === null) {
          account.encryptedPassword = null;
        }

        // El texto en claro no se conserva más allá de este punto.
        account.password = undefined;
      }

      // 5. Escritura: reemplazo total de las cuentas del proyecto.
      const keptIds = new Set(prepared.flatMap(account => (account.documentId ? [account.documentId] : [])));

      for (const row of existingRows) {
        if (!keptIds.has(row.documentId)) {
          await accounts().delete({ documentId: row.documentId });
        }
      }

      for (const [position, account] of prepared.entries()) {
        const data: Record<string, unknown> = {
          environmentId: account.environmentId,
          role: account.role,
          username: account.username,
          position,
        };

        if (account.encryptedPassword !== undefined) {
          data.encryptedPassword = account.encryptedPassword;
        }

        if (account.documentId) {
          await accounts().update({ documentId: account.documentId, data });
        } else {
          await accounts().create({
            data: { ...data, projectDocumentId, encryptedPassword: account.encryptedPassword ?? null },
          });
        }
      }

      await respondWithList(ctx, projectDocumentId);
    },

    async reveal(ctx) {
      const { userId, projectDocumentId } = await authorize(ctx, 'POST', ENVIRONMENT_ACCOUNT_REVEAL_ROLES);

      if (!allowReveal(String(userId))) {
        ctx.throw(429, 'Demasiadas solicitudes. Espera un momento.');
      }

      const accountDocumentId = ctx.params?.accountDocumentId;
      const account =
        typeof accountDocumentId === 'string' && accountDocumentId
          ? await accounts().findOne({ documentId: accountDocumentId })
          : null;

      // Misma respuesta para una cuenta inexistente y para la de otro proyecto.
      if (!account || account.projectDocumentId !== projectDocumentId) {
        throw new errors.NotFoundError('Cuenta de prueba no encontrada.');
      }

      if (!account.encryptedPassword) {
        throw new errors.ValidationError('Esta cuenta no tiene contraseña guardada.');
      }

      const password = decryptAccountPassword(account.encryptedPassword, projectDocumentId);

      strapi.log.info(
        `environment-account.reveal user=${userId} project=${projectDocumentId} account=${accountDocumentId}`,
      );

      ctx.body = { data: { password } };
    },
  };
}

export default ({ strapi }: { strapi: any }) => createProjectEnvironmentAccountController({ strapi });
