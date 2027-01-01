// Reading the hardware-key claims of a session token: pending token, proven token, covered roles and expiry.

import { FeatureFlags } from 'src/config/feature-flags';
import {
  ADMIN_HARDWARE_KEY_PROOF_ROLES,
  HARDWARE_KEY_APPROVE_ROUTE,
  HARDWARE_KEY_ROLES,
  HARDWARE_KEY_ROUTE,
  hardwareKeyTarget,
  isHardwareKeyPath,
  readHardwareKeySession,
} from 'src/util/hardware-key-session';

describe('hardwareKeyTarget', () => {
  it('reads the page the pending session wanted to open, with its query', () => {
    expect(hardwareKeyTarget({ hardwareKeyTarget: '/buy?asset-out=BTC' })).toBe('/buy?asset-out=BTC');
  });

  it.each([
    ['no state', undefined],
    ['a null state', null],
    ['a state of another screen', { other: '/buy' }],
    ['a target that is no text', { hardwareKeyTarget: 42 }],
    ['an address of another site', { hardwareKeyTarget: 'https://example.com/' }],
    ['a relative path', { hardwareKeyTarget: 'buy' }],
    ['the staff sign-in itself', { hardwareKeyTarget: HARDWARE_KEY_ROUTE }],
    ['the staff sign-in in another case, with a slash and a query', { hardwareKeyTarget: '/Hardware-Key/?lang=en' }],
    ['a page below the staff sign-in', { hardwareKeyTarget: '/hardware-key/add?lang=en' }],
    // protocol-relative: an address on another host, which relativeUrl cannot build (TypeError: Invalid base URL)
    ['a protocol-relative address', { hardwareKeyTarget: '//example.com/' }],
    ['a protocol-relative look-alike of a page', { hardwareKeyTarget: '//buy' }],
    ['a protocol-relative address with a query', { hardwareKeyTarget: '//evil.example/login?x=1' }],
    ['a backslash after the slash', { hardwareKeyTarget: '/\\evil.example/login' }],
  ])('has no target for %s', (_name, state) => {
    expect(hardwareKeyTarget(state)).toBeUndefined();
  });

  // the approval of a YubiKey registered on the dashboard needs a proven session: the one page under the staff sign-in
  // that it returns to
  it.each([HARDWARE_KEY_APPROVE_ROUTE, '/Hardware-Key/Approve/', '/hardware-key/approve?lang=en'])(
    'returns to the approval page (%s)',
    (target) => {
      expect(hardwareKeyTarget({ hardwareKeyTarget: target })).toBe(target);
      expect(isHardwareKeyPath(target)).toBe(true);
    },
  );

  it.each(['//hardware-key/approve', '/hardware-key/approve/step', '/hardware-key/approved'])(
    'does not return to a look-alike of the approval page (%s)',
    (target) => {
      expect(hardwareKeyTarget({ hardwareKeyTarget: target })).toBeUndefined();
    },
  );

  describe('switch internalPages', () => {
    const shipped = FeatureFlags.internalPages;

    afterEach(() => {
      FeatureFlags.internalPages = shipped;
    });

    it('keeps a look-alike that is no page of the staff sign-in', () => {
      FeatureFlags.internalPages = true;
      expect(hardwareKeyTarget({ hardwareKeyTarget: '/admin/hardware-keys' })).toBe('/admin/hardware-keys');
    });

    it('has no staff page as target while they are off, and keeps a customer page', () => {
      FeatureFlags.internalPages = false;
      expect(hardwareKeyTarget({ hardwareKeyTarget: '/admin/hardware-keys' })).toBeUndefined();
      expect(hardwareKeyTarget({ hardwareKeyTarget: '/compliance/user/7?tab=kyc' })).toBeUndefined();
      expect(hardwareKeyTarget({ hardwareKeyTarget: '/buy?asset-out=BTC' })).toBe('/buy?asset-out=BTC');
    });

    // the one exception of the switch: staff need the page to move to the dashboard
    it('returns to the approval page while the staff pages are off', () => {
      FeatureFlags.internalPages = false;
      expect(hardwareKeyTarget({ hardwareKeyTarget: HARDWARE_KEY_APPROVE_ROUTE })).toBe(HARDWARE_KEY_APPROVE_ROUTE);
    });

    it.each([
      '/%63ompliance',
      '/%43ompliance/?tab=kyc#files',
      '/support//%64ashboard',
      '/buy/../compliance',
      '/compliance/%2e/..',
      '/compliance/%2E%2e/..?tab=kyc',
      '/buy/.%2e/compliance',
      '/compliance/%2e.',
    ])('has the staff page %s, which a router opens, as target only while the switch is on', (target) => {
      FeatureFlags.internalPages = true;
      expect(hardwareKeyTarget({ hardwareKeyTarget: target })).toBe(target);
      FeatureFlags.internalPages = false;
      expect(hardwareKeyTarget({ hardwareKeyTarget: target })).toBeUndefined();
    });

    it.each([
      '/compliance%2Fuser',
      '/%2563ompliance',
      '/%zz',
      '/buy?next=/%63ompliance',
      '/sell/%2e/..',
      '/buy/%2e%2e/../compliance',
    ])('keeps %s, which is no staff page to the router, in both positions', (target) => {
      for (const on of [true, false]) {
        FeatureFlags.internalPages = on;
        expect(hardwareKeyTarget({ hardwareKeyTarget: target })).toBe(target);
      }
    });
  });
});

