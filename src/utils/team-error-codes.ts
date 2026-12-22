import { errors } from '@strapi/utils';

// The client translates these by `error.details.code`; the message is the Spanish fallback.
export const MEMBER_ALREADY_ACTIVE = 'MEMBER_ALREADY_ACTIVE';
export const INVITATION_ALREADY_PENDING = 'INVITATION_ALREADY_PENDING';
export const LAST_ACTIVE_OWNER = 'LAST_ACTIVE_OWNER';

export function memberAlreadyActiveError() {
  return new errors.ValidationError('Este correo ya tiene acceso activo en la organización.', {
    code: MEMBER_ALREADY_ACTIVE,
  });
}

export function invitationAlreadyPendingError() {
  return new errors.ValidationError('Ya hay una invitación pendiente para este correo.', {
    code: INVITATION_ALREADY_PENDING,
  });
}

export function lastActiveOwnerError() {
  return new errors.ValidationError('La organización debe conservar al menos un Owner activo.', {
    code: LAST_ACTIVE_OWNER,
  });
}
