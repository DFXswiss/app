/**
 * The networks of the passkey wallet follow wallet-api's `networks` of GET /v1/wallet/config alone (DFXswiss/app#2322,
 * DFXswiss/wallet-api#233), end to end: the DEV build of the app on https://dev-app.dfx.swiss, front-api-dev,
 * wallet-link-dev and the real wallet-api with DEV's profile (wallet-api-dev, compose.yml) and its database. Nothing of
 * the config is stubbed or answered by the test: the case reads the answer the app itself loads and checks the screen
 * against it.
 *
 * This file: several networks in each mode, as wallet-api's DEV profile in the harness offers them (Mainnet: Bitcoin,
 * Spark, Lightning; Testnet: Bitcoin Testnet (Mutinynet), Waystone). What it proves: Receive shows the standard choice of
 * exactly the offered networks of the shown mode, with Bitcoin selected after Receive Bitcoin in the choice sheet.
 * The account's stored mode decides which mode shows
 * while both offer networks; a link to a network of the other mode says that it is not available and opens no other
 * network. The case of one network per mode is passkey-wallet-networks.spec.ts.
 *
 * The case follows the switch walletExpertMode of the switch set of the run and records it. While it is off, Receive
 * offers the choice of the families of the same networks (PasskeyReceivePanel of
 * src/components/home/wallet/passkey-transfer.tsx: Spark and Lightning are one choice), the settings offer no Expert
 * mode, and the case ends after Mainnet: the account cannot choose Testnet.
 *
 * Needs a wallet-api with `networks` (DFXswiss/wallet-api#233): the harness's wallet-api override (full-stack-e2e.yml,
 * input wallet_api). A wallet-api without the field offers no network, and the precondition below fails with that reason.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { enterTestnet, switchExpertModeOn } from './fixtures/expert-mode';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { chooseDeskAction, installPrfAuthenticator, registerWallet } from './fixtures/passkey-wallet';
import { switchOn } from './fixtures/password-wallet';
import { expectWalletFeatureDisabled } from './fixtures/switch-off';
import { resetWalletLink, walletApiFeatures } from './fixtures/wallet-api';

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

/** Of the desk actions, only the choice sheet preselects Bitcoin. A link with ?network=bitcoin does too. */
async function receiveChoice(page: Page, bitcoin = false): Promise<string[]> {
  await chooseDeskAction(page, 'Receive');
  const choice = page.getByRole('group', { name: 'Network' });
  await expect(choice).toBeVisible({ timeout: 60_000 });
  if (bitcoin) {
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Bitcoin Onchain');
    await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bc1q/, {
      timeout: 60_000,
    });
  } else {
    await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
  }
  const buttons = choice.getByRole('button');
  for (const button of await buttons.all()) {
    const selected = bitcoin && (await button.textContent()) === 'Bitcoin Onchain';
    await expect(button).toHaveAttribute('aria-pressed', String(selected));
  }
  return buttons.allTextContents();
}

/**
 * Receive of a build without Expert mode, whose Mainnet offers several networks: the choice of their families, Bitcoin
 * by its short name, Spark and Lightning as one choice named by Lightning where wallet-api offers it. Only the choice
 * sheet of the desk (switch walletGlassDesign) preselects Bitcoin.
 */
async function expectFamilyChoice(page: Page, networks: Record<string, unknown>, bitcoin: boolean): Promise<void> {
  await chooseDeskAction(page, 'Receive');
  const choice = page.getByTestId('passkey-receive-stage').locator('button[aria-pressed]');
  const spark = networks.Lightning === true ? 'Lightning' : 'Spark';
  await expect(choice).toHaveText(['Bitcoin', spark], { timeout: 60_000 });
  await expect(choice.first()).toHaveAttribute('aria-pressed', String(bitcoin));
  await expect(choice.last()).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
}

test.describe('Passkey wallet: the networks wallet-api offers, several per mode (DEV)', () => {
  test.beforeEach(async ({ page }) => {
    // Reachable and on wallet-api-dev, also after a case that ended inside a switch of wallet-link-dev.
    await resetWalletLink('dev');
    // Expert mode then follows the switch walletExpertMode of the switch set of the run (src/config/features/).
    await switchExpertModeOn(page);
  });

  test('Receive offers exactly the offered networks of the stored mode; a link to another mode opens nothing', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const expertMode = followSwitch('walletExpertMode');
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

    // The stored mode Mainnet (no Expert mode yet): its offered networks, as the standard choice while walletExpertMode is
    // on, else as the choice of their families.
    const bitcoin = switchOn('walletGlassDesign') && networks.Bitcoin === true;
    if (expertMode) expect(await receiveChoice(page, bitcoin)).toEqual(offered(MAINNET_CHOICES));
    else await expectFamilyChoice(page, networks, bitcoin);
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

    if (!expertMode) {
      // The settings offer no Expert mode, so the account stays on Mainnet.
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      await expect(settings.getByRole('group', { name: 'Expert mode' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(settings).toHaveCount(0);
      return;
    }

    // wallet-api stores the chosen mode (its feature walletSettings); while that is off it refuses the route, so the
    // account cannot choose Testnet.
    if (!followWalletApiFeature(await walletApiFeatures('dev'), 'walletSettings')) {
      await expectWalletFeatureDisabled([{ method: 'GET', path: '/v1/wallet/settings' }], 'dev');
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
