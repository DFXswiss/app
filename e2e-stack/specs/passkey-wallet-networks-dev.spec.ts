/**
 * The networks of the passkey wallet follow wallet-api's `networks` of GET /v1/wallet/config alone (DFXswiss/app#2322,
 * DFXswiss/wallet-api#233), end to end: the DEV build of the app on https://dev-app.dfx.swiss, front-api-dev,
 * wallet-link-dev and the real wallet-api with DEV's profile (wallet-api-dev, compose.yml) and its database. Nothing of
 * the config is stubbed or answered by the test: the case reads the answer the app itself loads and checks the screen
 * against it.
 *
 * This file: the networks of each mode, as wallet-api's DEV profile in the harness offers them (at most Bitcoin, Spark
 * and Lightning on Mainnet, Bitcoin Testnet (Mutinynet) and Waystone on Testnet). What it proves: Receive shows the
 * standard choice of exactly the offered networks of the shown mode; the glass design (switch walletGlassDesign) opens
 * the first of them at once. Without Expert mode the choice leaves out Spark and Lightning where this wallet has nothing
 * to show there. The account's stored mode decides which mode shows while both offer networks; a link to a network of the
 * other mode says that it is not available and opens no other network. The case of one network per mode is
 * passkey-wallet-networks.spec.ts.
 *
 * While wallet-api offers the EVM family with Ethereum, the choice of Mainnet ends with EVM, whose view names its networks
 * itself (src/components/home/wallet/passkey-evm-receive.tsx).
 *
 * The case follows the switch walletExpertMode of the switch set of the run and records it. While it is off, or while
 * wallet-api offers no network of Testnet (`networks` of its config answer), the settings offer no Expert mode, and the
 * case ends after Mainnet: the account cannot choose Testnet. Without the glass design and
 * without EVM, Receive then offers the choice of the families of the same networks (PasskeyReceivePanel of
 * src/components/home/wallet/passkey-transfer.tsx: Spark and Lightning are one choice).
 *
 * Testnet follows the networks wallet-api offers there (Waystone only while its feature waystoneRegtest is on, recorded):
 * with two, Receive shows their choice; with one, it opens that network's deposit view at once, without a choice; with
 * none, the wallet stays on Mainnet. Mainnet follows its offered networks in the same way; where it offers none, the
 * wallet shows Testnet, or says that no network is available, and the case ends there.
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
import { chooseDeskAction, expectDesk, installPrfAuthenticator, registerWallet } from './fixtures/passkey-wallet';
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
  'BinanceSmartChain',
  'Polygon',
  'Arbitrum',
  'Optimism',
  'Base',
  'Waystone',
] as const;

const BITCOIN = 'Bitcoin Onchain';

/** The choice of each network of a mode, by its registry identifier, in the order the choice shows them. */
const MAINNET_CHOICES: readonly (readonly [string, string])[] = [
  ['Bitcoin', BITCOIN],
  ['Spark', 'Spark'],
  ['Lightning', 'Lightning'],
];
const TESTNET_CHOICES: readonly (readonly [string, string])[] = [
  ['BitcoinMutinynet', 'Bitcoin Testnet (Mutinynet)'],
  ['Waystone', 'Waystone'],
];
/** The networks of the EVM address: together one choice of Mainnet, EVM, while the family `evm` and Ethereum are on. */
const EVM_IDS = ['Ethereum', 'BinanceSmartChain', 'Polygon', 'Arbitrum', 'Optimism', 'Base'] as const;

/** Goes to a path inside the app, as a link of the app does, keeping the open wallet. */
async function inApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/**
 * Receive with several `names`: none is chosen at first, and the page asks for one. The glass design opens the first
 * one at once; on Mainnet it calls Bitcoin On-Chain in the choice and names the chosen network by its button alone.
 */
