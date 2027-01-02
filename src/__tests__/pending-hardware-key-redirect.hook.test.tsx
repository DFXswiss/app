// usePendingHardwareKeyRedirect: every page sends a pending staff session to the staff sign-in (/hardware-key), with the
// page it wanted to open, and leaves every other session where it is. DEV 2026-12-12: such a session looped between /buy
// and /connect (POST /v1/user/change) instead.

let mockToken: string | undefined;
let mockIsLoggedIn = true;
let mockIsInitialized = true;
let mockRedirectPath: string | undefined;
let mockLocation = { pathname: '/buy', search: '' };
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ getAuthToken: () => mockToken }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));
jest.mock('react-router-dom', () => ({ useLocation: () => mockLocation }));
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ redirectPath: mockRedirectPath }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { renderHook } from '@testing-library/react';
import { FeatureFlags } from 'src/config/feature-flags';
import { pendingProofTarget, usePendingHardwareKeyRedirect } from 'src/hooks/pending-hardware-key-redirect.hook';
import { forgetLoginReturn, LOGIN_RETURN_TTL_MS, rememberLoginReturn } from 'src/util/login-return';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const PENDING = jwt({ role: 'Account', account: 7, hardwareKeyUser: 12 });

const shippedInternalPages = FeatureFlags.internalPages;
afterAll(() => {
  FeatureFlags.internalPages = shippedInternalPages;
});

beforeEach(() => {
  FeatureFlags.internalPages = true;
  mockToken = PENDING;
  mockIsLoggedIn = true;
  mockIsInitialized = true;
  mockRedirectPath = undefined;
  mockLocation = { pathname: '/buy', search: '' };
  mockNavigate.mockClear();
});

