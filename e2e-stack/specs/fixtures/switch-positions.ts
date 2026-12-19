import { expect, type Page } from '@playwright/test';

/**
 * Proofs of an off position shared by the offline cases. A case that depends on a switch follows it with followSwitch
 * of fixtures/feature-switches.ts (the switch set of the run, recorded on the case as the annotation `switch`): it runs
 * its function while the switch is on and proves the off position here while it is off; it never skips
 * (e2e-stack/README.md, "The hosted relying parties"). The wallet-api features follow through `walletApiFeatureOn` of
 * fixtures/password-wallet.ts, and the password wallet on both sides through its `passwordWalletOn`.
 */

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
