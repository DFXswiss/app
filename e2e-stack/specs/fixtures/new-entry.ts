import { expect, type Page } from '@playwright/test';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from '../passkey-virtual-authenticator';
import { followSwitch } from './follow-switch';
import { expectUnknownPage } from './switch-off';

/** /wallet/new shows what the app shows for a path it does not know (featureRoute of src/App.tsx), no welcome step. */
async function expectNoNewEntry(page: Page): Promise<void> {
  await ensurePasskeyPage();
  await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/new');
  await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toHaveCount(0);
}

/**
 * Follows the app switch walletNewEntry in the switch set of the run (followSwitch, recorded on the case). While it is
 * off, /wallet/new is no route (expectNoNewEntry) and the page created no passkey; it returns false and the case ends
 * there. `on` and `proof` are parameters only for the unit test, which tests both positions without a browser.
 */
export async function newEntryOn(
  page: Page,
  device: { createdCredentialIds(): readonly string[] },
  on = followSwitch('walletNewEntry'),
  proof = expectNoNewEntry,
): Promise<boolean> {
  if (on) return true;
  await proof(page);
  expect(device.createdCredentialIds(), 'passkeys created on /wallet/new while it is no route').toEqual([]);
  return false;
}