describe('usePendingHardwareKeyRedirect', () => {
  it('sends a pending session from /buy to the staff sign-in and keeps /buy with its query for after the proof', () => {
    mockLocation = { pathname: '/buy', search: '?asset-out=BTC' };

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', {
      replace: true,
      state: { hardwareKeyTarget: '/buy?asset-out=BTC' },
    });
  });

  it('sends it from a staff screen as well, which it opens after the proof', () => {
    mockLocation = { pathname: '/compliance', search: '' };

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', {
      replace: true,
      state: { hardwareKeyTarget: '/compliance' },
    });
  });

  it('right after the sign-in on /login, keeps the page that sent the person to sign in', () => {
    mockLocation = { pathname: '/login', search: '' };
    mockRedirectPath = '/buy';

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', { replace: true, state: { hardwareKeyTarget: '/buy' } });
  });

  // The partner onboarding-fee page is kept only while its target is fresh in this tab (at most 30 minutes).
  it('keeps the partner onboarding-fee page only while its sign-in target is fresh', () => {
    mockLocation = { pathname: '/login', search: '' };
    mockRedirectPath = '/partner/onboarding-fee';
    rememberLoginReturn('/partner/onboarding-fee');

    const fresh = renderHook(() => usePendingHardwareKeyRedirect());
    expect(mockNavigate).toHaveBeenLastCalledWith('/hardware-key', {
      replace: true,
      state: { hardwareKeyTarget: '/partner/onboarding-fee' },
    });
    fresh.unmount();

    rememberLoginReturn('/partner/onboarding-fee', Date.now() - LOGIN_RETURN_TTL_MS - 1);
    renderHook(() => usePendingHardwareKeyRedirect());
    expect(mockNavigate).toHaveBeenLastCalledWith('/hardware-key', { replace: true, state: undefined });
    forgetLoginReturn();
  });

  it.each(['/', '/login', '/login/wallet', '/login/passkey', '/connect'])(
    'on the sign-in page %s without such a page, leaves the choice to the staff sign-in (staff home)',
    (pathname) => {
      mockLocation = { pathname, search: '' };

      renderHook(() => usePendingHardwareKeyRedirect());

      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', { replace: true, state: undefined });
    },
  );

  it.each(['/hardware-key', '/Hardware-Key/'])('stays on the staff sign-in itself (%s)', (pathname) => {
    mockLocation = { pathname, search: '' };

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  // a page below the staff sign-in works with the first factor alone, for example adding a key after a lost one
  it.each(['/hardware-key/add', '/hardware-key/add/', '/HARDWARE-KEY/Add', '/hardware-key/add/step'])(
    'stays on a page below the staff sign-in (%s)',
    (pathname) => {
      mockLocation = { pathname, search: '?lang=en' };

      renderHook(() => usePendingHardwareKeyRedirect());

      expect(mockNavigate).not.toHaveBeenCalled();
    },
  );

  it.each(['/hardware-keys', '/hardware-keyring', '/admin/hardware-keys'])(
    'sends it away from a look-alike that is no page of the staff sign-in (%s)',
    (pathname) => {
      mockLocation = { pathname, search: '' };

      renderHook(() => usePendingHardwareKeyRedirect());

      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', {
        replace: true,
        state: { hardwareKeyTarget: pathname },
      });
    },
  );

  it('does not keep a protocol-relative address as the page to return to', () => {
    mockLocation = { pathname: '/login', search: '' };
    mockRedirectPath = '//evil.example/login?x=1';

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', { replace: true, state: undefined });
  });

  it('does not keep a page of the staff sign-in as the page to return to', () => {
    mockLocation = { pathname: '/login', search: '' };
    mockRedirectPath = '/hardware-key/add';

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', { replace: true, state: undefined });
  });

  // signed out on the approval page, the person signs in, proves the YubiKey and lands on that page
  it('returns to the approval page that sent the person to sign in', () => {
    mockLocation = { pathname: '/login', search: '' };
    mockRedirectPath = '/hardware-key/approve';

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', {
      replace: true,
      state: { hardwareKeyTarget: '/hardware-key/approve' },
    });
  });

  it('stays on the approval page, whose own gate asks for the proof', () => {
    mockLocation = { pathname: '/hardware-key/approve', search: '' };

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it.each([
    ['a customer account token', jwt({ role: 'Account', account: 7 })],
    ['a customer user token', jwt({ role: 'User', address: '0xA' })],
    ['a proven staff token', jwt({ role: 'Admin', address: '0xA', hardwareKey: 3 })],
    ['no token', undefined],
  ])('leaves %s where it is', (_name, token) => {
    mockToken = token;

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does nothing for a session that is not signed in (an expired pending token)', () => {
    mockIsLoggedIn = false;

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('waits for the wallet context, then sends the session', () => {
    mockIsInitialized = false;
    const { rerender } = renderHook(() => usePendingHardwareKeyRedirect());
    expect(mockNavigate).not.toHaveBeenCalled();

    mockIsInitialized = true;
    rerender();

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', { replace: true, state: { hardwareKeyTarget: '/buy' } });
  });

  it('sends a session that becomes pending on the page it is on (the sign-in of a staff account)', () => {
    mockToken = undefined;
    mockLocation = { pathname: '/login', search: '' };
    const { rerender } = renderHook(() => usePendingHardwareKeyRedirect());
    expect(mockNavigate).not.toHaveBeenCalled();

    mockToken = PENDING;
    rerender();

    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', { replace: true, state: undefined });
  });

  it('sends nothing for the staff role token the API mints while its switch hardwareKeyLogin is off', () => {
    mockToken = jwt({ role: 'Support', account: 7 });

    renderHook(() => usePendingHardwareKeyRedirect());

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('pendingProofTarget', () => {
  it('is the page with its query outside the sign-in pages', () => {
    expect(pendingProofTarget('/account', '?x=1', '/buy')).toBe('/account?x=1');
  });

  it('is the page that sent the person to sign in on a sign-in page', () => {
    expect(pendingProofTarget('/login/mail', '?x=1', '/kyc')).toBe('/kyc');
    expect(pendingProofTarget('/login/mail', '', undefined)).toBeUndefined();
  });

  it('is no staff page while the switch internalPages is off', () => {
    expect(pendingProofTarget('/login', '', '/compliance')).toBe('/compliance');
    expect(pendingProofTarget('/%63ompliance', '?x=1', undefined)).toBe('/%63ompliance?x=1');

    FeatureFlags.internalPages = false;
    expect(pendingProofTarget('/login', '', '/compliance')).toBeUndefined();
    expect(pendingProofTarget('/login', '', '/%63ompliance')).toBeUndefined();
    expect(pendingProofTarget('/%63ompliance', '?x=1', undefined)).toBeUndefined();
    expect(pendingProofTarget('/login', '', '/buy')).toBe('/buy');
  });

  it('is never a page of the staff sign-in but the approval page', () => {
    expect(pendingProofTarget('/login', '', '/hardware-key/approve')).toBe('/hardware-key/approve');
    expect(pendingProofTarget('/login', '', '/hardware-key')).toBeUndefined();
    expect(pendingProofTarget('/login', '', '/hardware-key/add?x=1')).toBeUndefined();
    expect(pendingProofTarget('/hardware-key/add', '?x=1', '/buy')).toBeUndefined();
    expect(pendingProofTarget('/login', '', '/hardware-keyring')).toBe('/hardware-keyring');
  });

  it('is never an address on another host (a path that starts with // or /\\)', () => {
    expect(pendingProofTarget('/login', '', '//example.com/')).toBeUndefined();
    expect(pendingProofTarget('/login', '', '/\\evil.example/login')).toBeUndefined();
    expect(pendingProofTarget('//buy', '', '/kyc')).toBeUndefined();
    expect(pendingProofTarget('//evil.example/login', '?x=1', undefined)).toBeUndefined();
  });
});
