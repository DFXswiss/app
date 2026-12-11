/**
 * M-03 part A: the recovery words without wallet-api.
 *
 * The visitor opens /wallet (route owned by auth.spec.ts) in the real frontend, confirms the six warnings, confirms
 * with the passkey and reads the 12 words and the first receive address.
 *
 * First group: every request to `/v1/wallet/*` is refused at the network level (`page.route`), so a green run proves
 * that the export works with wallet-api down and sends it nothing. The cases of the source of truth: export without
 * network, a passkey prompt that ends without a passkey (the browser answers NotAllowedError, as for a closed
 * prompt), and an authenticator without PRF. The voluntary self-check of the words sheet (M-22) runs here as well, with
 * one wrong choice, and sends no request at all. The passkey is Chromium's virtual authenticator with the PRF wrapper of
 * passkey-virtual-authenticator.ts (fixed PRF bytes), or without it for the case without PRF, created in the page
 * before the visit (the visitor's starting state, not the outcome).
 *
 * Second group: against the real wallet-api of the harness (fixtures/passkey-wallet.ts, fixtures/wallet-api.ts). The
 * visitor creates a wallet with a PRF authenticator, ends the session the browser keeps for a reload ("Use another
 * passkey"), wallet-api then becomes unreachable behind front-api, and the login's failure highlights the way to the
 * words; the words, the confirmed first address and the wallet's receive address agree, and the export sends wallet-api
 * nothing.
 *
 * A green run does not prove that a real phone or laptop authenticator returns PRF output, a cancel click in the
 * browser's own passkey dialog, a slow or half-answering wallet-api, or a reload during the outage while the browser
 * still keeps a session (the restore gives up after RESTORE_CHECK_MS and shows the login: unit tests only).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { regtestReceiveAddress } from './fixtures/bip84';
import {
  backToDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet as openWalletWithApi,
  registerWallet,
  signOutWallet,
} from './fixtures/passkey-wallet';
import { whileWalletApiUnreachable } from './fixtures/wallet-api';
import { ensurePasskeyPage, installVirtualPasskey, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

const LINK = 'Emergency: show recovery words';
const SERVICE_DOWN = 'The DFX service is not reachable right now. Your Bitcoin is safe. You can still show your words.';
const COMPARE =
  'Compare this address with the receive address of your wallet. If it is different, these words belong to another passkey.';
const CHECKED = 'This passkey opened this wallet on this device before. This is its first receive address.';

/** Refuses every wallet-api request like a wallet-api that is down, and records each one. */
async function walletApiDown(page: Page): Promise<string[]> {
  const requests: string[] = [];
  await page.route('**/v1/wallet/**', async (route) => {
    requests.push(new URL(route.request().url()).pathname);
    await route.abort('connectionrefused');
  });
  return requests;
}

/**
 * Chromium's virtual authenticator without the PRF wrapper, so the passkey gives no PRF output. Like
 * installVirtualPasskey, the init script keeps the platform report `extension:prf` true (the app checks the browser,
 * not the authenticator) and reports user activation as active.
 */
async function installAuthenticatorWithoutPrf(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const webAuthn = window.PublicKeyCredential as
      { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined;
    const readCapabilities = webAuthn?.getClientCapabilities?.bind(webAuthn);
    if (webAuthn && readCapabilities) {
      webAuthn.getClientCapabilities = async () => ({ ...(await readCapabilities()), 'extension:prf': true });
    }
    try {
      Object.defineProperty(navigator, 'userActivation', {
        configurable: true,
        get: () => ({ isActive: true, hasBeenActive: true }),
      });
    } catch {
      // The click's own activation still applies when the browser refuses the override.
    }
  });
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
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

async function openWallet(page: Page): Promise<void> {
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
}

async function confirmAndReveal(page: Page): Promise<void> {
  await page.getByRole('button', { name: LINK }).click();
  const checkboxes = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  await expect(checkboxes).toHaveCount(6);
  for (let index = 0; index < 6; index += 1) await checkboxes.nth(index).check();
  await page.getByRole('button', { name: 'Show recovery phrase' }).click();
}

