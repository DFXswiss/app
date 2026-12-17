/**
 * Wallet login with the switch walletLoginResilience (test switch set: on) — owns the functions of the browser wallet
 * screen (connect-injected.tsx) and of the bounded common connect path (connect-base.tsx) a visitor uses: the choice
 * between several wallets that announce themselves by EIP-6963, Try again after a pending request, Change wallet,
 * Cancel on a waiting screen, the wallet chosen again after a reload (and none while two wallets share the session's
 * address), and Cancel under the signing hint of another wallet.
 *
 * The browser drives the real frontend through the real front-api, API and database; the injected wallets stand in for
 * the wallet extensions, external providers (fixtures/injected-wallet.ts).
 */

import type { Page } from '@playwright/test';
import { expect, normPath, queryOne, test, testWallet, waitForRow } from './fixtures';
import { testSwitch } from './fixtures/feature-switches';
import {
  AnnouncedWallet,
  injectAnnouncedWallets,
  neverAnswered,
  recordAuthAndErrorReports,
  walletAnswers,
  WalletAnswer,
} from './fixtures/injected-wallet';

test.skip(!testSwitch('walletLoginResilience'), 'the browser wallet screen exists only with walletLoginResilience on');

type Wallet = { address: string; privateKey: string };

function signingWallet(
  uuid: string,
  name: string,
  rdns: string,
  wallet: Wallet,
  overrides: Partial<Record<string, () => WalletAnswer | Promise<WalletAnswer>>> = {},
): AnnouncedWallet {
  const answers = walletAnswers(wallet, {
    connected: () => true,
    requestAccounts: () => ({ result: [wallet.address] }),
  });
  return {
    uuid,
    name,
    rdns,
    answer: (method, params) => overrides[method]?.() ?? answers(method, params),
  };
}

async function openBrowserWallet(page: Page): Promise<void> {
  await page.goto('/login?blockchain=Ethereum');
  await page.waitForLoadState('networkidle');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
  await page.locator('[data-dfx-tile="metamask"]').click();
}

async function userOf(address: string): Promise<{ id: number } | undefined> {
  return queryOne<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [address]);
}

test.describe('browser wallet login', () => {
  test('several wallets: no wallet is asked before the choice, and the chosen one signs in', async ({ page }) => {
    test.setTimeout(90000);

    const metaMask = testWallet(63);
    const rabby = testWallet(64);
    const calls = await injectAnnouncedWallets(page, [
      signingWallet('mm', 'MetaMask', 'io.metamask', metaMask),
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby),
    ]);

    await openBrowserWallet(page);
    await expect(page.getByRole('heading', { name: 'Choose your wallet' })).toBeVisible({ timeout: 20000 });
    expect(calls.mm).toEqual([]);
    expect(calls.rb).toEqual([]);

    await page.getByRole('button', { name: /Rabby Wallet/ }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
    expect(await userOf(metaMask.address)).toBeUndefined();
    expect(calls.mm).toEqual([]);
    expect(calls.rb).toEqual(expect.arrayContaining(['eth_requestAccounts', 'personal_sign']));
  });

  test('a request still open in the wallet shows the pending hint, and Try again signs in', async ({ page }) => {
    test.setTimeout(90000);

    const rabby = testWallet(65);
    let isPending = true;
    await injectAnnouncedWallets(page, [
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby, {
        eth_requestAccounts: () =>
          isPending
            ? { error: { code: -32002, message: 'Already processing eth_requestAccounts. Please wait.' } }
            : { result: [rabby.address] },
      }),
    ]);

    await openBrowserWallet(page);
    await expect(page.getByText('Please confirm or close the pending request in your wallet.')).toBeVisible({
      timeout: 20000,
    });
    expect(await userOf(rabby.address)).toBeUndefined();

    isPending = false;
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
  });

  test('Change wallet while one waits shows the choice again, and the other wallet signs in', async ({ page }) => {
    test.setTimeout(90000);

    const metaMask = testWallet(66);
    const rabby = testWallet(67);
    const calls = await injectAnnouncedWallets(page, [
      signingWallet('mm', 'MetaMask', 'io.metamask', metaMask, { eth_requestAccounts: neverAnswered }),
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby),
    ]);

    await openBrowserWallet(page);
    await page.getByRole('button', { name: /MetaMask/ }).click();
    await expect(page.getByText('Please confirm the connection in MetaMask.')).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Change wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Choose your wallet' })).toBeVisible();
    await page.getByRole('button', { name: /Rabby Wallet/ }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
    expect(await userOf(metaMask.address)).toBeUndefined();
    expect(calls.mm).toEqual(['eth_requestAccounts']);
  });

  test('Cancel on the waiting screen goes back to the selection and signs nothing in', async ({ page }) => {
    test.setTimeout(90000);

    const rabby = testWallet(68);
    const signature: { release?: () => void } = {};
    await injectAnnouncedWallets(page, [
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby, {
        personal_sign: () =>
          new Promise<WalletAnswer>((resolve) => {
            signature.release = () => resolve({ result: `0x${'ab'.repeat(65)}` });
          }),
      }),
    ]);
    const sent = recordAuthAndErrorReports(page);

    await openBrowserWallet(page);
    await expect(page.getByText('Please sign the message in Rabby Wallet.')).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    // the late signature reaches nothing
    signature.release?.();
    await page.waitForTimeout(2000);
    expect(sent).toEqual([]);
    expect(await userOf(rabby.address)).toBeUndefined();
    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
  });
});

