import { errors } from '@strapi/utils';
import { parseDirectoryOrganization } from '../../../utils/participant-directory';

export default {
  async members(ctx) {
    const userId = Number(ctx.state.user?.id || 0);
    const organizationDocumentId = parseDirectoryOrganization(ctx.query);
    const projectId = ctx.query?.projectId;

    if (projectId !== undefined && (typeof projectId !== 'string' || !projectId.trim())) {
      throw new errors.ValidationError('projectId must be a project documentId.');
    }

    const data = await strapi
      .service('api::participant-directory.participant-directory')
      .members(userId, organizationDocumentId, projectId);

    ctx.body = { data };
  },
};
