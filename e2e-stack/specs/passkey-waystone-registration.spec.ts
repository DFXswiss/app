/**
 * The registration of the passkey wallet's stable Waystone address, and its automatic repeat after a refusal, end to end
 * inside the harness: the DEV build of the app on https://dev-app.dfx.swiss (the only host where Waystone opens), a new
 * wallet with a PRF passkey, front-api-dev, wallet-link-dev and wallet-api in DEV in the shared Waystone mode
 * (wallet-api-dev-waystone, compose.yml) on its real database (wallet-db-dev).
 *
 * What it proves: on the wallet's very first opening, a registration that wallet-api cannot store is shown as a refusal
 * with Try again, and the section repeats it by itself (the start of passkey-waystone.tsx: read, registration, read) until
 * wallet-api stores it; nobody presses Try again. wallet-api then holds exactly one stable address and exactly one welcome
 * grant row for the account, the section names the official public test network of waystone.info and shows the grant's
 * state, Receive shows that same address, and after a reload the wallet registers the same address again and still holds
 * one address and one grant. Nothing is prepared, signed, submitted or asked of a faucet.
 *
 * The hard cut (DFXswiss/wallet-api#231, DFXswiss/packages#392): an account whose stable address is still the earlier
 * single-key one, with its grant paid there, opens the wallet. The section registers the wallet's triple address
 * (secp256k1 + P-521 + SHRINCS), wallet-api archives the earlier address with its coins left behind and keeps the
 * account's one grant, so no second grant is paid; the section shows a balance of 0 sats, nothing received, the grant
 * only as one of an earlier address, and Receive the triple address, also after a reload. It runs with a PRF passkey and
 * with a password account (a passkey without PRF), whose reloads go through the unlock step with its password. Before
 * the starting state is written, the wallet is created on wallet-api-dev, which has Waystone switched on but no Waystone
 * path: the case checks that the section shows the network as unreachable and that wallet-api was only read (503) and
 * holds no address, no grant and no archived address for the account. This needs the wallet-api of #231 in the harness
 * (its `develop` after the merge, or the override of the run).
 *
 * What the case writes, and why it is no outcome (CONTRIBUTING.md, "Real tests": a row in the database may be the
 * visitor's starting state, never the outcome):
 * - The starting condition of a Waystone network that is up: the one row of `waystone_node_state`, `ok` and checked now
 *   (withWaystoneNetworkUp of fixtures/wallet-api.ts), written before the visitor acts and again every 15 s while the
 *   case runs, because wallet-api admits a registration only while it is younger than 60 s. In production the sync
 *   service writes it from the node; the harness has no Waystone node and no sync service in the shared mode. The row as
 *   it was is put back.
 * - A failure of wallet-api's database for a while: a `CHECK (false) NOT VALID` constraint on `waystone_live_address`
 *   (whileWaystoneAddressRefused), as the diagnostic case of passkey-wallet.spec.ts does, dropped again in a `finally`.
 * - For the hard cut: the account's earlier single-key stable address and its paid, confirmed grant
 *   (withEarlierWaystoneAddress), what such an account holds in DEV from before the cut; the harness has no node to pay
 *   it. The triple address, the archived earlier address and the grant kept are wallet-api's answer to the visitor.
 * The address, the grant row and every answer come from wallet-api; the screen from the app.
 *
 * What it does not prove (docs/test-architecture.md, "Waystone registration in the harness"): any node, sync, mining,
 * submission or payout of the welcome grant (the grant stays `pending`; the opt-in DEV acceptance
 * waystone-dev.acceptance.ts pays and confirms it on the deployed DEV), payments, and the silent reopen after a
 * confirmation setting that changed (the harness cannot change wallet-api's transactionPasskeyConfirmation; unit tests).
 *
 * Where Waystone is not offered, each case proves that and ends (CONTRIBUTING.md, "The switch set of a run"; none
 * skips). The app offers it only from a build whose environment is DEV or test, on the DEV host
 * (waystoneEnvironmentAllowed of src/util/waystone-wallet.ts), and only while wallet-api's feature `waystoneRegtest`
 * (WAYSTONE_FEATURE) reads true in the config the wallet loads. Each case follows both: the build environment of the run
 * (followBuildEnvironment, recorded as `build`; the harness builds with the name of its switch set, so a run of the
 * `prd` set builds the DEV app with `prd`) and the feature of wallet-api in DEV in the shared Waystone mode
 * (followWalletApiFeature, recorded as `wallet-api:waystoneRegtest`). Where either keeps Waystone away, a new wallet on
 * the DEV host shows no Waystone section, asks wallet-api's live Waystone routes for nothing, and wallet-api stores no
 * address, no grant and no archived address for it. Where the build allows Waystone, that proof starts only once the page
 * has an answer 200 of its GET /v1/wallet/config with `waystoneRegtest` not true (the app counts the feature off until
 * the config answered, and after a failed load), and the hard-cut cases read and record the feature of wallet-api-dev,
 * the wallet-api the app loads its config from when they create the wallet (annotation `wallet-api-dev`). Where Waystone
 * is offered, the hard-cut cases also check that wallet-api-dev has the feature on as its shared Waystone mode does.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { followBuildEnvironment, followWalletApiFeature } from './fixtures/feature-switches';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { expectDesk, installPrfAuthenticator, loginWallet, registerWallet } from './fixtures/passkey-wallet';
import {
  accountOfDevice,
  PASSWORD,
  passwordWalletOn,
  setKeepUnlocked,
  startPasswordRegistration,
  submitNewPassword,
  submitPassword,
  UNLOCK_HEADING,
} from './fixtures/password-wallet';
import {
  resetWalletLink,
  walletAccountOfCredential,
  walletApiDevWaystoneFeatures,
  walletApiFeatures,
  waystoneAddresses,
  waystoneGrants,
  waystoneRetiredAddresses,
  whileWalletApiDevWaystone,
  whileWaystoneAddressRefused,
  withEarlierWaystoneAddress,
  withWaystoneNetworkUp,
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss and is served on dev-app.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ORIGIN = `https://${HOSTED.dev.appHost}`;
const LIVE = '/v1/wallet/waystone/regtest/live/';
const REQUEST_FAILED = 'The DFX server did not answer. Please try again in a moment.';
const NETWORK_NAME = 'Official public test network of waystone.info';
const NODE_UNAVAILABLE = 'The Waystone network cannot be reached right now. Nothing was sent.';
const GRANT_PENDING = '10000 sats are being prepared for this wallet.';
const GRANT_RETIRED = 'The one-time grant is linked to an earlier address of this wallet. No new grant is available.';
/** The one key type of the wallet's Waystone identity since the hard cut (DFXswiss/packages#392). */
const TRIPLE_KEY_TYPE = 'secp256k1+secp521r1+shrincs';
/** The build environments from which the app offers Waystone on the DEV host (waystoneEnvironmentAllowed). */
const WAYSTONE_BUILDS: readonly string[] = ['dev', 'test'];
/**
 * How long the desk is watched where Waystone is not offered: where it is, the section starts its first registration
 * right after the desk opens, well within this time.
 */
