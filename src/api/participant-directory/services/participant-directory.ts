import { errors } from '@strapi/utils';
import { mergeDirectoryMembers, type DirectoryMember } from '../../../utils/participant-directory';

export default () => ({
  async members(userId: number, requestedOrganization?: string): Promise<DirectoryMember[]> {
    if (!userId) {
      throw new errors.ForbiddenError('User session is required.');
    }

    const activeMemberships = await strapi
      .documents('api::organization-membership.organization-membership')
      .findMany({
        filters: {
          user: { id: userId },
          isActive: true,
          organization: {
            status: 'active',
          },
        },
        populate: {
          organization: {
            fields: ['documentId'],
          },
        },
      });

    let organizationDocumentIds = activeMemberships
      .map(membership => membership.organization?.documentId)
      .filter(Boolean);

    if (requestedOrganization !== undefined) {
      if (!organizationDocumentIds.includes(requestedOrganization)) {
        throw new errors.ForbiddenError('Organization access denied.');
      }
      organizationDocumentIds = [requestedOrganization];
    }

    if (!organizationDocumentIds.length) {
      return [];
    }

    const memberships = await strapi
      .documents('api::organization-membership.organization-membership')
      .findMany({
        filters: {
          organization: {
            documentId: {
              $in: organizationDocumentIds,
            },
            status: 'active',
          },
          isActive: true,
        },
        populate: {
          user: true,
          organizationRole: {
            fields: ['name'],
          },
        },
      });

    const externalParticipants = await strapi
      .documents('api::external-participant.external-participant')
      .findMany({
        filters: {
          organization: {
            documentId: {
              $in: organizationDocumentIds,
            },
          },
        },
        populate: {
          organization: {
            fields: ['documentId'],
          },
          sourceProject: {
            fields: ['documentId'],
          },
        },
        sort: ['name:asc'],
      });

    return mergeDirectoryMembers(memberships, externalParticipants);
  },
});
