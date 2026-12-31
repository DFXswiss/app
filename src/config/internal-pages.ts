import { normalizeRoute } from '../util/deleted-address';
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

// Whether a path of the app (with or without a leading slash, a query or a fragment, in any case, the way the router
// matches) is a staff page.
export function isInternalPage(path: string): boolean {
  const route = normalizeRoute(`/${path.split(/[?#]/)[0].replace(/^\/+/, '')}`);
  return INTERNAL_PAGES.some((page) => route === page || route.startsWith(`${page}/`));
}

// A staff page this build does not offer: its address answers like an unknown path, so nothing may lead there. The
// switch grants nothing: with it on, the API and the hardware-key gate decide who sees what.
export function isClosedInternalPage(path: string): boolean {
  return !FeatureFlags.internalPages && isInternalPage(path);
}

// Where an automatic redirect to `path` goes: to that page, or to the account page, where a signed-in customer lands,
// in place of a closed staff page.
export function openPageOrAccount(path: string): string {
  return isClosedInternalPage(path) ? '/account' : path;
}
