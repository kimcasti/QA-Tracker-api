import type { Core } from '@strapi/strapi';
import automationRunner from './api/automation-runner/services/automation-runner';
import { registerEnvironmentAccountCleanup } from './api/project-environment-account/cleanup';
import { installTestCaseProjectLock } from './utils/test-case-project-lock';
import {
  backfillLocalAuthProvider,
  bootstrapAccessControl,
  bootstrapInitialOrganization,
  bootstrapInitialUser,
  bootstrapSuperAdminUser,
  bootstrapOrganizationRoles,
  bootstrapRolesForExistingOrganizations,
  disablePublicRegistration,
  linkInitialMembership,
  validateBootstrapUserConfiguration,
} from './utils/bootstrap';

let runnerTimer: ReturnType<typeof setInterval> | undefined;
let sweeping = false;
export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    installTestCaseProjectLock(strapi);
    registerEnvironmentAccountCleanup(strapi);
    // Custom protocol endpoints do not accept the generated content-type CRUD schema.
    strapi.plugin('documentation')?.service('override').excludeFromGeneration(['automation-runner', 'automation-job', 'automation-catalog']);
  },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    // Validate both optional seeds before performing any bootstrap writes.
    validateBootstrapUserConfiguration();
    await disablePublicRegistration(strapi);
    await bootstrapAccessControl(strapi);
    await backfillLocalAuthProvider(strapi);

    const user = await bootstrapInitialUser(strapi);
    if (user) {
      const organization = await bootstrapInitialOrganization(strapi);
      await bootstrapOrganizationRoles(strapi, organization.documentId);
      await linkInitialMembership(strapi, organization.documentId, user.id);
    }
    await bootstrapRolesForExistingOrganizations(strapi);
    await bootstrapSuperAdminUser(strapi);
    runnerTimer = setInterval(() => {
      if (sweeping) return;
      sweeping = true;
      void automationRunner.sweep()
        .catch(() => strapi.log.error('No se pudo revisar la disponibilidad de los ejecutores.'))
        .finally(() => { sweeping = false; });
    }, 15000);
    runnerTimer.unref();
  },
  destroy() {
    if (runnerTimer) clearInterval(runnerTimer);
  },
};
