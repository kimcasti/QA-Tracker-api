import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createInvitationEmailError, trackInvitationSend } from './invitation-email-errors';

test('invitation email errors are 400 ApplicationErrors with a code and no provider text', () => {
  const created = createInvitationEmailError('create');
  const resent = createInvitationEmailError('resend');

  assert.ok(created instanceof errors.ApplicationError);
  assert.equal((created as any).details.code, 'INVITATION_EMAIL_FAILED');
  assert.match(created.message, /la invitación no se creó/);
  assert.match(resent.message, /La invitación sigue pendiente/);
});

test('trackInvitationSend recognizes only the error thrown by the send callback', async () => {
  const sendError = new Error('provider down');
  const tracked = trackInvitationSend(async () => { throw sendError; });

  await assert.rejects(() => tracked.send('token'), error => error === sendError);
  assert.equal(tracked.isSendFailure(sendError), true);
  assert.equal(tracked.isSendFailure(new Error('provider down')), false);
});

test('trackInvitationSend reports no failure when nothing was sent', () => {
  const tracked = trackInvitationSend(async () => undefined);

  assert.equal(tracked.isSendFailure(new Error('x')), false);
  assert.equal(tracked.isSendFailure(undefined), false);
});
