// The staff pages by address (switch internalPages). That the list matches the routes behind the hardware-key gate is
// tested on the real route table in app-routes.test.tsx.

import { FeatureFlags } from 'src/config/feature-flags';
import { isClosedInternalPage, isInternalPage, openPageOrAccount } from 'src/config/internal-pages';

const STAFF_PAGES = [
  '/compliance',
  'compliance',
  '/compliance/',
  '/Compliance/User/7',
  '/compliance/user/7?tab=kyc#files',
  '/support/dashboard/issue/3',
  '/buyCrypto/update',
  '//sitemap',
];

const OTHER_PAGES = [
  '',
  '/',
  '/account?next=/compliance',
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
});
