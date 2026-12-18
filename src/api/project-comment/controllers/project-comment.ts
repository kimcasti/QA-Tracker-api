import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { ACCESS_ERROR_CODES, createAccessError } from '../../../utils/access-errors';
import { getUserMemberships, getUserProjectAccessScope } from '../../../utils/tenant';

type ProjectCommentPayload = {
  content?: string;
  isPinned?: boolean;
  project?: unknown;
};

function extractRelationDocumentId(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value !== 'object') return null;

  const relation = value as { documentId?: string; connect?: Array<{ documentId?: string }> };
  return relation.documentId || relation.connect?.[0]?.documentId || null;
}

function hasMeaningfulContent(value?: string) {
  return String(value || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .trim().length > 0;
}

async function getProjectAccessOrThrow(userId: number, projectDocumentId: string) {
  const project = await strapi.documents('api::project.project').findOne({
    documentId: projectDocumentId,
    populate: { organization: true },
  });

  if (!project?.organization?.documentId) {
    throw new errors.NotFoundError('Project not found.');
  }

  const memberships = await getUserMemberships(strapi, userId);
  const membership = memberships.find(
    item => item.organization?.documentId === project.organization?.documentId,
  );
  if (!membership) {
    throw new errors.ForbiddenError('You do not have access to this project.');
  }

  const scope = await getUserProjectAccessScope(strapi, userId, memberships);
  if (scope.restrictedOrganizationDocumentIds.includes(project.organization.documentId) &&
      !scope.unrestrictedOrganizationDocumentIds.includes(project.organization.documentId) &&
      !scope.allowedProjectDocumentIds.includes(projectDocumentId)) {
    throw createAccessError(ACCESS_ERROR_CODES.PROJECT_NOT_ASSIGNED, 'Your role is not assigned to this project.');
  }

  return {
    project,
    isModerator: ['owner', 'qa-lead'].includes(membership.organizationRole?.code || ''),
  };
}

async function getCommentOrThrow(documentId: string) {
  const comment = await strapi.documents('api::project-comment.project-comment' as any).findOne({
    documentId,
    populate: { project: { populate: { organization: true } }, author: true },
  });
  if (!comment) throw new errors.NotFoundError('Project comment not found.');
  return comment;
}

export default factories.createCoreController('api::project-comment.project-comment' as any, () => ({
  async find(ctx) {
    const userId = ctx.state.user?.id;
    const projectDocumentId = String(ctx.query?.project || '').trim();
    if (!userId) throw new errors.UnauthorizedError('Authentication is required.');
    if (!projectDocumentId) throw new errors.ValidationError('Project is required.');

    await getProjectAccessOrThrow(userId, projectDocumentId);
    const comments = await strapi.documents('api::project-comment.project-comment' as any).findMany({
      filters: { $and: [ctx.query?.filters ?? {}, { project: { documentId: { $eq: projectDocumentId } } }] } as any,
      sort: ['isPinned:desc', 'updatedAt:desc'],
      populate: { author: { fields: ['username', 'email'] }, project: { fields: ['documentId'] } },
    });
    ctx.body = { data: comments };
  },

  async create(ctx) {
    const userId = ctx.state.user?.id;
    if (!userId) throw new errors.UnauthorizedError('Authentication is required.');
    const payload = (ctx.request.body?.data || {}) as ProjectCommentPayload;
    const projectDocumentId = extractRelationDocumentId(payload.project);
    if (!projectDocumentId) throw new errors.ValidationError('Project is required.');
    if (!hasMeaningfulContent(payload.content)) {
      throw new errors.ValidationError('Comment content is required.');
    }

    const { project } = await getProjectAccessOrThrow(userId, projectDocumentId);
    const created = await strapi.documents('api::project-comment.project-comment' as any).create({
      data: {
        content: String(payload.content || '').trim(),
        isPinned: false,
        organization: project.organization.documentId,
        project: projectDocumentId,
        author: userId,
      },
      populate: { author: { fields: ['username', 'email'] }, project: { fields: ['documentId'] } },
    });
    ctx.body = { data: created };
  },

  async update(ctx) {
    const userId = ctx.state.user?.id;
    const documentId = ctx.params.documentId || ctx.params.id;
    if (!userId) throw new errors.UnauthorizedError('Authentication is required.');
    if (!documentId) throw new errors.ValidationError('Project comment documentId is required.');
    const existing = await getCommentOrThrow(documentId);
    const { isModerator } = await getProjectAccessOrThrow(userId, existing.project.documentId);
    const isAuthor = existing.author?.id === userId;
    const payload = (ctx.request.body?.data || {}) as ProjectCommentPayload;

    if ('content' in payload && !isAuthor) {
      throw new errors.ForbiddenError('Only the author can edit this comment.');
    }
    if ('isPinned' in payload && !isModerator) {
      throw new errors.ForbiddenError('Only project moderators can pin comments.');
    }
    if ('content' in payload && !hasMeaningfulContent(payload.content)) {
      throw new errors.ValidationError('Comment content is required.');
    }

    // editedAt is server-owned: it is set only when the normalized content really changes.
    const nextContent = typeof payload.content === 'string' ? payload.content.trim() : null;
    const contentChanged = nextContent !== null && nextContent !== String(existing.content ?? '');
    const updated = await strapi.documents('api::project-comment.project-comment' as any).update({
      documentId,
      data: {
        ...(nextContent !== null ? { content: nextContent } : {}),
        ...(contentChanged ? { editedAt: new Date().toISOString() } : {}),
        ...(typeof payload.isPinned === 'boolean' ? { isPinned: payload.isPinned } : {}),
      },
      populate: { author: { fields: ['username', 'email'] }, project: { fields: ['documentId'] } },
    });
    ctx.body = { data: updated };
  },

  async delete(ctx) {
    const userId = ctx.state.user?.id;
    const documentId = ctx.params.documentId || ctx.params.id;
    if (!userId) throw new errors.UnauthorizedError('Authentication is required.');
    if (!documentId) throw new errors.ValidationError('Project comment documentId is required.');
    const existing = await getCommentOrThrow(documentId);
    const { isModerator } = await getProjectAccessOrThrow(userId, existing.project.documentId);
    if (existing.author?.id !== userId && !isModerator) {
      throw new errors.ForbiddenError('Only the author or a project moderator can delete this comment.');
    }
    const deleted = await strapi.documents('api::project-comment.project-comment' as any).delete({ documentId });
    ctx.body = { data: deleted };
  },
}));
