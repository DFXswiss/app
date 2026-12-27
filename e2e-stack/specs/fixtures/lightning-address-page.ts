import { expect, type Page } from '@playwright/test';

/**
 * The page /pl shows for the Lightning address of a passkey wallet (src/screens/payment-link.screen.tsx,
 * LightningAddressPage): opened from the QR code of the wallet's Receive screen, `https://<app host>/pl?lightning=` with
 * the LNURL of `https://<address domain>/.well-known/lnurlp/<name>`.
 */

/** The sentence of the page (screens/payment). */
export const LIGHTNING_ADDRESS_HINT = 'Open or paste this address in a Lightning wallet, where you enter the amount.';

/**
 * Records every request of `page` to exactly `host`. Nothing is answered here: a host outside the stack keeps the
 * answer of the `page` fixture (isolateFromExternalHosts), so the list is the proof that the page asked that host
 * nothing.
 */
export function recordRequestsTo(page: Page, host: string): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === host) seen.push(request.url());
  });
  return seen;
}

/**
 * Stands in for the Lightning wallet of the device: `window.open`, through which the page hands the `lightning:` URI to
 * the browser, records the URI instead of leaving the page for an app the test browser does not have.
 */
export async function recordOpenedUris(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const opened: string[] = [];
    (window as unknown as { openedUris: string[] }).openedUris = opened;
    window.open = (url?: string | URL) => {
      opened.push(String(url));
      return null;
    };
  });
}

/**
 * The address page of `address` on `page`, as a visitor uses it: the address and the sentence show (no "Invalid payment
 * link"), Open in a Lightning wallet hands over `lightning:<lnurl>` (needs recordOpenedUris before the page loaded), and
 * Copy address puts the plain address on the clipboard (`copy`: the context may read the clipboard of the page's
 * origin).
 */
export async function expectLightningAddressPage(
  page: Page,
  address: string,
  lnurl: string,
  { copy = true }: { copy?: boolean } = {},
): Promise<void> {
  await expect(page.getByTestId('pl-lightning-address')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('pl-lightning-address-value')).toHaveText(address);
  await expect(page.getByText(LIGHTNING_ADDRESS_HINT, { exact: true })).toBeVisible();
  await expect(page.getByText('Invalid payment link', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Open in a Lightning wallet' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { openedUris?: string[] }).openedUris))
    .toEqual([`lightning:${lnurl}`]);

  if (copy) {
    await page.getByRole('button', { name: 'Copy address' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  }
}
