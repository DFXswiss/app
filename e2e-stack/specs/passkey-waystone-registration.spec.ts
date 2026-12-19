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
 * What the case writes, and why it is no outcome (CONTRIBUTING.md, "Real tests": a row in the database may be the
 * visitor's starting state, never the outcome):
 * - The starting condition of a Waystone network that is up: the one row of `waystone_node_state`, `ok` and checked now
 *   (withWaystoneNetworkUp of fixtures/wallet-api.ts), written before the visitor acts and again every 15 s while the
 *   case runs, because wallet-api admits a registration only while it is younger than 60 s. In production the sync
 *   service writes it from the node; the harness has no Waystone node and no sync service in the shared mode. The row as
 *   it was is put back.
 * - A failure of wallet-api's database for a while: a `CHECK (false) NOT VALID` constraint on `waystone_live_address`
 *   (whileWaystoneAddressRefused), as the diagnostic case of passkey-wallet.spec.ts does, dropped again in a `finally`.
 * The address, the grant row and every answer come from wallet-api; the screen from the app.
 *
 * What it does not prove (docs/test-architecture.md, "Waystone registration in the harness"): any node, sync, mining,
 * submission or payout of the welcome grant (the grant stays `pending`; the opt-in DEV acceptance
 * waystone-dev.acceptance.ts pays and confirms it on the deployed DEV), payments, and the silent reopen after a
 * confirmation setting that changed (the harness cannot change wallet-api's transactionPasskeyConfirmation; unit tests).
 *
 * Where Waystone is not offered, the case proves that and ends (CONTRIBUTING.md, "The switch set of a run"; it never
 * skips). The app offers it only from a build whose environment is DEV or test, on the DEV host
 * (waystoneEnvironmentAllowed of src/util/waystone-wallet.ts), and only while wallet-api's feature `waystoneRegtest`
 * (WAYSTONE_FEATURE) reads true in the config the wallet loads. The case follows both: the build environment of the run
 * (followBuildEnvironment, recorded as `build`; the harness builds with the name of its switch set, so a run of the
 * `prd` set builds the DEV app with `prd`) and the feature of wallet-api in DEV in the shared Waystone mode
 * (followWalletApiFeature, recorded as `wallet-api:waystoneRegtest`). Where either keeps Waystone away, a new wallet on
 * the DEV host shows no Waystone section, asks wallet-api's live Waystone routes for nothing, and wallet-api stores no
 * address for it.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { followBuildEnvironment, followWalletApiFeature } from './fixtures/feature-switches';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { installPrfAuthenticator, loginWallet, registerWallet } from './fixtures/passkey-wallet';
import {
  resetWalletLink,
  walletAccountOfCredential,
  walletApiDevWaystoneFeatures,
  waystoneAddresses,
  waystoneGrants,
  whileWalletApiDevWaystone,
  whileWaystoneAddressRefused,
  withWaystoneNetworkUp,
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss and is served on dev-app.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ORIGIN = `https://${HOSTED.dev.appHost}`;
const LIVE = '/v1/wallet/waystone/regtest/live/';
const REQUEST_FAILED = 'The DFX server did not answer. Please try again in a moment.';
const NETWORK_NAME = 'Official public test network of waystone.info';
const GRANT_PENDING = '10000 sats are being prepared for this wallet.';
/** The build environments from which the app offers Waystone on the DEV host (waystoneEnvironmentAllowed). */
const WAYSTONE_BUILDS: readonly string[] = ['dev', 'test'];
/**
 * How long the desk is watched where Waystone is not offered: where it is, the section starts its first registration
 * right after the desk opens, well within this time.
 */
const NOT_OFFERED_WATCH_MS = 20_000;

/** The page's requests to wallet-api's live Waystone routes, with the status of each answer. */
function recordLive(page: Page): { path: string; method: string; status: () => number | undefined }[] {
  const calls: { path: string; method: string; status: () => number | undefined }[] = [];
  page.on('request', (request: Request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith(LIVE)) return;
    let status: number | undefined;
    void request.response().then((response) => (status = response?.status()));
    calls.push({ path: pathname.slice(LIVE.length), method: request.method(), status: () => status });
  });
  return calls;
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
    const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
    const section = page.getByTestId('waystone');

    await whileWalletApiDevWaystone(async () => {
      // Whether the app offers Waystone here: its build environment and wallet-api's feature, both recorded.
      const buildAllows = WAYSTONE_BUILDS.includes(followBuildEnvironment());
      const featureOn = followWalletApiFeature(await walletApiDevWaystoneFeatures(), 'waystoneRegtest');
      if (!buildAllows || !featureOn) {
        // Not offered: a new wallet on the DEV host opens its desk without a Waystone section, asks wallet-api's live
        // Waystone routes for nothing, and wallet-api stores no address for it.
        await openWalletAt(page, ORIGIN);
        await registerWallet(page, 'E2E Waystone registration');
        const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
        expect(account, 'wallet-api in DEV keeps the new passkey').toBeDefined();
        await page.waitForTimeout(NOT_OFFERED_WATCH_MS);
        await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
        await expect(section).toHaveCount(0);
        expect(live.map((call) => `${call.method} ${call.path}`)).toEqual([]);
        expect(await waystoneAddresses(account!.wallet_account_id)).toEqual([]);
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
});
