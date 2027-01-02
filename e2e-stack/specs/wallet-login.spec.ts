/**
 * Wallet login with the switch walletLoginResilience (followed in the switch set of the run and recorded on every case;
 * while it is off each case proves the earlier screens and path instead, browserWalletScreenOn and boundedPathOn, and
 * ends) — owns the functions of the browser wallet
 * screen (connect-injected.tsx) and of the bounded common connect path (connect-base.tsx) a visitor uses: the choice
 * between several wallets that announce themselves by EIP-6963, Try again after a pending request, Change wallet,
 * Cancel on a waiting screen, the wallet chosen again after a reload (and none while two wallets share the session's
 * address), Cancel under the signing hint of another wallet, and the text of a signature or a network change that
 * ran out of time, with Try again after it, one Rabby behind two objects listed once, a DFX API that cannot be reached
 * named as such, a signature request of the page before a reload named before a second one, and a signature the
 * wallet has not authorized explained with Connect again (#2225).
 *
 * The browser drives the real frontend through the real front-api, API and database; the injected wallets stand in for
 * the wallet extensions, external providers (fixtures/injected-wallet.ts).
 *
 * Wallet indices 8600004–8600005 belong to metrics and 8600001–8600003 plus 8600006–8600014 and 8600016–8600021 to
 * wallet-login.spec.ts; 8600015 is kept for the swap case of #2261.
 */

import type { Page } from '@playwright/test';
import { expect, normPath, queryOne, test, testWallet, waitForRow } from './fixtures';
import { createBankAccount, createUser, TEST_IBAN } from './fixtures/factories';
import { followSwitch } from './fixtures/follow-switch';
import {
  AnnouncedWallet,
  injectAnnouncedWallets,
  neverAnswered,
  recordAuthAndErrorReports,
  walletAnswers,
  WalletAnswer,
} from './fixtures/injected-wallet';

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

/**
 * Follows the switch walletLoginResilience in the switch set of the run (followSwitch, recorded on the case); call it
 * first in a case, on a fresh page. While it is on the case goes on. While it is off the browser wallet screen
 * (connect-injected.tsx) does not exist and the MetaMask tile opens the earlier screen, which asks only
 * `window.ethereum` (connect-metamask.tsx, injectedProvider of injected-provider.ts): two wallets that announce
 * themselves by EIP-6963, with no `window.ethereum`, are offered no choice, neither is asked anything, and nothing signs
 * in with the wallet of `walletIndex`. It returns false and the case ends there.
 */
async function browserWalletScreenOn(page: Page, walletIndex: number): Promise<boolean> {
  if (followSwitch('walletLoginResilience')) return true;
  const wallet = testWallet(walletIndex);
  const calls = await injectAnnouncedWallets(page, [
    signingWallet('mm', 'MetaMask', 'io.metamask', wallet),
    signingWallet('rb', 'Rabby Wallet', 'io.rabby', wallet),
  ]);
  const sent = recordAuthAndErrorReports(page);
  await openBrowserWallet(page);
  await page.waitForTimeout(2000);
  await expect(page.getByRole('heading', { name: 'Choose your wallet' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Rabby Wallet/ })).toHaveCount(0);
  expect(calls.mm).toEqual([]);
  expect(calls.rb).toEqual([]);
  expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
  expect(await userOf(wallet.address)).toBeUndefined();
  return false;
}

