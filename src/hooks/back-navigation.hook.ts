import { useContext } from 'react';
import { Location, matchRoutes, RouteObject, UNSAFE_DataRouterContext, useLocation } from 'react-router-dom';
import { isClosedInternalPage } from '../config/internal-pages';
import { useNavigation } from './navigation.hook';

// The way back of a page (CONTRIBUTING.md, "Navigation: the way back"). With a page of the app before it, it returns
// to that page. Without (the page was opened by a link, typed in, reloaded as the first page of the tab, or reached by
// a redirect that replaced the first page) it opens the nearest parent path that is a page of its own, never a path
// that only the "not found" catch-all of a section answers, and the start page at the latest. It never leaves the app
// and never does nothing.

// The part of a data router (createBrowserRouter, createMemoryRouter) the way back reads.
export interface TrackedRouter {
  state: { location: Pick<Location, 'key'>; historyAction: string };
  subscribe: (listener: (state: TrackedRouter['state']) => void) => () => void;
}

// The position of a location in the router's history, by its key: how many pages of the app lie before it.
const depths = new WeakMap<TrackedRouter, Map<string, number>>();

// The position the browser keeps for a location (history.state.idx of a browser router, kept over a reload), when the
// history state is the router's own for exactly this location; else 0. A widget's memory router never matches the
// state of the host page, and a state an earlier version of the app wiped says nothing: both count as the first page.
export function browserDepth(key: string, state: unknown = window.history.state): number {
  const browser = state as { idx?: unknown; key?: unknown } | null | undefined;
  return browser && typeof browser.idx === 'number' && browser.key === key ? browser.idx : 0;
}

// Follows the navigations of a router from its first location on: a push is one page deeper, a replace keeps the depth
// of the page it replaces (a redirect of the first page stays the first page), and a pop returns to the depth the
// location had (or, for a page from before a reload, the depth the browser kept). Called once per router, from the
// layout; a later call does nothing.
export function trackAppHistory(router: TrackedRouter, state: () => unknown = () => window.history.state): void {
  if (depths.has(router)) return;
  const map = new Map<string, number>();
  depths.set(router, map);
  let current = router.state.location.key;
  map.set(current, browserDepth(current, state()));
  router.subscribe((next) => {
    const key = next.location.key;
    if (key === current) return;
    // every location the router showed has its depth: the first one above, each later one below
    const before = map.get(current) as number;
    if (next.historyAction === 'PUSH') map.set(key, before + 1);
    else if (next.historyAction === 'REPLACE') map.set(key, before);
    else if (!map.has(key)) map.set(key, browserDepth(key, state()));
    current = key;
  });
}

// Whether a page of the app lies before the location. Without a data router (a plain MemoryRouter in a test) the first
// location has the key 'default'.
export function hasAppHistory(location: Pick<Location, 'key'>, router?: TrackedRouter): boolean {
  if (!router) return location.key !== 'default';
  trackAppHistory(router);
  return (depths.get(router)?.get(location.key) ?? browserDepth(location.key)) > 0;
}

// The candidates above a path, nearest first: /a/b/c -> /a/b, /a, /.
export function parentPaths(pathname: string): string[] {
  const segments = pathname.split('/').filter(Boolean);
  const parents: string[] = [];
  for (let length = segments.length - 1; length > 0; length--) parents.push(`/${segments.slice(0, length).join('/')}`);
  parents.push('/');
  return parents;
}

// Whether a path is a page of its own in the route table: a match whose deepest route is no splat ("*").
export function isOwnPage(routes: RouteObject[], pathname: string): boolean {
  const matches = matchRoutes(routes, pathname);
  const deepest = matches?.[matches.length - 1]?.route;
  return deepest != null && !(deepest.path ?? '').includes('*');
}

// The parent page of a path: the nearest candidate the route table answers with a page of its own, else the start
// page. Without a route table (a test with a plain MemoryRouter) every candidate counts. A staff page the switch
// `internalPages` closed is none: the way back of the error page at such an address leads past it.
export function parentPage(pathname: string, routes?: RouteObject[]): string {
  const candidates = parentPaths(pathname).filter((candidate) => !isClosedInternalPage(candidate));
  return candidates.find((candidate) => !routes || isOwnPage(routes, candidate)) ?? '/';
}

function useDataRouter(): (TrackedRouter & { routes: RouteObject[] }) | undefined {
  return useContext(UNSAFE_DataRouterContext)?.router as (TrackedRouter & { routes: RouteObject[] }) | undefined;
}

// Starts following the router's history; the layout calls it, so the first page of the tab is known from the start.
export function useTrackAppHistory(): void {
  const router = useDataRouter();
  if (router) trackAppHistory(router);
}

export function useBackNavigation(): () => void {
  const location = useLocation();
  const { navigate } = useNavigation();
  const router = useDataRouter();

  return () => {
    if (hasAppHistory(location, router)) navigate(-1);
    else navigate(parentPage(location.pathname, router?.routes), { replace: true });
  };
}
