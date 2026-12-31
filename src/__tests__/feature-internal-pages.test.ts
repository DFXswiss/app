// The staff pages by address (switch internalPages). That the list matches the routes behind the hardware-key gate is
// tested on the real route table in app-routes.test.tsx.

import { createBrowserRouter } from 'react-router-dom';
import { FeatureFlags } from 'src/config/feature-flags';
import { isClosedInternalPage, isInternalPage, openPageOrAccount } from 'src/config/internal-pages';

const STAFF_PAGES = [
  '/compliance',
  'compliance',
  '/compliance/',
  '/compliance//',
  '/Compliance/User/7',
  '/compliance/user/7?tab=kyc#files',
  '/compliance#files',
  '/support/dashboard/issue/3',
  '/buyCrypto/update',
  '//sitemap',
  // percent-encoded letters, in either case of the hex digits, also with a query, a fragment and a trailing slash
  '/%63ompliance',
  '/%43OMPLIANCE/user/7',
  '/%63ompliance/?tab=kyc#files',
  '/support/%64ashboard',
  '/%6eotes',
  '/%6Eotes',
  '/realunit/user/a%2Fb',
  // duplicate slashes and dot segments
  '/support//dashboard',
  '/buy/../compliance',
  '/buy/%2e%2E/compliance',
  // a malformed encoding below a staff page
  '/compliance/%zz',
];

const OTHER_PAGES = [
  '',
  '/',
  '/account?next=/compliance',
  '/account#/compliance',
  '/compliancex',
  '/notesx',
  '/support',
  '/support/tickets',
  '/support/issue',
  '/file/123',
  '/kyc',
  '/kyc?step=/kyc/log',
  '/hardware-key',
  '/hardware-key/add',
  '/staff-kyc-required',
  '/partner-dashboard',
  '/partner/onboarding-fee',
  'https://dfx.swiss/compliance',
  // the router keeps an encoded slash inside its segment, decodes once and compares a malformed path undecoded
  '/compliance%2Fuser',
  '/support%2fdashboard',
  '/%2563ompliance',
  '/%63ompliance/%zz',
  '/%zz',
  '/%',
  // dot segments that leave the staff page
  '/compliance/../buy',
];

describe('internal pages', () => {
  const shipped = FeatureFlags.internalPages;

  afterEach(() => {
    FeatureFlags.internalPages = shipped;
  });

  it.each(STAFF_PAGES)('counts %s as a staff page, closed only while the switch is off', (path) => {
    expect(isInternalPage(path)).toBe(true);

    FeatureFlags.internalPages = true;
    expect(isClosedInternalPage(path)).toBe(false);
    expect(openPageOrAccount(path)).toBe(path);

    FeatureFlags.internalPages = false;
    expect(isClosedInternalPage(path)).toBe(true);
    expect(openPageOrAccount(path)).toBe('/account');
  });

  it.each(OTHER_PAGES)('leaves "%s" as it is in both positions', (path) => {
    expect(isInternalPage(path)).toBe(false);
    for (const on of [true, false]) {
      FeatureFlags.internalPages = on;
      expect(isClosedInternalPage(path)).toBe(false);
      expect(openPageOrAccount(path)).toBe(path);
    }
  });

  it('checks the address a relative path leads to, and asks for it only while the switch is off', () => {
    const resolve = jest.fn((path: string) => `/support/${path}`);

    FeatureFlags.internalPages = true;
    expect(openPageOrAccount('user/7', resolve)).toBe('user/7');
    expect(resolve).not.toHaveBeenCalled();

    FeatureFlags.internalPages = false;
    expect(openPageOrAccount('user/7', resolve)).toBe('/account');
    expect(openPageOrAccount('tickets', resolve)).toBe('tickets');
  });

  // The check and the router agree on every address above that the router takes as a path of the app: the check follows
  // the router's own steps, so a release of the router that matches differently fails here.
  describe('against a real router', () => {
    const originalUrl = window.location.href;

    beforeEach(() => {
      // the router warns about a malformed encoding
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      window.history.replaceState(null, '', '/account');
    });

    afterEach(() => {
      jest.restoreAllMocks();
      window.history.replaceState(null, '', originalUrl);
    });

    const addresses = [...STAFF_PAGES, ...OTHER_PAGES].filter((path) => path.startsWith('/') && !path.startsWith('//'));

    it.each(addresses)('answers for %s as the router matches it', async (path) => {
      const router = createBrowserRouter([
        ...['buyCrypto/update', 'compliance/*', 'notes', 'realunit/user/:address', 'support/dashboard/*'].map(
          (page) => ({
            path: page,
            id: `staff ${page}`,
          }),
        ),
        { path: '*', id: 'other' },
      ]);
      await router.navigate(path);
      const [match] = router.state.matches;
      router.dispose();

      expect(isInternalPage(path)).toBe(match.route.id !== 'other');
    });
  });
});
