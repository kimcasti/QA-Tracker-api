import { randomUUID } from 'node:crypto';
import { errors } from '@strapi/utils';
import { authorizeWireframeProject } from './wireframe-scope';
import { buildSketchSpecPrompt, normalizeSketchSpec, type SketchSpec } from './wireframe-sketch-spec';
import { normalizeDesignSystem, readStoredDesignSystem, type DesignSystem } from './wireframe-design-system';
import { requestAiJson } from './ai';
import tenantAccess from '../../../policies/tenant-access';

// El JSON de bocetos es grande: una generación real tardó ~50 s, así que se amplía el límite por proveedor.
export const SKETCH_AI_TIMEOUT_MS = 120_000;
export const WIREFRAME_SKETCH_UID = 'api::wireframe-sketch.wireframe-sketch';
export type SketchVersion = { id: string; createdAt: string; spec: SketchSpec; designSystem?: DesignSystem };
type Options = {
  strapi: any;
  authorize?: typeof tenantAccess;
  requestJson?: (prompt: string) => Promise<unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_VERSIONS = 10;
const MAX_BRIEF_LENGTH = 30000;

function toIso(value: unknown): string | null {
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toVersion(row: any): SketchVersion | null {
  const createdAt = toIso(row?.generatedAt);
  if (!createdAt || typeof row?.requestKey !== 'string') return null;
  try {
    // Nunca se expone contenido guardado sin volver a validarlo.
    const designSystem = readStoredDesignSystem(row.spec?.designSystem);
    return { id: row.requestKey, createdAt, spec: normalizeSketchSpec(row.spec), ...(designSystem ? { designSystem } : {}) };
  } catch {
    return null;
  }
}

export function createWireframeSketchesService(options: Options) {
  const { strapi, authorize = tenantAccess, requestJson = (prompt: string) => requestAiJson(prompt, { timeoutMs: SKETCH_AI_TIMEOUT_MS }) } = options;
  const tails = new Map<string, Promise<void>>();
  const repository = () => strapi.db.query(WIREFRAME_SKETCH_UID);
  const scope = (project: any) => ({ projectKey: project.documentId, organizationKey: project.organization.documentId });

  return {
    async list(userId: number, projectId: string) {
      const project = await authorizeWireframeProject(strapi, userId, projectId, false, authorize);
      const rows = await repository().findMany({ where: scope(project), orderBy: { generatedAt: 'desc' }, limit: MAX_VERSIONS });
      const versions = (rows as any[]).map(toVersion).filter((version): version is SketchVersion => version !== null);
      return { versions };
    },

    // Borra esa versión. Se busca por requestKey dentro del ámbito proyecto + organización, así que una
    // versión de otro proyecto u organización es indistinguible de una que no existe.
    async remove(userId: number, projectId: string, versionId: string): Promise<void> {
      if (typeof versionId !== 'string' || !UUID.test(versionId)) {
        throw new errors.ValidationError('Versión de boceto no válida.');
      }
      const project = await authorizeWireframeProject(strapi, userId, projectId, true, authorize);
      const row = await repository().findOne({ where: { ...scope(project), requestKey: versionId } });
      if (!row) throw new errors.NotFoundError('Boceto no encontrado.');
      await repository().delete({ where: { id: row.id } });
    },

    async generate(userId: number, input: any): Promise<SketchVersion> {
      if (
        !input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => !['projectId', 'requestId', 'designSystem'].includes(key)) ||
        typeof input.requestId !== 'string' || !UUID.test(input.requestId)
      ) {
        throw new errors.ValidationError('Solicitud de boceto no válida.');
      }
      const requestId: string = input.requestId;
      const designSystem = normalizeDesignSystem(input.designSystem) ?? null;
      const project = await authorizeWireframeProject(strapi, userId, input.projectId, true, authorize);
      const tailKey = `${project.organization.documentId}:${project.documentId}`;
      const previous = tails.get(tailKey) || Promise.resolve();
      let release!: () => void;
      const next = new Promise<void>(resolve => { release = resolve; });
      tails.set(tailKey, next);
      await previous;
      try {
        const find = () => repository().findOne({ where: { ...scope(project), requestKey: requestId } });
        const existing = await find();
        if (existing) {
          const version = toVersion(existing);
          if (version) return version;
          throw new errors.ApplicationError('El boceto guardado para esta solicitud no es válido.');
        }
        const brief = project.aiWireframeBrief;
        if (typeof brief !== 'string' || !brief.trim() || brief.length > MAX_BRIEF_LENGTH) {
          throw new errors.ValidationError('Guarda primero el brief de wireframe del proyecto.');
        }
        const planAccess = strapi.service('api::plan-access.plan-access');
        await planAccess.authorizeAi(userId, project.documentId);
        const raw = await requestJson(buildSketchSpecPrompt({ name: project.name, brief, applicationType: project.applicationType ?? undefined, designSystem }));
        let spec: SketchSpec;
        try {
          spec = normalizeSketchSpec(raw);
        } catch {
          throw new errors.ApplicationError('La respuesta del proveedor IA no fue válida.');
        }
        const generatedAt = new Date().toISOString();
        let saved: any;
        try {
          saved = await repository().create({
            data: { documentId: randomUUID().replace(/-/g, ''), ...scope(project), requestKey: requestId, generatedAt, spec: designSystem ? { ...spec, designSystem } : spec },
          });
        } catch (error) {
          // Carrera entre instancias: si otra ya guardó esta solicitud, se devuelve sin cobrar.
          const winner = await find();
          const version = winner ? toVersion(winner) : null;
          if (version) return version;
          throw error;
        }
        await planAccess.consumeAiUsage(userId, project.documentId, 1);
        return { id: requestId, createdAt: toIso(saved?.generatedAt) ?? generatedAt, spec, ...(designSystem ? { designSystem } : {}) };
      } finally {
        release();
        if (tails.get(tailKey) === next) tails.delete(tailKey);
      }
    },
  };
}

export default ({ strapi }: { strapi: any }) => createWireframeSketchesService({ strapi });
