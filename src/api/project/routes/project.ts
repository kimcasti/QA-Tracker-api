import { factories } from '@strapi/strapi';
import { ADMIN_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';

// Los proyectos no se borran: se archivan (POST /projects/:documentId/archive). Un DELETE dejaría
// huérfanos a todos sus hijos.
export default factories.createCoreRouter('api::project.project', {
  except: ['delete'],
  config: {
    find: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    findOne: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::project.project', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    create: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::project.project', allowedRoles: ADMIN_ROLES },
        },
      ],
    },
    update: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::project.project', allowedRoles: ADMIN_ROLES },
        },
      ],
    },
  },
});
