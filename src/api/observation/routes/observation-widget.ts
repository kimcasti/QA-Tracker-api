import { ADMIN_ROLES } from '../../../utils/access';

const projectAdmin = { name: 'global::tenant-access', config: { contentTypeUid: 'api::project.project', allowedRoles: ADMIN_ROLES } };

export default {
  routes: [
    // Public ingest: no user session; authenticated by the project's ingest key (Bearer).
    { method: 'POST', path: '/observation-widget/submit', handler: 'observation.submit',
      config: { auth: false, policies: ['api::observation.ingest-key'] } },
    { method: 'GET', path: '/observation-widget/config', handler: 'observation.widgetConfig',
      config: { auth: false, policies: [{ name: 'api::observation.ingest-key', config: { bucket: 'config' } }] } },
    { method: 'GET', path: '/projects/:documentId/observation-source', handler: 'observation.getSource',
      config: { auth: {}, policies: [projectAdmin] } },
    { method: 'PUT', path: '/projects/:documentId/observation-source', handler: 'observation.updateSource',
      config: { auth: {}, policies: [projectAdmin] } },
    { method: 'POST', path: '/projects/:documentId/observation-source', handler: 'observation.rotateSource',
      config: { auth: {}, policies: [projectAdmin] } },
  ],
};
