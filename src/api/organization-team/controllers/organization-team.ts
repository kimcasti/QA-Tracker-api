import { errors } from '@strapi/utils';
import { ACCESS_ERROR_CODES, createAccessError } from '../../../utils/access-errors';
import {
  createInvitationEmailError,
  describeMailError,
  trackInvitationSend,
} from '../../../utils/invitation-email-errors';
import { createInvitationSecret, verifyInvitationProof, rotateInvitationSecretAndSend } from '../../../utils/invitation-tokens';
import { ACCESS_ROLE_CODES, ADMIN_ROLES, COLLABORATOR_ROLES, OWNER_ROLES } from '../../../utils/access';
import { assertOrganizationLimitAvailable } from '../../../utils/plan-enforcement';
import { invitationAlreadyPendingError, memberAlreadyActiveError } from '../../../utils/team-error-codes';
import {
  getInvitationEmailHealth,
  sendOrganizationInvitationEmail,
} from '../../../utils/mail';
import {
  countActiveMembershipsForUser,
  setUserBlockedState,
  syncUserAccessState,
  toNumericUserId,
} from '../../../utils/organization-membership-admin';
import { getUserMemberships } from '../../../utils/tenant';

const TEAM_ROLE_CODES = ACCESS_ROLE_CODES;
const PENDING_INVITATION_STATUSES = ['pending', 'expired', 'cancelled'] as const;

type TeamRoleCode = (typeof TEAM_ROLE_CODES)[number];

type TeamContext = {
  organizationDocumentId: string;
  organizationName: string;
  membershipDocumentId: string;
  currentRoleCode: string;
  canManage: boolean;
};

type InviteHandlerDependencies = {
  ensureOwnerAccess: typeof ensureOwnerAccess;
  getRoleDbRecord: typeof getRoleDbRecord;
  assertOrganizationLimitAvailable: typeof assertOrganizationLimitAvailable;
  getOrganizationDbId: typeof getOrganizationDbId;
  resolveWorkspaceBranding: typeof resolveWorkspaceBranding;
  sendInvitationEmail: typeof sendInvitationEmail;
  setUserBlockedState: typeof setUserBlockedState;
  buildTeamPayload: typeof buildTeamPayload;
  getNowIso: () => string;
};

type CreateInviteHandlerInput = {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<InviteHandlerDependencies>;
};

type UpdateMemberRoleDependencies = {
  ensureOwnerAccess: typeof ensureOwnerAccess;
  getRoleDbRecord: typeof getRoleDbRecord;
  buildTeamPayload: typeof buildTeamPayload;
};

type UpdateMemberProjectsDependencies = {
  ensureOwnerAccess: typeof ensureOwnerAccess;
  resolveWorkspaceBranding: typeof resolveWorkspaceBranding;
  buildTeamPayload: typeof buildTeamPayload;
};

type DeactivateMemberDependencies = {
  ensureOwnerAccess: typeof ensureOwnerAccess;
  syncUserAccessState: typeof syncUserAccessState;
  buildTeamPayload: typeof buildTeamPayload;
  toNumericUserId: typeof toNumericUserId;
};

type ReactivateMemberDependencies = {
  ensureManageAccess: typeof ensureManageAccess;
  setUserBlockedState: typeof setUserBlockedState;
  buildTeamPayload: typeof buildTeamPayload;
  toNumericUserId: typeof toNumericUserId;
};

type WorkspaceBranding = {
  workspaceProjectDocumentId?: string;
  workspaceProjectDocumentIds?: string[];
  workspaceName?: string;
  workspaceLogoUrl?: string;
};

