/**
 * The networks of the passkey wallet follow wallet-api's `networks` of GET /v1/wallet/config alone (DFXswiss/app#2322,
 * DFXswiss/wallet-api#233), end to end: the real frontend (the loc build of the harness), front-api and the real
 * wallet-api with its database, its policy read from its own configuration. Nothing of the config is stubbed or answered
 * by the test: the case reads the answer the app itself loads and checks the screen against it.
 *
 * Default case: wallet-api's `loc` profile, where Spark, Lightning, Ethereum and Waystone are not offered and the session's
 * Bitcoin chain (regtest) is, so Mainnet has exactly one network. A build of the test switch set reads the runtime
 * switch-off of the page fixture (fixtures/expert-mode.ts, switchExpertModeOff), so its settings offer no Expert mode; a
 * build of another set offers it only while its switch walletExpertMode is on and wallet-api offers a network of Testnet
 * (`networks` of the config answer: BitcoinMutinynet or Waystone), which the `loc` profile does not. The account stays
 * on Mainnet in either case. What it proves:
 * Receive and Send open that one network at once, without a choice. A build of the test switch set serves the regtest
 * chain. A build of another set treats regtest as a hosted build does (CONTRIBUTING.md, "The switch set of a run"): both
 * pages then name Bitcoin Onchain, say that it is not available and offer no other network. A link to a network
 * wallet-api does not offer
 * (`?network=spark`, `?network=lightning`) says that it is not available and opens no other network; nothing of the
 * networks wallet-api does not offer is requested. The case of several networks per mode is
 * passkey-wallet-networks-dev.spec.ts. The isolated profiles at the end run via scripts/test-wallet-network-profiles.sh.
 *
 * Needs a wallet-api with `networks` (DFXswiss/wallet-api#233): the harness's wallet-api override (full-stack-e2e.yml,
 * input wallet_api). A wallet-api without the field offers no network, and the precondition below fails with that reason.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Browser, Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectTestnetNetwork } from './fixtures/expert-mode';
import { runSwitchSet } from './fixtures/feature-switches';
import { followSwitch } from './fixtures/follow-switch';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  chooseDeskAction,
  backToDesk,
  installPrfAuthenticator,
  loginWallet,
  openWallet,
  registerWallet,
  sendPage,
  walletPage,
} from './fixtures/passkey-wallet';
import { switchOn } from './fixtures/password-wallet';
import {
  backToDesk as sparkBackToDesk,
  clearCamera,
  createSparkInvoice,
  leaveReceive,
  newSparkWallet,
  openSparkAddress,
  openSparkWallet,
  receiveFromFaucet,
  scan,
  scannedOffer,
  showOnCamera,
  sparkBalanceShown,
  sparkBrowserArgs,
  sparkConfig,
  sparkPage,
  sparkSends,
  sparkSendsSince,
  SPARK_ENV,
  type SparkWalletPage,
} from './fixtures/spark';
import {
  walletAccountOfCredential,
  waystoneAddresses,
  whileWalletApiDevWaystone,
  withWaystoneNetworkUp,
} from './fixtures/wallet-api';
import { generationMissing, recordLive } from './fixtures/waystone-live';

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

type Networks = Record<(typeof NETWORK_IDS)[number], boolean>;

/** What Receive says where the build refuses the chain of the session, and Send without the glass design. */
const BITCOIN_UNAVAILABLE = 'Bitcoin Onchain is not available for this wallet right now.';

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
    // Only a build of the test switch set serves a regtest chain and reads the runtime switch-off of Expert mode (see the
    // header).
    const chainServed = runSwitchSet() === 'test';
    const expertMode = followSwitch('walletExpertMode') && runSwitchSet() !== 'test';
    test.info().annotations.push({ type: 'loc chain', description: `regtest=${chainServed ? 'served' : 'refused'}` });
    const requests = recordNetworkRequests(page);
    const { networks } = await newWallet(page, 'E2E networks one');
    // The precondition, as wallet-api's loc profile answers it: on Mainnet only Bitcoin on the session's regtest chain.
    expect(networks.BitcoinRegtest, 'wallet-api offers the session chain BitcoinRegtest').toBe(true);
    expect(networks.Spark, 'wallet-api does not offer Spark').toBe(false);
    expect(networks.Lightning, 'wallet-api does not offer Lightning').toBe(false);

    // The settings offer Expert mode only where the build has it on and wallet-api offers a network of Testnet, read from
    // the config answer the app itself loaded (see the header).
    const testnetOffered = networks.BitcoinMutinynet || networks.Waystone;
    test.info().annotations.push({
      type: 'wallet-api network',
      description: `Testnet=${testnetOffered ? 'offered' : 'not offered'}`,
    });
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await expect(settings.getByTestId('passkey-settings-expert')).toHaveCount(expertMode && testnetOffered ? 1 : 0);
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);

    // Receive: the deposit view of the one network at once, no choice, no hint to choose.
    await chooseDeskAction(page, 'Receive');
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText(
      chainServed ? 'Bitcoin Regtest' : 'Bitcoin Onchain',
      { timeout: 60_000 },
    );
    await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
    if (chainServed) {
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bcrt1q/, {
        timeout: 120_000,
      });
    } else {
      await expect(page.getByTestId('passkey-deposit-unavailable')).toHaveText(BITCOIN_UNAVAILABLE);
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
    }

    // The camera page of Send: the glass design has no tile Paste there, but Enter address.
    const sendPanel = page.getByRole('button', {
      name: switchOn('walletGlassDesign') ? 'Enter address' : 'Paste',
      exact: true,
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
      await expect(sendPanel).toHaveCount(0);
    }

    // Send: the one network's send panel at once, no choice.
    await inApp(page, '/wallet/send');
    await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-link-unavailable')).toHaveCount(0);
    if (chainServed) {
      await expect(sendPanel).toBeVisible({ timeout: 30_000 });
    } else {
      await expect(page.getByTestId('passkey-send-unavailable')).toHaveText(
        switchOn('walletGlassDesign') ? 'Bitcoin is not available for this wallet right now.' : BITCOIN_UNAVAILABLE,
        { timeout: 30_000 },
      );
      await expect(sendPanel).toHaveCount(0);
    }

    // Nothing was asked of a network wallet-api does not offer.
    expect(requests.filter((path) => !path.includes('/bitcoin/BitcoinRegtest'))).toEqual([]);
  });
});

