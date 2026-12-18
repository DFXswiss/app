/**
 * #2225 finding 1: one wallet is listed once, different wallets stay apart, and no wallet is asked before the choice.
 * Cases tagged @strict state the behaviour #2225 expects and fail on develop until the product is fixed; the others
 * are controls that pass today (docs/wallet-login-regression.md).
 */
import {
  ADDRESS_A,
  ADDRESS_B,
  METAMASK,
  RABBY,
  type WalletDouble,
  type WalletShape,
  expect,
  expectSignedIn,
  installWallets,
  openBrowserWalletLogin,
  test,
  walletPicker,
} from './fixtures';
import type { Page } from '@playwright/test';

/** Waits until the screen decided: the picker shows, or a wallet was asked for its accounts. Returns the picker. */
async function decided(page: Page, wallets: WalletDouble): Promise<string[] | undefined> {
  await expect
    .poll(async () => (await walletPicker(page).count()) > 0 || wallets.requests('eth_requestAccounts').length > 0, {
      timeout: 30_000,
      message: 'neither the wallet picker nor an account request appeared',
    })
    .toBe(true);
  if (!(await walletPicker(page).count())) return undefined;
  return (await walletPicker(page).getByRole('button').allInnerTexts()).map((name) => name.trim());
}

const WALLET_REQUESTS = ['eth_requestAccounts', 'personal_sign', 'wallet_switchEthereumChain'];

// Which wallet was asked for what, each pair once and in the order of its first request. How often is the business
// of metrics.spec.ts, whose strict case #2225-F3 keeps the login screen from starting over after the sign-in.
function asked(wallets: WalletDouble, walletId?: string): string[] {
  const pairs = wallets
    .requests(undefined, walletId)
    .filter((c) => WALLET_REQUESTS.includes(c.method))
    .map((c) => `${c.wallet}:${c.method}`);
  return [...new Set(pairs)];
}

test.describe('one wallet is listed once', () => {
  test('@strict #2225-F1a Rabby alone (announced provider and window.ethereum are two objects) shows no picker', async ({
    page,
    context,
  }) => {
    const wallets = await installWallets(context, [RABBY]);
    await openBrowserWalletLogin(page);

    const picker = await decided(page, wallets);
    expect(
      picker,
      `#2225-F1a: one Rabby is offered as ${JSON.stringify(picker)}; discoverInjectedWallets keeps window.ethereum ` +
        'as a second wallet because it is another object than the announced provider',
    ).toBeUndefined();
    await expectSignedIn(page);
    expect(asked(wallets)).toEqual(['rabby:eth_requestAccounts', 'rabby:personal_sign']);
  });

  test('@strict #2225-F1b Rabby and MetaMask: the picker lists each wallet once', async ({ page, context }) => {
    // Rabby owns window.ethereum here, as in the tester's browser of #2225 (test 3)
    const wallets = await installWallets(context, [RABBY, { ...METAMASK, address: ADDRESS_B, legacy: undefined }]);
    await openBrowserWalletLogin(page);

    const picker = await decided(page, wallets);
    // two wallets always show the picker; its absence is a regression, not this finding, and fails without its id
    expect(picker, 'two wallets show the wallet picker').toBeDefined();
    expect(
      picker,
      `#2225-F1b: the picker of two wallets is ${JSON.stringify(picker)}, with a further entry for the legacy Rabby object`,
    ).toEqual(['Rabby Wallet', 'MetaMask']);
  });

  test('control: MetaMask alone (announced provider is window.ethereum) signs in without a picker', async ({
    page,
    context,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    await openBrowserWalletLogin(page);

    expect(await decided(page, wallets)).toBeUndefined();
    await expectSignedIn(page);
    expect(asked(wallets)).toEqual(['metamask:eth_requestAccounts', 'metamask:personal_sign']);
  });

  test('control: a wallet listed in window.ethereum.providers and announced is listed once', async ({
    page,
    context,
  }) => {
    const coinbase: WalletShape = {
      id: 'coinbase',
      address: ADDRESS_B,
      flags: { isCoinbaseWallet: true },
      legacy: 'providers',
    };
    const wallets = await installWallets(context, [{ ...METAMASK, legacy: 'providers' }, coinbase]);
    await openBrowserWalletLogin(page);

    expect(await decided(page, wallets)).toEqual(['MetaMask', 'Coinbase Wallet']);
    expect(asked(wallets), 'no wallet is asked before the choice').toEqual([]);
  });
});

test.describe('different wallets stay apart and are asked only after the choice', () => {
  test('control: two announced wallets with the same flags are two entries; only the chosen one is asked', async ({
    page,
    context,
  }) => {
    const first: WalletShape = {
      id: 'first',
      address: ADDRESS_A,
      flags: { isMetaMask: true },
      announce: { uuid: 'uuid-first', name: 'Wallet One', rdns: 'com.example.one' },
    };
    const second: WalletShape = {
      ...first,
      id: 'second',
      address: ADDRESS_B,
      announce: { uuid: 'uuid-second', name: 'Wallet Two', rdns: 'com.example.two' },
    };
    const wallets = await installWallets(context, [first, second]);
    await openBrowserWalletLogin(page);

    expect(await decided(page, wallets)).toEqual(['Wallet One', 'Wallet Two']);
    expect(asked(wallets), 'no wallet is asked before the choice').toEqual([]);

    await walletPicker(page).getByRole('button', { name: 'Wallet Two' }).click();
    await expectSignedIn(page);
    expect(asked(wallets)).toEqual(['second:eth_requestAccounts', 'second:personal_sign']);
  });

  test('control: an announced wallet next to another legacy-only wallet are two entries', async ({ page, context }) => {
    const legacyOnly: WalletShape = { id: 'trust', address: ADDRESS_B, flags: { isTrust: true }, legacy: 'same' };
    const wallets = await installWallets(context, [{ ...RABBY, legacy: undefined }, legacyOnly]);
    await openBrowserWalletLogin(page);

    expect(await decided(page, wallets)).toEqual(['Rabby Wallet', 'Trust Wallet']);
    expect(asked(wallets), 'no wallet is asked before the choice').toEqual([]);
  });

  test('control: with Rabby and MetaMask nothing is asked before the choice, then only MetaMask', async ({
    page,
    context,
  }) => {
    const wallets = await installWallets(context, [RABBY, { ...METAMASK, address: ADDRESS_B, legacy: undefined }]);
    await openBrowserWalletLogin(page);

    expect(await decided(page, wallets)).toContain('MetaMask');
    expect(asked(wallets), 'no wallet is asked before the choice').toEqual([]);

    await walletPicker(page).getByRole('button', { name: 'MetaMask' }).click();
    await expectSignedIn(page);
    expect(asked(wallets, 'rabby'), 'the wallet not chosen is never asked').toEqual([]);
  });
});
