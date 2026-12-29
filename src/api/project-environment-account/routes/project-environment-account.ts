import { ENVIRONMENT_ACCOUNT_REVEAL_ROLES, PROJECT_READ_ROLES, PROJECT_WRITE_ROLES } from '../../../utils/access';

// El :documentId de la URL es el del PROYECTO: la autorización se resuelve sobre él.
// `allowArchived`: revelar una cuenta es un POST que solo lee, así que sigue permitido en un
// proyecto archivado (que es de solo lectura).
const policies = (allowedRoles: string[], allowArchived = false) => [
  {
    name: 'global::tenant-access',
    config: {
      contentTypeUid: 'api::project.project',
      allowedRoles,
      ...(allowArchived ? { allowArchived: true } : {}),
    },
  },
];

export default {
  routes: [
    {
      method: 'GET',
      path: '/projects/:documentId/environment-accounts',
      handler: 'project-environment-account.list',
      config: { auth: {}, policies: policies(PROJECT_READ_ROLES) },
    },
    {
      method: 'PUT',
      path: '/projects/:documentId/environment-accounts',
      handler: 'project-environment-account.replace',
      config: { auth: {}, policies: policies(PROJECT_WRITE_ROLES) },
    },
    {
      method: 'POST',
      path: '/projects/:documentId/environment-accounts/:accountDocumentId/reveal',
      handler: 'project-environment-account.reveal',
      config: { auth: {}, policies: policies(ENVIRONMENT_ACCOUNT_REVEAL_ROLES, true) },
    },
  ],
};