async function receiveChoice(page: Page, names: string[]): Promise<void> {
  const glass = switchOn('walletGlassDesign');
  await chooseDeskAction(page, 'Receive');
  const choice = page.getByRole('group', { name: 'Network' });
  await expect(choice).toBeVisible({ timeout: 60_000 });
  const buttons = choice.getByRole('button');
  await expect(buttons).toHaveText(
    names.map((name) => (glass && name === BITCOIN ? 'On-Chain' : name)),
    { timeout: 60_000 },
  );
  for (const [index, button] of (await buttons.all()).entries()) {
    await expect(button).toHaveAttribute('aria-pressed', String(glass && index === 0));
  }
  if (!glass) {
    await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
    return;
  }
  await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
  const named = page.getByTestId('passkey-deposit-network');
  if (TESTNET_CHOICES.some(([, name]) => name === names[0])) await expect(named).toHaveText(names[0]);
  else await expect(named).toHaveCount(0);
  if (names[0] === BITCOIN) {
    await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bc1q/, {
      timeout: 60_000,
    });
  }
}

/**
 * Receive as the pages of the networks (PasskeyNetworkReceive): with several `names` their choice, with one its deposit
 * view at once, with none the note that no network is available. No choice and no hint to choose shows for one or none.
 */
async function expectReceive(page: Page, names: string[]): Promise<void> {
  if (names.length > 1) {
    await receiveChoice(page, names);
    return;
  }
  await chooseDeskAction(page, 'Receive');
  if (names.length === 1) {
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText(names[0], { timeout: 60_000 });
  } else {
    await expect(page.getByTestId('passkey-no-network')).toHaveText(
      'No network is available for this wallet right now.',
      { timeout: 60_000 },
    );
  }
  await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
  await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
}

/**
 * Receive of Mainnet as the pages of the networks: the offered `names`, and with `evm` the choice EVM after them. EVM
 * alone opens at once: with several EVM networks on, their choice, with Ethereum alone its address.
 */
async function expectMainnetReceive(
  page: Page,
  names: string[],
  { evm, networks }: { evm: boolean; networks: Record<string, unknown> },
): Promise<void> {
  if (names.length > 0 || !evm) {
    await expectReceive(page, evm ? [...names, 'EVM'] : names);
    return;
  }
  await chooseDeskAction(page, 'Receive');
  if (EVM_IDS.some((id) => id !== 'Ethereum' && networks[id] === true)) {
    await expect(page.getByRole('group', { name: 'EVM network' })).toBeVisible({ timeout: 60_000 });
  } else {
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Ethereum', { timeout: 60_000 });
  }
  await expect(page.getByRole('group', { name: 'Network', exact: true })).toHaveCount(0);
}

/**
 * Receive of a build without Expert mode and without the glass design, whose Mainnet offers several networks and no EVM
 * address: the choice of the families wallet-api has on and offers a network of (enabledFamilies of passkey-desk.tsx),
 * Bitcoin by its short name, Spark and Lightning as one choice named by Lightning where wallet-api offers it. One family
 * alone opens without a choice; of several none is chosen at first.
 */
