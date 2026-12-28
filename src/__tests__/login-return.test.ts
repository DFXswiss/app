import {
  anchoredReturnPath,
  forgetLoginReturn,
  freshRedirectPath,
  isLoginReturnAnchor,
  LOGIN_RETURN_ANCHORS,
  LOGIN_RETURN_KEY,
  LOGIN_RETURN_PATHS,
  LOGIN_RETURN_TTL_MS,
  loginReturnPath,
  pendingLoginReturn,
  pendingLoginReturnTarget,
  rememberLoginReturn,
} from 'src/util/login-return';

const PAGE = '/partner/onboarding-fee';
const NOW = 1_800_000_000_000;

function stored(): unknown {
  const raw = sessionStorage.getItem(LOGIN_RETURN_KEY);
  return raw == null ? undefined : JSON.parse(raw);
}

describe('login-return', () => {
  beforeEach(() => sessionStorage.clear());

  it('names exactly the partner onboarding-fee page', () => {
    expect(LOGIN_RETURN_PATHS).toEqual([PAGE]);
  });

  describe('anchoredReturnPath', () => {
    it('names exactly the verification-call section of the settings page', () => {
      expect(LOGIN_RETURN_ANCHORS).toEqual(['/settings?a=call']);
    });

    it.each([
      ['/settings', '?a=call'],
      ['/Settings/', '?a=call'],
      ['/settings', '?code=kyc-hash&a=call&user=a%40b.example&session=token'],
    ])('keeps the section for %s%s and nothing else of the query', (pathname, search) => {
      expect(anchoredReturnPath(pathname, search)).toBe('/settings?a=call');
    });

    // Another value of the anchor, an anchor without a value, more than one anchor, another page or no anchor at all:
    // the bare pathname, as before.
    it.each([
      ['/settings', ''],
      ['/settings', '?a=call&a=other'],
      ['/settings', '?a=other&a=call'],
      ['/settings', '?a=call&a=call'],
      ['/settings', '?a=delete'],
      ['/settings', '?a='],
      ['/settings', '?a'],
      ['/settings', '?a=Call'],
      ['/settings', '?a=call%26user%3Dx'],
      ['/settings', '?code=call'],
      ['/settings/other', '?a=call'],
      ['/buy', '?a=call'],
      ['/kyc', '?a=call'],
    ])('keeps only the pathname for %s%s', (pathname, search) => {
      expect(anchoredReturnPath(pathname, search)).toBe(pathname);
    });
  });

  describe('isLoginReturnAnchor', () => {
    it('recognises the stored section', () => {
      expect(isLoginReturnAnchor('/settings?a=call')).toBe(true);
    });

    it.each([[undefined], [null], [42], [''], ['/settings'], ['/settings?a=delete'], ['/Settings?a=call'], [PAGE]])(
      'refuses %p',
      (path) => {
        expect(isLoginReturnAnchor(path)).toBe(false);
      },
    );
  });

  describe('loginReturnPath', () => {
    it.each([[PAGE], ['/Partner/Onboarding-Fee'], ['/partner/onboarding-fee/']])('accepts %s as the page', (path) => {
      expect(loginReturnPath(path)).toBe(PAGE);
    });

    // An open redirect, a query that could carry a secret, a look-alike or any other page never becomes a target.
    it.each([
      [undefined],
      [null],
      [42],
      [''],
      ['/'],
      ['/buy'],
      ['/account'],
      ['/wallet'],
      ['/login'],
      ['//evil.example/partner/onboarding-fee'],
      ['https://evil.example/partner/onboarding-fee'],
      ['javascript:alert(1)'],
      ['/partner/onboarding-fee?session=secret'],
      ['/partner/onboarding-fee#x'],
      ['/partner/onboarding-fee/x'],
      ['\\partner\\onboarding-fee'],
      ['/partner/onboarding-fee-evil'],
    ])('refuses %p', (path) => {
      expect(loginReturnPath(path)).toBeUndefined();
    });
  });

  describe('freshRedirectPath', () => {
    it('keeps every other redirect path, also none', () => {
      expect(freshRedirectPath('/kyc?code=1', NOW)).toBe('/kyc?code=1');
      expect(freshRedirectPath(undefined, NOW)).toBeUndefined();
    });

    it('keeps the page while its target is fresh, and drops it once expired or gone', () => {
      rememberLoginReturn(PAGE, NOW);
      expect(freshRedirectPath(PAGE, NOW)).toBe(PAGE);
      expect(freshRedirectPath(PAGE, NOW + LOGIN_RETURN_TTL_MS + 1)).toBeUndefined();
      expect(freshRedirectPath(PAGE, NOW)).toBeUndefined();
    });
  });

  describe('rememberLoginReturn and pendingLoginReturn', () => {
    it('keeps the page for this tab and hands it out while it is fresh', () => {
      expect(rememberLoginReturn('/partner/onboarding-fee/', NOW)).toBe(PAGE);
      expect(stored()).toEqual({ path: PAGE, at: NOW });
      expect(pendingLoginReturn(NOW)).toBe(PAGE);
      expect(pendingLoginReturn(NOW + LOGIN_RETURN_TTL_MS)).toBe(PAGE);
      // handing out does not consume it
      expect(pendingLoginReturn(NOW)).toBe(PAGE);
    });

    it('drops a stale target', () => {
      rememberLoginReturn(PAGE, NOW);
      expect(pendingLoginReturn(NOW + LOGIN_RETURN_TTL_MS + 1)).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it('drops a target stamped in the future', () => {
      rememberLoginReturn(PAGE, NOW);
      expect(pendingLoginReturn(NOW - 1)).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it('lets another target or none replace it', () => {
      rememberLoginReturn(PAGE, NOW);
      expect(rememberLoginReturn('/kyc?code=1', NOW)).toBeUndefined();
      expect(stored()).toBeUndefined();

      rememberLoginReturn(PAGE, NOW);
      expect(rememberLoginReturn(undefined, NOW)).toBeUndefined();
      expect(pendingLoginReturn(NOW)).toBeUndefined();
    });

    it('never stores a path outside the list', () => {
      expect(rememberLoginReturn('//evil.example', NOW)).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it('stamps the current time by default', () => {
      rememberLoginReturn(PAGE);
      expect(pendingLoginReturn()).toBe(PAGE);
    });

    it('forgets the target', () => {
      rememberLoginReturn(PAGE, NOW);
      forgetLoginReturn();
      expect(pendingLoginReturn(NOW)).toBeUndefined();
    });

    it('has nothing pending in a fresh tab', () => {
      expect(pendingLoginReturn(NOW)).toBeUndefined();
    });

    // A value written by another script or an older app is read like a foreign one: only the list's constant is ever
    // handed out, and anything else is removed.
    it.each([
      [{ path: 'https://evil.example', at: NOW }],
      [{ path: '/partner/onboarding-fee?x=1', at: NOW }],
      [{ path: PAGE }],
      [{ path: PAGE, at: 'now' }],
      [{ path: PAGE, at: Number.NaN }],
      [{ path: PAGE, at: Infinity }],
      ['/partner/onboarding-fee'],
      [null],
      [7],
    ])('removes the stored value %p', (value) => {
      sessionStorage.setItem(LOGIN_RETURN_KEY, JSON.stringify(value));
      expect(pendingLoginReturn(NOW)).toBeUndefined();
      expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
    });

    it('removes a value that is no JSON', () => {
      sessionStorage.setItem(LOGIN_RETURN_KEY, '{');
      expect(pendingLoginReturn(NOW)).toBeUndefined();
      expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
    });
  });

  // A wallet sign-in that loads /login again (a reload, the return of an external wallet) keeps the section of
  // LOGIN_RETURN_ANCHORS the guard of its page kept: the same store, the same 30 minutes, used once.
  describe('the section of LOGIN_RETURN_ANCHORS across a page load', () => {
    const SECTION = '/settings?a=call';

    it('keeps exactly the section for this tab and hands it out while it is fresh', () => {
      expect(rememberLoginReturn(SECTION, NOW)).toBe(SECTION);
      expect(stored()).toEqual({ path: SECTION, at: NOW });
      expect(pendingLoginReturnTarget(NOW)).toBe(SECTION);
      expect(pendingLoginReturnTarget(NOW + LOGIN_RETURN_TTL_MS)).toBe(SECTION);
    });

    // The section is no page of LOGIN_RETURN_PATHS: the passkey tiles and start() of home.screen.tsx keep reading it as
    // the plain target it is in memory, and reading the pages leaves it stored.
    it('is no page of LOGIN_RETURN_PATHS and stays stored when the pages are read', () => {
      rememberLoginReturn(SECTION, NOW);
      expect(pendingLoginReturn(NOW)).toBeUndefined();
      expect(freshRedirectPath(SECTION, NOW)).toBe(SECTION);
      expect(stored()).toEqual({ path: SECTION, at: NOW });
    });

    it('drops a stale section and one stamped in the future', () => {
      rememberLoginReturn(SECTION, NOW);
      expect(pendingLoginReturnTarget(NOW + LOGIN_RETURN_TTL_MS + 1)).toBeUndefined();
      expect(stored()).toBeUndefined();

      rememberLoginReturn(SECTION, NOW);
      expect(pendingLoginReturnTarget(NOW - 1)).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    // Consumed (the target set to none once the section opened) or replaced by another target: a later page load of the
    // tab finds no section.
    it('is used once: a consumed or replaced section is gone', () => {
      rememberLoginReturn(SECTION, NOW);
      rememberLoginReturn(undefined, NOW);
      expect(pendingLoginReturnTarget(NOW)).toBeUndefined();

      rememberLoginReturn(SECTION, NOW);
      rememberLoginReturn('/settings', NOW);
      expect(pendingLoginReturnTarget(NOW)).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    // Only the constant of the list: no other value of the anchor and no other parameter ever reaches the store.
    it.each([
      ['/settings'],
      ['/settings?a=delete'],
      ['/Settings?a=call'],
      ['/settings/?a=call'],
      ['/settings?a=call&code=kyc-hash'],
      ['/settings?code=kyc-hash&a=call'],
      ['/settings?a=call&user=a%40b.example'],
      ['/settings?a=call&session=token'],
      ['/settings?a=call#x'],
      ['//evil.example/settings?a=call'],
    ])('never stores %s', (path) => {
      expect(rememberLoginReturn(path, NOW)).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it.each([
      [{ path: '/settings?a=call&code=kyc-hash', at: NOW }],
      [{ path: '/settings?a=call&session=token', at: NOW }],
      [{ path: '/settings?a=delete', at: NOW }],
      [{ path: '/Settings?a=call', at: NOW }],
      [{ path: SECTION }],
      [{ path: SECTION, at: 'now' }],
      [SECTION],
    ])('removes the stored value %p', (value) => {
      sessionStorage.setItem(LOGIN_RETURN_KEY, JSON.stringify(value));
      expect(pendingLoginReturnTarget(NOW)).toBeUndefined();
      expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
    });

    it('hands out a page of LOGIN_RETURN_PATHS as well, and nothing in a fresh tab', () => {
      expect(pendingLoginReturnTarget(NOW)).toBeUndefined();
      rememberLoginReturn(PAGE, NOW);
      expect(pendingLoginReturnTarget(NOW)).toBe(PAGE);
    });

    it('stamps the current time by default', () => {
      rememberLoginReturn(SECTION);
      expect(pendingLoginReturnTarget()).toBe(SECTION);
    });
  });
});