test.describe('browser wallet login', () => {
  test('several wallets: no wallet is asked before the choice, and the chosen one signs in', async ({ page }) => {
    test.setTimeout(90000);

    if (!(await browserWalletScreenOn(page, 8600006))) return;
    const metaMask = testWallet(8600006);
    const rabby = testWallet(8600007);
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

    if (!(await browserWalletScreenOn(page, 8600008))) return;
    const rabby = testWallet(8600008);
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

    if (!(await browserWalletScreenOn(page, 8600009))) return;
    const metaMask = testWallet(8600009);
    const rabby = testWallet(8600010);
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

    if (!(await browserWalletScreenOn(page, 8600011))) return;
    const rabby = testWallet(8600011);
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

// #2225, findings 1, 3 and 4: one wallet behind two objects is one entry, a DFX API that cannot be reached is no offline
// browser, and a signature request of the page before a reload is named before a second one is sent.
test.describe('the remaining findings of #2225', () => {
  test('Rabby alone with a second object on window.ethereum is one wallet: no choice, and it signs in', async ({
    page,
  }) => {
    test.setTimeout(90000);

    if (!(await browserWalletScreenOn(page, 8600016))) return;
    const rabby = testWallet(8600016);
    const calls = await injectAnnouncedWallets(page, [
      { ...signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby), legacyFlags: { isRabby: true, isMetaMask: true } },
    ]);

    await openBrowserWallet(page);
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
    expect(await page.getByRole('heading', { name: 'Choose your wallet' }).count()).toBe(0);
    // the announced provider did the login; the second object was never asked
    expect(calls.rb).toEqual(expect.arrayContaining(['eth_requestAccounts', 'personal_sign']));
    expect(calls.rb.filter((method) => method.startsWith('legacy:'))).toEqual([]);
    // the screen did not start over after the sign-in (one account request)
    expect(calls.rb.filter((method) => method === 'eth_requestAccounts')).toHaveLength(1);
  });

  for (const { step, blocked } of [
    { step: 'before the signature', blocked: '**/v1/auth/signMessage*' },
    { step: 'after the signature', blocked: '**/v1/auth' },
  ]) {
    test(`a DFX API that cannot be reached ${step} is named as such, not offline, and Try again signs in`, async ({
      page,
    }) => {
      test.setTimeout(90000);

      const walletIndex = step.startsWith('before') ? 8600017 : 8600018;
      if (!(await browserWalletScreenOn(page, walletIndex))) return;
      const rabby = testWallet(walletIndex);
      await injectAnnouncedWallets(page, [signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby)]);
      // the request fails at the network level while the browser stays online, as with an outage or a blocked host
      await page.route(blocked, (route) => route.abort('connectionfailed'));

      await openBrowserWallet(page);
      const alert = page.getByRole('alert');
      // Before the signature the failed request is the read of the sign message, which the app asks again with waits
      // of 30 seconds in all (src/util/retried-read.util.ts) unless the deadline of its step ends the sign-in first.
      // The waits pass in real time: a moved clock would also pass the deadlines of the wallet's own steps.
      await expect(alert).toContainText('DFX cannot be reached right now. Please try again in a moment.', {
        timeout: 45000,
      });
      await expect(alert).not.toContainText(/offline|internet connection/i);
      expect(await page.evaluate(() => navigator.onLine)).toBe(true);
      expect(await userOf(rabby.address)).toBeUndefined();

      await page.unroute(blocked);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
      await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
    });
  }

  test('a signature request of the page before a reload is named first; Continue sends one new request', async ({
    page,
  }) => {
    test.setTimeout(120000);

    if (!(await browserWalletScreenOn(page, 8600019))) return;
    const rabby = testWallet(8600019);
    let answersSignature = false;
    const answers = walletAnswers(rabby, {
      connected: () => true,
      requestAccounts: () => ({ result: [rabby.address] }),
    });
    const calls = await injectAnnouncedWallets(page, [
      {
        uuid: 'rb',
        name: 'Rabby Wallet',
        rdns: 'io.rabby',
        answer: (method, params) =>
          method === 'personal_sign' && !answersSignature ? neverAnswered() : answers(method, params),
      },
    ]);
    const sent = recordAuthAndErrorReports(page);

    await openBrowserWallet(page);
    await expect(page.getByText('Please sign the message in Rabby Wallet.')).toBeVisible({ timeout: 20000 });
    await page.reload();
    await openBrowserWallet(page);

    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Signature request still open', { timeout: 20000 });
    await expect(alert).toContainText(
      'Before the page was reloaded, a signature request was sent to Rabby Wallet. It may still be open there.',
    );
    // no second signature request and no sign-in while the visitor has not decided
    expect(calls.rb.filter((method) => method === 'personal_sign')).toHaveLength(1);
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);

    answersSignature = true;
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
    expect(calls.rb.filter((method) => method === 'personal_sign')).toHaveLength(2);
  });

  // #2225 follow-up, MetaMask 13.61 on DEV: a network the wallet adds for the site is granted without the site's
  // account, so the signature there fails at once with 4100. The wallet here refuses the signature the same way until
  // the account is confirmed again with wallet_requestPermissions.
  function metaMaskRefusingSigning(wallet: Wallet, confirmation: () => WalletAnswer): AnnouncedWallet {
    let isAuthorized = false;
    const answers = walletAnswers(wallet, {
      connected: () => true,
      requestAccounts: () => ({ result: [wallet.address] }),
      sign: () =>
        isAuthorized
          ? undefined
          : {
              error: {
                code: 4100,
                message: 'The requested account and/or method has not been authorized by the user.',
              },
            },
    });
    return {
      uuid: 'mm',
      name: 'MetaMask',
      rdns: 'io.metamask',
      answer: (method, params) => {
        if (method !== 'wallet_requestPermissions') return answers(method, params);
        const answer = confirmation();
        if ('result' in answer) isAuthorized = true;
        return answer;
      },
    };
  }

  const NOT_AUTHORIZED =
    'MetaMask has not allowed DFX to use your account on Ethereum. Connect MetaMask again and confirm your account, then sign the message.';

  test('a signature the wallet has not authorized is explained; Connect again confirms the account and signs in once', async ({
    page,
  }) => {
    test.setTimeout(120000);

    if (!(await browserWalletScreenOn(page, 8600020))) return;
    const metaMask = testWallet(8600020);
    const calls = await injectAnnouncedWallets(page, [
      metaMaskRefusingSigning(metaMask, () => ({ result: [{ parentCapability: 'eth_accounts' }] })),
    ]);
    const sent = recordAuthAndErrorReports(page);

    await openBrowserWallet(page);
    await expect(page.getByRole('alert')).toContainText(NOT_AUTHORIZED, { timeout: 20000 });
    await expect(page.getByText(/has not been authorized/)).toHaveCount(0);
    await page.waitForTimeout(1000);
    // nothing is asked again and nothing signs in before the visitor decides
    expect(calls.mm.filter((method) => method === 'personal_sign')).toHaveLength(1);
    expect(calls.mm).not.toContain('wallet_requestPermissions');
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
    expect(await userOf(metaMask.address)).toBeUndefined();

    await page.getByRole('button', { name: 'Connect MetaMask again' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [metaMask.address]);
    expect(calls.mm.filter((method) => method === 'wallet_requestPermissions')).toHaveLength(1);
    expect(calls.mm.filter((method) => method === 'personal_sign')).toHaveLength(2);
    expect(sent.filter((path) => path.endsWith('/auth'))).toHaveLength(1);
  });

  test('a rejected confirmation after a signature the wallet has not authorized goes back without a sign-in', async ({
    page,
  }) => {
    test.setTimeout(120000);

    if (!(await browserWalletScreenOn(page, 8600021))) return;
    const metaMask = testWallet(8600021);
    const calls = await injectAnnouncedWallets(page, [
      metaMaskRefusingSigning(metaMask, () => ({ error: { code: 4001, message: 'User rejected the request.' } })),
    ]);
    const sent = recordAuthAndErrorReports(page);

    await openBrowserWallet(page);
    await expect(page.getByRole('alert')).toContainText(NOT_AUTHORIZED, { timeout: 20000 });
    await page.getByRole('button', { name: 'Connect MetaMask again' }).click();

    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(1000);
    expect(calls.mm.filter((method) => method === 'personal_sign')).toHaveLength(1);
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
    expect(await userOf(metaMask.address)).toBeUndefined();
  });
});

// #2225: a deadline that runs out names the request still open in the wallet. The signature and the network change
// keep the wallet open with that request, so the text asks to confirm or reject it, never to unlock the wallet; Try
// again then signs in. The browser clock runs past the deadline of the phase (DEFAULT_WALLET_LOGIN_DEADLINES, 120 s
// each); the API's clock stays where it is.
test.describe('a wallet that does not answer in time', () => {
  test('a signature left open shows the signature text, and Try again signs in', async ({ page }) => {
    test.setTimeout(90000);

    if (!(await browserWalletScreenOn(page, 8600012))) return;
    const rabby = testWallet(8600012);
    let answersSignature = false;
    const answers = walletAnswers(rabby, {
      connected: () => true,
      requestAccounts: () => ({ result: [rabby.address] }),
    });
    const calls = await injectAnnouncedWallets(page, [
      {
        uuid: 'rb',
        name: 'Rabby Wallet',
        rdns: 'io.rabby',
        answer: (method, params) =>
          method === 'personal_sign' && !answersSignature ? neverAnswered() : answers(method, params),
      },
    ]);
    const sent = recordAuthAndErrorReports(page);
    await page.clock.install();

    await openBrowserWallet(page);
    await expect(page.getByText('Please sign the message in Rabby Wallet.')).toBeVisible({ timeout: 20000 });
    await page.clock.fastForward(121_000);

    await expect(
      page.getByText(
        'Rabby Wallet did not answer in time. Open Rabby Wallet and confirm or reject the signature request, then try again.',
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/check that it is unlocked/)).toHaveCount(0);
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
    expect(await userOf(rabby.address)).toBeUndefined();

    answersSignature = true;
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
    expect(calls.rb.filter((method) => method === 'personal_sign')).toHaveLength(2);
  });

  test('a network change left open shows the network text, and Try again signs in', async ({ page }) => {
    test.setTimeout(90000);

    if (!(await browserWalletScreenOn(page, 8600013))) return;
    const rabby = testWallet(8600013);
    let chainId = '0x89';
    let answersSwitch = false;
    const calls = await injectAnnouncedWallets(page, [
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby, {
        eth_chainId: () => ({ result: chainId }),
        wallet_switchEthereumChain: () => {
          if (!answersSwitch) return neverAnswered();
          chainId = '0x1';
          return { result: null };
        },
      }),
    ]);
    await page.clock.install();

    await openBrowserWallet(page);
    await expect.poll(() => calls.rb.includes('wallet_switchEthereumChain'), { timeout: 20000 }).toBe(true);
    await expect(page.getByText(/Please confirm the switch to .+ in Rabby Wallet\./)).toBeVisible({ timeout: 20000 });
    await page.clock.fastForward(121_000);

    await expect(
      page.getByText(
        'Rabby Wallet did not answer in time. Open Rabby Wallet and confirm or reject the network change, then try again.',
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/check that it is unlocked/)).toHaveCount(0);
    expect(calls.rb).not.toContain('personal_sign');
    expect(await userOf(rabby.address)).toBeUndefined();

    answersSwitch = true;
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
  });

  test('a network to add left open shows the network text, and Try again signs in', async ({ page }) => {
    test.setTimeout(90000);

    // The wallet does not know the network (4902 on the switch) and leaves the request to add it open.
    if (!(await browserWalletScreenOn(page, 8600014))) return;
    const rabby = testWallet(8600014);
    let chainId = '0x89';
    let answersAdd = false;
    const calls = await injectAnnouncedWallets(page, [
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby, {
        eth_chainId: () => ({ result: chainId }),
        wallet_switchEthereumChain: () =>
          chainId === '0x1' ? { result: null } : { error: { code: 4902, message: 'Unrecognized chain ID.' } },
        wallet_addEthereumChain: () => {
          if (!answersAdd) return neverAnswered();
          chainId = '0x1';
          return { result: null };
        },
      }),
    ]);
    await page.clock.install();

    await openBrowserWallet(page);
    await expect.poll(() => calls.rb.includes('wallet_addEthereumChain'), { timeout: 20000 }).toBe(true);
    await expect(page.getByText(/Please confirm adding .+ in Rabby Wallet\./)).toBeVisible({ timeout: 20000 });
    await page.clock.fastForward(121_000);

    await expect(
      page.getByText(
        'Rabby Wallet did not answer in time. Open Rabby Wallet and confirm or reject the network change, then try again.',
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/check that it is unlocked/)).toHaveCount(0);
    expect(calls.rb).not.toContain('personal_sign');
    expect(await userOf(rabby.address)).toBeUndefined();

    answersAdd = true;
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [rabby.address]);
  });
});

