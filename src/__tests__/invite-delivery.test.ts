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

  it('reads the single plain invite an earlier version stored and keeps it when another is added', () => {
    localStorage.setItem('dfx.srv.deliveredInvite', 'Old');

    expect(isInviteDelivered('Old')).toBe(true);
    markInviteDelivered('New');

    expect(isInviteDelivered('Old')).toBe(true);
    expect(isInviteDelivered('New')).toBe(true);
  });

  it('reads a plain invite that happens to be valid JSON as that invite', () => {
    localStorage.setItem('dfx.srv.deliveredInvite', '42');

    expect(isInviteDelivered('42')).toBe(true);
  });

  it('ignores entries of a stored list that are no text', () => {
    localStorage.setItem('dfx.srv.deliveredInvite', '["Partner",42,null]');

    expect(isInviteDelivered('Partner')).toBe(true);
    expect(isInviteDelivered('42')).toBe(false);
  });
});
