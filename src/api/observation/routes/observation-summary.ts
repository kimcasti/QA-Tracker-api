import { READ_ROLES } from '../../../utils/access';

// Authenticated, read-only: pending observations per project within the user's scope. Its own path
// so it never collides with `/observations/:id` of the core router.
export default {
  routes: [
    { method: 'GET', path: '/observation-summary', handler: 'observation.summary',
      config: { auth: {}, policies: [{ name: 'api::observation.read-access', config: { contentTypeUid: 'api::observation.observation', allowedRoles: READ_ROLES } }] } },
  ],
};
