import { errors } from '@strapi/utils';

export type DirectoryMember = {
  id: string;
  username: string;
  realName: string;
  displayName: string;
  fullName: string;
  email?: string;
  title?: string;
  avatarUrl?: string;
  isExternal?: boolean;
};

const ORGANIZATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Reads the optional `organization` query parameter. Returns undefined when it is absent
 * and throws when it is repeated, an object, empty or malformed.
 */
export function parseDirectoryOrganization(query: unknown): string | undefined {
  const source = query && typeof query === 'object' ? (query as Record<string, unknown>) : {};
  if (!Object.prototype.hasOwnProperty.call(source, 'organization')) return undefined;
  const value = source.organization;
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !ORGANIZATION_ID_PATTERN.test(value)) {
    throw new errors.ValidationError('Invalid organization.');
  }
  return value;
}

function normalizeComparableValue(value?: string | null) {
  return (value || '').trim().toLowerCase();
}

function buildDisplayName(user: { username?: string | null; email?: string | null }) {
  const username = (user.username || '').trim();
  const email = (user.email || '').trim();
  return username || email || 'Usuario';
}

/**
 * Merges account members (deduplicated by user) and external participants into the
 * directory. Account members win over externals with the same visible name, and the
 * first external wins over later externals with the same name, so the result never
 * contains two entries with the same normalized name coming from the external side.
 */
export function mergeDirectoryMembers(
  memberships: any[],
  externalParticipants: any[],
): DirectoryMember[] {
  const members = new Map<string, DirectoryMember>();

  memberships.forEach(membership => {
    const user = membership.user as
      | {
          id?: number;
          username?: string | null;
          email?: string | null;
        }
      | undefined;

    const userKey = user?.id ? `${user.id}` : normalizeComparableValue(user?.email || user?.username);
    if (!userKey) return;

    const displayName = buildDisplayName({
      username: user?.username,
      email: user?.email,
    });

    const existing = members.get(userKey);
    const roleName = membership.organizationRole?.name?.trim() || undefined;

    if (!existing) {
      members.set(userKey, {
        id: userKey,
        username: (user?.username || '').trim(),
        realName: displayName,
        displayName,
        fullName: displayName,
        email: (user?.email || '').trim() || undefined,
        title: roleName,
        avatarUrl: undefined,
      });
      return;
    }

    if (!existing.title && roleName) {
      existing.title = roleName;
    }
  });

  const usedNames = new Set<string>();
  members.forEach(member => usedNames.add(normalizeComparableValue(member.fullName)));

  externalParticipants.forEach(participant => {
    const participantKey = `external:${participant.documentId}`;
    const name = (participant.name || '').trim();
    if (!name || members.has(participantKey)) return;

    const comparableName = normalizeComparableValue(name);
    if (usedNames.has(comparableName)) return;
    usedNames.add(comparableName);

    members.set(participantKey, {
      id: participantKey,
      username: '',
      realName: name,
      displayName: name,
      fullName: name,
      email: (participant.email || '').trim() || undefined,
      title: (participant.role || '').trim() || undefined,
      avatarUrl: undefined,
      isExternal: true,
    });
  });

  return Array.from(members.values()).sort((left, right) =>
    left.fullName.localeCompare(right.fullName),
  );
}
