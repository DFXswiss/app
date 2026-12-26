/**
 * The networks of the passkey wallet follow wallet-api's `networks` of GET /v1/wallet/config alone (DFXswiss/app#2322,
 * DFXswiss/wallet-api#233), end to end: the DEV build of the app on https://dev-app.dfx.swiss, front-api-dev,
 * wallet-link-dev and the real wallet-api with DEV's profile (wallet-api-dev, compose.yml) and its database. Nothing of
 * the config is stubbed or answered by the test: the case reads the answer the app itself loads and checks the screen
 * against it.
 *
 * This file: several networks in each mode, as wallet-api's DEV profile in the harness offers them (Mainnet: Bitcoin,
 * Spark, Lightning; Testnet: Bitcoin Testnet (Mutinynet), Waystone). What it proves: Receive shows the standard choice of
 * exactly the offered networks of the shown mode, none preselected; the account's stored mode decides which mode shows
 * while both offer networks; a link to a network of the other mode says that it is not available and opens no other
 * network. The case of one network per mode is passkey-wallet-networks.spec.ts.
 *
 * The DEV build carries the switch set of the run; the DEV wallet-api is the one of the harness with several networks
 * per mode, so the case runs on it in either set. The Testnet part follows the switch walletExpertMode of the set
 * (followSwitch, recorded on the case): while it is off the settings offer no Expert mode, which the case proves, and
 * it ends after Mainnet; it never skips.
 *
 * Needs a wallet-api with `networks` (DFXswiss/wallet-api#233): the harness's wallet-api override (full-stack-e2e.yml,
 * input wallet_api). A wallet-api without the field offers no network, and the precondition below fails with that reason.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { enterTestnet } from './fixtures/expert-mode';
import { followSwitch } from './fixtures/feature-switches';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { installPrfAuthenticator, registerWallet } from './fixtures/passkey-wallet';
import { resetWalletLink } from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss and is served on dev-app.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ORIGIN = `https://${HOSTED.dev.appHost}`;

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

/** The choice of each network of a mode, by its registry identifier, in the order the choice shows them. */
const MAINNET_CHOICES: readonly (readonly [string, string])[] = [
  ['Bitcoin', 'Bitcoin Onchain'],
  ['Spark', 'Spark'],
  ['Lightning', 'Lightning'],
];
const TESTNET_CHOICES: readonly (readonly [string, string])[] = [
  ['BitcoinMutinynet', 'Bitcoin Testnet (Mutinynet)'],
  ['Waystone', 'Waystone'],
];

/** Goes to a path inside the app, as a link of the app does, keeping the open wallet. */
async function inApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** The desk's own Receive, then the standard choice: its buttons' names, none pressed. */
async function receiveChoice(page: Page): Promise<string[]> {
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Receive', exact: true }).click();
  const choice = page.getByRole('group', { name: 'Network' });
  await expect(choice).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
  const buttons = choice.getByRole('button');
  for (const button of await buttons.all()) await expect(button).toHaveAttribute('aria-pressed', 'false');
  return buttons.allTextContents();
}

test.describe('Passkey wallet: the networks wallet-api offers, several per mode (DEV)', () => {
  test.beforeEach(async () => {
    // Reachable and on wallet-api-dev, also after a case that ended inside a switch of wallet-link-dev.
    await resetWalletLink('dev');
  });

  test('the standard choice of exactly the offered networks of the stored mode; a link to another mode opens nothing', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await allowHostedNames(page);
    await installPrfAuthenticator(page);
    const config = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/config'),
      { timeout: 120_000 },
    );
    await openWalletAt(page, ORIGIN);
    await registerWallet(page, 'E2E networks many');
    const answer = (await (await config).json()) as { networks?: Record<string, unknown> };
    expect(answer.networks, 'wallet-api answers `networks` (DFXswiss/wallet-api#233)').toBeTruthy();
    const networks = answer.networks as Record<string, unknown>;
    expect(Object.keys(networks).sort()).toEqual([...NETWORK_IDS].sort());
    const offered = (choices: readonly (readonly [string, string])[]) =>
      choices.filter(([id]) => networks[id] === true).map(([, name]) => name);
    // The precondition, as wallet-api's DEV profile in the harness answers it: several networks in each mode.
    expect(offered(MAINNET_CHOICES).length, 'several networks on Mainnet').toBeGreaterThan(1);
    expect(offered(TESTNET_CHOICES).length, 'several networks on Testnet').toBeGreaterThan(1);

    // The stored mode Mainnet (no Expert mode yet): its offered networks as the standard choice.
    expect(await receiveChoice(page)).toEqual(offered(MAINNET_CHOICES));
    // A link to a network of Testnet: not available here, and no network of Mainnet opens in its place.
    await inApp(page, '/wallet/receive?network=waystone');
    await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
      'Waystone is not available for this wallet right now.',
      { timeout: 30_000 },
    );
    await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
    await page.goBack();
    await page.goBack();

    // Send on Mainnet: no network choice. A link to an offered network other than Bitcoin Onchain opens the one Send
    // field of Mainnet (Bitcoin Onchain), never a page of its own; without Bitcoin Onchain the page says so.
    const sendNetworks = page.getByTestId('passkey-send-networks');
    for (const [id, network] of [
      ['Spark', 'spark'],
      ['Lightning', 'lightning'],
    ] as const) {
      if (networks[id] !== true) continue;
      await inApp(page, `/wallet/send?network=${network}`);
      await expect(sendNetworks).toHaveAttribute('data-mode', 'mainnet', { timeout: 30_000 });
      await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
      await expect(page.getByTestId('passkey-link-unavailable')).toHaveCount(0);
      if (networks.Bitcoin === true) {
        await expect(sendNetworks).toHaveAttribute('data-network', 'bitcoin');
      } else {
        await expect(page.getByTestId('passkey-send-unavailable')).toHaveText(
          'Bitcoin Onchain is not available for this wallet right now.',
        );
      }
      await page.goBack();
    }

    // Expert mode follows the switch walletExpertMode of the switch set of the run (this spec is one of
    // EXPERT_MODE_SPECS of fixtures/expert-mode.ts, so the page fixture sets no runtime switch-off). Off: the settings
    // offer no Expert mode, so the account stays on Mainnet and no Testnet network can be chosen; the case ends there.
    if (!followSwitch('walletExpertMode')) {
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      await expect(settings.getByRole('group', { name: 'Expert mode' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(settings).toHaveCount(0);
      return;
    }

    // The account chooses Testnet in the settings: its offered networks, in the asset list and the standard choice.
    await enterTestnet(page);
    const rows = page.getByRole('region', { name: 'Your assets' }).getByTestId('passkey-asset-row');
    const expectedRows = TESTNET_CHOICES.filter(([id]) => networks[id] === true).map(([id]) =>
      id === 'BitcoinMutinynet' ? 'mutinynet' : 'waystone',
    );
    expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-network')))).toEqual(
      expectedRows,
    );
    expect(await receiveChoice(page)).toEqual(offered(TESTNET_CHOICES));
    // The Bitcoin address page and a link to a network of Mainnet: not available on Testnet, nothing else opens.
    for (const [path, label] of [
      ['/wallet/receive/address', 'Bitcoin Onchain'],
      ['/wallet/send?network=spark', 'Spark'],
    ] as const) {
      await inApp(page, path);
      await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
        `${label} is not available for this wallet right now.`,
        { timeout: 30_000 },
      );
      await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
      await expect(page.getByTestId('waystone-send-inline')).toHaveCount(0);
    }
  });
});
