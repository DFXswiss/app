import { useContext } from 'react';
import { Location, matchRoutes, RouteObject, UNSAFE_DataRouterContext, useLocation } from 'react-router-dom';
import { useNavigation } from './navigation.hook';

// The way back of a page (CONTRIBUTING.md, "Navigation: the way back"). With history inside the app it returns to the
// page before. Without (the page was opened by a link, typed in or reloaded as the first page of the tab) it opens the
// nearest parent path that is a page of its own, never a path that only the "not found" catch-all of a section answers,
// and the start page at the latest. It never leaves the app and never does nothing.

// Whether the router holds a page of this app before the current one. A browser router keeps its position in the
// browser's history state (`idx`), which a redirect with `replace` keeps as well; that state is ours only when its key is
// the key of the current location (in a widget or the library, the memory router's location is not the host page's
// history). Otherwise the first location of a router has the key 'default'.
export function hasAppHistory(location: Pick<Location, 'key'>, state: unknown = window.history.state): boolean {
  const browser = state as { idx?: unknown; key?: unknown } | null;
  if (browser && typeof browser.idx === 'number' && browser.key === location.key) return browser.idx > 0;
  return location.key !== 'default';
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

// The parent page of a path: the nearest candidate the route table answers with a page of its own. Without a route
// table (a test with a plain MemoryRouter) every candidate counts.
export function parentPage(pathname: string, routes?: RouteObject[]): string {
  const candidates = parentPaths(pathname);
  return candidates.find((candidate) => !routes || isOwnPage(routes, candidate)) ?? '/';
}

export function useBackNavigation(): () => void {
  const location = useLocation();
  const { navigate } = useNavigation();
  const routes = useContext(UNSAFE_DataRouterContext)?.router.routes as RouteObject[] | undefined;

  return () => {
    if (hasAppHistory(location)) navigate(-1);
    else navigate(parentPage(location.pathname, routes), { replace: true });
  };
}
