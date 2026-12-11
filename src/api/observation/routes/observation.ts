import { factories } from '@strapi/strapi';
import { MANAGE_ROLES, READ_ROLES } from '../../../utils/access';

// Observations are only born through the public ingest route: no create/delete here.
export default factories.createCoreRouter('api::observation.observation' as any, {
  only: ['find', 'findOne', 'update'],
  config: {
    // `find` uses the read-access wrapper (same pattern as bugs): the controller applies the
    // tenant scope AFTER sanitizing the client query.
    find: { policies: [{ name: 'api::observation.read-access', config: { contentTypeUid: 'api::observation.observation', allowedRoles: READ_ROLES } }] },
    findOne: { policies: [{ name: 'global::tenant-access', config: { contentTypeUid: 'api::observation.observation', allowedRoles: READ_ROLES } }] },
    update: { policies: [{ name: 'global::tenant-access', config: { contentTypeUid: 'api::observation.observation', allowedRoles: MANAGE_ROLES } }] },
  },
});
