// Reading the hardware-key claims of a session token: pending token, proven token, covered roles and expiry.

import { HARDWARE_KEY_ROLES, readHardwareKeySession } from 'src/util/hardware-key-session';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

describe('readHardwareKeySession', () => {
  it('returns nothing without a token', () => {
    expect(readHardwareKeySession(undefined)).toBeUndefined();
    expect(readHardwareKeySession('')).toBeUndefined();
  });

  it('returns nothing for a token it cannot decode', () => {
    expect(readHardwareKeySession('not-a-token')).toBeUndefined();
  });

  it('recognises the pending account token of a staff account', () => {
    expect(readHardwareKeySession(jwt({ role: 'Account', account: 70, hardwareKeyUser: 12, exp: 1000 }))).toEqual({
      role: 'Account',
      account: 70,
      pending: true,
      proven: false,
      coveredRole: false,
      expiresAt: 1_000_000,
    });
  });

  it('recognises a proven staff token', () => {
    expect(readHardwareKeySession(jwt({ role: 'Compliance', account: 71, hardwareKey: 3, exp: 2000 }))).toEqual({
      role: 'Compliance',
      account: 71,
      pending: false,
      proven: true,
      coveredRole: true,
      expiresAt: 2_000_000,
    });
  });

  it('covers exactly the tier 1 roles', () => {
    expect([...HARDWARE_KEY_ROLES].sort()).toEqual(
      ['Admin', 'Compliance', 'Marketing', 'RealUnit', 'Support', 'SuperAdmin'].sort(),
    );
  });

  it.each(HARDWARE_KEY_ROLES)('counts %s as a role that needs the proof', (role) => {
    expect(readHardwareKeySession(jwt({ role }))?.coveredRole).toBe(true);
  });

  // Debug is tier 2: its token comes from the wallet signature and needs no hardware key
  it.each(['User', 'Account', 'Partner', 'KycClientCompany', 'Debug'])('does not count %s', (role) => {
    expect(readHardwareKeySession(jwt({ role }))?.coveredRole).toBe(false);
  });

  it('handles a token without role and without expiry', () => {
    expect(readHardwareKeySession(jwt({}))).toEqual({
      role: undefined,
      account: undefined,
      pending: false,
      proven: false,
      coveredRole: false,
      expiresAt: undefined,
    });
  });
});