const NOT_OFFERED_WATCH_MS = 20_000;

type LiveCall = { path: string; method: string; status: () => number | undefined };

/** The page's requests to wallet-api's live Waystone routes, with the status of each answer. */
function recordLive(page: Page): LiveCall[] {
  const calls: LiveCall[] = [];
  page.on('request', (request: Request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith(LIVE)) return;
    let status: number | undefined;
    void request.response().then((response) => (status = response?.status()));
    calls.push({ path: pathname.slice(LIVE.length), method: request.method(), status: () => status });
  });
  return calls;
}

type ConfigAnswer = { status: number; waystoneRegtest: unknown };

/**
 * The page's answers of GET /v1/wallet/config, the config the app reads `waystoneRegtest` from (useWalletFeature of
 * passkey-wallet-features.ts), with the status and the feature of each answer.
 */
function recordConfig(page: Page): ConfigAnswer[] {
  const answers: ConfigAnswer[] = [];
  page.on('response', (response) => {
    const request = response.request();
    if (request.method() !== 'GET' || !new URL(response.url()).pathname.endsWith('/v1/wallet/config')) return;
    const status = response.status();
    void response
      .json()
      .then((body: unknown) => (body as { features?: Record<string, unknown> } | null)?.features?.waystoneRegtest)
      .catch(() => undefined)
      .then((waystoneRegtest) => answers.push({ status, waystoneRegtest }));
  });
  return answers;
}

