import { ENGINEERING_ROLES } from '../../../utils/access';

export default {
  routes: [{
    method: 'PUT',
    path: '/test-runs/:documentId/exploration',
    handler: 'test-run.exploration',
    config: { policies: [{ name: 'global::tenant-access', config: { contentTypeUid: 'api::test-run.test-run', allowedRoles: ENGINEERING_ROLES } }] },
  }],
};
