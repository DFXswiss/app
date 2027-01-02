import { FeatureFlags } from './feature-flags';

// The staff pages by address: each entry is a page or a section, with every path below it. What decides which routes
// the switch `internalPages` covers is the gate itself (switchInternalPages in src/App.tsx); this list tells the links
// and redirects, which know only an address. src/__tests__/app-routes.test.tsx holds it to the routes behind the gate
// in both directions, so a gated route that is missing here fails, and so does a customer page that is listed. The one
// gated route that is no entry is /hardware-key/approve, the exception of the switch.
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

// The path the router makes of a target before it builds an address: each run of slashes and backslashes is one slash,
// `.` is dropped and `..` takes the segment before it away, whatever that segment is. An encoded dot segment (`%2e`,
// `.%2E`) is a segment like any other here: `/compliance/%2e/..` is `/compliance`.
function routerPath(path: string): string {
  const [route] = path.split(/[?#]/);
  const [, ...given] = `/${route}`.replace(/[\\/]{2,}/g, '/').split('/');
  const segments = [''];
  for (const segment of given) {
    if (segment !== '..' && segment !== '.') segments.push(segment);
    else if (segment === '..' && segments.length > 1) segments.pop();
  }
  return segments.join('/');
}

// The pathname the routes are compared with: each segment decoded once, an encoded slash kept encoded, and a path with
// a malformed encoding compared as it is.
function decodedPathname(pathname: string): string {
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
// way the router matches) is a staff page. The router of the app then takes the path through the URL parser, which
// resolves the encoded dot segments as well; the memory router of the widget does not. The two can lead to different
// pages (`/compliance/%2e%2e` is `/` in the app and below `/compliance` in the widget), so a path that is a staff page
// for one of them counts as one. src/__tests__/feature-internal-pages.test.ts holds this to both real routers.
export function isInternalPage(path: string): boolean {
  const target = routerPath(path);
  const { pathname } = new URL(`http://app${target.replace(/ $/, '%20')}`);
  return [pathname, target].some((it) => INTERNAL_PAGE.test(decodedPathname(it)));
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
