/**
 * The registration of the passkey wallet's stable Waystone address, and its automatic repeat after a refusal, end to end
 * inside the harness: the DEV build of the app on https://dev-app.dfx.swiss (the only host where Waystone opens), a new
 * wallet, front-api-dev, wallet-link-dev and wallet-api in DEV in the shared Waystone mode (wallet-api-dev-waystone,
 * compose.yml) on its real database (wallet-db-dev).
 *
 * Waystone is a network of Testnet in Expert mode (DFXswiss/app#2315): the visitor turns on Settings -> Expert mode and
 * chooses Testnet (stored by wallet-api, DFXswiss/wallet-api#232); the desk then shows the one asset list with Waystone
 * as an ordinary row (its state, its balance), the one common history (the welcome grant's row with its state), and the
 * one Receive flow (the network choice, then the deposit view with the address). There is no Waystone section, sheet
 * or chooser of its own. Expert mode exists only while the switch walletExpertMode of the switch set of the run is on
 * (src/config/features/*.json): switchExpertModeOn lifts the harness's runtime switch-off, so Expert mode follows the
 * build's set, and each case follows the switch (below).
 *
 * Every case runs for a PRF wallet, a password wallet (a passkey without PRF) and an e-mail and password account
 * (CONTRIBUTING.md, "Password wallets are equal to PRF wallets" and "E-mail and password account"): the package derives
 * the triple identity from the unlocked key ring, which all three open; the password and e-mail accounts do not keep the
 * wallet unlocked, so every reload goes through the unlock step with their password, and no Testnet data shows before it.
 * The password wallet and the e-mail account follow their switches (passwordWalletOn, emailLoginOn): while one is off
 * the case proves it unreachable and ends.
 *
 * What it proves: on the wallet's first opening of Testnet, a registration that wallet-api cannot store is shown as a
 * refusal with Try again in Waystone's row, and the wallet repeats it by itself (the start of passkey-waystone.tsx:
 * read, registration, read) until wallet-api stores it; nobody presses Try again. wallet-api then holds exactly one
 * stable address and exactly one welcome grant row for the account, Waystone's row is ready, the history shows the
 * grant's state, Receive shows that same address, and after a reload the wallet registers the same address again and
 * still holds one address and one grant. Nothing is prepared, signed, submitted or asked of a faucet.
 *
 * The hard cut (DFXswiss/wallet-api#231, DFXswiss/packages#392): an account whose stable address is still the earlier
 * single-key one, with its grant paid there, opens the wallet. It registers the wallet's triple address (secp256k1 +
 * P-521 + SHRINCS), wallet-api archives the earlier address with its coins left behind and keeps the account's one
 * grant, so no second grant is paid; Waystone's row shows a balance of 0 sats, the history nothing received and the
 * grant only as one of an earlier address, and Receive the triple address, also after a reload. Before the starting
 * state is written, the wallet is created on wallet-api-dev, which has Waystone switched on but no Waystone path: the
 * case checks that Waystone's row shows the network as unreachable and that wallet-api was only read (503) and holds no
 * address, no grant and no archived address for the account.
 *
 * Where each assertion of the earlier Waystone section is now (the mapping, also in the pull request): the section's
 * alert and Try again -> the alert and Try again of Waystone's asset row (data-state error); "names no network" -> the
 * row is not ready; "names the official public test network" -> the row is ready (data-state ready); the grant row
 * (data-status, its sentence, data-retired, its link) -> the welcome grant's row of the common history (data-kind
 * welcomeGrant, data-status pending / retired, its sentence, no explorer link); the balance -> the row's balance; no
 * coins and nothing received -> no received or change row in the history and a balance of 0 sats; the Receive sheet's
 * address -> the deposit view of Waystone in the one Receive flow; "no section" during the unlock step -> no Waystone
 * row. Database, request and no-payment checks are unchanged.
 *
 * Where Waystone is not offered, each case proves that and ends (CONTRIBUTING.md, "The switch set of a run"; none
 * skips). The app offers it only from a build whose environment is DEV or test, on the DEV host
 * (waystoneEnvironmentAllowed of src/util/waystone-wallet.ts), only with Expert mode (the switch walletExpertMode), and
 * only while wallet-api's feature `waystoneRegtest` (WAYSTONE_FEATURE) reads true in the config the wallet loads. Each
 * case follows all three: the build environment of the run (followBuildEnvironment, recorded as `build`; the harness
 * builds with the name of its switch set, so a run of the `prd` set builds the DEV app with `prd`), the switch
 * walletExpertMode of the set (followSwitch) and the feature of wallet-api in DEV in the shared Waystone mode
 * (followWalletApiFeature, recorded as `wallet-api:waystoneRegtest`). Where one keeps Waystone away, a new wallet on the
 * DEV host shows no ready Waystone row and no Waystone section, asks wallet-api's live Waystone routes for nothing, and
 * wallet-api stores no address, no grant and no archived address for it; without Expert mode, Settings offers no Expert
 * mode at all. Where the build allows Waystone and Expert mode exists, that proof chooses Testnet and starts only once
 * the page has an answer 200 of its GET /v1/wallet/config with `waystoneRegtest` not true (the app counts the feature off
 * until the config answered, and after a failed load), and the hard-cut cases read and record the feature of
 * wallet-api-dev, the wallet-api the app loads its config from when they create the wallet (annotation
 * `wallet-api-dev`). Where Waystone is offered, the hard-cut cases also check that wallet-api-dev has the feature on as
 * its shared Waystone mode does.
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
 * Owns no route: /wallet is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { emailLoginOn } from './fixtures/email-login';
import { depositAddress, enterTestnet, historyRows, switchExpertModeOn, testnetRow } from './fixtures/expert-mode';
import { followBuildEnvironment, followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  registerWallet,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import {
  accountOfDevice,
  KEEP_UNLOCKED,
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
const NODE_UNAVAILABLE = 'The Waystone network cannot be reached right now. Nothing was sent.';
const GRANT_PENDING = '10000 sats are being prepared for this wallet.';
const GRANT_RETIRED = 'The one-time grant is linked to an earlier address of this wallet. No new grant is available.';
/** The one key type of the wallet's Waystone identity since the hard cut (DFXswiss/packages#392). */
const TRIPLE_KEY_TYPE = 'secp256k1+secp521r1+shrincs';
/** The build environments from which the app offers Waystone on the DEV host (waystoneEnvironmentAllowed). */
const WAYSTONE_BUILDS: readonly string[] = ['dev', 'test'];
/**
 * How long the desk is watched where Waystone is not offered: where it is, Waystone's row starts its first registration
 * right after Testnet opens, well within this time.
 */
