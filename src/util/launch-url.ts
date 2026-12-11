let rootWithQuery = false;

/** Remembers, once per standalone page load and before anything removes parameters from the URL, whether the page
 * load opened the root `/` with a query string. */
export function rememberLaunchUrl(pathname: string, search: string): void {
  rootWithQuery = pathname === '/' && search !== '' && search !== '?';
}

/** True when this page load opened the root with a query string (see boot-standalone.ts). */
export function launchedAtRootWithQuery(): boolean {
  return rootWithQuery;
}
