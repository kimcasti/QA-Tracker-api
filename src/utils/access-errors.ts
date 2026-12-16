import { errors } from '@strapi/utils';
import {
  ACTIVE_MEMBERSHIP_REQUIRED_ERROR,
  INACTIVE_MEMBERSHIP_ERROR,
  INACTIVE_ORGANIZATION_ERROR,
} from './tenant';

// Strapi turns any ForbiddenError thrown from a policy or controller into an empty
// "Forbidden" response. PolicyError is a ForbiddenError subclass (still 403) that keeps
// its message and details, so the client can explain the cause. Only the closed set of
// cases below is exposed; cross-organization and reassignment errors stay generic on
// purpose so nothing about other organizations is revealed.
export const ACCESS_ERROR_CODES = {
  ORGANIZATION_INACTIVE: 'ORGANIZATION_INACTIVE',
  MEMBERSHIP_INACTIVE: 'MEMBERSHIP_INACTIVE',
  MEMBERSHIP_REQUIRED: 'MEMBERSHIP_REQUIRED',
  ROLE_NOT_ALLOWED: 'ROLE_NOT_ALLOWED',
  PROJECT_NOT_ASSIGNED: 'PROJECT_NOT_ASSIGNED',
  PLAN_LIMIT_REACHED: 'PLAN_LIMIT_REACHED',
  PLAN_FEATURE_UNAVAILABLE: 'PLAN_FEATURE_UNAVAILABLE',
  AI_LIMIT_REACHED: 'AI_LIMIT_REACHED',
  EXPORT_LIMIT_REACHED: 'EXPORT_LIMIT_REACHED',
} as const;

export type AccessErrorCode = (typeof ACCESS_ERROR_CODES)[keyof typeof ACCESS_ERROR_CODES];

export function createAccessError(
  code: AccessErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
) {
  return new errors.PolicyError(message, { code, ...extra });
}

// Maps the text returned by getUserMembershipAccessError (the texts themselves are
// compared by the client and must not change) to its code.
export function createMembershipAccessError(message: string | null) {
  const text = message || ACTIVE_MEMBERSHIP_REQUIRED_ERROR;
  const code =
    text === INACTIVE_ORGANIZATION_ERROR
      ? ACCESS_ERROR_CODES.ORGANIZATION_INACTIVE
      : text === INACTIVE_MEMBERSHIP_ERROR
        ? ACCESS_ERROR_CODES.MEMBERSHIP_INACTIVE
        : ACCESS_ERROR_CODES.MEMBERSHIP_REQUIRED;
  return createAccessError(code, text);
}