/**
 * Whether the app offers Waystone in this run, both inputs recorded on the case: the build environment of the run
 * (followBuildEnvironment) and wallet-api's feature `waystoneRegtest` in DEV in the shared Waystone mode
 * (followWalletApiFeature). `buildAllows` alone says whether the app reads the feature at all.
 */
async function followWaystoneOffered(): Promise<{ buildAllows: boolean; offered: boolean }> {
  const buildAllows = WAYSTONE_BUILDS.includes(followBuildEnvironment());
  const featureOn = followWalletApiFeature(await walletApiDevWaystoneFeatures(), 'waystoneRegtest');
  return { buildAllows, offered: buildAllows && featureOn };
}

/**
 * Not offered: the new wallet's desk on the DEV host stays without a Waystone section, the page asks wallet-api's live
 * Waystone routes for nothing, and wallet-api stores no address, no grant and no archived address for the account.
 *
 * Where the build allows Waystone, the reason is wallet-api's feature: the app counts it off until the config has
 * answered, and a failed load leaves it off too, so the watch starts only once the page holds an answer 200 of
 * GET /v1/wallet/config whose `waystoneRegtest` is not true (`configs`, recordConfig from the page's start). A build that
 * does not allow Waystone renders no section from the first render on (PasskeyWaystone returns null), whatever the
 * config says: there the watch starts at once.
 */
async function expectWaystoneNotOffered(
  page: Page,
  live: LiveCall[],
  configs: ConfigAnswer[],
  accountId: string,
  buildAllows: boolean,
): Promise<void> {
  if (buildAllows) {
    await expect
      .poll(() => configs.some((answer) => answer.status === 200 && answer.waystoneRegtest !== true), {
        message: 'the page loaded a config of wallet-api with waystoneRegtest off',
        timeout: 60_000,
      })
      .toBe(true);
  }
  await page.waitForTimeout(NOT_OFFERED_WATCH_MS);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.getByTestId('waystone')).toHaveCount(0);
  expect(live.map((call) => `${call.method} ${call.path}`)).toEqual([]);
  expect(await waystoneAddresses(accountId)).toEqual([]);
  expect(await waystoneGrants(accountId)).toEqual([]);
  expect(await waystoneRetiredAddresses(accountId)).toEqual([]);
}

