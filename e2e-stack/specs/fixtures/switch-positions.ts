import { expect, test, type Page } from '@playwright/test';
import { testSwitch } from './feature-switches';

/**
 * The position of an app switch for the running case, read from the switch set the harness builds with
 * (fixtures/feature-switches.ts) and recorded on the case as the annotation `switch` with `<name>=on|off`. A case that
 * depends on a switch asks here: it runs its function while the switch is on and proves the feature unreachable while
 * it is off; it never skips (CONTRIBUTING.md, "Feature configuration").
 */
export function followAppSwitch(name: string): boolean {
  const on = testSwitch(name);
  test.info().annotations.push({ type: 'switch', description: `${name}=${on ? 'on' : 'off'}` });
  return on;
}

/**
 * The switch `passwordWallet` off: a new wallet with a passkey without PRF gets the answer of a session without keys,
 * no password step shows, and the app asks wallet-api for no seed (CONTRIBUTING.md, "The DFX feature configuration
 * model"). Starts on the passkey login form.
 */
export async function expectNoPasswordWallet(page: Page, walletName: string): Promise<void> {
  const seedRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/v1/wallet/seed') seedRequests.push(request.url());
  });
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByText('This passkey did not unlock the wallet', { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(seedRequests).toEqual([]);
}

/** The switch `walletOfflineView` off: the desk keeps no display copy and shows no offline view when the browser goes offline. */
export async function expectNoOfflineView(page: Page, keptCopy: () => Promise<unknown>): Promise<void> {
  expect(await keptCopy()).toBeUndefined();
  await page.context().setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  // The desk has had the browser's offline event; it still shows no offline view.
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
  await expect(page.getByText(/^Last synchronized on .+/)).toHaveCount(0);
  expect(await keptCopy()).toBeUndefined();
  await page.context().setOffline(false);
}
