/**
 * /pl with the Lightning address of a passkey wallet: the QR code of the wallet's Receive screen holds
 * `https://<app host>/pl?lightning=` with the LNURL of `https://<address domain>/.well-known/lnurlp/<name>` (#2327). A
 * phone camera opens that page; it shows the address `name@domain`, Open in a Lightning wallet (the `lightning:` URI of
 * the LNURL) and Copy address, and sends no request: none to the address domain and no payment-link load. Every other
 * foreign or malformed link still ends in "Invalid payment link" without being loaded.
 *
 * The cases run on the builds of the harness as deployed, served on http://localhost (fixtures/hosted-wallet.ts,
 * ensureLocalBuildPage): the DEV build, whose address domain is `dev.dfx.swiss` (LIGHTNING_ADDRESS_DOMAINS of
 * @dfx.swiss/wallet, the source of the Receive screen), and the STG build, which has no address domain. The address is
 * one a wallet could hold (16 hex characters); the page does not ask whether it exists, so no wallet is needed. Case 9
 * of spark-lightning.spec.ts opens the same page from the QR code a registered wallet shows on Receive.
 *
 * The Lightning wallet of the device is the only stand-in: `window.open` records the `lightning:` URI the button hands to
 * the browser (fixtures/lightning-address-page.ts, recordOpenedUris).
 *
 * Owns no route: /pl belongs to payment-links.spec.ts (registry/payment-links.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  expectLightningAddressPage,
  LIGHTNING_ADDRESS_HINT,
  recordOpenedUris,
  recordRequestsTo,
} from './fixtures/lightning-address-page';
import { lnurlEncode } from './fixtures/third-party';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const NAME = '0123456789abcdef';
const DEV_DOMAIN = 'dev.dfx.swiss';
const ADDRESS = `${NAME}@${DEV_DOMAIN}`;
const WELL_KNOWN = `https://${DEV_DOMAIN}/.well-known/lnurlp/${NAME}`;
const STORED_LINK = 'dfx.paymentLinkApiUrl';

async function openPl(page: Page, origin: string, lnurl: string): Promise<void> {
  await allowHostedNames(page);
  await page.goto(`${origin}/pl?lightning=${encodeURIComponent(lnurl)}`);
}

test.describe('/pl with the Lightning address of a passkey wallet', () => {
  test('the DEV build shows the address, opens it in a Lightning wallet and copies it, and asks nothing', async ({
    page,
  }) => {
    const origin = await ensureLocalBuildPage('dev');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await recordOpenedUris(page);
    const domainRequests = recordRequestsTo(page, DEV_DOMAIN);
    const linkLoads: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.includes('/lnurlp/')) linkLoads.push(request.url());
    });
    const lnurl = lnurlEncode(WELL_KNOWN);

    await openPl(page, origin, lnurl);

    await expectLightningAddressPage(page, ADDRESS, lnurl);
    expect(domainRequests).toEqual([]);
    expect(linkLoads).toEqual([]);
    expect(await page.evaluate((key) => window.sessionStorage.getItem(key), STORED_LINK)).toBeNull();
  });

  test('a payment link kept in the session store does not show in place of the address and stays as it was', async ({
    page,
  }) => {
    const origin = await ensureLocalBuildPage('dev');
    const stored = 'https://dev.api.dfx.swiss/v1/lnurlp/pl_e2e_older_link';
    await page.addInitScript(
      ([key, value]) => {
        if (window.sessionStorage.getItem(key) === null) window.sessionStorage.setItem(key, value);
      },
      [STORED_LINK, stored],
    );
    await recordOpenedUris(page);
    const linkLoads: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.includes('/lnurlp/')) linkLoads.push(request.url());
    });
    const lnurl = lnurlEncode(WELL_KNOWN);

    await openPl(page, origin, lnurl);

    await expectLightningAddressPage(page, ADDRESS, lnurl, { copy: false });
    expect(linkLoads).toEqual([]);
    expect(await page.evaluate((key) => window.sessionStorage.getItem(key), STORED_LINK)).toBe(stored);
  });

  for (const [variant, target, host] of [
    ['another host', `https://example.org/.well-known/lnurlp/${NAME}`, 'example.org'],
    ['a look-alike host', `https://dev.dfx.swiss.example.org/.well-known/lnurlp/${NAME}`, 'dev.dfx.swiss.example.org'],
    ['a subdomain', `https://pay.dev.dfx.swiss/.well-known/lnurlp/${NAME}`, 'pay.dev.dfx.swiss'],
    ['http', `http://dev.dfx.swiss/.well-known/lnurlp/${NAME}`, DEV_DOMAIN],
    ['a port', `https://dev.dfx.swiss:8443/.well-known/lnurlp/${NAME}`, DEV_DOMAIN],
    ['credentials', `https://user:pass@dev.dfx.swiss/.well-known/lnurlp/${NAME}`, DEV_DOMAIN],
    ['a query', `${WELL_KNOWN}?amount=1000`, DEV_DOMAIN],
    ['a wrong path', `https://dev.dfx.swiss/lnurlp/${NAME}`, DEV_DOMAIN],
    ['a bad name', 'https://dev.dfx.swiss/.well-known/lnurlp/alice', DEV_DOMAIN],
    ['the domain of production', `https://dfx.swiss/.well-known/lnurlp/${NAME}`, 'dfx.swiss'],
  ] as const) {
    test(`the DEV build ends ${variant} in "Invalid payment link" without a request to it`, async ({ page }) => {
      const origin = await ensureLocalBuildPage('dev');
      const requests = recordRequestsTo(page, host);

      await openPl(page, origin, lnurlEncode(target));

      await expect(page.getByText('Invalid payment link', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('pl-lightning-address')).toHaveCount(0);
      await expect(page.getByText(LIGHTNING_ADDRESS_HINT, { exact: true })).toHaveCount(0);
      expect(requests).toEqual([]);
    });
  }

  test('the DEV build shows the address after each in-app navigation to the link, and none of it elsewhere', async ({
    page,
  }) => {
    const origin = await ensureLocalBuildPage('dev');
    const target = `/pl?lightning=${encodeURIComponent(lnurlEncode(WELL_KNOWN))}`;
    // The navigation of the router's history: no page load, so /pl mounts again on every visit.
    const navigate = (url: string) =>
      page.evaluate((to) => {
        window.history.pushState({}, '', to);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, url);
    let loads = 0;
    await allowHostedNames(page);
    await page.goto(`${origin}/sitemap`);
    await expect(page.getByTestId('pl-lightning-address')).toHaveCount(0);
    page.on('load', () => (loads += 1));

    for (let visit = 0; visit < 6; visit += 1) {
      await navigate(target);
      await expect(page.getByTestId('pl-lightning-address-value')).toHaveJSProperty('textContent', ADDRESS);
      await navigate('/sitemap');
      await expect(page.getByTestId('pl-lightning-address')).toHaveCount(0);
    }
    expect(loads).toBe(0);
  });

  test('the STG build, which has no address domain, ends the link in "Invalid payment link" without a request', async ({
    page,
  }) => {
    const origin = await ensureLocalBuildPage('stg');
    const requests = recordRequestsTo(page, DEV_DOMAIN);

    await openPl(page, origin, lnurlEncode(WELL_KNOWN));

    await expect(page.getByText('Invalid payment link', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('pl-lightning-address')).toHaveCount(0);
    expect(requests).toEqual([]);
  });
});