async function expectFamilyChoice(
  page: Page,
  { families: on, networks }: { families: Record<string, unknown>; networks: Record<string, unknown> },
): Promise<void> {
  const families: string[] = [];
  if (on.bitcoin === true && networks.Bitcoin === true) families.push('Bitcoin');
  if (on.spark === true && networks.Lightning === true) families.push('Lightning');
  else if (on.spark === true && networks.Spark === true) families.push('Spark');
  await chooseDeskAction(page, 'Receive');
  const stage = page.getByTestId('passkey-receive-stage');
  await expect(stage).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
  if (families.length === 1) {
    for (const name of ['Bitcoin', 'Lightning', 'Spark']) {
      await expect(stage.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    return;
  }
  const choice = stage.locator('button[aria-pressed]');
  await expect(choice).toHaveText(families, { timeout: 60_000 });
  for (const button of await choice.all()) await expect(button).toHaveAttribute('aria-pressed', 'false');
}

test.describe('Passkey wallet: the networks wallet-api offers in each mode (DEV)', () => {
  test.beforeEach(async ({ page }) => {
    // Reachable and on wallet-api-dev, also after a case that ended inside a switch of wallet-link-dev.
    await resetWalletLink('dev');
    // Expert mode then follows the switch walletExpertMode of the switch set of the run (src/config/features/) and the
    // networks of Testnet wallet-api offers.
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
    const answer = (await (await config).json()) as {
      families?: Record<string, unknown>;
      networks?: Record<string, unknown>;
    };
    expect(answer.networks, 'wallet-api answers `networks` (DFXswiss/wallet-api#233)').toBeTruthy();
    const networks = answer.networks as Record<string, unknown>;
    expect(answer.families, 'wallet-api answers `families`').toBeTruthy();
    const families = answer.families as Record<string, unknown>;
    expect(Object.keys(networks).sort()).toEqual([...NETWORK_IDS].sort());
    const offered = (choices: readonly (readonly [string, string])[]) =>
      choices.filter(([id]) => networks[id] === true).map(([, name]) => name);
    const mainnet = offered(MAINNET_CHOICES);
    const testnet = offered(TESTNET_CHOICES);
    // Without its feature waystoneRegtest wallet-api offers no Waystone, whatever its network switch says.
    const features = await walletApiFeatures('dev');
    if (!followWalletApiFeature(features, 'waystoneRegtest')) expect(networks.Waystone).toBe(false);

    // The stored mode Mainnet (no Expert mode yet): its offered networks, as the pages of the networks while
    // walletExpertMode or the glass design is on, wallet-api offers the EVM address or Mainnet has at most one network,
    // else as the choice of their families (receivePages of passkey-desk.tsx).
    const bitcoinOn = families.bitcoin === true && networks.Bitcoin === true;
    const evm = families.evm === true && networks.Ethereum === true;
    if (mainnet.length === 0 && !evm) {
      // Mainnet offers nothing: the wallet shows the networks of Testnet, or that there is none.
      await expectReceive(page, testnet);
      return;
    }
    const glass = switchOn('walletGlassDesign');
    if (expertMode || glass || evm || mainnet.length < 2) {
      // Without Expert mode Receive names Spark and Lightning beside other choices only where this wallet has them
      // (networkPage of passkey-desk.tsx): with the family `spark`, Lightning also with the feature lightningAddress or,
      // without the glass design and the network Spark, for the invoice its page then has.
      const lightningAddress = followWalletApiFeature(features, 'lightningAddress');
      const hasLightning = lightningAddress || (!glass && networks.Spark !== true);
      const isFiltered = !expertMode && (evm || mainnet.length > 1);
      const received = mainnet.filter(
        (name) =>
          !isFiltered || name === BITCOIN || (families.spark === true && (name !== 'Lightning' || hasLightning)),
      );
      await expectMainnetReceive(page, received, { evm, networks });
    } else {
      await expectFamilyChoice(page, { families, networks });
    }
    // A link to a network of Testnet: not available here, and no network of Mainnet opens in its place.
    await inApp(page, '/wallet/receive?network=waystone');
    await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
      'Waystone is not available for this wallet right now.',
      { timeout: 30_000 },
    );
    await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
    await inApp(page, '/wallet');
    await expectDesk(page);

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
      if (bitcoinOn) {
        await expect(sendNetworks).toHaveAttribute('data-network', 'bitcoin');
      } else {
        await expect(page.getByTestId('passkey-send-unavailable')).toHaveText(
          // The glass design names the kinds of an address only on Receive.
          `${switchOn('walletGlassDesign') ? 'Bitcoin' : BITCOIN} is not available for this wallet right now.`,
        );
      }
      await page.goBack();
    }

    if (!expertMode || testnet.length === 0) {
      // The settings offer no Expert mode (its switch off, or wallet-api offers no network of Testnet), so the account
      // stays on Mainnet.
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      await expect(settings.getByTestId('passkey-settings-expert')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(settings).toHaveCount(0);
      return;
    }

    // wallet-api stores the chosen mode (its feature walletSettings); while that is off it refuses the route, so the
    // account cannot choose Testnet.
    if (!followWalletApiFeature(features, 'walletSettings')) {
      await expectWalletFeatureDisabled([{ method: 'GET', path: '/v1/wallet/settings' }], 'dev');
      return;
    }

    // The account chooses Testnet in the settings: exactly its offered networks in the asset list (expectTestnet).
    expect(await enterTestnet(page)).toHaveLength(testnet.length);
    await expectReceive(page, testnet);
    // The Bitcoin address page and a link to a network of Mainnet: not available on Testnet, nothing else opens.
    for (const [path, label] of [
      ['/wallet/receive/address', BITCOIN],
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
