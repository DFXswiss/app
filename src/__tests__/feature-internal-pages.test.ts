// The staff pages by address (switch internalPages). That the list matches the routes behind the hardware-key gate is
// tested on the real route table in app-routes.test.tsx.

import { createBrowserRouter, createMemoryRouter, type DataRouter } from 'react-router-dom';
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
  // an encoded dot segment is a segment of its own to the router: a literal `..` takes only it away
  '/compliance/%2e/..',
  '/compliance/%2E/..',
  '/compliance/%2e/../',
  '/compliance/%2e/..?tab=kyc#files',
  '/compliance/%2e%2e/..',
  '/compliance/.%2e/..',
  '/compliance/%2E./..',
  '/compliance/%2e/./..',
  '/compliance/user/%2e/%2E%2e/../..',
  '/%63ompliance/%2e/..',
  '/support/%2e/../user/7',
  '/support/%2e%2E/../dashboard',
  // what is left of the encoded ones is resolved afterwards
  '/buy/.%2e/compliance',
  '/buy/%2e./compliance',
  '/buy/%2e/%2e%2e/compliance',
  '/buy/info/../%2e%2e/compliance',
  '/%2e/compliance',
  '/compliance/%2e',
  // only the memory router of the widget opens a staff page: it does not resolve them at all
  '/compliance/%2e%2e',
  '/compliance/.%2E/buy',
  '/compliance/%2e./%2e%2e/buy',
  // backslashes
  '/\\compliance',
  '\\compliance',
  '/buy/..\\compliance',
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
  '/hardware-key/approve',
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
  '/compliance/%2e/../..',
  '/compliance/%2e%2e/../../buy',
  '/compliance/./../buy',
  '/../../buy',
  // a literal `..` takes the encoded one away, so nothing leads out of /buy
  '/buy/%2e%2e/../compliance',
  '/buy/%2e/../compliance',
  // no dot segments: the encoded slash stays in its segment, the encoding is decoded once, a trailing space is encoded
  '/buy/..%2fcompliance',
  '/buy/%252e%252e/compliance',
  '/compliance ',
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

  // The check and the routers (the browser router of the app, the memory router of the widget) agree on every address
  // above that a router takes as a path of the app: a staff page is what one of them opens as such. The check follows
  // the router's own steps, so a release of the router that matches differently fails here.
  describe('against the real routers', () => {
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

    const ROUTES = [
      ...[
        'buyCrypto/update',
        'compliance/*',
        'notes',
        'realunit/user/:address',
        'support/dashboard/*',
        'support/user/:id',
      ].map((page) => ({ path: page, id: `staff ${page}` })),
      { path: '*', id: 'other' },
    ];

    async function opensStaffPage(router: DataRouter, path: string): Promise<boolean> {
      await router.navigate(path);
      expect(router.state.navigation.state).toBe('idle');
      return router.state.matches[0].route.id !== 'other';
    }

    async function oneOpensStaffPage(inApp: DataRouter, inWidget: DataRouter, path: string): Promise<boolean> {
      const opened = [await opensStaffPage(inApp, path), await opensStaffPage(inWidget, path)];
      return opened.includes(true);
    }

    // a path that starts with two slashes or backslashes is another host to the router, which refuses it
    const addresses = [...STAFF_PAGES, ...OTHER_PAGES].filter((path) => /^\/(?![\\/])/.test(path));

    it.each(addresses)('answers for %s as the routers match it', async (path) => {
      const inApp = createBrowserRouter(ROUTES);
      const inWidget = createMemoryRouter(ROUTES);
      const isStaffPage = await oneOpensStaffPage(inApp, inWidget, path);
      inApp.dispose();
      inWidget.dispose();

      expect(isInternalPage(path)).toBe(isStaffPage);
    });

    // three further segments below a staff page and beside it, each with every spelling of a dot segment
    it('answers as the routers match it for every mix of encoded and literal dot segments', async () => {
      const segments = ['compliance', '.', '..', '%2e', '%2E%2e', '.%2E', '%2e.'];
      const deeper = (paths: string[]) => paths.flatMap((path) => segments.map((segment) => `${path}/${segment}`));
      const inApp = createBrowserRouter(ROUTES);
      const inWidget = createMemoryRouter(ROUTES);

      const wrong: string[] = [];
      for (const path of deeper(deeper(deeper(['/compliance', '/buy'])))) {
        if (isInternalPage(path) !== (await oneOpensStaffPage(inApp, inWidget, path))) wrong.push(path);
      }
      inApp.dispose();
      inWidget.dispose();

      expect(wrong).toEqual([]);
    }, 30_000);
  });
});
