/**
 * M-03 part A: the recovery words without wallet-api.
 *
 * The visitor opens /wallet (route owned by auth.spec.ts) in the real frontend with a passkey already on the
 * device, confirms the six warnings, confirms with the passkey and reads the 12 words and the first receive
 * address. This stack does not start wallet-api, and every request to `/v1/wallet/*` is refused at the network
 * level here as well, so a green run proves that the export reaches the words with wallet-api down and sends it
 * nothing. The passkey itself is Chromium's virtual authenticator with the PRF wrapper of
 * passkey-virtual-authenticator.ts (fixed PRF bytes), and the passkey is created in the page before the visit
 * (the visitor's starting state, not the outcome). A green run does not prove that a real authenticator returns
 * PRF output, nor which words a real passkey derives.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { ensurePasskeyPage, installVirtualPasskey, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

const LINK = 'Emergency: show recovery words';
const SERVICE_DOWN = 'The DFX service is not reachable right now. Your Bitcoin is safe. You can still show your words.';

/** Refuses every wallet-api request like a wallet-api that is down, and records each one. */
async function walletApiDown(page: Page): Promise<string[]> {
  const requests: string[] = [];
  await page.route('**/v1/wallet/**', async (route) => {
    requests.push(new URL(route.request().url()).pathname);
    await route.abort('connectionrefused');
  });
  return requests;
}

/** The passkey this device already holds for the loc relying party (created before the visit). */
async function passkeyOnDevice(page: Page): Promise<void> {
  const created = await page.evaluate(async () => {
    const credential = (await navigator.credentials.create({
      publicKey: {
        rp: { id: 'localhost', name: 'DFX' },
        user: { id: new Uint8Array(16).fill(5), name: 'DFX Wallet emergency', displayName: 'DFX Wallet emergency' },
        challenge: new Uint8Array(32).fill(1),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      },
    })) as PublicKeyCredential | null;
    return credential?.id ?? null;
  });
  expect(created, 'the virtual authenticator must hold a passkey before the visit').toBeTruthy();
}

async function exportWords(page: Page): Promise<{ words: string[]; address: string }> {
  await page.getByRole('button', { name: LINK }).click();
  const checkboxes = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  await expect(checkboxes).toHaveCount(6);
  for (let index = 0; index < 6; index += 1) await checkboxes.nth(index).check();
  await page.getByRole('button', { name: 'Show recovery phrase' }).click();

  const list = page.getByTestId('passkey-recovery-words');
  await expect(list.locator('li')).toHaveCount(12, { timeout: 20000 });
  const words = (await list.locator('li').allTextContents()).map((text) => text.replace(/^\s*\d+\s*/, '').trim());
  const address = (await page.getByTestId('passkey-emergency-address').locator('code').textContent())?.trim() ?? '';
  await expect(page.getByTestId('passkey-emergency-address')).toContainText('First receive address');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(list).toHaveCount(0);
  return { words, address };
}

test.describe('passkey wallet: recovery words without wallet-api (M-03 part A)', () => {
  test('/wallet shows the 12 words and the first address while wallet-api is down', async ({ page }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const requests = await walletApiDown(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await expect(page.getByText('Log in with your device')).toBeVisible({ timeout: 20000 });
    await passkeyOnDevice(page);

    const first = await exportWords(page);

    expect(first.words).toHaveLength(12);
    for (const word of first.words) expect(word).toMatch(/^[a-z]{3,8}$/);
    // The loc relying party derives regtest addresses (BIP84, receive index 0).
    expect(first.address).toMatch(/^bcrt1q[02-9ac-hj-np-z]{38,58}$/);
    // Nothing on this device remembered the wallet, so the screen asks to compare the address.
    expect(requests, 'the emergency export must not call wallet-api').toEqual([]);

    // The same passkey gives the same words and address again: they come from the passkey, not from a server.
    const second = await exportWords(page);
    expect(second).toEqual(first);
    expect(requests).toEqual([]);
  });

  test('a login without an answer from wallet-api highlights the way to the words', async ({ page }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const requests = await walletApiDown(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await expect(page.getByText('Log in with your device')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(SERVICE_DOWN)).toHaveCount(0);

    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(page.getByText(SERVICE_DOWN)).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: LINK })).toBeVisible();
    expect(requests.length, 'the login tried wallet-api').toBeGreaterThan(0);

    // The highlighted link leads to the same words.
    await passkeyOnDevice(page);
    const before = requests.length;
    const { words, address } = await exportWords(page);
    expect(words).toHaveLength(12);
    expect(address).toMatch(/^bcrt1q/);
    expect(requests).toHaveLength(before);
  });
});
