import { WIREFRAME_CREATE_ROLES } from '../../../utils/access';

// Guardar el brief de wireframes: lo usa el Designer, que no puede editar el proyecto entero.
export default {
  routes: [
    {
      method: 'PUT',
      path: '/projects/:documentId/wireframe-brief',
      handler: 'project.saveWireframeBrief',
      config: {
        auth: {},
        policies: [
          {
            name: 'global::tenant-access',
            config: {
              contentTypeUid: 'api::project.project',
              allowedRoles: WIREFRAME_CREATE_ROLES,
            },
          },
        ],
      },
    },
  ],
};
