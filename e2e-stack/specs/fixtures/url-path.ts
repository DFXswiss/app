/**
 * The check whether a page is on a path, for `expect(page).toHaveURL(...)` (reload-pages.ts, expectOpenOn). It compares
 * the parsed URL's pathname with the path as text instead of building a regular expression from the path, so every
 * character of the path, also `.`, `+`, `*`, `?`, `(`, `[` or `\`, matches only itself (CodeQL alert 25, incomplete
 * string escaping). url-path.unit.spec.ts tests it.
 */

/**
 * Whether `url` is on `path`: its pathname is exactly `path`, with or without a query, and it has no fragment. `path` is
 * a pathname as `URL` gives it (percent-encoded), for example `/wallet/receive` or `new URL(page.url()).pathname`.
 */
export function isOnPath(url: URL, path: string): boolean {
  return url.pathname === path && url.hash === '';
}