describe('isHardwareKeyPath', () => {
  it.each([
    '/hardware-key',
    '/hardware-key/',
    '/Hardware-Key',
    '/hardware-key?lang=en',
    '/hardware-key/add',
    '/HARDWARE-KEY/add/',
    '/hardware-key/add/step?x=1',
  ])('counts %s as a page of the staff sign-in', (path) => {
    expect(isHardwareKeyPath(path)).toBe(true);
  });

  it.each([
    '/',
    '/buy',
    '/hardware-keys',
    '/hardware-keyring',
    '/hardware-key-add',
    '/admin/hardware-keys',
    '/x/hardware-key',
  ])('does not count %s', (path) => {
    expect(isHardwareKeyPath(path)).toBe(false);
  });
});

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
    expect(readHardwareKeySession(jwt({ role: 'Account', hardwareKeyUser: 12, exp: 1000 }))).toEqual({
      role: 'Account',
      pending: true,
      proven: false,
      coveredRole: false,
      expiresAt: 1_000_000,
    });
  });

  it('recognises a proven staff token', () => {
    expect(readHardwareKeySession(jwt({ role: 'Compliance', hardwareKey: 3, exp: 2000 }))).toEqual({
      role: 'Compliance',
      pending: false,
      proven: true,
      provenKeyId: 3,
      coveredRole: true,
      expiresAt: 2_000_000,
    });
  });

  it('lists the tier 1 staff roles and not Debug', () => {
    expect(HARDWARE_KEY_ROLES).toEqual(['Admin', 'SuperAdmin', 'Compliance', 'Support', 'RealUnit', 'Marketing']);
  });

  it('asks the admin roles for the proof on the hardware-key administration, all of them tier 1', () => {
    expect(ADMIN_HARDWARE_KEY_PROOF_ROLES).toEqual(['Admin', 'SuperAdmin']);
    expect(ADMIN_HARDWARE_KEY_PROOF_ROLES.every((role) => HARDWARE_KEY_ROLES.includes(role))).toBe(true);
  });

  it.each(HARDWARE_KEY_ROLES)('counts %s as a role that needs the proof', (role) => {
    expect(readHardwareKeySession(jwt({ role }))?.coveredRole).toBe(true);
  });

  it.each(['User', 'Account', 'Partner', 'KycClientCompany', 'Debug'])('does not count %s', (role) => {
    expect(readHardwareKeySession(jwt({ role }))?.coveredRole).toBe(false);
  });

  it('handles a token without role and without expiry', () => {
    expect(readHardwareKeySession(jwt({}))).toEqual({
      role: undefined,
      pending: false,
      proven: false,
      coveredRole: false,
      expiresAt: undefined,
    });
  });
});
