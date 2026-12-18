import { factories } from '@strapi/strapi';
import { MANAGE_ROLES, MEETING_NOTE_CREATE_ROLES, PROJECT_READ_ROLES } from '../../../utils/access';

export default factories.createCoreRouter('api::meeting-note.meeting-note' as any, {
  config: {
    find: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    findOne: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: PROJECT_READ_ROLES },
        },
      ],
    },
    create: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: MEETING_NOTE_CREATE_ROLES },
        },
      ],
    },
    update: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: MANAGE_ROLES },
        },
      ],
    },
    delete: {
      policies: [
        {
          name: 'global::tenant-access',
          config: { contentTypeUid: 'api::meeting-note.meeting-note', allowedRoles: MANAGE_ROLES },
        },
      ],
    },
  },
});
