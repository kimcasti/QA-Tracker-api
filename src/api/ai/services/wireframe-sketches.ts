import { randomUUID } from 'node:crypto';
import { errors } from '@strapi/utils';
import { authorizeWireframeProject } from './wireframe-scope';
import {
  buildSketchExpandPrompt, buildSketchSpecPrompt, MAX_EXPANDED_SCREENS, MAX_SCREENS_PER_EXPANSION, mergeSketchExpansion,
  normalizeSketchSpec, type SketchExpansion, type SketchSpec,
} from './wireframe-sketch-spec';
import { normalizeDesignSystem, readStoredDesignSystem, type DesignSystem } from './wireframe-design-system';
import { requestAiJson } from './ai';
import tenantAccess from '../../../policies/tenant-access';
import { WIREFRAME_CREATE_ROLES } from '../../../utils/access';

// El JSON de bocetos es grande: una generación real tardó ~50 s, así que se amplía el límite por proveedor.
export const SKETCH_AI_TIMEOUT_MS = 120_000;
export const WIREFRAME_SKETCH_UID = 'api::wireframe-sketch.wireframe-sketch';
export type SketchVersion = { id: string; createdAt: string; spec: SketchSpec; designSystem?: DesignSystem };
type Options = {
  strapi: any;
  authorize?: typeof tenantAccess;
  requestJson?: (prompt: string, options?: { annotated?: boolean }) => Promise<unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_VERSIONS = 10;
const MAX_BRIEF_LENGTH = 30000;

function toIso(value: unknown): string | null {
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readStoredExpansion(value: any): SketchExpansion | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { sourceVersionId, request, addedScreens } = value;
  if (typeof sourceVersionId !== 'string' || !UUID.test(sourceVersionId) || typeof request !== 'string' || !request) return null;
  if (!Number.isInteger(addedScreens) || addedScreens < 0 || addedScreens > MAX_EXPANDED_SCREENS) return null;
  return { sourceVersionId, request, addedScreens };
}

// Normaliza la petición de ampliación: sin caracteres de control (salvo saltos de línea), espacios compactados, de 3 a 500 caracteres.
function normalizeExpansionRequest(value: unknown): string {
  const invalid = () => new errors.ValidationError('La petición de ampliación debe tener entre 3 y 500 caracteres.');
  if (typeof value !== 'string') throw invalid();
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value)) throw new errors.ValidationError('La petición de ampliación contiene caracteres no permitidos.');
  const lines = value.replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[^\S\n]+/g, ' ').trim());
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const length = [...text].length;
  if (length < 3 || length > 500) throw invalid();
  return text;
}

function toVersion(row: any): SketchVersion | null {
  const createdAt = toIso(row?.generatedAt);
  if (!createdAt || typeof row?.requestKey !== 'string') return null;
  try {
    // Nunca se expone contenido guardado sin volver a validarlo.
    const designSystem = readStoredDesignSystem(row.spec?.designSystem);
    // Una versión ampliada puede tener hasta 20 pantallas: la lectura no debe recortarla.
    const expansion = readStoredExpansion(row.spec?.expansion);
    const spec = normalizeSketchSpec(row.spec, MAX_EXPANDED_SCREENS, designSystem);
    return { id: row.requestKey, createdAt, spec: expansion ? { ...spec, expansion } : spec, ...(designSystem ? { designSystem } : {}) };
  } catch {
    return null;
  }
}