test.describe('the chosen wallet after a reload', () => {
  const SENT_TX_HASH = `0x${'ab'.repeat(32)}`;

  // A mined receipt for `hash`, the answer a chain node gives once the transaction is in a block.
  function minedReceipt(hash: string, from: string): WalletAnswer {
    return {
      result: {
        transactionHash: hash,
        transactionIndex: '0x0',
        blockHash: `0x${'cd'.repeat(32)}`,
        blockNumber: '0x1',
        from,
        to: null,
        cumulativeGasUsed: '0x5208',
        gasUsed: '0x5208',
        effectiveGasPrice: '0x3b9aca00',
        contractAddress: null,
        logs: [],
        logsBloom: `0x${'00'.repeat(256)}`,
        status: '0x1',
        type: '0x2',
      },
    };
  }

  // A sell-ready account (KYC 50 with a bank account) whose address Rabby holds; MetaMask holds the same address or
  // another one. Signs in with Rabby out of the two announced wallets, reloads the page, opens the sell form and clicks
  // "Complete transaction in your wallet", which asks the wallet the session's choice now names. Returns the methods
  // each wallet was asked after the reload, read live. See the wallet indices in the file header.
  async function sellAfterReload(
    page: Page,
    tag: string,
    metaMaskShares: boolean,
  ): Promise<{ after: (uuid: 'mm' | 'rb') => string[] }> {
    const walletIndex = metaMaskShares ? 8600002 : 8600001;
    const user = await createUser({ walletIndex, tag, kycLevel: 50, completePersonalData: true, language: 'EN' });
    await createBankAccount(user.jwt, { iban: TEST_IBAN, label: 'Wallet login reload BA' });
    const rabby = testWallet(walletIndex);
    const metaMask = metaMaskShares ? rabby : testWallet(8600003);
    const sending = (wallet: Wallet) => ({
      eth_sendTransaction: () => ({ result: SENT_TX_HASH }),
      eth_getTransactionReceipt: () => minedReceipt(SENT_TX_HASH, wallet.address),
      wallet_switchEthereumChain: () => ({ result: null }),
    });
    const calls = await injectAnnouncedWallets(page, [
      signingWallet('mm', 'MetaMask', 'io.metamask', metaMask, sending(metaMask)),
      signingWallet('rb', 'Rabby Wallet', 'io.rabby', rabby, sending(rabby)),
    ]);

    await openBrowserWallet(page);
    await page.getByRole('button', { name: /Rabby Wallet/ }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await page.waitForLoadState('networkidle');

    const before = { mm: calls.mm.length, rb: calls.rb.length };
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.goto('/sell?asset-in=ETH&asset-out=CHF&amount-in=0.1');
    const complete = page.getByRole('button', { name: 'Complete transaction in your wallet' });
    await expect(complete).toBeEnabled({ timeout: 30000 });
    await complete.click();
    return { after: (uuid) => calls[uuid].slice(before[uuid]) };
  }

  test('the one wallet that shares the session address is chosen again and gets the transaction', async ({ page }) => {
    test.setTimeout(150000);

    if (!(await browserWalletScreenOn(page, 8600001))) return;
    const { after } = await sellAfterReload(page, 'wallet-login-reload-one', false);

    await expect.poll(() => after('rb').includes('eth_sendTransaction'), { timeout: 30000 }).toBe(true);
    await expect(page.getByText('Nice! You are all set! Give us a minute to handle your transaction.')).toBeVisible({
      timeout: 15000,
    });
    // MetaMask was only read silently by the restore: no window, no transaction
    expect(after('mm').every((method) => method === 'eth_accounts')).toBe(true);
  });

  test('two wallets that share the session address: no wallet is taken, the visitor is asked to choose', async ({
    page,
  }) => {
    test.setTimeout(150000);

    if (!(await browserWalletScreenOn(page, 8600002))) return;
    const { after } = await sellAfterReload(page, 'wallet-login-reload-both', true);

    await expect(
      page.getByText(
        'Several wallets in this browser could belong to this session. Sign in again and choose your wallet.',
      ),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(/Click Retry to see the deposit address for manual transfer/)).toHaveCount(0);
    expect(after('mm').every((method) => method === 'eth_accounts')).toBe(true);
    expect(after('rb').every((method) => method === 'eth_accounts')).toBe(true);
  });
});

test.describe('the bounded common connect path', () => {
  const address = '11111111111111111111111111111112';

  test.beforeEach(async ({ page }) => {
    // The first signature can arrive late. Subsequent requests stay open.
    await page.addInitScript((key) => {
      const bytes = new Uint8Array(32);
      bytes[31] = 1;
      const publicKey = { toBase58: () => key, toBytes: () => bytes, toString: () => key };
      let requests = 0;
      (window as unknown as { phantom: unknown }).phantom = {
        solana: {
          isPhantom: true,
          isConnected: false,
          publicKey: null,
          connect() {
            (this as { publicKey: unknown; isConnected: boolean }).publicKey = publicKey;
            (this as { isConnected: boolean }).isConnected = true;
            return Promise.resolve({ publicKey });
          },
          signMessage: () =>
            new Promise((resolve) => {
              document.documentElement.dataset.phantomRequests = String(++requests);
              if (requests === 1)
                window.addEventListener(
                  'release-first-signature',
                  () => resolve({ publicKey, signature: new Uint8Array(64) }),
                  { once: true },
                );
            }),
          disconnect: () => Promise.resolve(),
          on: () => undefined,
          off: () => undefined,
          removeListener: () => undefined,
        },
      };
    }, address);
  });

  /**
   * Follows walletLoginResilience (followSwitch, recorded on the case). While it is off the connect path of every other
   * wallet is the earlier, unbounded one (connect-base.tsx): Phantom is asked for its signature, the waiting screen
   * offers no Cancel, and nothing signs in. It returns false and the case ends there.
   */
  async function boundedPathOn(page: Page): Promise<boolean> {
    if (followSwitch('walletLoginResilience')) return true;
    const sent = recordAuthAndErrorReports(page);
    await page.goto('/login/wallet');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="phantom-sol"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-phantom-requests', '1', { timeout: 30000 });
    await page.waitForTimeout(2000);
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
    expect(await userOf(address)).toBeUndefined();
    return false;
  }

  test('a Phantom signature timeout names the request and Back returns to the wallet list', async ({ page }) => {
    test.setTimeout(90000);
    if (!(await boundedPathOn(page))) return;
    const sent = recordAuthAndErrorReports(page);
    await page.clock.install();
    await page.goto('/login/wallet');
    await page.locator('[data-dfx-tile="phantom-sol"]').click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible({ timeout: 30000 });
    await page.clock.fastForward(121_000);
    await expect(
      page.getByText(
        'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/Check your wallet and try again/)).toHaveCount(0);
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
    expect(await userOf(address)).toBeUndefined();

    // The signature of the timed-out attempt arrives late while its error card is still on screen: it signs nothing
    // in, and the card keeps the timeout text and Back.
    await page.evaluate(() => window.dispatchEvent(new Event('release-first-signature')));
    await page.waitForTimeout(2000);
    await expect(
      page.getByText(
        'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
      ),
    ).toBeVisible();
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
    expect(await userOf(address)).toBeUndefined();

    await page
      .getByRole('button', { name: 'Back', exact: true })
      .filter({ hasText: /^Back$/ })
      .click();
    await expect(page.locator('[data-dfx-tile="phantom-sol"]')).toBeVisible({ timeout: 20000 });
    await page.locator('[data-dfx-tile="phantom-sol"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-phantom-requests', '2', { timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  });

  test('Cancel under the signing hint of another wallet goes back and signs nothing in', async ({ page }) => {
    test.setTimeout(90000);
    if (!(await boundedPathOn(page))) return;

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
