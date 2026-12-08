/**
 * Payment links and Lightning are product switches of the API: `paymentLinks` and `lightning` in
 * `src/config/environments/<env>.ts` of DFXswiss/backend. Production has both on. The `loc` environment this harness
 * runs (`ENVIRONMENT=loc`, like dev and stg) has both off on DFXswiss/backend `develop`, so the API mounts no
 * payment-link controller (`paymentLink`, `paymentLink/config`, `paymentLink/payment`, `paymentLink/recipient`, …) and
 * no `lnurlp` route; each answers HTTP 404 with the framework's `Cannot <METHOD> <path>` message.
 * DFXswiss/backend#6628 switches both on in `loc`.
 *
 * A payment-link case reads which of the two states the API is in from the API's own answer and asserts that state:
 * with the routes mounted the real flow, unchanged; without them the answer the visitor gets. See the reality
 * declaration on the payment-link cases in docs/test-architecture.md for what a green run without them does not prove.
 */

import { expect, type Page } from '@playwright/test';
import { ApiError, apiGet } from './api-client';

export type RouteState = 'mounted' | 'not-mounted';

/** The framework's answer for a path no controller is mounted on. */
export function isNotMountedAnswer(status: number, body: unknown, method = 'GET'): boolean {
  if (status !== 404 || typeof body !== 'object' || body === null) return false;
  const { message } = body as { message?: unknown };
  return typeof message === 'string' && message.startsWith(`Cannot ${method} /`);
}

/**
 * GETs `path` without a session. Any answer of a controller (2xx, 400, 401, a 404 of its own, …) means the route is
 * mounted; only the framework's `Cannot GET` 404 means it is not. A request that gets no HTTP answer fails the case.
 */
async function routeState(path: string): Promise<RouteState> {
  try {
    await apiGet<unknown>(path);
    return 'mounted';
  } catch (e: unknown) {
    if (!(e instanceof ApiError)) throw e;
    return isNotMountedAnswer(e.status, e.body) ? 'not-mounted' : 'mounted';
  }
}

let paymentLinkState: Promise<RouteState> | undefined;
let lnurlpState: Promise<RouteState> | undefined;

/** Whether the API mounts its payment-link routes (`paymentLinks` switch). Read once per run. */
export function paymentLinkRoutes(): Promise<RouteState> {
  // Without a session a mounted `paymentLink/config` answers 401 (AuthGuard), an unmounted one 404 `Cannot GET`.
  paymentLinkState ??= routeState('paymentLink/config');
  return paymentLinkState;
}

/** Whether the API mounts its `lnurlp` forwarder (`paymentLinks` or `lightning` switch). Read once per run. */
export function lnurlpRoutes(): Promise<RouteState> {
  // A mounted forwarder answers an unknown id with an error of its own, never with the framework's `Cannot GET`.
  lnurlpState ??= routeState('lnurlp/pl_e2e_route_probe');
  return lnurlpState;
}

/** Asserts that a GET of `path` with this session gets the framework's not-mounted answer. */
export async function expectNotMounted(path: string, jwt?: string): Promise<void> {
  const error = await apiGet<unknown>(path, jwt ? { jwt } : undefined).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, `GET /v1/${path} must fail while the route is not mounted`).toBeInstanceOf(ApiError);
  const apiError = error as ApiError;
  expect(
    isNotMountedAnswer(apiError.status, apiError.body),
    `GET /v1/${path} answered ${apiError.status} ${JSON.stringify(apiError.body)}`,
  ).toBe(true);
}

/**
 * Records the paths of the browser's requests below `/v1/<prefix>` that got the not-mounted answer, each path once.
 * Call it before the navigation; poll the list after the screen has settled.
 */
export function notMountedPaths(page: Page, prefix: string): () => string[] {
  const wanted = `/v1/${prefix}`;
  const paths = new Set<string>();
  page.on('response', async (response) => {
    const path = new URL(response.url()).pathname;
    if (response.status() !== 404 || !path.startsWith(wanted)) return;
    const body = await response.json().catch(() => undefined);
    if (isNotMountedAnswer(404, body, response.request().method())) paths.add(path);
  });
  return () => [...paths].sort();
}
