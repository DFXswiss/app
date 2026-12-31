import { FeatureFlags } from './feature-flags';

// The staff pages by address: each entry is a page or a section, with every path below it. What decides which routes
// the switch `internalPages` covers is the gate itself (switchInternalPages in src/App.tsx); this list tells the links
// and redirects, which know only an address. src/__tests__/app-routes.test.tsx holds it to the routes behind the gate
// in both directions, so a gated route that is missing here fails, and so does a customer page that is listed.
const INTERNAL_PAGES: readonly string[] = [
  '/admin/hardware-keys',
  '/blockchain/tx',
  '/buycrypto/update',
  '/compliance',
  '/dashboard',
  '/file/download',
  '/kyc/log',
  '/notes',
  '/realunit',
  '/sepa',
  '/sitemap',
  '/support/dashboard',
  '/support/debug',
  '/support/user',
  '/templates',
];

const INTERNAL_PAGE = new RegExp(`^(?:${INTERNAL_PAGES.join('|')})(?:/|$)`, 'i');

// The pathname the router compares with its routes: duplicate slashes collapsed, dot segments resolved, each segment
// decoded once with an encoded slash kept encoded, and a path with a malformed encoding compared as it is.
// src/__tests__/feature-internal-pages.test.ts holds it to a real router.
function matchedPathname(path: string): string {
  const [route] = path.split(/[?#]/);
  const { pathname } = new URL(`http://app${`/${route}`.replace(/\/+/g, '/')}`);
  try {
    return pathname
      .split('/')
      .map((segment) => decodeURIComponent(segment).replace(/\//g, '%2F'))
      .join('/');
  } catch {
    return pathname;
  }
}

// Whether a path of the app (with or without a leading slash, a query or a fragment, encoded or not, in any case, the
// way the router matches) is a staff page.
export function isInternalPage(path: string): boolean {
  return INTERNAL_PAGE.test(matchedPathname(path));
}

// A staff page this build does not offer: its address answers like an unknown path, so nothing may lead there. The
// switch grants nothing: with it on, the API and the hardware-key gate decide who sees what.
export function isClosedInternalPage(path: string): boolean {
  return !FeatureFlags.internalPages && isInternalPage(path);
}

// Where an automatic redirect to `path` goes: to that page, or to the account page, where a signed-in customer lands,
// in place of a closed staff page. `resolve` gives the address a relative `path` leads to; it is asked only while the
// switch is off.
export function openPageOrAccount(path: string, resolve: (path: string) => string = (it) => it): string {
  return !FeatureFlags.internalPages && isInternalPage(resolve(path)) ? '/account' : path;
}
