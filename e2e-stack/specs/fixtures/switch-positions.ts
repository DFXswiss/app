import { expect, type Page } from '@playwright/test';
import { testSwitch } from './feature-switches';
import { switchOn } from './password-wallet';

/**
 * The position of an app switch for the running case, read from the switch set the harness builds with
 * (fixtures/feature-switches.ts) and recorded on the case as the annotation `switch` with `<name>=on|off`, through
 * `switchOn` of fixtures/password-wallet.ts. A case that depends on a switch asks here: it runs its function while the
 * switch is on and proves the feature unreachable while it is off; it never skips, as the cases of the merged business
 * history do (e2e-stack/README.md, "The hosted relying parties"). The wallet-api features follow through
 * `walletApiFeatureOn` of that file, and the password wallet on both sides through its `passwordWalletOn`.
 */
export function followAppSwitch(name: string): boolean {
  return switchOn(name);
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

/**
 * How the title of a case about the app-shell worker begins, by the position of `pwaAppShell` in the switch set of the
 * run: with nothing while the switch is on; while it is off the case proves what holds without the worker instead (none
 * installs, or an offline load fails) or ends before it needs one, so the rest of the title does not hold, and it says so.
 */
export const IF_APP_SHELL = testSwitch('pwaAppShell') ? '' : 'switch pwaAppShell off, instead of: ';
