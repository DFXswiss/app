/**
 * The request tracking and the wait for a quiet page of the shared spec files (specs/shared/): `networkidle` without
 * the long polls of a pending payment, and with a limit that names every request still open. Moved here from the
 * eleven shared files that held a copy each, so the limit has one implementation and a unit test
 * (network-quiet.unit.spec.ts). The logic is unchanged; only the page type is narrowed to QuietPage and the limit is a
 * parameter (QUIET_LIMIT_MS by default), so the unit test can use a stand-in page and a short limit.
 * payment-links.spec.ts, a ci-only file, keeps its own wait without a limit.
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it only listens to the events of the page it is
 * given and waits; it sends no request, routes nothing and imports types only.
 */

import type { Page, Request } from '@playwright/test';

/**
 * The long polls of a pending payment: the API holds each up to 60 s until the payment changes
 * (`/lnurlp/wait/` of src/contexts/payment-link.context.tsx, `paymentLink/payment/wait` of
 * src/contexts/payment-link-pos.context.tsx), and the app asks again at once. While a payment is
 * pending one of them is always open, so `networkidle` never comes before the API ends it.
 */
export const LONG_POLLS = ['/lnurlp/wait/', '/paymentLink/payment/wait'];

interface PageRequests {
  /** The open requests, each with the time it started. */
  open: Map<Request, number>;
  /** When the last of these requests started or ended. */
  lastChange: number;
}

/** The parts of a page the tracking and the wait use (a Playwright page; a stand-in in the unit test). */
export type QuietPage = Pick<Page, 'on' | 'waitForLoadState' | 'waitForTimeout'>;

const pageRequests = new WeakMap<QuietPage, PageRequests>();

/** Follows the requests of the page from its first one on, apart from the long polls. */
export function trackRequests(page: QuietPage): void {
  const requests: PageRequests = { open: new Map(), lastChange: Date.now() };
  const isLongPoll = (request: Request) => LONG_POLLS.some((path) => request.url().includes(path));
  page.on('request', (request) => {
    if (isLongPoll(request)) return;
    requests.open.set(request, Date.now());
    requests.lastChange = Date.now();
  });
  const settle = (request: Request) => {
    if (requests.open.delete(request)) requests.lastChange = Date.now();
  };
  page.on('requestfinished', settle);
  page.on('requestfailed', settle);
  pageRequests.set(page, requests);
}

/** How long a page may take to become quiet before the test fails, naming what is still open. */
export const QUIET_LIMIT_MS = 20000;

/**
 * `networkidle` without the long polls, and with a limit: the page has loaded, and for 500 ms no other request was
 * open, started or ended. A page that is not quiet within the limit (QUIET_LIMIT_MS; only the unit test names a shorter
 * one) fails the test with each request still open, its address without the query and how long it has waited;
 * Playwright's own networkidle has no limit and names none.
 */
export async function waitForNetworkQuiet(page: QuietPage, limitMs: number = QUIET_LIMIT_MS): Promise<void> {
  const requests = pageRequests.get(page);
  if (!requests) throw new Error('waitForNetworkQuiet: the requests of this page are not tracked (trackRequests)');

  const end = Date.now() + limitMs;
  await page.waitForLoadState('load', { timeout: limitMs });
  while (requests.open.size > 0 || Date.now() - requests.lastChange < 500) {
    if (Date.now() > end) {
      const now = Date.now();
      const open = [...requests.open].map(([request, start]) => {
        const url = new URL(request.url());
        return `${request.method()} ${url.origin}${url.pathname} (no answer after ${now - start} ms)`;
      });
      throw new Error(
        `The page did not become quiet within ${limitMs} ms: ${
          open.length > 0 ? `still open ${open.join(', ')}` : 'no request open, but new ones kept starting'
        }`,
      );
    }
    await page.waitForTimeout(100);
  }
}
