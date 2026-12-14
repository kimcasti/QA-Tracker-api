import { factories } from '@strapi/strapi';
import { OBSERVATION_UID, normalizeObservationPayload } from '../../../utils/observation';

export type ObservationSource = { projectDocumentId: string; organizationDocumentId: string; origin: string; recordingEnabled?: boolean };

// project / organization / sourceOrigin come only from the verified ingest key and the Origin
// header; status is always pending. Anything else in the body is ignored by the normalizer.
export async function createObservationFromWidget(strapi: any, source: ObservationSource, rawData: unknown) {
  const normalized = normalizeObservationPayload(rawData, { recordingEnabled: source.recordingEnabled === true });
  return strapi.documents(OBSERVATION_UID).create({
    data: {
      ...normalized,
      sourceOrigin: source.origin.slice(0, 255),
      status: 'pending',
      project: source.projectDocumentId,
      organization: source.organizationDocumentId,
    },
    fields: ['documentId', 'createdAt'],
  });
}

export default factories.createCoreService(OBSERVATION_UID as any, ({ strapi }) => ({
  createFromWidget: (source: ObservationSource, rawData: unknown) => createObservationFromWidget(strapi, source, rawData),
}));
