import { factories } from '@strapi/strapi';
import { READ_ROLES } from '../../../utils/access';
import { findTenantScoped } from '../../../utils/tenant-scoped-find';

export default factories.createCoreController(
  'api::automation-import-history.automation-import-history' as any,
  () => ({
    async find(ctx) {
      return findTenantScoped(this, ctx, {
        contentTypeUid: 'api::automation-import-history.automation-import-history',
        allowedRoles: READ_ROLES,
      });
    },
  }),
);