function normalizeEmail(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

function roleOrderIndex(code?: string) {
  const index = TEAM_ROLE_CODES.indexOf((code || '') as TeamRoleCode);
  return index === -1 ? TEAM_ROLE_CODES.length : index;
}

function requiresProjectAssignment(roleCode?: string) {
  return roleCode === 'manager' || roleCode === 'viewer';
}

function normalizeWorkspaceProjectDocumentIds(rawValue: unknown) {
  const values = Array.isArray(rawValue)
    ? rawValue
    : typeof rawValue === 'string'
      ? [rawValue]
      : [];

  return Array.from(
    new Set(
      values
        .map(value => String(value || '').trim())
        .filter(Boolean),
    ),
  );
}

function getInvitationProjectDocumentIds(invitation: {
  workspaceProjectDocumentIds?: unknown;
  workspaceProjectDocumentId?: unknown;
  [key: string]: unknown;
}) {
  const projectDocumentIds = normalizeWorkspaceProjectDocumentIds(
    invitation.workspaceProjectDocumentIds,
  );

  if (projectDocumentIds.length > 0) {
    return projectDocumentIds;
  }

  const legacyProjectDocumentId = String(invitation.workspaceProjectDocumentId || '').trim();
  return legacyProjectDocumentId ? [legacyProjectDocumentId] : [];
}

async function getOrganizationDbId(documentId: string) {
  const organization = await strapi.db.query('api::organization.organization').findOne({
    where: { documentId },
  });

  return organization?.id || null;
}

async function getRoleDbRecord(roleDocumentId: string, organizationDocumentId: string) {
  const role = await strapi.documents('api::organization-role.organization-role').findFirst({
    filters: {
      documentId: roleDocumentId,
      organization: { documentId: organizationDocumentId },
    },
  });

  if (!role?.documentId) {
    return null;
  }

  return strapi.db.query('api::organization-role.organization-role').findOne({
    where: {
      documentId: role.documentId,
    },
  });
}

async function getActiveTeamContext(userId: number): Promise<TeamContext> {
  const memberships = await getUserMemberships(strapi, userId);
  const membership = memberships[0];

  if (!membership?.organization?.documentId) {
    throw new errors.ForbiddenError('An active organization membership is required.');
  }

  return {
    organizationDocumentId: membership.organization.documentId,
    organizationName: membership.organization.name || 'Workspace',
    membershipDocumentId: membership.documentId,
    currentRoleCode: membership.organizationRole?.code || '',
    canManage: ADMIN_ROLES.includes((membership.organizationRole?.code || '') as any),
  };
}

async function getAvailableRoles(organizationDocumentId: string) {
  const roles = await strapi.documents('api::organization-role.organization-role').findMany({
    filters: {
      organization: { documentId: organizationDocumentId },
      code: { $in: [...TEAM_ROLE_CODES] },
    },
    populate: {
      organization: true,
    },
  });

  return roles
    .sort((left, right) => roleOrderIndex(left.code) - roleOrderIndex(right.code))
    .map(role => ({
      documentId: role.documentId,
      code: role.code,
      name: role.name,
    }));
}

async function getMembers(organizationDocumentId: string, currentUserId: number) {
  const memberships = await strapi.documents('api::organization-membership.organization-membership').findMany({
    filters: {
      organization: {
        documentId: organizationDocumentId,
      },
    },
    populate: {
      user: true,
      organizationRole: true,
    },
  });

  const memberEmails = Array.from(
    new Set(
      memberships
        .map(membership => normalizeEmail(membership.user?.email))
        .filter(Boolean),
    ),
  );

  const acceptedInvitations = memberEmails.length
    ? await strapi.documents('api::organization-invitation.organization-invitation' as any).findMany({
        filters: {
          organization: {
            documentId: organizationDocumentId,
          },
          status: 'accepted',
          email: {
            $in: memberEmails,
          },
        },
        fields: ['email', 'workspaceProjectDocumentId', 'workspaceProjectDocumentIds'],
        sort: ['invitedAt:desc'],
      })
    : [];

  const assignedProjectIdsByEmail = new Map<string, string[]>();
  for (const invitation of acceptedInvitations) {
    const email = normalizeEmail(invitation.email);
    if (!email) continue;

    const currentProjectIds = assignedProjectIdsByEmail.get(email) || [];
    assignedProjectIdsByEmail.set(
      email,
      Array.from(new Set([...currentProjectIds, ...getInvitationProjectDocumentIds(invitation)])),
    );
  }

  const assignedProjectIds = Array.from(
    new Set(Array.from(assignedProjectIdsByEmail.values()).flat()),
  );
  const assignedProjects = assignedProjectIds.length
    ? await strapi.documents('api::project.project').findMany({
        filters: {
          organization: {
            documentId: organizationDocumentId,
          },
          documentId: {
            $in: assignedProjectIds,
          },
        },
        fields: ['documentId', 'name'],
      })
    : [];
  const assignedProjectByDocumentId = new Map(
    assignedProjects.map(project => [project.documentId, project] as const),
  );

  return memberships
    .map(membership => {
      const roleCode = membership.organizationRole?.code || '';
      const memberEmail = normalizeEmail(membership.user?.email);
      const workspaceProjectDocumentIds = requiresProjectAssignment(roleCode)
        ? assignedProjectIdsByEmail.get(memberEmail) || []
        : [];
      const memberAssignedProjects = workspaceProjectDocumentIds
        .map(projectDocumentId => assignedProjectByDocumentId.get(projectDocumentId))
        .filter(Boolean)
        .map(project => ({
          documentId: project.documentId,
          name: project.name || project.documentId,
        }));

      return {
        documentId: membership.documentId,
        name:
          membership.user?.username ||
          membership.user?.email ||
          `Usuario ${membership.user?.id || membership.documentId}`,
        email: membership.user?.email || '',
        role: membership.organizationRole
          ? {
              documentId: membership.organizationRole.documentId,
              code: membership.organizationRole.code,
              name: membership.organizationRole.name,
            }
          : null,
        status: membership.isActive ? 'active' : 'inactive',
        isCurrentUser: membership.user?.id === currentUserId,
        workspaceProjectDocumentIds,
        assignedProjects: memberAssignedProjects,
        workspaceName:
          memberAssignedProjects.length === 1
            ? memberAssignedProjects[0].name
            : memberAssignedProjects.length > 1
              ? `${memberAssignedProjects.length} proyectos asignados`
              : null,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

async function getInvitations(organizationDocumentId: string) {
  const invitations = await strapi.documents(
    'api::organization-invitation.organization-invitation' as any,
  ).findMany({
    filters: {
      organization: {
        documentId: organizationDocumentId,
      },
      status: {
        $in: [...PENDING_INVITATION_STATUSES],
      },
    },
    populate: {
      organization: true,
      organizationRole: true,
      invitedBy: true,
    },
    sort: ['invitedAt:desc'],
  });

  return invitations.map(invitation => ({
    documentId: invitation.documentId,
    email: invitation.email,
    organizationId: invitation.organization?.documentId || organizationDocumentId,
    role: invitation.organizationRole
      ? {
          documentId: invitation.organizationRole.documentId,
          code: invitation.organizationRole.code,
          name: invitation.organizationRole.name,
        }
      : null,
    invitedBy: invitation.invitedBy
      ? {
          id: invitation.invitedBy.id,
          username: invitation.invitedBy.username,
          email: invitation.invitedBy.email,
        }
      : null,
    invitedAt: invitation.invitedAt,
    status: invitation.status,
    workspaceProjectDocumentIds: getInvitationProjectDocumentIds(invitation),
    workspaceName: invitation.workspaceName || null,
  }));
}

async function buildTeamPayload(userId: number) {
  const teamContext = await getActiveTeamContext(userId);

  return {
    organization: {
      documentId: teamContext.organizationDocumentId,
      name: teamContext.organizationName,
    },
    currentMembership: {
      documentId: teamContext.membershipDocumentId,
      roleCode: teamContext.currentRoleCode,
    },
    canManage: teamContext.canManage,
    availableRoles: await getAvailableRoles(teamContext.organizationDocumentId),
    members: await getMembers(teamContext.organizationDocumentId, userId),
    invitations: await getInvitations(teamContext.organizationDocumentId),
    invitationEmailHealth: getInvitationEmailHealth(),
  };
}

async function ensureManageAccess(userId: number) {
  const teamContext = await getActiveTeamContext(userId);

  if (!teamContext.canManage) {
    throw createAccessError(ACCESS_ERROR_CODES.ROLE_NOT_ALLOWED, 'Only Owner or QA Lead can manage organization access.');
  }

  return teamContext;
}

async function ensureOwnerAccess(userId: number) {
  const teamContext = await getActiveTeamContext(userId);

  if (!OWNER_ROLES.includes(teamContext.currentRoleCode as any)) {
    throw createAccessError(ACCESS_ERROR_CODES.ROLE_NOT_ALLOWED, 'Only Owner can invite, change roles or deactivate access.');
  }

  return teamContext;
}

async function sendInvitationEmail(input: {
  invitationDocumentId: string;
  invitationToken: string;
  recipientEmail: string;
  organizationName: string;
  roleName: string;
  workspaceName?: string;
  workspaceLogoUrl?: string;
  inviterName?: string;
  inviterEmail?: string;
  invitationStatus: 'new' | 'resent';
}) {
  await sendOrganizationInvitationEmail({
    invitationDocumentId: input.invitationDocumentId,
    invitationToken: input.invitationToken,
    recipientEmail: input.recipientEmail,
    organizationName: input.organizationName,
    roleName: input.roleName,
    workspaceName: input.workspaceName,
    workspaceLogoUrl: input.workspaceLogoUrl,
    inviterName: input.inviterName,
    inviterEmail: input.inviterEmail,
    invitationStatus: input.invitationStatus,
  });
}

function getPublicApiUrl() {
  return String(process.env.PUBLIC_API_URL || '').trim().replace(/\/$/, '');
}

async function resolveWorkspaceBranding(
  organizationDocumentId: string,
  workspaceProjectDocumentIds: string[],
): Promise<WorkspaceBranding> {
  if (workspaceProjectDocumentIds.length === 0) {
    return {
      workspaceProjectDocumentId: undefined,
      workspaceProjectDocumentIds: [],
      workspaceName: undefined,
      workspaceLogoUrl: undefined,
    };
  }

  const workspaceProjects = await strapi.documents('api::project.project').findMany({
    filters: {
      documentId: {
        $in: workspaceProjectDocumentIds,
      },
      organization: {
        documentId: organizationDocumentId,
      },
    },
    fields: ['documentId', 'name', 'logoDataUrl'],
  });

  if (!workspaceProjects.length) {
    return {
      workspaceProjectDocumentId: undefined,
      workspaceProjectDocumentIds: [],
      workspaceName: undefined,
      workspaceLogoUrl: undefined,
    };
  }

  const projectByDocumentId = new Map(
    workspaceProjects.map(project => [project.documentId, project] as const),
  );
  const validProjects = workspaceProjectDocumentIds
    .map(projectDocumentId => projectByDocumentId.get(projectDocumentId))
    .filter(Boolean) as typeof workspaceProjects;

  if (!validProjects.length) {
    return {
      workspaceProjectDocumentId: undefined,
      workspaceProjectDocumentIds: [],
      workspaceName: undefined,
      workspaceLogoUrl: undefined,
    };
  }

  const primaryProject = validProjects[0];
  const publicApiUrl = getPublicApiUrl();

  return {
    workspaceProjectDocumentId: primaryProject.documentId,
    workspaceProjectDocumentIds: validProjects.map(project => project.documentId),
    workspaceName:
      validProjects.length === 1
        ? primaryProject.name || undefined
        : `${validProjects.length} proyectos asignados`,
    workspaceLogoUrl:
      publicApiUrl && primaryProject.logoDataUrl
        ? `${publicApiUrl}/api/projects/${primaryProject.documentId}/logo`
        : undefined,
  };
}

function resolveInviteDependencies(overrides?: Partial<InviteHandlerDependencies>): InviteHandlerDependencies {
  return {
    ensureOwnerAccess,
    getRoleDbRecord,
    assertOrganizationLimitAvailable,
    getOrganizationDbId,
    resolveWorkspaceBranding,
    sendInvitationEmail,
    setUserBlockedState,
    buildTeamPayload,
    getNowIso: () => new Date().toISOString(),
    ...overrides,
  };
}

export function createInviteHandler(input: CreateInviteHandlerInput) {
  const dependencies = resolveInviteDependencies(input.dependencies);

  return async function invite(ctx: any) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await dependencies.ensureOwnerAccess(userId);
    const payload = ctx.request.body?.data || {};
    const email = normalizeEmail(payload.email);
    const roleDocumentId = String(payload.roleDocumentId || '').trim();
    const workspaceProjectDocumentIds = normalizeWorkspaceProjectDocumentIds(
      payload.workspaceProjectDocumentIds,
    );
    const legacyWorkspaceProjectDocumentId = String(payload.workspaceProjectDocumentId || '').trim();
    if (workspaceProjectDocumentIds.length === 0 && legacyWorkspaceProjectDocumentId) {
      workspaceProjectDocumentIds.push(legacyWorkspaceProjectDocumentId);
    }

    if (!email) {
      throw new errors.ValidationError('Email is required.');
    }

    if (!roleDocumentId) {
      throw new errors.ValidationError('Role is required.');
    }

    const roleRecord = await dependencies.getRoleDbRecord(
      roleDocumentId,
      teamContext.organizationDocumentId,
    );

    if (!roleRecord || !TEAM_ROLE_CODES.includes(roleRecord.code as TeamRoleCode)) {
      throw new errors.ValidationError('The selected role is not valid for this organization.');
    }

    if (requiresProjectAssignment(roleRecord.code) && workspaceProjectDocumentIds.length === 0) {
      throw new errors.ValidationError('Manager and Viewer invitations require at least one project assignment.');
    }

    const existingUser = await input.strapi.db.query('plugin::users-permissions.user').findOne({
      where: { email },
    });

    if (existingUser) {
      const existingMembership = await input.strapi
        .documents('api::organization-membership.organization-membership')
        .findFirst({
          filters: {
            organization: { documentId: teamContext.organizationDocumentId },
            user: { id: existingUser.id },
            isActive: true,
          },
        });

      if (existingMembership) {
        throw memberAlreadyActiveError();
      }
    }

    const duplicateInvitation = await input.strapi.documents(
      'api::organization-invitation.organization-invitation' as any,
    ).findFirst({
      filters: {
        organization: { documentId: teamContext.organizationDocumentId },
        email,
        status: 'pending',
      },
    });

    if (duplicateInvitation) {
      throw invitationAlreadyPendingError();
    }

    await dependencies.assertOrganizationLimitAvailable({
      organizationDocumentId: teamContext.organizationDocumentId,
      limitKey: 'users',
      resourceLabel: 'usuarios',
    });

    const organizationId = await dependencies.getOrganizationDbId(teamContext.organizationDocumentId);

    if (!organizationId) {
      throw new errors.NotFoundError('Organization not found.');
    }

    const workspaceBranding = await dependencies.resolveWorkspaceBranding(
      teamContext.organizationDocumentId,
      workspaceProjectDocumentIds,
    );

    const secret = createInvitationSecret(dependencies.getNowIso());
    const created = await input.strapi.db
      .query('api::organization-invitation.organization-invitation' as any)
      .create({
        data: {
          email,
          ...secret.data,
          invitedAt: dependencies.getNowIso(),
          status: 'pending',
          organization: organizationId,
          organizationRole: roleRecord.id,
          invitedBy: userId,
          workspaceProjectDocumentId: workspaceBranding.workspaceProjectDocumentId || null,
          workspaceProjectDocumentIds: workspaceBranding.workspaceProjectDocumentIds || [],
          workspaceName: workspaceBranding.workspaceName || null,
        },
      });

    const invitationDocumentId = created?.documentId;
    if (!invitationDocumentId) {
      throw new errors.ApplicationError('The invitation could not be created.');
    }

    try {
      await dependencies.sendInvitationEmail({
        invitationDocumentId,
        invitationToken: secret.token,
        recipientEmail: email,
        organizationName: teamContext.organizationName,
        roleName: roleRecord.name,
        workspaceName: workspaceBranding.workspaceName,
        workspaceLogoUrl: workspaceBranding.workspaceLogoUrl,
        inviterEmail: ctx.state.user?.email,
        inviterName: ctx.state.user?.username,
        invitationStatus: 'new',
      });
    } catch (mailError) {
      input.strapi.log.error(
        `[organization-team] Failed to send invitation email to ${email}: ${describeMailError(mailError)}`,
      );

      await input.strapi.documents('api::organization-invitation.organization-invitation' as any).delete({
        documentId: invitationDocumentId,
      });

      throw createInvitationEmailError('create');
    }

    // Sending an invitation does not recover a globally blocked account or change
    // memberships. The user still needs an administrator to resolve the block
    // before accepting; a tenant owner cannot clear another tenant's global block.
    ctx.body = await dependencies.buildTeamPayload(userId);
  };
}

function resolveUpdateMemberRoleDependencies(
  overrides?: Partial<UpdateMemberRoleDependencies>,
): UpdateMemberRoleDependencies {
  return {
    ensureOwnerAccess,
    getRoleDbRecord,
    buildTeamPayload,
    ...overrides,
  };
}

export function createUpdateMemberRoleHandler(input: {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<UpdateMemberRoleDependencies>;
}) {
  const dependencies = resolveUpdateMemberRoleDependencies(input.dependencies);

  return async function updateMemberRole(ctx: any) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await dependencies.ensureOwnerAccess(userId);
    const membershipDocumentId = String(ctx.params.documentId || '').trim();
    const roleDocumentId = String(ctx.request.body?.data?.roleDocumentId || '').trim();

    if (!membershipDocumentId || !roleDocumentId) {
      throw new errors.ValidationError('Membership and role are required.');
    }

    const membership = await input.strapi
      .documents('api::organization-membership.organization-membership')
      .findOne({
        documentId: membershipDocumentId,
        populate: {
          organization: true,
          user: true,
        },
      });

    if (!membership || membership.organization?.documentId !== teamContext.organizationDocumentId) {
      throw new errors.NotFoundError('Membership not found.');
    }

    const roleRecord = await dependencies.getRoleDbRecord(
      roleDocumentId,
      teamContext.organizationDocumentId,
    );

    if (!roleRecord || !TEAM_ROLE_CODES.includes(roleRecord.code as TeamRoleCode)) {
      throw new errors.ValidationError('The selected role is not valid for this organization.');
    }

    if (requiresProjectAssignment(roleRecord.code)) {
      throw new errors.ValidationError(
        'Manager and Viewer role changes require project assignment support. Re-invite the user with the desired project access.',
      );
    }

    await input.strapi.documents('api::organization-membership.organization-membership').update({
      documentId: membershipDocumentId,
      data: {
        organizationRole: roleDocumentId,
      },
    });

    ctx.body = await dependencies.buildTeamPayload(userId);
  };
}

function resolveUpdateMemberProjectsDependencies(
  overrides?: Partial<UpdateMemberProjectsDependencies>,
): UpdateMemberProjectsDependencies {
  return {
    ensureOwnerAccess,
    resolveWorkspaceBranding,
    buildTeamPayload,
    ...overrides,
  };
}

export function createUpdateMemberProjectsHandler(input: {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<UpdateMemberProjectsDependencies>;
}) {
  const dependencies = resolveUpdateMemberProjectsDependencies(input.dependencies);

  return async function updateMemberProjects(ctx: any) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await dependencies.ensureOwnerAccess(userId);
    const membershipDocumentId = String(ctx.params.documentId || '').trim();
    const workspaceProjectDocumentIds = normalizeWorkspaceProjectDocumentIds(
      ctx.request.body?.data?.workspaceProjectDocumentIds,
    );

    if (!membershipDocumentId) {
      throw new errors.ValidationError('Membership is required.');
    }

    const membership = await input.strapi
      .documents('api::organization-membership.organization-membership')
      .findOne({
        documentId: membershipDocumentId,
        populate: {
          organization: true,
          user: true,
          organizationRole: true,
        },
      });

    if (!membership || membership.organization?.documentId !== teamContext.organizationDocumentId) {
      throw new errors.NotFoundError('Membership not found.');
    }

    if (!requiresProjectAssignment(membership.organizationRole?.code)) {
      throw new errors.ValidationError(
        'Only Manager and Viewer members support project-scoped access assignments.',
      );
    }

    if (workspaceProjectDocumentIds.length === 0) {
      throw new errors.ValidationError(
        'Manager and Viewer members require at least one assigned project.',
      );
    }

    const normalizedEmail = normalizeEmail(membership.user?.email);
    if (!normalizedEmail) {
      throw new errors.ValidationError('The selected member does not have a valid email.');
    }

    const acceptedInvitations = await input.strapi.documents(
      'api::organization-invitation.organization-invitation' as any,
    ).findMany({
      filters: {
        organization: {
          documentId: teamContext.organizationDocumentId,
        },
        email: normalizedEmail,
        status: 'accepted',
      },
      fields: ['documentId'],
      sort: ['invitedAt:desc'],
    });

    if (!acceptedInvitations.length) {
      throw new errors.ValidationError(
        'No accepted invitation was found to update this member project access.',
      );
    }

    const workspaceBranding = await dependencies.resolveWorkspaceBranding(
      teamContext.organizationDocumentId,
      workspaceProjectDocumentIds,
    );

    if (!workspaceBranding.workspaceProjectDocumentIds?.length) {
      throw new errors.ValidationError(
        'At least one valid project from this organization must be assigned.',
      );
    }

    await Promise.all(
      acceptedInvitations.map(invitation =>
        input.strapi.documents('api::organization-invitation.organization-invitation' as any).update({
          documentId: invitation.documentId,
          data: {
            workspaceProjectDocumentId: workspaceBranding.workspaceProjectDocumentId || null,
            workspaceProjectDocumentIds: workspaceBranding.workspaceProjectDocumentIds || [],
            workspaceName: workspaceBranding.workspaceName || null,
          },
        }),
      ),
    );

    ctx.body = await dependencies.buildTeamPayload(userId);
  };
}

function resolveDeactivateMemberDependencies(
  overrides?: Partial<DeactivateMemberDependencies>,
): DeactivateMemberDependencies {
  return {
    ensureOwnerAccess,
    syncUserAccessState,
    buildTeamPayload,
    toNumericUserId,
    ...overrides,
  };
}

export function createDeactivateMemberHandler(input: {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<DeactivateMemberDependencies>;
}) {
  const dependencies = resolveDeactivateMemberDependencies(input.dependencies);

  return async function deactivateMember(ctx: any) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await dependencies.ensureOwnerAccess(userId);
    const membershipDocumentId = String(ctx.params.documentId || '').trim();

    if (!membershipDocumentId) {
      throw new errors.ValidationError('Membership is required.');
    }

    const membership = await input.strapi
      .documents('api::organization-membership.organization-membership')
      .findOne({
        documentId: membershipDocumentId,
        populate: {
          organization: true,
          user: true,
        },
      });

    if (!membership || membership.organization?.documentId !== teamContext.organizationDocumentId) {
      throw new errors.NotFoundError('Membership not found.');
    }

    if (membership.user?.id === userId) {
      throw new errors.ValidationError('You cannot deactivate your own access.');
    }

    await input.strapi.documents('api::organization-membership.organization-membership').update({
      documentId: membershipDocumentId,
      data: {
        isActive: false,
      },
    });

    const targetUserId = dependencies.toNumericUserId(membership.user?.id);
    if (targetUserId) {
      await dependencies.syncUserAccessState(targetUserId);
    }

    ctx.body = await dependencies.buildTeamPayload(userId);
  };
}

function resolveReactivateMemberDependencies(
  overrides?: Partial<ReactivateMemberDependencies>,
): ReactivateMemberDependencies {
  return {
    ensureManageAccess,
    setUserBlockedState,
    buildTeamPayload,
    toNumericUserId,
    ...overrides,
  };
}

export function createReactivateMemberHandler(input: {
  strapi: typeof globalThis.strapi;
  dependencies?: Partial<ReactivateMemberDependencies>;
}) {
  const dependencies = resolveReactivateMemberDependencies(input.dependencies);

  return async function reactivateMember(ctx: any) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await dependencies.ensureManageAccess(userId);
    const membershipDocumentId = String(ctx.params.documentId || '').trim();

    if (!membershipDocumentId) {
      throw new errors.ValidationError('Membership is required.');
    }

    const membership = await input.strapi
      .documents('api::organization-membership.organization-membership')
      .findOne({
        documentId: membershipDocumentId,
        populate: {
          organization: true,
          user: true,
        },
      });

    if (!membership || membership.organization?.documentId !== teamContext.organizationDocumentId) {
      throw new errors.NotFoundError('Membership not found.');
    }

    await input.strapi.documents('api::organization-membership.organization-membership').update({
      documentId: membershipDocumentId,
      data: {
        isActive: true,
      },
    });

    const targetUserId = dependencies.toNumericUserId(membership.user?.id);
    if (targetUserId) {
      await dependencies.setUserBlockedState(targetUserId, false);
    }

    ctx.body = await dependencies.buildTeamPayload(userId);
  };
}

