import { errors } from '@strapi/utils';

export const INVITATION_EMAIL_FAILED = 'INVITATION_EMAIL_FAILED';

const CREATE_MESSAGE =
  'No pudimos enviar el correo de invitación, así que la invitación no se creó. Inténtalo de nuevo en unos minutos.';
const RESEND_MESSAGE =
  'No pudimos reenviar el correo de invitación. La invitación sigue pendiente: vuelve a pulsar Reenviar en unos minutos.';

// The provider's text (SMTP/Mailtrap) is technical and may include addresses or hostnames:
// it goes to the server log only, never to the response.
export function createInvitationEmailError(kind: 'create' | 'resend') {
  return new errors.ApplicationError(kind === 'create' ? CREATE_MESSAGE : RESEND_MESSAGE, {
    code: INVITATION_EMAIL_FAILED,
  });
}

export function describeMailError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// rotateInvitationSecretAndSend can also fail for reasons unrelated to mail (invitation
// already accepted, invalid proof). Wrapping the send callback lets the caller tell them apart.
export function trackInvitationSend<T>(send: (token: string) => Promise<T>) {
  let failure: unknown;
  let failed = false;
  return {
    send: async (token: string) => {
      try {
        return await send(token);
      } catch (error) {
        failed = true;
        failure = error;
        throw error;
      }
    },
    isSendFailure: (error: unknown) => failed && error === failure,
  };
}