test.describe('the chosen wallet after a reload', () => {
  // Signs in with Rabby out of two announced wallets, then reloads the page and opens the sell form, which reads the
  // wallet. Returns the methods each wallet was asked after the reload.
  async function reloadAfterRabbyLogin(page: Page, metaMaskShares: boolean): Promise<Record<string, string[]>> {
    const rabby = testWallet(metaMaskShares ? 70 : 69);
    const metaMask = metaMaskShares ? rabby : testWallet(71);
    const calls = await injectAnnouncedWallets(page, [
      signingWallet('mm', 'MetaMask', 'io.metamask', metaMask),
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby),
    ]);

    await openBrowserWallet(page);
    await page.getByRole('button', { name: /Rabby Wallet/ }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');

    const before = { mm: calls.mm.length, rb: calls.rb.length };
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.goto('/sell?asset-in=ETH&asset-out=CHF');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(3000);
    return { mm: calls.mm.slice(before.mm), rb: calls.rb.slice(before.rb) };
  }

  test('the one wallet that shares the session address is chosen again; the other gets no request', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const after = await reloadAfterRabbyLogin(page, false);

    // the restore reads the accounts each wallet already shares (no window opens); only the session's wallet goes on
    expect(after.mm.every((method) => method === 'eth_accounts')).toBe(true);
    expect(after.rb).toContain('eth_accounts');
  });

  test('two wallets that share the session address: neither is chosen by order, both get no request', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const after = await reloadAfterRabbyLogin(page, true);

    expect(after.mm.every((method) => method === 'eth_accounts')).toBe(true);
    expect(after.rb.every((method) => method === 'eth_accounts')).toBe(true);
  });
});

test.describe('the bounded common connect path', () => {
  test('Cancel under the signing hint of another wallet goes back and signs nothing in', async ({ page }) => {
    test.setTimeout(90000);

    // A Phantom that connects at once and never answers the signature request.
    await page.addInitScript(() => {
      const key = '11111111111111111111111111111112';
      (window as unknown as { phantom: unknown }).phantom = {
        solana: {
          isPhantom: true,
          isConnected: false,
          publicKey: null,
          connect() {
            const bytes = new Uint8Array(32);
            bytes[31] = 1;
            const publicKey = { toBase58: () => key, toBytes: () => bytes, toString: () => key };
            (this as { publicKey: unknown; isConnected: boolean }).publicKey = publicKey;
            (this as { isConnected: boolean }).isConnected = true;
            return Promise.resolve({ publicKey });
          },
          signMessage: () => new Promise(() => undefined),
          disconnect: () => Promise.resolve(),
          on: () => undefined,
          off: () => undefined,
          removeListener: () => undefined,
        },
      };
    });
    const sent = recordAuthAndErrorReports(page);

    await page.goto('/login/wallet');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="phantom-sol"]').click();

    const cancel = page.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeVisible({ timeout: 30000 });
    await cancel.click();

    await expect(page.locator('[data-dfx-tile="phantom-sol"]')).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(2000);
    expect(sent).toEqual([]);
  });
});
