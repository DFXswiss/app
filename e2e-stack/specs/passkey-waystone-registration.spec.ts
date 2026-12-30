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
 * or chooser of its own. switchExpertModeOn lifts the harness's runtime switch-off, so Expert mode follows the switch
 * walletExpertMode of the switch set of the run (src/config/features/).
 *
 * The registration cases are declared only in a build whose environment the app allows Waystone in (WAYSTONE_ALLOWED;
 * waystoneEnvironmentAllowed of src/util/waystone-wallet.ts: DEV, or the build of the test switch set). Any other run
 * declares one case per kind of wallet instead, which proves that Waystone is out of reach: the settings offer Expert
 * mode exactly while its switch is on (Testnet then names Waystone as unavailable), a link to Waystone says that it is
 * not available, the page asks wallet-api's live Waystone routes for nothing, and wallet-api holds no address and no
 * grant for the account. The registration cases prove the same instead while what they need is missing (waystoneServed,
 * recorded on the case): wallet-api's feature waystoneRegtest, its network Waystone, or a way to Testnet. The account
 * chooses Testnet with the switch walletExpertMode and wallet-api's walletSettings, which stores the mode. Where
 * wallet-api offers nothing on Mainnet, the wallet shows Testnet by itself (opensOnTestnet): the registration then needs
 * neither of the two, and a build that allows no Waystone shows its row and its Receive page as unavailable instead of
 * refusing the link.
 *
 * Every case runs for a PRF wallet, a password wallet (a passkey without PRF) and an e-mail and password account
 * (CONTRIBUTING.md, "Password wallets are equal to PRF wallets" and "E-mail and password account"): the package derives
 * the triple identity from the unlocked key ring, which all three open; the password and e-mail accounts do not keep the
 * wallet unlocked, so every reload goes through the unlock step with their password, and no Testnet data shows before it.
 *
 * What it proves: on the wallet's first opening of Testnet, a registration that wallet-api cannot store is shown as a
 * refusal with Try again in Waystone's row, and the wallet repeats it by itself (the start of passkey-waystone.tsx:
 * read, registration, read) until wallet-api stores it; nobody presses Try again. wallet-api then holds exactly one
 * stable address and exactly one welcome grant row for the account, Waystone's row is ready, the history shows the
 * grant's state, Receive shows that same address, and after a reload the wallet registers the same address again and
 * still holds one address and one grant. Nothing is prepared, signed, submitted or asked of a faucet.
 *
 * The welcome grant follows wallet-api's feature waystoneWelcomeGrant, recorded on the case: while it is off, the same
 * registration stores the address and no grant, and the history shows no grant (also none of an earlier address, which
 * wallet-api keeps). The reload follows the app switch walletReload: while it is off nothing of the session is restored
 * and the visitor signs in again, the e-mail account with its address and password.
 *
 * The rules generation (docs/passkey-wallet.md, "Waystone (nur DEV)"): the app speaks generation 3, the published BIP
 * drafts on the DFX test network v3, and follows the wallet-api of the run, recorded on the case (generationMissing).
 * Where wallet-api's account answer carries no `rulesVersion: 3`, both registration cases prove instead that Waystone is
 * unavailable without an error: no alert, no Try again, only the account was read, and wallet-api's rows are unchanged.
 *
 * The change of the generation: an account whose stable address is still one of an earlier generation, with its grant
 * paid there, opens the wallet. It registers the wallet's current address (secp256k1 + secp521r1 + SHRINCS, key type
 * 0x43), wallet-api archives the earlier address with its coins left behind and gives the account the welcome grant once
 * on the new generation; Waystone's row shows a balance of 0 sats, the history nothing received and the new grant as
 * pending, and Receive the current address, also after a reload. Before the starting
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
 * What the case writes, and why it is no outcome (CONTRIBUTING.md, "Real tests": a row in the database may be the
 * visitor's starting state, never the outcome):
 * - The starting condition of a Waystone network that is up: the one row of `waystone_node_state`, `ok` and checked now
 *   (withWaystoneNetworkUp of fixtures/wallet-api.ts), written before the visitor acts and again every 15 s while the
 *   case runs, because wallet-api admits a registration only while it is younger than 60 s. In production the sync
 *   service writes it from the node; the harness has no Waystone node and no sync service in the shared mode. The row as
 *   it was is put back.
 * - A failure of wallet-api's database for a while: a `CHECK (false) NOT VALID` constraint on `waystone_live_address`
 *   (whileWaystoneAddressRefused), as the diagnostic case of passkey-wallet.spec.ts does, dropped again in a `finally`.
 * - For the change of the generation: the account's earlier stable address and its paid, confirmed grant
 *   (withEarlierWaystoneAddress), what such an account holds in DEV from an earlier chain; the harness has no node to pay
 *   it. The current address, the archived earlier address and the new grant are wallet-api's answer to the visitor.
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
import { openInApp } from './fixtures/business-history';
import {
  depositAddress,
  enterTestnet,
  expectTestnet,
  historyRows,
  opensOnTestnet,
  switchExpertModeOn,
  testnetNetworks,
  testnetRow,
} from './fixtures/expert-mode';
import { emailLoginOn, USE_EMAIL } from './fixtures/email-login';
import { runSwitchSet, testSwitch } from './fixtures/feature-switches';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  registerWallet,
  SIGN_IN,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import {
  accountOfDevice,
  KEEP_UNLOCKED,
  expectNoPasswordWallet,
  PASSWORD,
  setKeepUnlocked,
  startPasswordRegistration,
  submitNewPassword,
  submitPassword,
  switchOn,
  UNLOCK_HEADING,
} from './fixtures/password-wallet';
import { expectWalletFeatureDisabled } from './fixtures/switch-off';
import {
  resetWalletLink,
  walletAccountOfCredential,
  walletApiAsk,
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
/** The one key type of the wallet's Waystone identity, as wallet-api names it. */
const TRIPLE_KEY_TYPE = 'secp256k1+secp521r1+shrincs';
/** The rules generation of the app (WAYSTONE_RULES_VERSION of src/util/waystone-wallet.ts). */
const RULES_VERSION = 3;

/** Whether the build of the run allows Waystone at all, in either position of walletExpertMode (the header). */
const WAYSTONE_ALLOWED = runSwitchSet() === 'test';

/** wallet-api of DEV's profile itself, past front-api, which the DEV build of these cases uses. */
const WALLET_API_DEV = process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000';

type Kind = 'prf' | 'password' | 'email';
const KINDS: readonly Kind[] = ['prf', 'password', 'email'];

/** A request of the page to a live Waystone route, the status of its answer, and the body of an answer 200 once read. */
interface LiveCall {
  path: string;
  method: string;
  status: () => number | undefined;
  answer: () => { rulesVersion?: unknown } | undefined;
}

/** The page's requests to wallet-api's live Waystone routes, with each answer. */
function recordLive(page: Page): LiveCall[] {
  const calls: LiveCall[] = [];
  page.on('request', (request: Request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith(LIVE)) return;
    let status: number | undefined;
    let answer: { rulesVersion?: unknown } | undefined;
    void request
      .response()
      .then(async (response) => {
        status = response?.status();
        if (response && status === 200) answer = (await response.json()) as { rulesVersion?: unknown };
      })
      // A request the page's end or a reload cancelled has no body to read; the cases wait for the answers they need.
      .catch(() => undefined);
    calls.push({
      path: pathname.slice(LIVE.length),
      method: request.method(),
      status: () => status,
      answer: () => answer,
    });
  });
  return calls;
}

/**
 * Whether the wallet-api of the run does not offer the app's rules generation, read from the first account answer 200
 * the page got and recorded on the case. Where it does not, this proves what the wallet then shows and does: Waystone is
 * unavailable, with no alert and no Try again, and the page only read the account; the case checks the rows itself.
 */
async function generationMissing(page: Page, live: LiveCall[]): Promise<boolean> {
  const read = () => live.find((call) => call.path === 'account' && call.answer() !== undefined);
  await expect.poll(() => read() !== undefined, { timeout: 60_000 }).toBe(true);
  const generation = read()?.answer()?.rulesVersion;
  test.info().annotations.push({ type: 'wallet-api rulesVersion', description: String(generation ?? 'none') });
  if (generation === RULES_VERSION) return false;
  const row = testnetRow(page, 'waystone');
  await expect(row).toHaveAttribute('data-state', 'unavailable', { timeout: 60_000 });
  await expect(row.getByRole('alert')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(live.filter((call) => call.path !== 'account' || call.method !== 'GET')).toEqual([]);
  return true;
}

/** A new e-mail address per run: wallet-api keeps one account per address. */
function newAddress(): string {
  return `e2e-waystone-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** A wallet of a case: wallet-api's account id and, for an e-mail account, the address it signs in with. */
type CreatedWallet = { accountId: string; email?: string };

/**
 * The visitor's new wallet of the kind, on the open login page, as a visitor creates it; never kept unlocked on the
 * device, so a reload goes through the unlock step (password and e-mail accounts).
 */
async function createWallet(
  page: Page,
  kind: Kind,
  device: VirtualPasskeyDevice,
  name: string,
): Promise<CreatedWallet> {
  if (kind === 'prf') {
    await registerWallet(page, name);
    const account = await walletAccountOfCredential(await device.onlyCredentialId(), 'dev');
    expect(account, 'wallet-api in DEV keeps the new passkey').toBeDefined();
    return { accountId: account!.wallet_account_id };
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
    return { accountId: await accountOfDevice(device, 'dev') };
  }
  await page.getByRole('button', { name: USE_EMAIL }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  const email = newAddress();
  await page.getByLabel('E-mail address').fill(email);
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
  return { accountId, email };
}

/**
 * The visitor opens the wallet again (a reload, as after an update of the app). A PRF wallet logs in with its passkey
 * where no session was restored; a password or e-mail account unlocks with its password: its key ring, and with it the
 * triple identity, exists only after that step, and before it the desk shows no Testnet data (no Waystone row). While
 * the switch walletReload is off the reload restores no session: the login card shows, and the visitor signs in again.
 */
async function reopen(page: Page, kind: Kind, email: string | undefined): Promise<void> {
  const reload = switchOn('walletReload');
  await page.reload();
  if (!reload) {
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(testnetRow(page, 'waystone')).toHaveCount(0);
  }
  if (!reload && kind === 'email') {
    // No passkey opens this account: its address and its password do, and the sign-in unlocks it.
    if (email === undefined) throw new Error('the e-mail account of the case has no address');
    await page.getByRole('button', { name: USE_EMAIL }).click();
    await page.getByLabel('E-mail address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await setKeepUnlocked(page, false);
    await expect(page.getByLabel(KEEP_UNLOCKED)).not.toBeChecked();
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expectDesk(page);
    return;
  }
  if (kind !== 'prf') {
    // A reload of the tab restores the session straight into the unlock step (passkey-reload.ts); a login card shows
    // only where no session was restored.
    // The account never kept the wallet unlocked (declined at creation and at every unlock), so an open desk here is a
    // broken lock guarantee and fails at once with that reason instead of waiting for a locked screen.
    const login = page.getByText(SIGN_IN);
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
    // the second reopen of the earlier-address case found no unlock step (full-stack run 50653127556, Shard 24).
    const keep = page.getByLabel(KEEP_UNLOCKED);
    await expect(keep).toBeVisible();
    await setKeepUnlocked(page, false);
    await expect(keep).not.toBeChecked();
    await submitPassword(page, PASSWORD);
    await expectDesk(page);
    return;
  }
  const login = page.getByText(SIGN_IN);
  const desk = page.getByRole('button', { name: 'Settings' });
  await expect(login.or(desk).first()).toBeVisible({ timeout: 60_000 });
  if (await login.isVisible()) await loginWallet(page);
}

/**
 * Whether the DEV build and its wallet-api offer the account of `kind`, followed and recorded: a password account needs
 * the switch passwordWallet of the app and wallet-api's feature of the same name, an e-mail account the switch and
 * wallet-api's emailPasswordLogin. While one is off this proves that there is no such account (a passkey without PRF
 * holds no wallet; the login offers no e-mail) and answers false, and the case ends there. The features are those of
 * wallet-api-dev; wallet-api-dev-waystone, where the registration runs, has the same profile and so the same ones.
 */
async function accountOffered(page: Page, kind: Kind, name: string): Promise<boolean> {
  if (kind === 'prf') return true;
  if (kind === 'email') return emailLoginOn(page, 'dev');
  const app = switchOn('passwordWallet');
  const walletApi = followWalletApiFeature(await walletApiFeatures('dev'), 'passwordWallet');
  if (app && walletApi) return true;
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: false });
  await openWalletAt(page, ORIGIN);
  await expectNoPasswordWallet(page, device, name, walletApi, 'dev', WALLET_API_DEV);
  return false;
}

/**
 * Whether the run has what the registration needs, followed and recorded: wallet-api's live Waystone routes in DEV
 * (waystoneRegtest), its network Waystone (a switch of its own) and the mode Testnet, shown by itself (opensOnTestnet) or
 * chosen with Expert mode (the app switch walletExpertMode) and stored (walletSettings). What is off in wallet-api
 * refuses its route, which this proves; without what the registration needs the case proves that Waystone is out of
 * reach (expectWaystoneOutOfReach).
 */
async function waystoneServed(): Promise<boolean> {
  const features = await walletApiFeatures('dev');
  const waystone = followWalletApiFeature(features, 'waystoneRegtest');
  const settings = followWalletApiFeature(features, 'walletSettings');
  if (!waystone) await expectWalletFeatureDisabled([{ method: 'GET', path: `${LIVE}account` }], 'dev');
  if (!settings) await expectWalletFeatureDisabled([{ method: 'GET', path: '/v1/wallet/settings' }], 'dev');
  const network = (await testnetNetworks()).includes('waystone');
  test.info().annotations.push({ type: 'wallet-api network', description: `Waystone=${network ? 'on' : 'off'}` });
  if (waystone && !network) {
    expect(await walletApiAsk('GET', `${LIVE}account`, 'dev')).toEqual({ status: 403, code: 'WalletNetworkDisabled' });
  }
  const chosen = followSwitch('walletExpertMode') && settings;
  return network && (chosen || (await opensOnTestnet()));
}

/** Testnet of the new wallet: shown by itself where wallet-api offers nothing on Mainnet, else chosen in the settings. */
async function openTestnet(page: Page): Promise<void> {
  if (await opensOnTestnet()) await expectTestnet(page, await testnetNetworks());
  else await enterTestnet(page);
}

/**
 * A new wallet of `kind` where Waystone is out of reach, because the build allows none or because the account lacks what
 * it needs (waystoneServed): the wallet names it nowhere as available, asks wallet-api's live Waystone routes for
 * nothing, and wallet-api holds no address and no grant of it.
 */
async function expectWaystoneOutOfReach(page: Page, kind: Kind): Promise<void> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, kind === 'password' ? { prf: false } : {});
  const live = recordLive(page);

  // The network is up: only the app or a switch of wallet-api keeps Waystone away.
  await whileWalletApiDevWaystone(() =>
    withWaystoneNetworkUp(async () => {
      await openWalletAt(page, ORIGIN);
      const { accountId } = await createWallet(page, kind, device, `E2E Waystone not offered ${kind}`);

      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      await expect(settings.getByTestId('passkey-settings-expert')).toHaveCount(testSwitch('walletExpertMode') ? 1 : 0);
      await page.keyboard.press('Escape');
      await expect(settings).toHaveCount(0);

      // A link to Waystone inside the app: the page has read wallet-api's networks, names Waystone and refuses it. On a
      // wallet that shows Testnet by itself with Waystone among its networks, the page opens and says it is unavailable.
      const shown = (await opensOnTestnet()) && (await testnetNetworks()).includes('waystone');
      await openInApp(page, '/wallet/receive?network=waystone');
      if (shown) {
        await expect(page.getByTestId('passkey-deposit-unavailable')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Waystone');
      } else {
        await expect(page.getByTestId('passkey-link-unavailable')).toHaveText(
          'Waystone is not available for this wallet right now.',
          { timeout: 60_000 },
        );
      }
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
      await openInApp(page, '/wallet');
      await expectDesk(page);
      if (shown) await expect(testnetRow(page, 'waystone')).toHaveAttribute('data-state', 'unavailable');
      else await expect(testnetRow(page, 'waystone')).toHaveCount(0);
      if (testSwitch('walletExpertMode')) {
        if (followWalletApiFeature(await walletApiFeatures('dev'), 'walletSettings')) {
          // Where wallet-api offers the network Waystone, the build is what allows none: Testnet names it, unavailable,
          // and starts nothing of it. Where wallet-api does not offer it, Testnet has no row of it (enterTestnet).
          const offered = await enterTestnet(page);
          if (offered.includes('waystone')) {
            await expect(testnetRow(page, 'waystone')).toHaveAttribute('data-state', 'unavailable');
          }
        } else {
          // wallet-api refuses the settings that store the mode, so the account cannot choose Testnet.
          await expectWalletFeatureDisabled([{ method: 'GET', path: '/v1/wallet/settings' }], 'dev');
        }
      }

      expect(live.map((call) => `${call.method} ${call.path}`)).toEqual([]);
      expect(await waystoneAddresses(accountId)).toEqual([]);
      expect(await waystoneGrants(accountId)).toEqual([]);
      expect(await waystoneRetiredAddresses(accountId)).toEqual([]);
    }),
  );
}

test.describe('Passkey wallet: the stable Waystone address registers on the first opening, also after a refusal', () => {
  test.beforeEach(async ({ page }) => {
    // Reachable and on wallet-api-dev, also after a case that ended inside a switch of wallet-link-dev.
    await resetWalletLink('dev');
    // Expert mode then follows the switch walletExpertMode of the switch set of the run.
    await switchExpertModeOn(page);
    followSwitch('walletExpertMode');
  });

  for (const kind of WAYSTONE_ALLOWED ? [] : KINDS) {
    test(`where the build allows no Waystone, a new wallet reaches it nowhere and wallet-api holds nothing of it (${kind})`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      if (!(await accountOffered(page, kind, 'E2E Waystone not offered switched off'))) return;
      await expectWaystoneOutOfReach(page, kind);
    });
  }

  for (const kind of WAYSTONE_ALLOWED ? KINDS : []) {
    test(`a refused first registration is repeated by itself until wallet-api stores one stable address and its one grant, if grants are on (${kind})`, async ({
      page,
    }) => {
      // The wallet repeats a refused start after 15 s, then 30 s (WAYSTONE_START_REPEAT_MS); the waits below allow for it.
      test.setTimeout(480_000);
      const served = await waystoneServed();
      const granted = followWalletApiFeature(await walletApiFeatures('dev'), 'waystoneWelcomeGrant');
      if (!(await accountOffered(page, kind, 'E2E Waystone registration switched off'))) return;
      if (!served) {
        await expectWaystoneOutOfReach(page, kind);
        return;
      }
      await allowHostedNames(page);
      const device = await installPrfAuthenticator(page, kind === 'password' ? { prf: false } : {});
      const live = recordLive(page);
      const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
      const row = testnetRow(page, 'waystone');

      await whileWalletApiDevWaystone(() =>
        withWaystoneNetworkUp(async () => {
          let wallet: CreatedWallet = { accountId: '' };

          const missing = await whileWaystoneAddressRefused(async () => {
            await openWalletAt(page, ORIGIN);
            wallet = await createWallet(page, kind, device, `E2E Waystone registration ${kind}`);
            // Testnet (Settings -> Expert mode, or shown by itself): Waystone's row opens the wallet's Waystone and registers.
            await openTestnet(page);
            if (await generationMissing(page, live)) return true;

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
            expect(await waystoneAddresses(wallet.accountId)).toEqual([]);
            expect(await waystoneGrants(wallet.accountId)).toEqual([]);
            return false;
          });
          const { accountId, email } = wallet;
          if (missing) {
            expect(await waystoneAddresses(accountId)).toEqual([]);
            expect(await waystoneGrants(accountId)).toEqual([]);
            return;
          }

          // wallet-api stores again: the next repeat (the second wait, 30 s after the last one ended) registers, still
          // without Try again.
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 90_000 });
          await expect(row.getByRole('alert')).toHaveCount(0);
          const grant = await historyRows(page, 'waystone', { kind: 'welcomeGrant' });
          if (granted) {
            await expect(grant).toHaveCount(1);
            await expect(grant).toHaveAttribute('data-status', 'pending');
            await expect(grant).toContainText(GRANT_PENDING);
          } else {
            await expect(grant).toHaveCount(0);
          }
          await expect.poll(() => registrations().some((call) => call.status() === 200)).toBe(true);

          // One stable address and, with the feature waystoneWelcomeGrant, one grant row for it, as wallet-api wrote them.
          const [stored, ...moreAddresses] = await waystoneAddresses(accountId);
          expect(moreAddresses).toEqual([]);
          expect(stored.stable).toBe(true);
          const grants = granted ? [{ address: stored.address, status: 'pending', amount_sats: '10000' }] : [];
          expect(await waystoneGrants(accountId)).toEqual(grants);

          // Receive shows that address: the deposit view of Waystone in the one Receive flow.
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);

          // A reload opens the same wallet on Testnet (a chosen mode wallet-api keeps): it registers the same stable address
          // again, and wallet-api still holds one address and no further grant.
          const beforeReload = registrations().length;
          await reopen(page, kind, email);
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
          await expect.poll(() => registrations().length).toBeGreaterThan(beforeReload);
          expect(await waystoneAddresses(accountId)).toEqual([stored]);
          expect(await waystoneGrants(accountId)).toEqual(grants);
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);

          // Only the account and the registration were asked: no payment, no faucet.
          expect(live.filter((call) => !['account', 'address'].includes(call.path))).toEqual([]);
        }),
      );
    });
  }

  // The change of the rules generation (DEV only): an account whose stable address is still one of an earlier generation,
  // with its grant paid and confirmed there, opens the wallet.
  for (const kind of WAYSTONE_ALLOWED ? KINDS : []) {
    test(`an account with a stable address of an earlier generation and its paid grant gets the current address and the grant once anew (${kind})`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const served = await waystoneServed();
      const granted = followWalletApiFeature(await walletApiFeatures('dev'), 'waystoneWelcomeGrant');
      if (!(await accountOffered(page, kind, 'E2E Waystone generation switched off'))) return;
      if (!served) {
        await expectWaystoneOutOfReach(page, kind);
        return;
      }
      await allowHostedNames(page);
      const device = await installPrfAuthenticator(page, kind === 'password' ? { prf: false } : {});
      const live = recordLive(page);
      const registrations = () => live.filter((call) => call.path === 'address' && call.method === 'POST');
      const row = testnetRow(page, 'waystone');

      // The visitor's wallet, created on wallet-api in DEV outside the shared mode (wallet-api-dev, compose.yml). That
      // process has the switch waystoneRegtest on (dev config) but no Waystone path: without node variables it answers
      // every live route, the account read included, with 503 WaystoneNodeUnavailable (wallet-api live.controller.ts),
      // whatever `waystone_node_state` holds. So Waystone's row shows the network as unreachable, by that process's
      // configuration, not by the state of an earlier case; its start stops at the read, so nothing is registered.
      await openWalletAt(page, ORIGIN);
      const { accountId, email } = await createWallet(page, kind, device, `E2E Waystone generation ${kind}`);
      await openTestnet(page);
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
          await reopen(page, kind, email);
          if (await generationMissing(page, live)) {
            // wallet-api was asked to register nothing: the earlier address and its grant stay as they were.
            expect(await waystoneAddresses(accountId)).toEqual([
              { address: earlier.address, stable: true, key_type: 'secp521r1' },
            ]);
            expect(await waystoneGrants(accountId)).toEqual([
              { address: earlier.address, status: 'confirmed', amount_sats: '10000' },
            ]);
            expect(await waystoneRetiredAddresses(accountId)).toEqual([]);
            return;
          }

          // The wallet registers its current address and Waystone's row is ready; nothing of the earlier address counts:
          // a balance of 0 sats, nothing received, and the grant of the new generation as pending, or none while
          // wallet-api's waystoneWelcomeGrant is off and its answer names no grant.
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
          await expect(row.getByRole('alert')).toHaveCount(0);
          await expect(row.getByTestId('passkey-asset-balance')).toHaveText('0 sats');
          await expect(row).not.toContainText('not confirmed yet');
          for (const received of ['received', 'change']) {
            await expect(await historyRows(page, 'waystone', { kind: received })).toHaveCount(0);
          }
          const grant = await historyRows(page, 'waystone', { kind: 'welcomeGrant' });
          await expect(grant).toHaveCount(granted ? 1 : 0);
          if (granted) {
            await expect(grant).toHaveAttribute('data-status', 'pending');
            await expect(grant).toContainText(GRANT_PENDING);
          }
          await expect(
            page.locator('[data-testid="passkey-history-link"][data-network="waystone"][data-kind="welcomeGrant"]'),
          ).toHaveCount(0);
          await expect.poll(() => registrations().some((call) => call.status() === 200)).toBe(true);

          // As wallet-api wrote it: the current address is the account's stable address now, the earlier one is archived
          // with its coins left behind (funded: its grant was paid), and the account has the grant once on the new
          // generation beside the earlier one, which stays as its record.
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
          const grants = [
            { address: earlier.address, status: 'confirmed', amount_sats: '10000' },
            ...(granted ? [{ address: stored.address, status: 'pending', amount_sats: '10000' }] : []),
          ];
          const byStatus = (rows: { status: string }[]) => [...rows].sort((a, b) => a.status.localeCompare(b.status));
          expect(byStatus(await waystoneGrants(accountId))).toEqual(grants);

          // Receive shows the current address, never the earlier one.
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);

          // A reload keeps it: the same current address (for a password or e-mail account after its unlock), the one
          // archived address and no further grant.
          await reopen(page, kind, email);
          await expect(row).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
          const grantAfterReload = await historyRows(page, 'waystone', { kind: 'welcomeGrant' });
          if (granted) await expect(grantAfterReload).toHaveAttribute('data-status', 'pending');
          else await expect(grantAfterReload).toHaveCount(0);
          expect(await depositAddress(page, 'Waystone')).toBe(stored.address);
          expect(await waystoneAddresses(accountId)).toEqual([stored]);
          expect(await waystoneRetiredAddresses(accountId)).toHaveLength(1);
          expect(byStatus(await waystoneGrants(accountId))).toEqual(grants);

          // Only the account and the registration were asked: no payment, no faucet.
          expect(live.filter((call) => !['account', 'address'].includes(call.path))).toEqual([]);
        }),
      );
    });
  }
});
