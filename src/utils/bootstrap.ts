import type { Core } from '@strapi/strapi';
import set from 'lodash/set';
import { ACCESS_ROLE_SEEDS, EXPOSED_ACTIONS, JIRA_ACTIONS } from './access';

type SeededOrganization = {
  documentId: string;
  name: string;
  slug: string;
};

type OrganizationPlan = 'starter' | 'growth' | 'enterprise';

function slugify(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

async function getAuthenticatedRole(strapi: Core.Strapi) {
  const roles = await strapi.service('plugin::users-permissions.role').find();
  return roles.find((role: { type: string }) => role.type === 'authenticated');
}

export async function generateUniqueOrganizationSlug(strapi: Core.Strapi, baseName: string) {
  const baseSlug = slugify(baseName) || `workspace-${Date.now()}`;

  let attempt = 0;
  while (attempt < 20) {
    const candidate = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
    const existing = await strapi.documents('api::organization.organization').findFirst({
      filters: { slug: candidate },
    });

    if (!existing) {
      return candidate;
    }

    attempt += 1;
  }

  return `${baseSlug}-${Date.now()}`;
}

export async function disablePublicRegistration(strapi: Core.Strapi) {
  const pluginStore = strapi.store({ type: 'plugin', name: 'users-permissions' });
  const advancedSettings = ((await pluginStore.get({ key: 'advanced' })) || {}) as Record<
    string,
    unknown
  >;

  if (advancedSettings.allow_register !== false) {
    await pluginStore.set({
      key: 'advanced',
      value: {
        ...advancedSettings,
        allow_register: false,
      },
    });
  }
}

async function grantExposedActions(strapi: Core.Strapi, roleId: number) {
  const roleService = strapi.service('plugin::users-permissions.role');
  const roleDetail = await roleService.findOne(roleId);
  const permissions = roleDetail.permissions;

  for (const action of EXPOSED_ACTIONS) {
    const [namespace, controller, actionName] = action.split('.').slice(0, 3);
    set(permissions, [namespace, 'controllers', controller, actionName, 'enabled'], true);
    set(permissions, [namespace, 'controllers', controller, actionName, 'policy'], '');
  }

  await roleService.updateRole(roleId, {
    name: roleDetail.name,
    description: roleDetail.description,
    permissions,
  });
}

export async function bootstrapAccessControl(strapi: Core.Strapi) {
  const authenticatedRole = await getAuthenticatedRole(strapi);

  if (!authenticatedRole) {
    strapi.log.warn('Authenticated role not found while bootstrapping permissions.');
    return;
  }

  await grantExposedActions(strapi, authenticatedRole.id);

  // EXPOSED_ACTIONS is the baseline for every signed-in account; real authorization
  // is enforced by tenant policies and organization roles. Custom users-permissions
  // roles (anything other than public/authenticated) get the same baseline so new
  // actions are not blocked until someone ticks them by hand. Existing permissions
  // are never removed and the public role is never touched.
  const allRoles: Array<{ id: number; type?: string }> = await strapi
    .service('plugin::users-permissions.role')
    .find();
  for (const role of allRoles) {
    if (role.id === authenticatedRole.id || role.type === 'public' || role.type === 'authenticated') {
      continue;
    }
    await grantExposedActions(strapi, role.id);
  }

  // Restored local accounts may use a custom role instead of Authenticated.
  // Only grant the connector actions; project membership and account ownership
  // remain mandatory in each Jira controller (including with writes enabled).
  const jiraUserId = Number(process.env.JIRA_QA_USER_ID);
  if (Number.isSafeInteger(jiraUserId) && jiraUserId > 0) {
    const jiraUser = await strapi.db.query('plugin::users-permissions.user').findOne({ where: { id: jiraUserId }, populate: ['role'] });
    if (jiraUser?.role?.id && jiraUser.role.id !== authenticatedRole.id && jiraUser.role.type !== 'public') {
      const jiraRole = await strapi.service('plugin::users-permissions.role').findOne(jiraUser.role.id);
      for (const action of JIRA_ACTIONS) {
        const [namespace, controller, actionName] = action.split('.');
        set(jiraRole.permissions, [namespace, 'controllers', controller, actionName, 'enabled'], true);
      }
      await strapi.service('plugin::users-permissions.role').updateRole(jiraUser.role.id, { name: jiraRole.name, description: jiraRole.description, permissions: jiraRole.permissions });
    }
  }
}

export async function bootstrapInitialOrganization(
  strapi: Core.Strapi
): Promise<SeededOrganization> {
  const name =
    process.env.INITIAL_ORGANIZATION_NAME?.trim() || 'QA Tracker Demo';
  const slug =
    process.env.INITIAL_ORGANIZATION_SLUG?.trim() || 'qa-tracker-demo';
  const rawPlan = process.env.INITIAL_ORGANIZATION_PLAN?.trim();
  const plan: OrganizationPlan =
    rawPlan === 'growth' || rawPlan === 'enterprise' ? rawPlan : 'starter';

  const existing = await strapi.documents('api::organization.organization').findFirst({
    filters: { slug },
  });

  if (existing) {
    return {
      documentId: existing.documentId,
      name: existing.name,
      slug: existing.slug,
    };
  }

  const created = await strapi.documents('api::organization.organization').create({
    data: {
      name,
      slug,
      plan,
      status: 'active',
      planStatus: 'active',
      planUpdatedAt: new Date().toISOString(),
      aiUsageThisMonth: 0,
      aiResetAt: null,
      aiLimit: null,
      exportUsageThisMonth: 0,
      usageResetAt: null,
      exportLimitMonthly: null,
      billingNotes: null,
      planExpiresAt: null,
      gracePeriodEndsAt: null,
    },
  });

  return {
    documentId: created.documentId,
    name: created.name,
    slug: created.slug,
  };
}

export async function bootstrapOrganizationRoles(
  strapi: Core.Strapi,
  organizationDocumentId: string
) {
  for (const roleSeed of ACCESS_ROLE_SEEDS) {
    const existing = await strapi.documents('api::organization-role.organization-role').findFirst({
      filters: {
        code: roleSeed.code,
        organization: { documentId: organizationDocumentId },
      },
    });

    if (existing) continue;

    await strapi.documents('api::organization-role.organization-role').create({
      data: {
        name: roleSeed.name,
        code: roleSeed.code,
        description: roleSeed.description,
        organization: organizationDocumentId,
      },
    });
  }
}

const ORGANIZATION_PAGE_SIZE = 100;

// Los roles solo se siembran al crear la organizacion: aqui se completan en las que ya existen.
// Es idempotente (`bootstrapOrganizationRoles` no toca ni duplica roles existentes) y recorre todas
// las organizaciones por paginas. Un fallo en una se registra y no impide arrancar.
export async function bootstrapRolesForExistingOrganizations(strapi: Core.Strapi) {
  const query = strapi.db.query('api::organization.organization');
  let lastId = 0;
  try {
    for (;;) {
      const page = await query.findMany({
        select: ['id', 'documentId'],
        where: { id: { $gt: lastId } },
        orderBy: { id: 'asc' },
        limit: ORGANIZATION_PAGE_SIZE,
      });
      if (!page.length) return;
      const previousId = lastId;
      for (const organization of page) {
        lastId = Math.max(lastId, Number(organization.id));
        try {
          await bootstrapOrganizationRoles(strapi, organization.documentId);
        } catch (error) {
          strapi.log.error(
            `[bootstrap] Could not seed roles for organization ${organization.documentId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      // Nunca repetir la misma pagina si el cursor no avanza.
      if (!(lastId > previousId)) return;
    }
  } catch (error) {
    strapi.log.error(
      `[bootstrap] Could not list organizations to seed roles: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function getSeedUserConfiguration(prefix: 'INITIAL_USER' | 'SUPERADMIN') {
  const keys = [`${prefix}_EMAIL`, `${prefix}_USERNAME`, `${prefix}_PASSWORD`,
    ...(prefix === 'INITIAL_USER' ? ['INITIAL_USER_IS_SUPERADMIN'] : [])];
  if (!keys.some(key => process.env[key] !== undefined)) return null;

  const email = process.env[`${prefix}_EMAIL`]?.trim();
  const username = process.env[`${prefix}_USERNAME`]?.trim();
  const password = process.env[`${prefix}_PASSWORD`];
  const superAdmin = process.env.INITIAL_USER_IS_SUPERADMIN?.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !username ||
      !password || password.trim().length < 16 || Buffer.byteLength(password, 'utf8') > 72 ||
      (prefix === 'INITIAL_USER' && superAdmin !== undefined && !['true', 'false'].includes(superAdmin))) {
    throw new Error(`${prefix} seed configuration must include a valid email, username and a password of at least 16 non-padding characters and at most 72 UTF-8 bytes; privilege flag must be true or false.`);
  }
  return { email, username, password };
}

export function validateBootstrapUserConfiguration() {
  getSeedUserConfiguration('INITIAL_USER');
  getSeedUserConfiguration('SUPERADMIN');
}

export async function bootstrapInitialUser(strapi: Core.Strapi) {
  const configuration = getSeedUserConfiguration('INITIAL_USER');
  if (!configuration) return null;
  const { email, username, password } = configuration;

  const authenticatedRole = await getAuthenticatedRole(strapi);
  if (!authenticatedRole) {
    throw new Error('Authenticated users-permissions role is required before creating seed user.');
  }
  const shouldBeSuperAdmin = (process.env.INITIAL_USER_IS_SUPERADMIN?.trim() || 'false') === 'true';

  const existing = await strapi.db.query('plugin::users-permissions.user').findOne({
    where: { email },
    populate: ['role'],
  });

  // Seeding must never rotate credentials, change provider or alter existing privileges.
  if (existing) return existing;

  return strapi.plugin('users-permissions').service('user').add({
    username,
    email,
    provider: 'local',
    password,
    confirmed: true,
    blocked: false,
    isSuperAdmin: shouldBeSuperAdmin,
    role: authenticatedRole.id,
  });
}

export async function bootstrapSuperAdminUser(strapi: Core.Strapi) {
  const configuration = getSeedUserConfiguration('SUPERADMIN');
  if (!configuration) return null;
  const { email, username, password } = configuration;
  const authenticatedRole = await getAuthenticatedRole(strapi);

  if (!authenticatedRole) {
    throw new Error('Authenticated users-permissions role is required before creating superadmin user.');
  }

  const existing = await strapi.db.query('plugin::users-permissions.user').findOne({
    where: { email },
    populate: ['role'],
  });

  // Existing accounts are not promoted or otherwise modified during startup.
  if (existing) return existing;

  return strapi.plugin('users-permissions').service('user').add({
    username,
    email,
    provider: 'local',
    password,
    confirmed: true,
    blocked: false,
    isSuperAdmin: true,
    role: authenticatedRole.id,
  });
}

export async function backfillLocalAuthProvider(strapi: Core.Strapi) {
  const users = await strapi.db.query('plugin::users-permissions.user').findMany({
    where: {
      $or: [{ provider: null }, { provider: '' }],
    },
  });

  await Promise.all(
    users.map((user: { id: number }) =>
      strapi.db.query('plugin::users-permissions.user').update({
        where: { id: user.id },
        data: { provider: 'local' },
      }),
    ),
  );
}

export async function linkInitialMembership(
  strapi: Core.Strapi,
  organizationDocumentId: string,
  userId: number
) {
  const ownerRole = await strapi.documents('api::organization-role.organization-role').findFirst({
    filters: {
      code: 'owner',
      organization: { documentId: organizationDocumentId },
    },
  });

  const qaLeadRole = await strapi.documents('api::organization-role.organization-role').findFirst({
    filters: {
      code: 'qa-lead',
      organization: { documentId: organizationDocumentId },
    },
  });

  const bootstrapRole = ownerRole || qaLeadRole;

  if (!bootstrapRole) {
    throw new Error('An admin access role was not created before linking the initial membership.');
  }

  return linkMembershipForRole(strapi, organizationDocumentId, userId, bootstrapRole.code);
}

export async function linkMembershipForRole(
  strapi: Core.Strapi,
  organizationDocumentId: string,
  userId: number,
  roleCode: string
) {
  const user = Number.isSafeInteger(userId) && userId > 0
    ? await strapi.db.query('plugin::users-permissions.user').findOne({ where: { id: userId } })
    : null;
  if (!user) throw new Error('User was not found before linking membership.');

  const targetRole = await strapi.documents('api::organization-role.organization-role').findFirst({
    filters: {
      code: roleCode,
      organization: { documentId: organizationDocumentId },
    },
  });

  if (!targetRole) {
    throw new Error(`Organization role ${roleCode} was not found before linking membership.`);
  }

  const existing = await strapi.documents('api::organization-membership.organization-membership').findFirst({
    filters: {
      organization: { documentId: organizationDocumentId },
      user: { id: userId },
    },
  });

  if (existing) {
    await strapi.documents('api::organization-membership.organization-membership').update({
      documentId: existing.documentId,
      data: {
        isActive: true,
        organizationRole: targetRole.documentId,
      },
    });

    return strapi.documents('api::organization-membership.organization-membership').findOne({
      documentId: existing.documentId,
      populate: {
        organization: true,
        organizationRole: true,
        user: true,
      },
    });
  }

  const organization = await strapi.db.query('api::organization.organization').findOne({
    where: { documentId: organizationDocumentId },
  });

  const organizationRole = await strapi.db.query('api::organization-role.organization-role').findOne({
    where: { documentId: targetRole.documentId },
  });

  if (!organization?.id || !organizationRole?.id) {
    throw new Error('Organization membership dependencies could not be resolved.');
  }

  return strapi.db.query('api::organization-membership.organization-membership').create({
    data: {
      isActive: true,
      organization: organization.id,
      organizationRole: organizationRole.id,
      user: userId,
    },
  });
}

export async function ensureUserWorkspace(strapi: Core.Strapi, userId: number) {
  const existingMembership = await strapi
    .documents('api::organization-membership.organization-membership')
    .findFirst({
      filters: {
        isActive: true,
        user: { id: userId },
      },
      populate: {
        organization: true,
        organizationRole: true,
      },
    });

  if (existingMembership) {
    return existingMembership;
  }

  const user = await strapi.db.query('plugin::users-permissions.user').findOne({
    where: { id: userId },
  });

  if (!user) {
    throw new Error(`User ${userId} was not found while ensuring workspace.`);
  }

  const organizationName = `${(user.username || user.email || `user-${userId}`).trim()} Workspace`;
  const slug = await generateUniqueOrganizationSlug(strapi, organizationName);
  const organization = await strapi.documents('api::organization.organization').create({
    data: {
      name: organizationName,
      slug,
      plan: 'starter',
      status: 'active',
      planStatus: 'active',
      planUpdatedAt: new Date().toISOString(),
      aiUsageThisMonth: 0,
      aiResetAt: null,
      aiLimit: null,
      exportUsageThisMonth: 0,
      usageResetAt: null,
      exportLimitMonthly: null,
      billingNotes: null,
      planExpiresAt: null,
      gracePeriodEndsAt: null,
    },
  });

  await bootstrapOrganizationRoles(strapi, organization.documentId);
  return linkInitialMembership(strapi, organization.documentId, userId);
}