async function exportWords(page: Page): Promise<{ words: string[]; address: string }> {
  await confirmAndReveal(page);
  const list = page.getByTestId('passkey-recovery-words');
  await expect(list.locator('li')).toHaveCount(12, { timeout: 20000 });
  const words = (await list.locator('li').allTextContents()).map((text) => text.replace(/^\s*\d+\s*/, '').trim());
  const box = page.getByTestId('passkey-emergency-address');
  await expect(box).toContainText('First receive address');
  // Nothing on this device recorded a seed check for this passkey, so the screen asks to compare the address.
  await expect(box).toContainText(COMPARE);
  const address = (await box.locator('code').textContent())?.trim() ?? '';
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(list).toHaveCount(0);
  return { words, address };
}

async function expectNoWords(page: Page, message: string): Promise<void> {
  await expect(page.getByRole('alert')).toHaveText(message, { timeout: 20000 });
  await expect(page.getByRole('alert')).toBeInViewport();
  await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
  await expect(page.getByTestId('passkey-emergency-address')).toHaveCount(0);
}

test.describe('passkey wallet: recovery words without wallet-api (M-03 part A)', () => {
  test('/wallet shows the 12 words and the first address while wallet-api is down', async ({ page }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const requests = await walletApiDown(page);
    await openWallet(page);
    await passkeyOnDevice(page);

    const first = await exportWords(page);

    expect(first.words).toHaveLength(12);
    for (const word of first.words) expect(word).toMatch(/^[a-z]{3,8}$/);
    // The loc relying party derives regtest addresses (BIP84, receive index 0).
    expect(first.address).toMatch(/^bcrt1q[02-9ac-hj-np-z]{38,58}$/);
    expect(requests, 'the emergency export must not call wallet-api').toEqual([]);

    // The same passkey gives the same words and address again: they come from the passkey, not from a server.
    const second = await exportWords(page);
    expect(second).toEqual(first);
    expect(requests).toEqual([]);
  });

  test('the voluntary self-check of the words sheet (M-22) works in the emergency dialog and sends nothing', async ({
    page,
  }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const walletRequests = await walletApiDown(page);
    await openWallet(page);
    await passkeyOnDevice(page);

    // Requests in flight, followed from here on, so the check starts on a quiet page.
    const inFlight = new Set<object>();
    let lastActivity = Date.now();
    const started = (request: object): void => {
      inFlight.add(request);
      lastActivity = Date.now();
    };
    const ended = (request: object): void => {
      inFlight.delete(request);
      lastActivity = Date.now();
    };
    page.on('request', started);
    page.on('requestfinished', ended);
    page.on('requestfailed', ended);

    await confirmAndReveal(page);
    const items = page.getByTestId('passkey-recovery-words').getByRole('listitem');
    await expect(items).toHaveCount(12, { timeout: 20000 });
    const words = (await items.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim());
    await expect(page.getByTestId('passkey-emergency-address')).toContainText(COMPARE);

    await expect.poll(() => inFlight.size === 0 && Date.now() - lastActivity >= 1_000, { timeout: 30_000 }).toBe(true);
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    await page.getByRole('button', { name: 'Check my words' }).click();
    await expect(page.getByRole('heading', { name: 'Check your words' })).toBeVisible();
    // The words are hidden while the check runs.
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    const check = page.getByTestId('passkey-recovery-check');
    const feedback = page.getByTestId('passkey-recovery-check-feedback');
    const answered = async (legend: string): Promise<void> => {
      await expect(async () => {
        if (await check.isVisible()) expect((await check.locator('legend').innerText()).trim()).not.toBe(legend);
      }).toPass();
    };
    await expect(check).toBeVisible();
    const asked: number[] = [];
    while (await check.isVisible()) {
      const legend = (await check.locator('legend').innerText()).trim();
      const position = Number(/(\d+)/.exec(legend)?.[1]);
      expect(position).toBeGreaterThanOrEqual(1);
      expect(position).toBeLessThanOrEqual(12);
      expect(asked).not.toContain(position);
      const expected = words[position - 1];
      const options = (await check.getByRole('button').allInnerTexts()).map((text) => text.trim());
      expect(options).toContain(expected);
      for (const option of options) expect(words).toContain(option);
      if (asked.length === 0) {
        const wrong = options.find((option) => option !== expected) as string;
        await check.getByRole('button', { name: wrong, exact: true }).click();
        await expect(feedback).toHaveText('That is not right. Look at your paper again.');
        await expect(check.locator('legend')).toHaveText(legend);
      }
      asked.push(position);
      await check.getByRole('button', { name: expected, exact: true }).click();
      await answered(legend);
    }
    expect(asked).toHaveLength(3);
    await expect(page.getByTestId('passkey-recovery-check-passed')).toHaveText(
      'You found every word, but not all at the first try. Correct those words on your paper.',
    );
    expect(requests, 'the self-check must not send anything').toEqual([]);
    expect(walletRequests, 'the emergency export must not call wallet-api').toEqual([]);

    // Back to the same words and their address, then Done closes the sheet without any further step.
    await page.getByRole('button', { name: 'Show the words again' }).click();
    await expect(items).toHaveCount(12);
    expect((await items.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim())).toEqual(words);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Check your words' })).toHaveCount(0);
  });

  test('a login without an answer from wallet-api highlights the way to the words', async ({ page }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const requests = await walletApiDown(page);
    await openWallet(page);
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

  test('a passkey prompt that ends without a passkey shows no words and lets the visitor try again', async ({
    page,
  }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const requests = await walletApiDown(page);
    await openWallet(page);

    // No passkey on this device yet: the browser ends the prompt with NotAllowedError, as for a closed prompt.
    await confirmAndReveal(page);
    await expectNoWords(page, 'The passkey prompt was closed. No words were shown.');

    // With a passkey on the device, the same open sheet reaches the words on the next try.
    await passkeyOnDevice(page);
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByTestId('passkey-recovery-words').locator('li')).toHaveCount(12, { timeout: 20000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test('an authenticator without PRF shows no words', async ({ page }) => {
    await ensurePasskeyPage();
    await installAuthenticatorWithoutPrf(page);
    const requests = await walletApiDown(page);
    await openWallet(page);
    await passkeyOnDevice(page);

    await confirmAndReveal(page);

    await expectNoWords(page, 'This passkey cannot hold a wallet on this device.');
    expect(requests).toEqual([]);
  });
});

test.describe('passkey wallet with wallet-api: the emergency words of a real wallet (M-03 part A)', () => {
  test('wallet-api unreachable at login: the highlighted way shows the words of the wallet the passkey opened', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await installPrfAuthenticator(page);
    await openWalletWithApi(page);
    // The starting state: a wallet the visitor created with this passkey on this device, which also wrote the
    // passkey's seed check address into the device's credential cache.
    await registerWallet(page, 'E2E emergency wallet');
    const address = await openReceiveAddress(page);
    // "Use another passkey" ends the session, so the next load asks for the passkey also where a reload would keep it
    // (here wallet-api's loc environment hands out no reload secret, so this browser keeps nothing anyway).
    await backToDesk(page, 'Receive');
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });

    const walletRequests: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/v1/wallet/')) walletRequests.push(path);
    });

    await whileWalletApiUnreachable(async () => {
      // The login meets front-api's 503 for an unreachable wallet-api: the way to the words is highlighted.
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByText(SERVICE_DOWN)).toBeVisible({ timeout: 30_000 });
      expect(walletRequests.length, 'the login tried wallet-api').toBeGreaterThan(0);

      const before = walletRequests.length;
      await confirmAndReveal(page);
      const list = page.getByTestId('passkey-recovery-words');
      await expect(list.locator('li')).toHaveCount(12, { timeout: 30_000 });
      const mnemonic = (await list.locator('li').allTextContents())
        .map((text) => text.replace(/^\s*\d+\s*/, '').trim())
        .join(' ');
      const box = page.getByTestId('passkey-emergency-address');
      // The cache entry of this passkey holds the seed check address of the wallet it opened: confirmed, not compared.
      await expect(box).toContainText(CHECKED);
      expect((await box.locator('code').textContent())?.trim()).toBe(address);
      // Computed here from the words alone: the first receive address of BIP-84 account 0 on regtest.
      expect(regtestReceiveAddress(mnemonic, 0)).toBe(address);
      expect(walletRequests, 'the emergency export must not call wallet-api').toHaveLength(before);
    });
  });
});