// scripts/test-wallet-network-profiles.sh selects a case in the Playwright process only. The none and waystone cases run the
// identical hosted build, with the harness's normal Expert mode setting (off). The disposable wallet-api
// process behind wallet-link-dev reads its own loc.ts. The browser must see exactly that set of networks.
const profile = process.env.E2E_WALLET_NETWORK_PROFILE;
if (profile && !['none', 'waystone', 'lightning', 'spark'].includes(profile)) {
  throw new Error('Unknown wallet-api test profile');
}
if (profile === 'none' || profile === 'waystone') {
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
      const live = recordLive(page);
      const noPicker = async () => {
        await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
        await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
      };

      await whileWalletApiDevWaystone(() =>
        withWaystoneNetworkUp(async () => {
          const { networks, device } = await newWallet(page, `E2E networks ${profile}`, true);
          const actions = page.getByRole('navigation', { name: 'Actions' });
          expect(NETWORK_IDS.filter((key) => networks[key])).toEqual(profile === 'none' ? [] : ['Waystone']);
          if (profile === 'none') {
            const empty = page.getByTestId('passkey-no-network');
            await expect(empty).toBeVisible();
            await expect(page.getByTestId('passkey-asset-row')).toHaveCount(0);
            for (const title of ['Receive', 'Send'] as const) {
              await expect(actions.getByRole('button', { name: title, exact: true })).toBeVisible();
              await chooseDeskAction(page, title);
              await expect(title === 'Send' ? sendPage(page) : walletPage(page, title)).toBeVisible();
              await expect(empty).toHaveText('No network is available for this wallet right now.');
              await noPicker();
              await expect(page.getByTestId('passkey-receive-card')).toHaveCount(0);
              await expect(page.getByTestId('waystone-send-inline')).toHaveCount(0);
              await backToDesk(page, title);
            }
            expect(waystone).toEqual([]);
          } else {
            const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
            expect(account).toBeDefined();
            // A wallet-api without the app's rules generation: Waystone is unavailable, and nothing registers.
            if (await generationMissing(page, live)) {
              await noPicker();
              expect(await waystoneAddresses(account!.wallet_account_id)).toEqual([]);
              expect(requests).toEqual([]);
              return;
            }
            await expectTestnetNetwork(page, 'waystone', 'ready', { timeout: 120_000 });
            const addresses = await waystoneAddresses(account!.wallet_account_id);
            expect(addresses).toHaveLength(1);
            expect(addresses[0].address).toMatch(/^bcrt1z/);

            await expect(actions.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
            await chooseDeskAction(page, 'Receive');
            await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Waystone');
            await noPicker();
            await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute(
              'aria-label',
              addresses[0].address,
              { timeout: 120_000 },
            );
            await backToDesk(page, 'Receive');
            await expect(actions.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
            await chooseDeskAction(page, 'Send');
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

// The profiles `lightning` and `spark` (scripts/test-wallet-network-profiles.sh): the disposable wallet-api behind
// wallet-link-dev offers Bitcoin and exactly one of Lightning and Spark. It shares DEV's database and sync service, whose
// Spark simulator serves the one Spark session (e2e-stack/README.md, "Spark in DEV"; nothing leaves the sandbox, no real
// provider is asked, nothing is paid). The receiver R is made first on the regular wallet-api in DEV, which offers both
// networks, so its invoice and its Spark address exist; the wallet A of the profile then receives only on its network and
// pays a scanned destination only on that network's own network, as DFXswiss/app#2322 says. Bitcoin stays offered,
// because the scan to pay is part of Bitcoin's send page.
if (profile === 'lightning' || profile === 'spark') {
  const on = profile === 'lightning' ? 'Lightning' : 'Spark';
  const off = profile === 'lightning' ? 'Spark' : 'Lightning';

  test.describe('Isolated wallet-api network profile: Lightning or Spark alone', () => {
    test.use({ launchOptions: { args: sparkBrowserArgs() } });

    /** A new wallet of the DEV build and the `networks` of the config answer it loads, as newWallet reads them. */
    async function newProfileWallet(browser: Browser, name: string): Promise<SparkWalletPage & { networks: Networks }> {
      const { context, page, requests, lnurlServer } = await sparkPage(browser);
      const device = await installPrfAuthenticator(page);
      const config = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/config'),
        { timeout: 120_000 },
      );
      await openSparkWallet(page);
      await registerWallet(page, name);
      const answer = (await (await config).json()) as { networks?: Record<string, unknown> };
      expect(answer.networks, 'wallet-api answers `networks` (DFXswiss/wallet-api#233)').toBeTruthy();
      expect(Object.keys(answer.networks!).sort()).toEqual([...NETWORK_IDS].sort());
      // The Lightning balance on the desk: the one Spark session is open.
      await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
      const [passkey] = await device.passkeys();
      const account = await walletAccountOfCredential(passkey.credentialId, SPARK_ENV);
      if (!account) throw new Error(`wallet-api ${SPARK_ENV} keeps no account for the passkey of the wallet ${name}`);
      return {
        context,
        page,
        device,
        accountId: account.wallet_account_id,
        requests,
        lnurlServer,
        networks: answer.networks as Networks,
      };
    }

    test(`offers ${on} alone: receives only on it and pays a scanned destination only on its own network`, async ({
      browser,
    }) => {
      test.setTimeout(900_000);
      const config = (await sparkConfig()) as {
        families?: Record<string, unknown>;
        features?: Record<string, unknown>;
      };
      expect(config.families?.spark, `wallet-api in ${SPARK_ENV} has the spark family on`).toBe(true);
      expect(config.features?.destinationCheck, `wallet-api in ${SPARK_ENV} checks scanned destinations`).toBe(true);
      const opened: SparkWalletPage[] = [];
      try {
        // R on the regular wallet-api in DEV (Spark and Lightning both offered): one invoice and its Spark address.
        const r = await newSparkWallet(browser, `E2E profile ${profile} R`, true);
        opened.push(r);
        const { invoice } = await createSparkInvoice(r.page, '1000', 'sats', `profile ${profile}`);
        expect(invoice).toMatch(/^lnbc/);
        await leaveReceive(r.page);
        const sparkAddress = await openSparkAddress(r.page);
        expect(sparkAddress).toMatch(/^spark1/);
        await leaveReceive(r.page);
        const destinations = { Lightning: invoice, Spark: sparkAddress };

        await whileWalletApiDevWaystone(async () => {
          const a = await newProfileWallet(browser, `E2E profile ${profile} A`);
          opened.push(a);
          const page = a.page;
          expect(NETWORK_IDS.filter((key) => a.networks[key])).toEqual(['Bitcoin', on]);

          // Receive: the Spark family's choice is named by the one network, and only its way to receive is there.
          await chooseDeskAction(page, 'Receive');
          const bitcoin = switchOn('walletGlassDesign');
          const address = page.getByTestId('passkey-receive-address');
          if (bitcoin) await expect(address).toHaveAttribute('aria-label', /^bc1q/, { timeout: 60_000 });
          else {
            const bitcoinButton = page.getByRole('button', { name: 'Bitcoin', exact: true });
            await expect(bitcoinButton).toHaveAttribute('aria-pressed', 'false', { timeout: 60_000 });
            await expect(address).toHaveCount(0);
          }
          await page.getByRole('button', { name: on, exact: true }).click();
          const receive = page.getByTestId('passkey-spark-receive');
          if (!bitcoin) {
            await expect(receive).toBeVisible({ timeout: 60_000 });
            for (const method of ['Lightning invoice', 'Spark address']) {
              await expect(receive.getByRole('button', { name: method, exact: true })).toHaveCount(0);
            }
          }
          if (bitcoin) {
            // The glass design has no invoice form: Lightning is the wallet's Lightning address, Spark its Spark address.
            await expect(page.getByRole('button', { name: on, exact: true })).toHaveAttribute('aria-pressed', 'true');
            if (profile === 'spark')
              await expect(address).toHaveAttribute('aria-label', /^spark1/, { timeout: 120_000 });
            else {
              // The address with its code, or the notice of why there is none: never an empty page.
              const shown = page
                .getByTestId('passkey-receive-card')
                .or(page.getByTestId('passkey-deposit-unavailable'));
              await expect(shown).toBeVisible({ timeout: 60_000 });
              await expect(receive).toHaveCount(0);
            }
            await expect(page.getByTestId('passkey-spark-invoice-form')).toHaveCount(0);
          } else if (profile === 'lightning') {
            // The invoice form at once, no Spark address; the invoice is made on Lightning.
            const form = receive.getByTestId('passkey-spark-invoice-form');
            await expect(form).toBeVisible();
            await form.getByRole('textbox').first().fill('700');
            await form.getByRole('button', { name: 'Create invoice', exact: true }).click();
            await expect(receive.getByTestId('passkey-spark-receive-ready')).toBeVisible({ timeout: 120_000 });
            await expect(receive.getByTestId('passkey-spark-receive-request')).toHaveAttribute('aria-label', /^lnbc/);
          } else {
            // The Spark address at once, no invoice form and no choice.
            await expect(receive.getByTestId('passkey-spark-receive-request')).toHaveAttribute(
              'aria-label',
              /^spark1/,
              { timeout: 120_000 },
            );
            await expect(receive.getByTestId('passkey-spark-invoice-form')).toHaveCount(0);
          }
          await leaveReceive(page);

          // A link to the network that is not offered says so and opens nothing in its place.
          await inApp(page, `/wallet/receive?network=${off.toLowerCase()}`);
          await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
            `${off} is not available for this wallet right now.`,
            { timeout: 30_000 },
          );
          await expect(page.getByTestId('passkey-spark-receive')).toHaveCount(0);
          await inApp(page, '/wallet');
          await sparkBackToDesk(page);

          // Send: a scanned destination of the network that is off is refused and nothing is prepared. wallet-api's
          // destination check refuses it itself (400 DestinationUnsupported: the network is not effective), and the send
          // page says so; the app's own gate of the same rule (passkey-spark-destination-unavailable), which never asks
          // for a send either, is proved by Jest (passkey-desk.test.tsx).
          const sendsBefore = (await sparkSends(a.accountId)).length;
          const since = a.requests.length;
          await showOnCamera(destinations[off]);
          await scan(page);
          await expect(
            page.getByTestId('passkey-spark-destination-unavailable').or(page.getByRole('alert')).first(),
          ).toBeVisible({ timeout: 90_000 });
          const checks = a.requests.slice(since).filter((entry) => entry.path === '/v1/wallet/destination');
          expect(checks.length).toBeGreaterThan(0);
          expect(checks.every((entry) => entry.status === 400)).toBe(true);
          await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
          expect(
            a.requests.filter((entry) => entry.method === 'POST' && entry.path === '/v1/wallet/spark/send'),
          ).toEqual([]);
          expect(await sparkSends(a.accountId)).toHaveLength(sendsBefore);
          await sparkBackToDesk(page);

          // A scanned destination of the offered network opens the Lightning payment (not confirmed here).
          await showOnCamera(destinations[on]);
          await scan(page);
          await expect(
            page
              .getByTestId('passkey-spark-send-entry')
              .or(page.getByTestId(/^passkey-spark-send-(confirm|failed|done)$/))
              .first(),
          ).toBeVisible({ timeout: 90_000 });
          await expect(page.getByTestId('passkey-spark-destination-unavailable')).toHaveCount(0);
          await sparkBackToDesk(page);
        });
      } finally {
        clearCamera();
        for (const wallet of opened) await wallet.context.close().catch(() => undefined);
      }
    });

    // A switch change between the start and the take-up of one payment: wallet A prepares a send to the destination of
    // the network the profile switches off while the regular wallet-api in DEV offers both, leaves it unconfirmed, and
    // sees it offered for take-up. After the hand-over to the profile's wallet-api (same database, same simulator) the
    // reloaded wallet offers it no more and asks for nothing: wallet-api f30bbd85 no longer lists a send of a network
    // that is off, and the app takes up a listed send only on its own offered network (Jest: passkey-spark-open.test.tsx
    // and passkey-spark-send.test.tsx prove the app's own gate for a list read before the change, which a fresh read
    // after it never reaches here).
    test(`never takes up an unfinished ${off} send once only ${on} is offered`, async ({ browser }) => {
      test.setTimeout(900_000);
      const config = (await sparkConfig()) as {
        families?: Record<string, unknown>;
        features?: Record<string, unknown>;
      };
      expect(config.families?.spark, `wallet-api in ${SPARK_ENV} has the spark family on`).toBe(true);
      expect(config.features?.destinationCheck, `wallet-api in ${SPARK_ENV} checks scanned destinations`).toBe(true);
      const opened: SparkWalletPage[] = [];
      try {
        // R and A on the regular wallet-api in DEV (both networks offered); A's play money from the simulator's faucet.
        const r = await newSparkWallet(browser, `E2E profile ${profile} R2`, true);
        opened.push(r);
        let destination: string;
        if (off === 'Lightning') {
          destination = (await createSparkInvoice(r.page, '1200', 'sats', `profile ${profile} unfinished`)).invoice;
          expect(destination).toMatch(/^lnbc/);
        } else {
          destination = await openSparkAddress(r.page);
          expect(destination).toMatch(/^spark1/);
        }
        const a = await newSparkWallet(browser, `E2E profile ${profile} A2`);
        opened.push(a);
        const page = a.page;
        await receiveFromFaucet(a, 5_000);

        // Started up to the offer, never confirmed; the reload shows it as a payment this device may take up.
        const sendsBefore = (await sparkSends(a.accountId)).length;
        await showOnCamera(destination);
        await scan(page);
        await scannedOffer(page, 1_200);
        clearCamera();
        const [prepared] = await sparkSendsSince(a.accountId, sendsBefore);
        expect(prepared, 'wallet-api stored the prepared send').toBeDefined();
        expect(prepared.signed_at).toBeNull();
        await page.reload();
        await logInAgain(page);
        const hint = page.getByTestId('passkey-spark-open-hint');
        await expect(hint).toBeVisible({ timeout: 120_000 });
        await hint.getByRole('button', { name: 'Show' }).click();
        const row = page.getByTestId('passkey-spark-open-send');
        await expect(row).toHaveCount(1, { timeout: 60_000 });
        await expect(row).toHaveAttribute('data-resume', 'takeUp');
        await expect(row.getByRole('button', { name: 'Continue this payment' })).toBeVisible();

        await whileWalletApiDevWaystone(async () => {
          // The same wallet after the switch change: reloaded against the profile's wallet-api.
          const since = a.requests.length;
          const answer = page.waitForResponse(
            (response) =>
              response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/config'),
            { timeout: 120_000 },
          );
          await page.reload();
          await logInAgain(page);
          const networks = ((await (await answer).json()) as { networks: Networks }).networks;
          expect(NETWORK_IDS.filter((key) => networks[key])).toEqual(['Bitcoin', on]);
          await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
          // The list of unfinished sends was read after the change: the send of the network that is off is not offered.
          await expect
            .poll(
              () =>
                a.requests
                  .slice(since)
                  .some(
                    (entry) =>
                      entry.method === 'GET' && entry.path === '/v1/wallet/spark/sends' && entry.status === 200,
                  ),
              { timeout: 120_000 },
            )
            .toBe(true);
          await expect(page.getByTestId('passkey-spark-open-hint')).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'Continue this payment' })).toHaveCount(0);
          // Nothing was asked of that send: no take-up, no signature, no confirmation.
          expect(
            a.requests
              .slice(since)
              .filter((entry) => entry.method === 'POST' && entry.path.startsWith('/v1/wallet/spark/send')),
          ).toEqual([]);
          const [after] = await sparkSendsSince(a.accountId, sendsBefore);
          expect(after.id).toBe(prepared.id);
          expect(after.signed_at).toBeNull();
          expect(after.status).not.toBe('published');
        });
      } finally {
        clearCamera();
        for (const wallet of opened) await wallet.context.close().catch(() => undefined);
      }
    });
  });
}

/** After a reload the wallet may ask for the passkey again, as the unfinished-payments case of spark-lightning.spec.ts. */
async function logInAgain(page: Page): Promise<void> {
  const login = page.getByRole('button', { name: /^Log in/ });
  if (await login.isVisible({ timeout: 10_000 }).catch(() => false)) await loginWallet(page);
}
