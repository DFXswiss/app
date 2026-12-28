jest.mock('@dfx.swiss/react', () => ({
  UserRole: { VIP: 'VIP' },
}));

import { VIP_ROLE } from 'src/util/account-access.util';

describe('account access', () => {
  it('names the role a VIP wallet carries', () => {
    expect(VIP_ROLE).toBe('VIP');
  });
});
