import { ADMIN_ROLES } from '../../../utils/access';

// Archivar y recuperar viajan por tenant-access con `allowArchived`: son justo las acciones que
// cambian el estado de archivado, así que no pueden bloquearlas.
export default {
  routes: ['archive', 'unarchive'].map(action => ({
    method: 'POST',
    path: `/projects/:documentId/${action}`,
    handler: `project.${action}`,
    config: {
      auth: {},
      policies: [
        {
          name: 'global::tenant-access',
          config: {
            contentTypeUid: 'api::project.project',
            allowedRoles: ADMIN_ROLES,
            allowArchived: true,
          },
        },
      ],
    },
  })),
};