export function createWireframeSketchesService(options: Options) {
  const { strapi, authorize = tenantAccess, requestJson = (prompt: string, aiOptions?: { annotated?: boolean }) => requestAiJson(prompt, {
    timeoutMs: SKETCH_AI_TIMEOUT_MS,
    // Con anotación de componentes el modelo de respaldo (Groq) agota las 4096 fichas razonando y la respuesta llega cortada.
    ...(aiOptions?.annotated ? { groqReasoningEffort: 'low' as const } : {}),
  }) } = options;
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
      const project = await authorizeWireframeProject(strapi, userId, projectId, 'create', authorize);
      const row = await repository().findOne({ where: { ...scope(project), requestKey: versionId } });
      if (!row) throw new errors.NotFoundError('Boceto no encontrado.');
      await repository().delete({ where: { id: row.id } });
    },

    async generate(userId: number, input: any): Promise<SketchVersion> {
      if (
        !input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => !['projectId', 'requestId', 'designSystem', 'sourceVersionId', 'request'].includes(key)) ||
        typeof input.requestId !== 'string' || !UUID.test(input.requestId)
      ) {
        throw new errors.ValidationError('Solicitud de boceto no válida.');
      }
      const requestId: string = input.requestId;
      const isExpansion = input.sourceVersionId !== undefined;
      let sourceVersionId = '';
      let expansionRequest = '';
      if (isExpansion) {
        if (typeof input.sourceVersionId !== 'string' || !UUID.test(input.sourceVersionId) || input.sourceVersionId.toLowerCase() === requestId.toLowerCase()) {
          throw new errors.ValidationError('Solicitud de boceto no válida.');
        }
        sourceVersionId = input.sourceVersionId;
        expansionRequest = normalizeExpansionRequest(input.request);
      } else if (input.request !== undefined) {
        throw new errors.ValidationError('Solicitud de boceto no válida.');
      }
      const requestedDesignSystem = normalizeDesignSystem(input.designSystem);
      const purposeError = () => new errors.ValidationError('requestId was already used for a different purpose.');
      const project = await authorizeWireframeProject(strapi, userId, input.projectId, 'create', authorize);
      const tailKey = `${project.organization.documentId}:${project.documentId}`;
      const previous = tails.get(tailKey) || Promise.resolve();
      let release!: () => void;
      const next = new Promise<void>(resolve => { release = resolve; });
      tails.set(tailKey, next);
      await previous;
      try {
        const find = () => repository().findOne({ where: { ...scope(project), requestKey: requestId } });
        const existing = await find();
        // Una solicitud guardada solo se reutiliza con el mismo propósito (generación, o la misma ampliación).
        const sameVersion = (version: SketchVersion) => {
          const saved = version.spec.expansion;
          if (!isExpansion) return !saved;
          return !!saved && saved.sourceVersionId.toLowerCase() === sourceVersionId.toLowerCase() && saved.request === expansionRequest;
        };
        if (existing) {
          const version = toVersion(existing);
          if (!version) throw new errors.ApplicationError('El boceto guardado para esta solicitud no es válido.');
          if (!sameVersion(version)) throw purposeError();
          return version;
        }
        let source: SketchVersion | null = null;
        if (isExpansion) {
          const sourceRow = await repository().findOne({ where: { ...scope(project), requestKey: sourceVersionId } });
          if (!sourceRow) throw new errors.NotFoundError('Boceto no encontrado.');
          source = toVersion(sourceRow);
          if (!source) throw new errors.ApplicationError('El boceto de origen no es válido.');
          if (source.spec.screens.length >= MAX_EXPANDED_SCREENS) {
            throw new errors.ValidationError(`Este boceto ya tiene el máximo de ${MAX_EXPANDED_SCREENS} pantallas y no se puede ampliar.`);
          }
        }
        const brief = project.aiWireframeBrief;
        const briefValid = typeof brief === 'string' && !!brief.trim() && brief.length <= MAX_BRIEF_LENGTH;
        if (!isExpansion && !briefValid) {
          throw new errors.ValidationError('Guarda primero el brief de wireframe del proyecto.');
        }
        const designSystem = (isExpansion
          ? (requestedDesignSystem === undefined ? source!.designSystem ?? null : requestedDesignSystem)
          : (requestedDesignSystem === undefined ? readStoredDesignSystem(project.designSystem) : requestedDesignSystem)) ?? null;
        const maxNew = source ? Math.min(MAX_SCREENS_PER_EXPANSION, MAX_EXPANDED_SCREENS - source.spec.screens.length) : 0;
        const planAccess = strapi.service('api::plan-access.plan-access');
        await planAccess.authorizeAi(userId, project.documentId, WIREFRAME_CREATE_ROLES);
        const prompt = source
          ? buildSketchExpandPrompt({ name: project.name, brief: briefValid ? brief : undefined, applicationType: project.applicationType ?? undefined, designSystem, source: source.spec, request: expansionRequest, maxNew })
          : buildSketchSpecPrompt({ name: project.name, brief, applicationType: project.applicationType ?? undefined, designSystem });
        const raw = await requestJson(prompt, { annotated: Boolean(designSystem) });
        let spec: SketchSpec;
        try {
          if (source) {
            const added = normalizeSketchSpec(raw, maxNew, designSystem);
            spec = {
              ...mergeSketchExpansion(source.spec, added, expansionRequest, Array.isArray((raw as any)?.pending)),
              expansion: { sourceVersionId, request: expansionRequest, addedScreens: added.screens.length },
            };
          } else {
            spec = normalizeSketchSpec(raw, undefined, designSystem);
          }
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
          if (version) {
            if (!sameVersion(version)) throw purposeError();
            return version;
          }
          throw error;
        }
        await planAccess.consumeAiUsage(userId, project.documentId, 1, WIREFRAME_CREATE_ROLES);
        return { id: requestId, createdAt: toIso(saved?.generatedAt) ?? generatedAt, spec, ...(designSystem ? { designSystem } : {}) };
      } finally {
        release();
        if (tails.get(tailKey) === next) tails.delete(tailKey);
      }
    },
  };
}

export default ({ strapi }: { strapi: any }) => createWireframeSketchesService({ strapi });