const NOT_OFFERED_WATCH_MS = 20_000;

type Kind = 'prf' | 'password' | 'email';
const KINDS: readonly Kind[] = ['prf', 'password', 'email'];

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

type WaystoneOffer = { buildAllows: boolean; expertMode: boolean; offered: boolean };

/**
 * Whether the app offers Waystone in this run, every input recorded on the case: the build environment of the run
 * (followBuildEnvironment), the switch walletExpertMode of the set (followSwitch) and wallet-api's feature
 * `waystoneRegtest` in DEV in the shared Waystone mode (followWalletApiFeature). `buildAllows` alone says whether the app
 * reads the feature at all, `expertMode` whether Testnet can be chosen.
 */
async function followWaystoneOffered(): Promise<WaystoneOffer> {
  const buildAllows = WAYSTONE_BUILDS.includes(followBuildEnvironment());
  const expertMode = followSwitch('walletExpertMode');
  const featureOn = followWalletApiFeature(await walletApiDevWaystoneFeatures(), 'waystoneRegtest');
  return { buildAllows, expertMode, offered: buildAllows && expertMode && featureOn };
}

/**
 * Not offered: the new wallet's desk on the DEV host shows no ready Waystone row and no Waystone section, the page asks
 * wallet-api's live Waystone routes for nothing, and wallet-api stores no address, no grant and no archived address for
 * the account.
 *
 * Without Expert mode (walletExpertMode off) Settings offers no Expert mode, so Testnet cannot be chosen. With it, the
 * visitor chooses Testnet as in the cases that register; where the build allows Waystone the reason is then wallet-api's
 * feature: the app counts it off until the config has answered, and a failed load leaves it off too, so the watch
 * starts only once the page holds an answer 200 of GET /v1/wallet/config whose `waystoneRegtest` is not true (`configs`,
 * recordConfig from the page's start). A build that does not allow Waystone opens no Waystone wallet whatever the config
 * says (waystoneEnvironmentAllowed): there the watch starts at once.
 */
