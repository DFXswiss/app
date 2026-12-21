/**
 * The networks of the passkey wallet follow wallet-api's `networks` of GET /v1/wallet/config alone (DFXswiss/app#2322,
 * DFXswiss/wallet-api#233), end to end: the real frontend (the loc build of the harness), front-api and the real
 * wallet-api with its database, its policy read from its own configuration. Nothing of the config is stubbed or answered
 * by the test: the case reads the answer the app itself loads and checks the screen against it.
 *
 * Default case: wallet-api's `loc` profile, where Spark, Lightning, Ethereum and Waystone are not offered and the session's
 * Bitcoin chain (regtest) is, so Mainnet has exactly one network. The switch walletExpertMode is off, as the harness runs
 * every spec (fixtures/expert-mode.ts, switchExpertModeOff), so the settings offer no mode choice. What it proves:
 * Receive and Send open that one network at once, without a choice; a link to a network wallet-api does not offer
 * (`?network=spark`, `?network=lightning`) says that it is not available and opens no other network; nothing of the
 * networks wallet-api does not offer is requested. The case of several networks per mode is
 * passkey-wallet-networks-dev.spec.ts. The isolated profiles at the end run via scripts/test-wallet-network-profiles.sh.
 *
 * Needs a wallet-api with `networks` (DFXswiss/wallet-api#233): the harness's wallet-api override (full-stack-e2e.yml,
 * input wallet_api). A wallet-api without the field offers no network, and the precondition below fails with that reason.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { testnetRow } from './fixtures/expert-mode';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { backToDesk, installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';
import {
  walletAccountOfCredential,
  waystoneAddresses,
  whileWalletApiDevWaystone,
  withWaystoneNetworkUp,
} from './fixtures/wallet-api';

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
async function newWallet(page: Page, name: string, hosted = false) {
  const device = await installPrfAuthenticator(page);
  const config = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/config'),
    { timeout: 120_000 },
  );
  if (hosted) await openWalletAt(page, `https://${HOSTED.dev.appHost}`);
  else await openWallet(page);
  await registerWallet(page, name);
  const answer = (await (await config).json()) as { networks?: unknown };
  expect(answer.networks, 'wallet-api answers `networks` (DFXswiss/wallet-api#233)').toBeTruthy();
  const networks = answer.networks as Record<string, unknown>;
  expect(Object.keys(networks).sort()).toEqual([...NETWORK_IDS].sort());
  for (const id of NETWORK_IDS) expect(typeof networks[id], id).toBe('boolean');
  return { networks: networks as Networks, device };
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
    const { networks } = await newWallet(page, 'E2E networks one');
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

// scripts/test-wallet-network-profiles.sh selects a case in the Playwright process only. Both cases run the
// identical hosted build, with the harness's normal Expert mode setting (off). The disposable wallet-api
// process behind wallet-link-dev reads its own loc.ts. The browser must see exactly that set of networks.
const profile = process.env.E2E_WALLET_NETWORK_PROFILE;
if (profile) {
  if (profile !== 'none' && profile !== 'waystone') throw new Error('Unknown wallet-api test profile');
  test.describe('Isolated wallet-api network profile', () => {
    test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

    test(`opens the wallet with ${profile} and no network picker`, async ({ page }) => {
      test.setTimeout(300_000);
      await allowHostedNames(page);
      const requests = recordNetworkRequests(page);
      const waystone: string[] = [];
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith('/v1/wallet/waystone/')) waystone.push(path);
      });
      const noPicker = async () => {
        await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
        await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
      };

      await whileWalletApiDevWaystone(() =>
        withWaystoneNetworkUp(async () => {
          const { networks, device } = await newWallet(page, `E2E networks ${profile}`, true);
          expect(NETWORK_IDS.filter((key) => networks[key])).toEqual(profile === 'none' ? [] : ['Waystone']);
          const actions = page.getByRole('navigation', { name: 'Actions' });
          if (profile === 'none') {
            const empty = page.getByTestId('passkey-no-network');
            await expect(empty).toBeVisible();
            await expect(page.getByTestId('passkey-asset-row')).toHaveCount(0);
            for (const title of ['Receive', 'Send']) {
              await actions.getByRole('button', { name: title, exact: true }).click();
              await expect(page.getByRole('region', { name: title, exact: true })).toBeVisible();
              await expect(empty).toHaveText('No network is available for this wallet right now.');
              await noPicker();
              await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
              await expect(page.getByTestId('waystone-send-inline')).toHaveCount(0);
              await backToDesk(page, title);
            }
            expect(waystone).toEqual([]);
          } else {
            await expect(testnetRow(page, 'waystone')).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
            await expect(page.getByTestId('passkey-asset-row')).toHaveCount(1);
            const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
            expect(account).toBeDefined();
            const addresses = await waystoneAddresses(account!.wallet_account_id);
            expect(addresses).toHaveLength(1);
            expect(addresses[0].address).toMatch(/^bcrt1z/);

            await actions.getByRole('button', { name: 'Receive', exact: true }).click();
            await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Waystone');
            await noPicker();
            await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute(
              'aria-label',
              addresses[0].address,
              { timeout: 120_000 },
            );
            await backToDesk(page, 'Receive');
            await actions.getByRole('button', { name: 'Send', exact: true }).click();
            await expect(page.getByTestId('passkey-send-networks')).toHaveAttribute('data-network', 'waystone');
            await expect(page.getByTestId('waystone-send-inline')).toBeVisible({ timeout: 60_000 });
            await noPicker();

            for (const route of ['receive', 'send']) {
              await inApp(page, `/wallet/${route}?network=mutinynet`);
              await expect(page.getByTestId('passkey-link-unavailable')).toContainText('Mutinynet');
              await noPicker();
              await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
              await expect(page.getByTestId('waystone-send-inline')).toHaveCount(0);
            }
          }
          expect(requests).toEqual([]);
        }),
      );
    });
  });
}
