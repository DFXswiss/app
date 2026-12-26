// The reader of the DFX API's capability canManageHistoryApiKeys (its switch historyApiKeyList): it passes the API's
// boolean on and treats a missing user (the answer is pending or failed), a missing capabilities object (an older
// API), a missing flag or a non-boolean value as false.

import { historyApiKeyListCapability } from 'src/util/cointracking-key-list-capability.util';

describe('historyApiKeyListCapability', () => {
  it('passes on the switch the API reports on', () => {
    expect(historyApiKeyListCapability({ capabilities: { canManageHistoryApiKeys: true } })).toBe(true);
  });

  it('passes on the switch the API reports off', () => {
    expect(historyApiKeyListCapability({ capabilities: { canManageHistoryApiKeys: false } })).toBe(false);
  });

  it('does not derive it from another capability', () => {
    expect(historyApiKeyListCapability({ capabilities: { canViewPartnerCustomerOverview: true } })).toBe(false);
  });

  it.each([
    ['no user (the answer is pending or failed)', undefined],
    ['a user without capabilities (older API)', { accountId: 1 }],
    ['capabilities without the flag (older API)', { capabilities: {} }],
    ['a flag that is not a boolean', { capabilities: { canManageHistoryApiKeys: 'true' } }],
    ['a flag that is a number', { capabilities: { canManageHistoryApiKeys: 1 } }],
    ['capabilities that are null', { capabilities: null }],
  ])('treats %s as off', (_label, user) => {
    expect(historyApiKeyListCapability(user as object | undefined)).toBe(false);
  });
});
