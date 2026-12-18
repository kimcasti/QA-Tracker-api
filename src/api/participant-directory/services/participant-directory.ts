import { errors } from '@strapi/utils';
import { COLLABORATOR_ROLES } from '../../../utils/access';
import { getUserProjectAccessScope } from '../../../utils/tenant';
import { filterVisibleProjects } from '../../me/services/me';
import { ensureProjectAccess } from '../../project/controllers/project';
import { mergeDirectoryMembers, type DirectoryMember } from '../../../utils/participant-directory';

// Un nombre de un colaborador nunca lleva el correo de un miembro: se queda con lo anterior a la `@`.
const withoutEmail = (value: string) => (value.includes('@') ? value.split('@')[0].trim() || 'Usuario' : value);

export default () => ({
  // `requestedOrganization` (opcional): limita el directorio a esa organización.
  // `projectId` (documentId, opcional): solo los miembros con cuenta que tienen acceso a ese proyecto.
  async members(userId: number, requestedOrganization?: string, projectId?: string): Promise<DirectoryMember[]> {
    if (!userId) {
      throw new errors.ForbiddenError('User session is required.');
    }

    // Mismo patrón que el resto de rutas de proyecto: 404 si no existe, 403 si es de otra organización.
    const project = projectId ? await ensureProjectAccess({ strapi: strapi as any }, userId, projectId) : null;

    const activeMemberships = await strapi
      .documents('api::organization-membership.organization-membership')
      .findMany({
        filters: {
          user: { id: userId },
          isActive: true,
          organization: {
            status: 'active',
          },
        },
        populate: {
          organization: {
            fields: ['documentId'],
          },
          organizationRole: {
            fields: ['code'],
          },
        },
      });

    let organizationDocumentIds = activeMemberships
      .map(membership => membership.organization?.documentId)
      .filter(Boolean);

    if (requestedOrganization !== undefined) {
      if (!organizationDocumentIds.includes(requestedOrganization)) {
        throw new errors.ForbiddenError('Organization access denied.');
      }
      organizationDocumentIds = [requestedOrganization];
    }

    if (!organizationDocumentIds.length) {
      return [];
    }

    // Con proyecto y organización a la vez, el proyecto debe ser de esa organización.
    if (project && !organizationDocumentIds.includes(project.organization?.documentId)) {
      throw new errors.ForbiddenError('Organization access denied.');
    }

    const memberships = await strapi
      .documents('api::organization-membership.organization-membership')
      .findMany({
        filters: {
          organization: {
            documentId: {
              $in: project ? [project.organization?.documentId] : organizationDocumentIds,
            },
            status: 'active',
          },
          isActive: true,
        },
        populate: {
          user: true,
          organization: {
            fields: ['documentId'],
          },
          organizationRole: {
            fields: ['name', 'code'],
          },
        },
      });

    const externalParticipants = await strapi
      .documents('api::external-participant.external-participant')
      .findMany({
        filters: {
          organization: {
            documentId: {
              $in: organizationDocumentIds,
            },
          },
        },
        populate: {
          organization: {
            fields: ['documentId'],
          },
          sourceProject: {
            fields: ['documentId'],
          },
        },
        sort: ['name:asc'],
      });

    let accessible = memberships;
    if (project) {
      // La misma regla que usa la API: roles de acceso automático, o una asignación al proyecto.
      accessible = [];
      for (const membership of memberships) {
        const scope = await getUserProjectAccessScope(strapi as any, Number(membership.user?.id), [membership] as any);
        if (filterVisibleProjects([project], scope).length > 0) accessible.push(membership);
      }
    }

    // Con proyecto solo salen los miembros con cuenta: los contactos externos tienen su propia sección.
    const directory = mergeDirectoryMembers(accessible, project ? [] : externalParticipants);
    const isCollaborator = activeMemberships.some(membership =>
      COLLABORATOR_ROLES.includes((membership.organizationRole?.code ?? '') as any));

    // Developer y Designer ven los nombres, nunca los correos de los miembros con cuenta.
    return isCollaborator
      ? directory.map(member => (member.isExternal ? member : {
          ...member,
          email: undefined,
          username: withoutEmail(member.username),
          realName: withoutEmail(member.realName),
          displayName: withoutEmail(member.displayName),
          fullName: withoutEmail(member.fullName),
        }))
      : directory;
  },
});
