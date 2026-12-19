/**
 * The local third-party LNURL servers of a run with the local Spark network (compose.spark.yml, spark/README.md): a
 * Lightning address or an LNURL-pay of a host that is not the DFX API, whose pay request and invoice the device fetches
 * itself from the browser. The servers are routes of Alice's control service (spark/images/alice): every callback
 * issues a new invoice of Alice, with CORS for any origin, and without CORS for a host that starts with `nocors.`.
 *
 * The browser reaches them over the network as it would a real server: its launch arguments map the names onto
 * tls-edge (`LNURL_SERVER_RESOLVER_ARGS`), which answers them over HTTPS with the run's certificate and passes each
 * request to Alice's control service. So the browser's own CORS check decides what the app may read; a Playwright
 * `route.fulfill` would skip that check. wallet-api and its sync service never ask these servers.
 */
import type { Page } from '@playwright/test';

const ALICE_URL = process.env.E2E_SPARK_ALICE_URL ?? 'http://spark-alice:8080';

/** A third-party host with CORS and one without. */
export const THIRD_PARTY_HOST = 'thirdparty.e2e.test';
export const NO_CORS_HOST = 'nocors.thirdparty.e2e.test';
/** Alice's merchant: the Lightning address `shop@merchant.e2e.test` and the plain LNURL-pay `/lnurlp/plain`. */
export const MERCHANT_HOST = 'merchant.e2e.test';
/** Every LNURL server name the browser reaches through tls-edge. */
export const LNURL_SERVER_HOSTS: readonly string[] = [MERCHANT_HOST, THIRD_PARTY_HOST, NO_CORS_HOST];

/** Chromium launch arguments: the LNURL server names to tls-edge (images/tls-edge/nginx.conf). */
export const LNURL_SERVER_RESOLVER_ARGS: readonly string[] = [
  `--host-resolver-rules=${LNURL_SERVER_HOSTS.map((host) => `MAP ${host} tls-edge`).join(', ')}`,
];

/** An answer the browser got from a third-party host (`status` 0: the browser failed the request, `failure` says why). */
export type ThirdPartyRequest = { host: string; path: string; status: number; cors: boolean; failure?: string };

/**
 * Lets `page` reach the LNURL server names (the page of the harness answers every host outside the stack with an empty
 * page, fixtures/index.ts) and records every answer they gave the browser: status, and whether it allowed the app's
 * origin. An answer the browser's CORS check refuses reaches the page as a failed request, not as a response.
 */
export async function allowLnurlServers(page: Page): Promise<ThirdPartyRequest[]> {
  const seen: ThirdPartyRequest[] = [];
  await page.route(
    (url) => LNURL_SERVER_HOSTS.includes(url.hostname),
    (route) => route.continue(),
  );
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (!LNURL_SERVER_HOSTS.includes(url.hostname)) return;
    seen.push({
      host: url.hostname,
      path: url.pathname,
      status: response.status(),
      cors: 'access-control-allow-origin' in response.headers(),
    });
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    if (!LNURL_SERVER_HOSTS.includes(url.hostname)) return;
    seen.push({
      host: url.hostname,
      path: url.pathname,
      status: 0,
      cors: false,
      failure: request.failure()?.errorText,
    });
  });
  return seen;
}

/** What a third-party server itself answers for `path`, asked from the tests' process (no browser, no CORS check). */
export async function thirdPartyAnswer(host: string, path: string): Promise<{ status: number; cors: boolean }> {
  const response = await fetch(`${ALICE_URL}/third/${host}${path}`);
  return { status: response.status, cors: response.headers.has('access-control-allow-origin') };
}

/** The invoices Alice's merchant issued for `name` (`shop` or `plain`), newest last. */
export async function merchantInvoices(name: string): Promise<string[]> {
  const list = (await (await fetch(`${ALICE_URL}/merchant/invoices`)).json()) as { name: string; invoice: string }[];
  return list.filter((entry) => entry.name === name).map((entry) => entry.invoice);
}
