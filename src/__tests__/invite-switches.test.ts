// The switches of the invitation flow come from the DFX API (GET auth/invite/config); while they are unknown both count
// as off, and the device keeps what it stored of an invitation.

import {
  deviceKeepsInvite,
  inviteSwitchesKnown,
  isInvitationOn,
  isInviteSwitches,
  isPendingInviteOn,
  setInviteSwitches,
} from '../util/invite-switches';

afterEach(() => setInviteSwitches(undefined));

describe('invite switches', () => {
  it('count as off and keep the device invite while unknown', () => {
    setInviteSwitches(undefined);

    expect(inviteSwitchesKnown()).toBe(false);
    expect(isInvitationOn()).toBe(false);
    expect(isPendingInviteOn()).toBe(false);
    expect(deviceKeepsInvite()).toBe(true);
  });

  it.each([
    [true, true, true, false],
    [true, false, false, true],
    [false, true, false, false],
    [false, false, false, false],
  ])(
    'invitation %p and pendingInvite %p: pending invites on is %p, the device keeps the invite is %p',
    (invitation, pendingInvite, pendingOn, deviceKeeps) => {
      setInviteSwitches({ invitation, pendingInvite });

      expect(inviteSwitchesKnown()).toBe(true);
      expect(isInvitationOn()).toBe(invitation);
      expect(isPendingInviteOn()).toBe(pendingOn);
      expect(deviceKeepsInvite()).toBe(deviceKeeps);
    },
  );

  it('keeps a copy of the answer', () => {
    const answer = { invitation: true, pendingInvite: true };
    setInviteSwitches(answer);
    answer.invitation = false;

    expect(isInvitationOn()).toBe(true);
  });

  it.each([
    [{ invitation: true, pendingInvite: false }, true],
    [{ invitation: false, pendingInvite: false, other: 'x' }, true],
    [undefined, false],
    [null, false],
    ['on', false],
    [{ invitation: true }, false],
    [{ invitation: 1, pendingInvite: 0 }, false],
  ])('recognises %p as switches: %p', (value, valid) => {
    expect(isInviteSwitches(value)).toBe(valid);
  });
});
