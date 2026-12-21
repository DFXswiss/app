/**
 * The networks of the passkey wallet follow wallet-api's `networks` of GET /v1/wallet/config alone (DFXswiss/app#2322,
 * DFXswiss/wallet-api#233), end to end: the real frontend (the loc build of the harness), front-api and the real
 * wallet-api with its database, its policy read from its own configuration. Nothing of the config is stubbed or answered
 * by the test: the case reads the answer the app itself loads and checks the screen against it.
 *
 * This file: wallet-api's `loc` profile, where Spark, Lightning, Ethereum and Waystone are not offered and the session's
 * Bitcoin chain (regtest) is, so Mainnet has exactly one network. The switch walletExpertMode is off, as the harness runs
 * every spec (fixtures/expert-mode.ts, switchExpertModeOff), so the settings offer no mode choice. What it proves:
 * Receive and Send open that one network at once, without a choice; a link to a network wallet-api does not offer
 * (`?network=spark`, `?network=lightning`) says that it is not available and opens no other network; nothing of the
 * networks wallet-api does not offer is requested. The case of several networks per mode is
 * passkey-wallet-networks-dev.spec.ts.
 *
 * Needs a wallet-api with `networks` (DFXswiss/wallet-api#233): the harness's wallet-api override (full-stack-e2e.yml,
 * input wallet_api). A wallet-api without the field offers no network, and the precondition below fails with that reason.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';

/** The registry identifiers `networks` names (DFXswiss/wallet-api#233), every one of them in every answer. */
const NETWORK_IDS = [
  'Bitcoin',
  'BitcoinMutinynet',
  'BitcoinTestnet4',
  'BitcoinRegtest',
  'Spark',
  'Lightning',
  'Ethereum',
  'Waystone',
] as const;

type Networks = Record<(typeof NETWORK_IDS)[number], boolean>;

/**
 * A new wallet on the open login page, as a visitor creates it, and the `networks` of the config answer the app loads
 * for it: every identifier present, each true or false.
 */
async function newWallet(page: Page, name: string): Promise<Networks> {
  await installPrfAuthenticator(page);
  const config = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/config'),
    { timeout: 120_000 },
  );
  await openWallet(page);
  await registerWallet(page, name);
  const answer = (await (await config).json()) as { networks?: unknown };
  expect(answer.networks, 'wallet-api answers `networks` (DFXswiss/wallet-api#233)').toBeTruthy();
  const networks = answer.networks as Record<string, unknown>;
  expect(Object.keys(networks).sort()).toEqual([...NETWORK_IDS].sort());
  for (const id of NETWORK_IDS) expect(typeof networks[id], id).toBe('boolean');
  return networks as Networks;
}

/** Goes to a path inside the app, as a link of the app does, keeping the open wallet. */
async function inApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** The page's requests to wallet-api for a network: its Bitcoin routes by blockchain, and Spark's and Lightning's. */
function recordNetworkRequests(page: Page): string[] {
  const paths: string[] = [];
  page.on('request', (request: Request) => {
    const { pathname } = new URL(request.url());
    if (/\/v1\/wallet\/(bitcoin\/[A-Za-z0-9]+|spark|lnurl|lightning)/.test(pathname)) paths.push(pathname);
  });
  return paths;
}

test.describe('Passkey wallet: the networks wallet-api offers, one on Mainnet', () => {
  test('Receive and Send open the one network at once; a link to a network not offered opens no other one', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const requests = recordNetworkRequests(page);
    const networks = await newWallet(page, 'E2E networks one');
    // The precondition, as wallet-api's loc profile answers it: on Mainnet only Bitcoin on the session's regtest chain.
    expect(networks.BitcoinRegtest, 'wallet-api offers the session chain BitcoinRegtest').toBe(true);
    expect(networks.Spark, 'wallet-api does not offer Spark').toBe(false);
    expect(networks.Lightning, 'wallet-api does not offer Lightning').toBe(false);

    // The settings offer no mode choice: the switch walletExpertMode is off in this harness run.
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('group', { name: 'Expert mode' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);

    // Receive: the deposit view of the one network at once, no choice, no hint to choose.
    const actions = page.getByRole('navigation', { name: 'Actions' });
    await actions.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Bitcoin Regtest', { timeout: 60_000 });
    await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
    await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bcrt1q/, {
      timeout: 120_000,
    });

    // Links to the networks wallet-api does not offer: each says so, and no other network opens in its place.
    for (const [network, label] of [
      ['spark', 'Spark'],
      ['lightning', 'Lightning'],
    ] as const) {
      await inApp(page, `/wallet/receive?network=${network}`);
      await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
        `${label} is not available for this wallet right now.`,
        { timeout: 30_000 },
      );
      await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
      await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
      await inApp(page, `/wallet/send?network=${network}`);
      await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
        `${label} is not available for this wallet right now.`,
        { timeout: 30_000 },
      );
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toHaveCount(0);
    }

    // Send: the one network's send panel at once, no choice.
    await inApp(page, '/wallet/send');
    await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-link-unavailable')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Paste', exact: true })).toBeVisible({ timeout: 30_000 });

    // Nothing was asked of a network wallet-api does not offer.
    expect(requests.filter((path) => !path.includes('/bitcoin/BitcoinRegtest'))).toEqual([]);
  });
});