test.describe('Passkey wallet: the stable Waystone address registers on the first opening, also after a refusal', () => {
  test.beforeEach(async () => {
    // Reachable and on wallet-api-dev, also after a case that ended inside a switch of wallet-link-dev.
    await resetWalletLink('dev');
  });

  test('a refused first registration is repeated by itself until wallet-api stores one stable address and one grant', async ({
    page,
  }) => {
    // The section repeats a refused start after 15 s, then 30 s (WAYSTONE_START_REPEAT_MS); the waits below allow for it.
    test.setTimeout(420_000);
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    const live = recordLive(page);
    const configs = recordConfig(page);
    const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
    const section = page.getByTestId('waystone');

    await whileWalletApiDevWaystone(async () => {
      // Whether the app offers Waystone here: its build environment and wallet-api's feature, both recorded. The app
      // loads its config here from wallet-api-dev-waystone, the process whose feature followWaystoneOffered reads.
      const { buildAllows, offered } = await followWaystoneOffered();
      if (!offered) {
        await openWalletAt(page, ORIGIN);
        await registerWallet(page, 'E2E Waystone registration');
        const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
        expect(account, 'wallet-api in DEV keeps the new passkey').toBeDefined();
        await expectWaystoneNotOffered(page, live, configs, account!.wallet_account_id, buildAllows);
        return;
      }

      await withWaystoneNetworkUp(async () => {
        let accountId = '';

        await whileWaystoneAddressRefused(async () => {
          await openWalletAt(page, ORIGIN);
          await registerWallet(page, 'E2E Waystone registration');
          const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
          expect(account, 'wallet-api in DEV keeps the new passkey').toBeDefined();
          accountId = account!.wallet_account_id;

          // The first registration fails at wallet-api's database: the section says so and offers Try again; it names
          // no network yet, and wallet-api stored nothing.
          await expect(section.getByRole('alert')).toHaveText(REQUEST_FAILED, { timeout: 60_000 });
          await expect(section.getByTestId('waystone-retry')).toBeVisible();
          await expect(section.getByTestId('waystone-network-name')).toHaveCount(0);
          // wallet-api answered the registration with 500, and with nothing else.
          await expect.poll(() => registrations().some((call) => call.status() === 500)).toBe(true);
          expect(registrations().every((call) => call.status() === undefined || call.status() === 500)).toBe(true);

          // While wallet-api still refuses, the section repeats the registration by itself (nobody presses Try again)
          // and keeps the refusal with Try again in place.
          const before = registrations().length;
          await expect.poll(() => registrations().length, { timeout: 45_000 }).toBeGreaterThan(before);
          await expect(section.getByRole('alert')).toHaveText(REQUEST_FAILED);
          await expect(section.getByTestId('waystone-retry')).toBeVisible();
          expect(await waystoneAddresses(accountId)).toEqual([]);
          expect(await waystoneGrants(accountId)).toEqual([]);
        });

        // wallet-api stores again: the next repeat (the second wait, 30 s after the last one ended) registers, still
        // without Try again.
        await expect(section.getByTestId('waystone-network-name')).toHaveText(NETWORK_NAME, { timeout: 90_000 });
        await expect(section.getByRole('alert')).toHaveCount(0);
        await expect(section.getByTestId('waystone-grant')).toHaveAttribute('data-status', 'pending');
        await expect(section.getByTestId('waystone-grant')).toContainText(GRANT_PENDING);
        await expect.poll(() => registrations().some((call) => call.status() === 200)).toBe(true);

        // One stable address and one grant row for it, as wallet-api wrote them.
        const [stored, ...moreAddresses] = await waystoneAddresses(accountId);
        expect(moreAddresses).toEqual([]);
        expect(stored.stable).toBe(true);
        expect(await waystoneGrants(accountId)).toEqual([
          { address: stored.address, status: 'pending', amount_sats: '10000' },
        ]);

        // Receive shows that address.
        await section.getByRole('button', { name: 'Receive', exact: true }).click();
        const receive = page.getByRole('dialog', { name: 'Receive on Waystone' });
        await expect(receive.getByTestId('waystone-receive-address')).toHaveText(stored.address);
        await receive.getByRole('button', { name: 'Close' }).click();
        await expect(receive).toHaveCount(0);

        // A reload opens the same wallet: it registers the same stable address again, and wallet-api still holds one
        // address and one grant.
        const beforeReload = registrations().length;
        await page.reload();
        const login = page.getByText('Log in with your passkey');
        const desk = page.getByRole('button', { name: 'Settings' });
        await expect(login.or(desk).first()).toBeVisible({ timeout: 60_000 });
        if (await login.isVisible()) await loginWallet(page);
        await expect(section.getByTestId('waystone-network-name')).toHaveText(NETWORK_NAME, { timeout: 60_000 });
        await expect.poll(() => registrations().length).toBeGreaterThan(beforeReload);
        expect(await waystoneAddresses(accountId)).toEqual([stored]);
        expect(await waystoneGrants(accountId)).toEqual([
          { address: stored.address, status: 'pending', amount_sats: '10000' },
        ]);
        await section.getByRole('button', { name: 'Receive', exact: true }).click();
        await expect(page.getByTestId('waystone-receive-address')).toHaveText(stored.address);

        // Only the account and the registration were asked: no payment, no faucet.
        expect(live.filter((call) => !['account', 'address'].includes(call.path))).toEqual([]);
      });
    });
  });

  // The hard cut of the DFX test network v2 (owner decision of 2026-12-20, DEV only; DFXswiss/wallet-api#231): an account
  // whose stable address is still the earlier single-key one, with its grant paid and confirmed there, opens the wallet.
  // Once with a PRF passkey and once with a password account (a passkey without PRF, CONTRIBUTING.md "Password wallets
  // are equal to PRF wallets"): the package derives the triple identity from the unlocked key ring, which both open; the
  // password account does not keep the wallet unlocked, so every reload goes through the unlock step with its password.
  for (const kind of ['prf', 'password'] as const) {
    test(`an account with an earlier single-key stable address and its paid grant gets the triple address, no second grant (${kind})`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      if (kind === 'password' && !(await passwordWalletOn(page, 'E2E Waystone hard cut password switched off'))) return;
      await allowHostedNames(page);
      const device = await installPrfAuthenticator(page, kind === 'password' ? { prf: false } : {});
      const live = recordLive(page);
      const configs = recordConfig(page);
      const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
      const section = page.getByTestId('waystone');
      // Whether the app offers Waystone here: its build environment and wallet-api's feature, both recorded. Where the
      // build allows it, the wallet is created on wallet-api-dev (below), whose config the app loads first: its feature
      // is read and recorded too (annotation `wallet-api-dev`), because it is the one the app follows at that step.
      // Where Waystone is offered, that process must run the feature as its shared Waystone mode does, or the
      // unreachable state below would not be the one it proves.
      const { buildAllows, offered } = await followWaystoneOffered();
      if (buildAllows) {
        const devOn = (await walletApiFeatures('dev')).waystoneRegtest === true;
        const description = `waystoneRegtest=${devOn ? 'on' : 'off'}`;
        test.info().annotations.push({ type: 'wallet-api-dev', description });
        if (offered) expect(devOn, 'wallet-api-dev runs waystoneRegtest as wallet-api-dev-waystone does').toBe(true);
      }

      // The visitor's wallet, created on wallet-api in DEV outside the shared mode (wallet-api-dev, compose.yml). That
      // process has the switch waystoneRegtest on (dev config) but no Waystone path: without node variables it answers
      // every live route, the account read included, with 503 WaystoneNodeUnavailable (wallet-api live.controller.ts),
      // whatever `waystone_node_state` holds. So the section shows the network as unreachable, by that process's
      // configuration, not by the state of an earlier case; its start stops at the read, so nothing is registered.
      await openWalletAt(page, ORIGIN);
      let accountId: string;
      if (kind === 'prf') {
        await registerWallet(page, 'E2E Waystone hard cut');
        const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
        expect(account, 'wallet-api in DEV keeps the new passkey').toBeDefined();
        accountId = account!.wallet_account_id;
      } else {
        await startPasswordRegistration(page, 'E2E Waystone hard cut password');
        await setKeepUnlocked(page, false);
        await submitNewPassword(page, PASSWORD);
        await expectDesk(page);
        accountId = await accountOfDevice(device, 'dev');
      }
      if (!offered) {
        await expectWaystoneNotOffered(page, live, configs, accountId, buildAllows);
        return;
      }
      // The visible state while the network cannot be reached: the notice with Try again, no network name, no grant, no
      // Receive address. wallet-api was only read (503), never asked to register, and wrote no address and no grant.
      await expect(section.getByTestId('waystone-node-unavailable')).toContainText(NODE_UNAVAILABLE, {
        timeout: 60_000,
      });
      await expect(section.getByTestId('waystone-retry')).toBeVisible();
      await expect(section.getByTestId('waystone-network-name')).toHaveCount(0);
      await expect(section.getByTestId('waystone-grant')).toHaveCount(0);
      await expect.poll(() => live.some((call) => call.path === 'account' && call.status() === 503)).toBe(true);
      expect(live.every((call) => call.path === 'account' && call.method === 'GET')).toBe(true);
      expect(live.every((call) => call.status() === undefined || call.status() === 503)).toBe(true);
      expect(registrations()).toEqual([]);
      expect(await waystoneAddresses(accountId)).toEqual([]);
      expect(await waystoneGrants(accountId)).toEqual([]);
      expect(await waystoneRetiredAddresses(accountId)).toEqual([]);

      // The starting state: the earlier stable address of the account and its grant, paid and confirmed there.
      const earlier = await withEarlierWaystoneAddress(accountId);

      await whileWalletApiDevWaystone(() =>
        withWaystoneNetworkUp(async () => {
          // The visitor opens the wallet again (a reload, as after the update of the app). The password account unlocks
          // with its password: its key ring, and with it the triple identity, exists only after that step.
          const reopen = async () => {
            await page.reload();
            if (kind === 'password') {
              // A reload of the tab restores the session straight into the unlock step (passkey-reload.ts, as
              // passkey-reload-pages.spec.ts proves); a login card shows only where no session was restored.
              const login = page.getByText('Log in with your passkey');
              const unlock = page.getByRole('heading', { name: UNLOCK_HEADING });
              await expect(login.or(unlock).first()).toBeVisible({ timeout: 60_000 });
              if (await login.isVisible()) await page.getByRole('button', { name: 'Log in' }).click();
              await expect(unlock).toBeVisible({ timeout: 30_000 });
              await expect(section).toHaveCount(0);
              // The step proposes keeping the wallet unlocked on this device; the case declines, so the next reload
              // goes through the unlock step again.
              await setKeepUnlocked(page, false);
              await submitPassword(page, PASSWORD);
              await expectDesk(page);
              return;
            }
            const login = page.getByText('Log in with your passkey');
            const desk = page.getByRole('button', { name: 'Settings' });
            await expect(login.or(desk).first()).toBeVisible({ timeout: 60_000 });
            if (await login.isVisible()) await loginWallet(page);
          };
          await reopen();

          // The section registers the wallet's triple address and names the network; nothing of the earlier address
          // counts: a balance of 0 sats, no coins, nothing received, and the earlier grant only as an earlier grant.
          await expect(section.getByTestId('waystone-network-name')).toHaveText(NETWORK_NAME, { timeout: 120_000 });
          await expect(section.getByRole('alert')).toHaveCount(0);
          await expect(section.getByTestId('waystone-balance')).toHaveText('0 sats');
          await expect(section.getByTestId('waystone-coin')).toHaveCount(0);
          await expect(section.getByTestId('waystone-incoming-row')).toHaveCount(0);
          const grant = section.getByTestId('waystone-grant');
          await expect(grant).toHaveAttribute('data-retired', 'true');
          await expect(grant).toContainText(GRANT_RETIRED);
          await expect(section.getByTestId('waystone-grant-link')).toHaveCount(0);
          await expect.poll(() => registrations().some((call) => call.status() === 200)).toBe(true);

          // As wallet-api wrote it: the triple address is the account's stable address now, the earlier one is archived
          // with its coins left behind (funded: its grant was paid), and the account keeps its one grant, no second.
          const [stored, ...moreAddresses] = await waystoneAddresses(accountId);
          expect(moreAddresses).toEqual([]);
          expect(stored).toEqual({
            address: expect.stringMatching(/^bcrt1z/),
            stable: true,
            key_type: TRIPLE_KEY_TYPE,
          });
          expect(stored.address).not.toBe(earlier.address);
          expect(await waystoneRetiredAddresses(accountId)).toEqual([
            { address: earlier.address, key_type: 'secp521r1', stable: true, funded: true },
          ]);
          expect(await waystoneGrants(accountId)).toEqual([
            { address: earlier.address, status: 'confirmed', amount_sats: '10000' },
          ]);

          // Receive shows the triple address, never the earlier one.
          await section.getByRole('button', { name: 'Receive', exact: true }).click();
          const receive = page.getByRole('dialog', { name: 'Receive on Waystone' });
          await expect(receive.getByTestId('waystone-receive-address')).toHaveText(stored.address);
          await receive.getByRole('button', { name: 'Close' }).click();
          await expect(receive).toHaveCount(0);

          // A reload keeps it: the same triple address (for the password account after its unlock), the one archived
          // address and the one grant.
          await reopen();
          await expect(section.getByTestId('waystone-network-name')).toHaveText(NETWORK_NAME, { timeout: 60_000 });
          await expect(section.getByTestId('waystone-grant')).toHaveAttribute('data-retired', 'true');
          await section.getByRole('button', { name: 'Receive', exact: true }).click();
          await expect(page.getByTestId('waystone-receive-address')).toHaveText(stored.address);
          expect(await waystoneAddresses(accountId)).toEqual([stored]);
          expect(await waystoneRetiredAddresses(accountId)).toHaveLength(1);
          expect(await waystoneGrants(accountId)).toHaveLength(1);

          // Only the account and the registration were asked: no payment, no faucet.
          expect(live.filter((call) => !['account', 'address'].includes(call.path))).toEqual([]);
        }),
      );
    });
  }
});
