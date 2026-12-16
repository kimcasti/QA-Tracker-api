import { errors } from '@strapi/utils';

const SESSION_UID = 'api::public-uat-session.public-uat-session';

// Fields of the session that may leave in HTTP responses populated from a test run.
// Never add `tokenHash` here.
export const PUBLIC_UAT_SESSION_RESPONSE_FIELDS = [
  'status',
  'expiresAt',
  'activatedAt',
  'completedAt',
  'revokedAt',
  'lastAccessedAt',
  'allowResultEditing',
  'allowEvidenceUpload',
  'allowCommentEditing',
  'completionLocked',
  'participantNameSnapshot',
  'participantEmailSnapshot',
];

type PublicUatSessionLike = {
  status?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
} | null | undefined;

// Same criterion as mapSessionStatusResponse: an `active` session past its expiry is `expired`.
export function isPublicUatSessionActive(session: PublicUatSessionLike, now: number = Date.now()) {
  if (!session || session.status !== 'active' || session.revokedAt) return false;
  return !session.expiresAt || Date.parse(session.expiresAt) > now;
}

// Internal writers (test-run and test-run-result controllers) call this after their own
// authentication/tenant checks. The external participant writes through the public
// session endpoints, which do not use this guard.
// When `organizationDocumentId` is given the lookup is scoped to it, so a run id from another
// organization never reveals (through this error) that it has an active session.
export async function assertTestRunNotLockedByPublicUat(
  strapi: any,
  testRunDocumentId?: string | null,
  organizationDocumentId?: string | null,
) {
  if (!testRunDocumentId) return;

  const sessions = await strapi.documents(SESSION_UID).findMany({
    filters: {
      testRun: { documentId: testRunDocumentId },
      ...(organizationDocumentId ? { organization: { documentId: organizationDocumentId } } : {}),
    },
    fields: ['status', 'expiresAt', 'revokedAt'],
  });

  if ((Array.isArray(sessions) ? sessions : []).some((session: any) => isPublicUatSessionActive(session))) {
    // PolicyError (a ForbiddenError subclass, still 403): Strapi replaces the message and details
    // of any ForbiddenError thrown from a controller with a bare `Forbidden`, but keeps these.
    throw new errors.PolicyError(
      'This test run has an active public UAT session. Internal editing is locked until the session ends.',
      { code: 'PUBLIC_UAT_SESSION_ACTIVE' },
    );
  }
}
