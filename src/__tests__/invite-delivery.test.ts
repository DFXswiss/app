import { isInviteDelivered, markInviteDelivered } from '../util/invite-delivery';

describe('invite delivery', () => {
  beforeEach(() => localStorage.clear());

  it('reports an invite as delivered once a sign-in carried it', () => {
    expect(isInviteDelivered('Partner')).toBe(false);

    markInviteDelivered('Partner');

    expect(isInviteDelivered('Partner')).toBe(true);
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBe('["Partner"]');
  });

  it('does not count a new invite from a later link as delivered', () => {
    markInviteDelivered('Old');

    expect(isInviteDelivered('New')).toBe(false);
  });

  it('keeps every carried invite, so an earlier one coming back after another is still delivered', () => {
    markInviteDelivered('A');
    markInviteDelivered('B');
    markInviteDelivered('A');

    expect(isInviteDelivered('A')).toBe(true);
    expect(isInviteDelivered('B')).toBe(true);
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBe('["A","B"]');
  });

  it('counts no invite as delivered when the stored value is no list or does not parse', () => {
    localStorage.setItem('dfx.srv.deliveredInvite', '"Partner"');
    expect(isInviteDelivered('Partner')).toBe(false);

    localStorage.setItem('dfx.srv.deliveredInvite', 'Partner');
    expect(isInviteDelivered('Partner')).toBe(false);
  });

  it('ignores entries of a stored list that are no text', () => {
    localStorage.setItem('dfx.srv.deliveredInvite', '["Partner",42,null]');

    expect(isInviteDelivered('Partner')).toBe(true);
    expect(isInviteDelivered('42')).toBe(false);
  });
});