async function expectWaystoneNotOffered(
  page: Page,
  live: LiveCall[],
  configs: ConfigAnswer[],
  accountId: string,
  { buildAllows, expertMode }: WaystoneOffer,
): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible();
  const expert = sheet.getByRole('group', { name: 'Expert mode' });
  if (!expertMode) {
    await expect(expert).toHaveCount(0);
  } else {
    if (buildAllows) {
      await expect
        .poll(() => configs.some((answer) => answer.status === 200 && answer.waystoneRegtest !== true), {
          message: 'the page loaded a config of wallet-api with waystoneRegtest off',
          timeout: 60_000,
        })
        .toBe(true);
    }
    // Settings -> Expert mode -> Testnet, as in the cases that register (enterTestnet), without asking for a Waystone
    // row: where Waystone is not offered the row may be absent.
    await expert.scrollIntoViewIfNeeded();
    await expert.getByRole('button', { name: 'On', exact: true }).click();
    await expect(expert.getByRole('button', { name: 'On', exact: true })).toHaveAttribute('aria-pressed', 'true', {
      timeout: 60_000,
    });
    const network = sheet.getByRole('group', { name: 'Network' });
    await network.getByRole('button', { name: 'Testnet', exact: true }).click();
    await expect(network.getByRole('button', { name: 'Testnet', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
      { timeout: 60_000 },
    );
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.waitForTimeout(NOT_OFFERED_WATCH_MS);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(
    page.locator('[data-testid="passkey-asset-row"][data-network="waystone"][data-state="ready"]'),
  ).toHaveCount(0);
  await expect(page.getByTestId('waystone')).toHaveCount(0);
  expect(live.map((call) => `${call.method} ${call.path}`)).toEqual([]);
  expect(await waystoneAddresses(accountId)).toEqual([]);
  expect(await waystoneGrants(accountId)).toEqual([]);
  expect(await waystoneRetiredAddresses(accountId)).toEqual([]);
}

/**
 * Follows the switches of the account kind before the case creates it: the password wallet (passwordWalletOn) and the
 * e-mail account (emailLoginOn, on the DEV pair, whose wallet-api the case creates the account on). While one is off it
 * proves it unreachable and returns false, and the case ends there.
 */
async function kindOn(page: Page, kind: Kind, offName: string): Promise<boolean> {
  if (kind === 'password') return passwordWalletOn(page, offName, 'dev');
  if (kind === 'email') return emailLoginOn(page, 'dev');
  return true;
}

/** A new e-mail address per run: wallet-api keeps one account per address. */
function newAddress(): string {
  return `e2e-waystone-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/**
 * The visitor's new wallet of the kind, on the open login page, as a visitor creates it; never kept unlocked on the
 * device, so a reload goes through the unlock step (password and e-mail accounts). Returns wallet-api's account id.
 */
async function createWallet(page: Page, kind: Kind, device: VirtualPasskeyDevice, name: string): Promise<string> {
  if (kind === 'prf') {
    await registerWallet(page, name);
    const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
    expect(account, 'wallet-api in DEV keeps the new passkey').toBeDefined();
    return account!.wallet_account_id;
  }
  if (kind === 'password') {
    await startPasswordRegistration(page, name);
    await setKeepUnlocked(page, false);
    await expect(
      page.getByLabel(KEEP_UNLOCKED),
      'the password account declines keeping the wallet unlocked',
    ).not.toBeChecked();
    await submitNewPassword(page, PASSWORD);
    await expectDesk(page);
    return accountOfDevice(device, 'dev');
  }
  await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('E-mail address').fill(newAddress());
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByLabel('Wallet name').fill(name);
  // The e-mail create step offers the same choice (PASSKEY_EMAIL_REMEMBER), checked at first; the case declines it.
  const keep = page.getByLabel(KEEP_UNLOCKED);
  await keep.uncheck();
  await expect(keep, 'the e-mail account declines keeping the wallet unlocked').not.toBeChecked();
  const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
  await page.getByRole('button', { name: 'Create wallet' }).click();
  const answer = await registered;
  expect(answer.status()).toBeLessThan(300);
  const { accountId } = (await answer.json()) as { accountId: string };
  await expectDesk(page);
  return accountId;
}

/**
 * The visitor opens the wallet again (a reload, as after an update of the app). A PRF wallet logs in with its passkey
 * where no session was restored; a password or e-mail account unlocks with its password: its key ring, and with it the
 * triple identity, exists only after that step, and before it the desk shows no Testnet data (no Waystone row).
 */
async function reopen(page: Page, kind: Kind): Promise<void> {
  await page.reload();
  if (kind !== 'prf') {
    // A reload of the tab restores the session straight into the unlock step (passkey-reload.ts); a login card shows
    // only where no session was restored.
    // The account never kept the wallet unlocked (declined at creation and at every unlock), so an open desk here is a
    // broken lock guarantee and fails at once with that reason instead of waiting for a locked screen.
    const login = page.getByText('Log in with your passkey');
    const unlock = page.getByRole('heading', { name: UNLOCK_HEADING });
    const desk = page.getByRole('button', { name: 'Settings' });
    await expect(login.or(unlock).or(desk).first()).toBeVisible({ timeout: 60_000 });
    expect(
      await desk.isVisible(),
      `the ${kind} account opened unlocked after a reload although keeping it unlocked was declined`,
    ).toBe(false);
    if (await login.isVisible()) await page.getByRole('button', { name: 'Log in' }).click();
    await expect(unlock).toBeVisible({ timeout: 30_000 });
    await expect(testnetRow(page, 'waystone')).toHaveCount(0);
    // The step proposes keeping the wallet unlocked on this device, checked at first, for a password and an e-mail account
    // alike (connect-passkey.tsx, rememberDevice); the case declines, so the next reload goes through the unlock step
    // again. Kept checked, the e-mail account opened the next reload on the desk without its password, as designed, and
    // the second reopen of the hard-cut case found no unlock step (full-stack run 50653127556, Shard 24).
    const keep = page.getByLabel(KEEP_UNLOCKED);
    await expect(keep).toBeVisible();
    await setKeepUnlocked(page, false);
    await expect(keep).not.toBeChecked();
    await submitPassword(page, PASSWORD);
    await expectDesk(page);
    return;
  }
  const login = page.getByText('Log in with your passkey');
  const desk = page.getByRole('button', { name: 'Settings' });
  await expect(login.or(desk).first()).toBeVisible({ timeout: 60_000 });
  if (await login.isVisible()) await loginWallet(page);
}

test.describe('Passkey wallet: the stable Waystone address registers on the first opening, also after a refusal', () => {
  test.beforeEach(async ({ page }) => {
    // Reachable and on wallet-api-dev, also after a case that ended inside a switch of wallet-link-dev.
    await resetWalletLink('dev');
    // Expert mode follows the switch walletExpertMode of the build's set (src/config/features/*.json), which each case
    // follows: this lifts the harness's runtime switch-off, never switches it on where the set has it off.
    await switchExpertModeOn(page);
  });

  for (const kind of KINDS) {
    test(`a refused first registration is repeated by itself until wallet-api stores one stable address and one grant (${kind})`, async ({
      page,
    }) => {
      // The wallet repeats a refused start after 15 s, then 30 s (WAYSTONE_START_REPEAT_MS); the waits below allow for it.
      test.setTimeout(480_000);
      if (!(await kindOn(page, kind, 'E2E Waystone registration password switched off'))) return;
      await allowHostedNames(page);
      const device = await installPrfAuthenticator(page, kind === 'password' ? { prf: false } : {});
      const live = recordLive(page);
      const configs = recordConfig(page);
      const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
      const row = testnetRow(page, 'waystone');

      await whileWalletApiDevWaystone(async () => {
        // Whether the app offers Waystone here: its build environment, Expert mode and wallet-api's feature, all
        // recorded. The app loads its config here from wallet-api-dev-waystone, the process whose feature
        // followWaystoneOffered reads.
        const offer = await followWaystoneOffered();
        if (!offer.offered) {
          await openWalletAt(page, ORIGIN);
          const accountId = await createWallet(page, kind, device, `E2E Waystone registration ${kind}`);
          await expectWaystoneNotOffered(page, live, configs, accountId, offer);
          return;
        }

        await withWaystoneNetworkUp(async () => {
          let accountId = '';

          await whileWaystoneAddressRefused(async () => {
            await openWalletAt(page, ORIGIN);
            accountId = await createWallet(page, kind, device, `E2E Waystone registration ${kind}`);
            // Settings -> Expert mode -> Testnet: Waystone's row opens the wallet's Waystone and registers.
            await enterTestnet(page);

            // The first registration fails at wallet-api's database: Waystone's row says so and offers Try again; it is
            // not ready, and wallet-api stored nothing.
            await expect(row.getByRole('alert')).toHaveText(REQUEST_FAILED, { timeout: 60_000 });
            await expect(row.getByRole('button', { name: 'Try again' })).toBeVisible();
            await expect(row).toHaveAttribute('data-state', 'error');
            // wallet-api answered the registration with 500, and with nothing else.
            await expect.poll(() => registrations().some((call) => call.status() === 500)).toBe(true);
            expect(registrations().every((call) => call.status() === undefined || call.status() === 500)).toBe(true);

            // While wallet-api still refuses, the wallet repeats the registration by itself (nobody presses Try again)
            // and keeps the refusal with Try again in place.
            const before = registrations().length;
            await expect.poll(() => registrations().length, { timeout: 45_000 }).toBeGreaterThan(before);
            await expect(row.getByRole('alert')).toHaveText(REQUEST_FAILED);
            await expect(row.getByRole('button', { name: 'Try again' })).toBeVisible();
            expect(await waystoneAddresses(accountId)).toEqual([]);
            expect(await waystoneGrants(accountId)).toEqual([]);
          });

          // wallet-api stores again: the next repeat (the second wait, 30 s after the last one ended) registers, still
          // without Try again.
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 90_000 });
          await expect(row.getByRole('alert')).toHaveCount(0);
          const grant = await historyRows(page, 'waystone', { kind: 'welcomeGrant' });
          await expect(grant).toHaveCount(1);
          await expect(grant).toHaveAttribute('data-status', 'pending');
          await expect(grant).toContainText(GRANT_PENDING);
          await expect.poll(() => registrations().some((call) => call.status() === 200)).toBe(true);

          // One stable address and one grant row for it, as wallet-api wrote them.
          const [stored, ...moreAddresses] = await waystoneAddresses(accountId);
          expect(moreAddresses).toEqual([]);
          expect(stored.stable).toBe(true);
          expect(await waystoneGrants(accountId)).toEqual([
            { address: stored.address, status: 'pending', amount_sats: '10000' },
          ]);

          // Receive shows that address: the deposit view of Waystone in the one Receive flow.
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);

          // A reload opens the same wallet on Testnet (wallet-api keeps the mode): it registers the same stable address
          // again, and wallet-api still holds one address and one grant.
          const beforeReload = registrations().length;
          await reopen(page, kind);
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
          await expect.poll(() => registrations().length).toBeGreaterThan(beforeReload);
          expect(await waystoneAddresses(accountId)).toEqual([stored]);
          expect(await waystoneGrants(accountId)).toEqual([
            { address: stored.address, status: 'pending', amount_sats: '10000' },
          ]);
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);

          // Only the account and the registration were asked: no payment, no faucet.
          expect(live.filter((call) => !['account', 'address'].includes(call.path))).toEqual([]);
        });
      });
    });
  }

  // The hard cut of the DFX test network v2 (owner decision of 2026-12-20, DEV only; DFXswiss/wallet-api#231): an account
  // whose stable address is still the earlier single-key one, with its grant paid and confirmed there, opens the wallet.
  for (const kind of KINDS) {
    test(`an account with an earlier single-key stable address and its paid grant gets the triple address, no second grant (${kind})`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      if (!(await kindOn(page, kind, 'E2E Waystone hard cut password switched off'))) return;
      await allowHostedNames(page);
      const device = await installPrfAuthenticator(page, kind === 'password' ? { prf: false } : {});
      const live = recordLive(page);
      const configs = recordConfig(page);
      const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
      const row = testnetRow(page, 'waystone');
      // Whether the app offers Waystone here: its build environment, Expert mode and wallet-api's feature, all recorded.
      // Where the build allows it, the wallet is created on wallet-api-dev (below), whose config the app loads first: its
      // feature is read and recorded too (annotation `wallet-api-dev`), because it is the one the app follows at that
      // step. Where Waystone is offered, that process must run the feature as its shared Waystone mode does, or the
      // unreachable state below would not be the one it proves.
      const offer = await followWaystoneOffered();
      if (offer.buildAllows) {
        const devOn = (await walletApiFeatures('dev')).waystoneRegtest === true;
        const description = `waystoneRegtest=${devOn ? 'on' : 'off'}`;
        test.info().annotations.push({ type: 'wallet-api-dev', description });
        if (offer.offered) {
          expect(devOn, 'wallet-api-dev runs waystoneRegtest as wallet-api-dev-waystone does').toBe(true);
        }
      }

      // The visitor's wallet, created on wallet-api in DEV outside the shared mode (wallet-api-dev, compose.yml). That
      // process has the switch waystoneRegtest on (dev config) but no Waystone path: without node variables it answers
      // every live route, the account read included, with 503 WaystoneNodeUnavailable (wallet-api live.controller.ts),
      // whatever `waystone_node_state` holds. So Waystone's row shows the network as unreachable, by that process's
      // configuration, not by the state of an earlier case; its start stops at the read, so nothing is registered.
      await openWalletAt(page, ORIGIN);
      const accountId = await createWallet(page, kind, device, `E2E Waystone hard cut ${kind}`);
      if (!offer.offered) {
        await expectWaystoneNotOffered(page, live, configs, accountId, offer);
        return;
      }
      await enterTestnet(page);
      // The visible state while the network cannot be reached: the row's notice with Try again, not ready, no grant in
      // the history. wallet-api was only read (503), never asked to register, and wrote no address and no grant.
      await expect(row).toContainText(NODE_UNAVAILABLE, { timeout: 60_000 });
      await expect(row.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(row).toHaveAttribute('data-state', 'error');
      await expect(await historyRows(page, 'waystone', { kind: 'welcomeGrant' })).toHaveCount(0);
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
          await reopen(page, kind);

          // The wallet registers its triple address and Waystone's row is ready; nothing of the earlier address counts:
          // a balance of 0 sats, nothing received, and the earlier grant only as an earlier grant.
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
          await expect(row.getByRole('alert')).toHaveCount(0);
          await expect(row.getByTestId('passkey-asset-balance')).toHaveText('0 sats');
          await expect(row).not.toContainText('not confirmed yet');
          for (const received of ['received', 'change']) {
            await expect(await historyRows(page, 'waystone', { kind: received })).toHaveCount(0);
          }
          const grant = await historyRows(page, 'waystone', { kind: 'welcomeGrant' });
          await expect(grant).toHaveCount(1);
          await expect(grant).toHaveAttribute('data-status', 'retired');
          await expect(grant).toContainText(GRANT_RETIRED);
          await expect(grant).not.toContainText('10000');
          await expect(
            page.locator('[data-testid="passkey-history-link"][data-network="waystone"][data-kind="welcomeGrant"]'),
          ).toHaveCount(0);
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
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);

          // A reload keeps it: the same triple address (for a password or e-mail account after its unlock), the one
          // archived address and the one grant.
          await reopen(page, kind);
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
          await expect(await historyRows(page, 'waystone', { kind: 'welcomeGrant' })).toHaveAttribute(
            'data-status',
            'retired',
          );
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);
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
