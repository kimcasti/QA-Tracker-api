import { parseDirectoryOrganization } from '../../../utils/participant-directory';

export default {
  async members(ctx) {
    const userId = Number(ctx.state.user?.id || 0);
    const organizationDocumentId = parseDirectoryOrganization(ctx.query);
    const data = await strapi
      .service('api::participant-directory.participant-directory')
      .members(userId, organizationDocumentId);

    ctx.body = { data };
  },
};
