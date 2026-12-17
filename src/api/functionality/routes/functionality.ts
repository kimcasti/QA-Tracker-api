import { factories } from '@strapi/strapi';
import { MANAGE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';

export default factories.createCoreRouter('api::functionality.functionality', {
  config: {
    find: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::functionality.functionality', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    findOne: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::functionality.functionality', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    create: {
      policies: [
        {
          name: 'global::tenant-access',
          config: {
            contentTypeUid: 'api::functionality.functionality',
            allowedRoles: MANAGE_ROLES,
          },
        },
      ],
    },
    update: {
      policies: [
        {
          name: 'global::tenant-access',
          config: {
            contentTypeUid: 'api::functionality.functionality',
            allowedRoles: MANAGE_ROLES,
          },
        },
      ],
    },
    delete: {
      policies: [
        {
          name: 'global::tenant-access',
          config: {
            contentTypeUid: 'api::functionality.functionality',
            allowedRoles: MANAGE_ROLES,
          },
        },
      ],
    },
  },
});
