import { isInviteDelivered, markInviteDelivered } from '../util/invite-delivery';

describe('invite delivery', () => {
  beforeEach(() => localStorage.clear());

  it('reports an invite as delivered once a sign-in carried it', () => {
    expect(isInviteDelivered('Partner')).toBe(false);

    markInviteDelivered('Partner');

    expect(isInviteDelivered('Partner')).toBe(true);
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBe('Partner');
  });

  it('does not count a new invite from a later link as delivered', () => {
    markInviteDelivered('Old');

    expect(isInviteDelivered('New')).toBe(false);
  });
});
