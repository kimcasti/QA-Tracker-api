import { factories } from '@strapi/strapi';
import { EVENT_CREATE_ROLES, MANAGE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';

export default factories.createCoreRouter('api::test-plan.test-plan' as any, {
  config: {
    find: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    findOne: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    create: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: EVENT_CREATE_ROLES },
        },
      ],
    },
    update: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: MANAGE_ROLES },
        },
      ],
    },
    delete: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::test-plan.test-plan', allowedRoles: MANAGE_ROLES },
        },
      ],
    },
  },
});