export default {
  async publicInvitation(ctx) {
    const invitationDocumentId = String(ctx.params.documentId || '').trim();

    if (!invitationDocumentId) {
      throw new errors.ValidationError('Invitation is required.');
    }

    const invitation = await verifyInvitationProof(strapi, {
      documentId: invitationDocumentId, token: ctx.get('X-Invitation-Token'),
    });
    ctx.set('Cache-Control', 'no-store');
    ctx.set('Referrer-Policy', 'no-referrer');

    // Only queried once the proof is valid; lets the client offer sign-in instead of signup.
    const user = await strapi.db
      .query('plugin::users-permissions.user')
      .findOne({ where: { email: invitation.email } });

    ctx.body = {
      data: {
        documentId: invitation.documentId,
        email: invitation.email,
        organization: {
          documentId: invitation.organization.documentId,
          name: invitation.organization.name,
        },
        role: invitation.organizationRole
          ? {
              documentId: invitation.organizationRole.documentId,
              code: invitation.organizationRole.code,
              name: invitation.organizationRole.name,
            }
          : null,
        status: invitation.status,
        invitedAt: invitation.invitedAt,
        hasAccount: user?.email === invitation.email,
      },
    };
  },

  async current(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    // El equipo expone correos e invitaciones: no es para los roles colaboradores.
    const { currentRoleCode } = await getActiveTeamContext(userId);
    if (COLLABORATOR_ROLES.includes(currentRoleCode as any)) {
      throw createAccessError(ACCESS_ERROR_CODES.ROLE_NOT_ALLOWED, 'Your organization role cannot perform this action.');
    }

    ctx.body = await buildTeamPayload(userId);
  },

  async invite(ctx) {
    return createInviteHandler({ strapi })(ctx);
  },

  async updateMemberRole(ctx) {
    return createUpdateMemberRoleHandler({ strapi })(ctx);
  },

  async updateMemberProjects(ctx) {
    return createUpdateMemberProjectsHandler({ strapi })(ctx);
  },

  async deactivateMember(ctx) {
    return createDeactivateMemberHandler({ strapi })(ctx);
  },

  async reactivateMember(ctx) {
    return createReactivateMemberHandler({ strapi })(ctx);
  },

  async resendInvitation(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await ensureManageAccess(userId);
    const invitationDocumentId = String(ctx.params.documentId || '').trim();

    if (!invitationDocumentId) {
      throw new errors.ValidationError('Invitation is required.');
    }

    const invitation = await strapi.documents(
      'api::organization-invitation.organization-invitation' as any,
    ).findOne({
      documentId: invitationDocumentId,
      populate: {
        organization: true,
        organizationRole: true,
      },
    });

    if (!invitation || invitation.organization?.documentId !== teamContext.organizationDocumentId) {
      throw new errors.NotFoundError('Invitation not found.');
    }

    const workspaceBranding = await resolveWorkspaceBranding(
      teamContext.organizationDocumentId,
      getInvitationProjectDocumentIds(invitation),
    );

    const tracked = trackInvitationSend((invitationToken: string) => sendInvitationEmail({
        invitationDocumentId,
        invitationToken,
        recipientEmail: invitation.email,
        organizationName: invitation.organization?.name || teamContext.organizationName,
        roleName: invitation.organizationRole?.name || 'Viewer',
        workspaceName: invitation.workspaceName || workspaceBranding.workspaceName,
        workspaceLogoUrl: workspaceBranding.workspaceLogoUrl,
        inviterEmail: ctx.state.user?.email,
        inviterName: ctx.state.user?.username,
        invitationStatus: 'resent',
      }));

    try {
      await rotateInvitationSecretAndSend(strapi, invitationDocumentId, tracked.send);
    } catch (error) {
      // Only a mail failure is disguised; any other error (already accepted, invalid proof)
      // keeps its own message.
      if (!tracked.isSendFailure(error)) throw error;

      strapi.log.error(
        `[organization-team] Failed to resend invitation email to ${invitation.email}: ${describeMailError(error)}`,
      );

      throw createInvitationEmailError('resend');
    }

    ctx.body = await buildTeamPayload(userId);
  },

  async cancelInvitation(ctx) {
    const userId = ctx.state.user?.id;

    if (!userId) {
      throw new errors.UnauthorizedError('Authentication is required.');
    }

    const teamContext = await ensureManageAccess(userId);
    const invitationDocumentId = String(ctx.params.documentId || '').trim();

    if (!invitationDocumentId) {
      throw new errors.ValidationError('Invitation is required.');
    }

    const invitation = await strapi.documents(
      'api::organization-invitation.organization-invitation' as any,
    ).findOne({
      documentId: invitationDocumentId,
      populate: {
        organization: true,
      },
    });

    if (!invitation || invitation.organization?.documentId !== teamContext.organizationDocumentId) {
      throw new errors.NotFoundError('Invitation not found.');
    }

    await strapi.documents('api::organization-invitation.organization-invitation' as any).update({
      documentId: invitationDocumentId,
      data: {
        status: 'cancelled',
      },
    });

    ctx.body = await buildTeamPayload(userId);
  },
};
