/**
 * Invitation links on the passkey wallet (the DFX API's switches `invitation` and `pendingInvite`, their values in the
 * DFX API's configuration; the app has no switch of its own for them, CONTRIBUTING.md, "The DFX feature configuration
 * model", and src/util/invite-switches.ts; scenario IDs PW-IN-005 to PW-IN-008 and PW-XI-006 of the passkey wallet
 * catalogue, #1964).
 * passkey-wallet.spec.ts covers the first sign-in of a new wallet through a link, a redeemed invitation, an open DFX
 * session of another account and the in-app browser (PW-IN-001 to PW-IN-004); this file covers how the invitation
 * reaches the wallet's own sign-in, a stale key, the invitation of a password wallet and a launch after the link.
 *
 * Every case follows the DFX API's switches `invitation` (its Config.walletInvitationEnabled) and `pendingInvite` (its
 * Config.pendingInviteEnabled) as the running DFX API reports them in its public `GET /v1/auth/invite/config`, the
 * answer the app follows too, recorded on the case as `api:invitation=on|off` and `api:pendingInvite=on|off`
 * (followInviteSwitches of fixtures/feature-switches.ts), and never skips. The positions:
 * - `invitation` off (whatever `pendingInvite` says): the app reads no invite from the link, sends nothing to
 *   `/v1/auth/invite`, keeps nothing of it and the new wallet does not sign in to DFX on its own; the DFX API's invite
 *   route itself refuses the invite, with 400 `INVITE_INVALID` while `pendingInvite` is on and with 404 while that one
 *   is off too (the route checks `pendingInvite` first);
 * - `invitation` on, `pendingInvite` off: the device keeps the invite itself (`invite` of `dfx.srv.queryParams`), the
 *   wallet's own sign-in sends it as `wallet`, and the device records it as delivered (`dfx.srv.deliveredInvite`); no
 *   request goes to `/v1/auth/invite`, whose routes answer 404, and a stored key is removed;
 * - both on: the link hands the invite to the DFX API (`POST /v1/auth/invite`), the device keeps only the key, which a
 *   sign-in sends as `inviteKey`; the DFX API redeems the invite with it.
 *
 * Covered:
 * - PW-IN-005: the invitation of the link reaches the new wallet's own sign-in once; with the pending invite, the key the
 *   DFX API reports as pending is sent with that sign-in, the DFX API then reports it redeemed and the device deletes it;
 *   the account is the referrer's confirmed wallet invitation (with `invitation` off: nothing is taken, no sign-in);
 * - PW-IN-006: a key the DFX API does not know, and the key of an invite that expired on the DFX API: the app asks the
 *   DFX API, deletes the key, and a new wallet signs in to DFX on its own no more (without the pending invite, also
 *   with `invitation` off, the app removes a stored key at the start without asking);
 * - PW-IN-008: an invitation link, then a launch of the app with `?address=&signature=` of an existing account that has
 *   a referrer of its own, which keeps it. No session was open before, so the invitation outlives the launch's reset of
 *   the session storage, and the launch's sign-in carries it: the invite as `wallet` without the pending invite, its key
 *   with it (the DFX API redeems a pending invite with every sign-in that carries its key, auth.service.ts of the DFX
 *   API, also when the account keeps its own referrer); with `invitation` off the link left nothing, and the launch's
 *   sign-in carries no invitation. That sign-in ends the invitation on the device (SEC-275: an invitation is used once
 *   and ends with every change of the DFX session): no key and no stored invite are left, and the passkey wallet
 *   created after the launch signs in to DFX on its own no more;
 * - PW-IN-007 and PW-XI-006 (the same scenario): a password wallet (a passkey without PRF) created through an
 *   invitation link, on the loc build against
 *   the wallet-api of the loc build, signs in to DFX on its own with the invitation once, as a PRF wallet does (the
 *   invite as `wallet`, or the key of the pending invite, which the DFX API then reports redeemed), and the account is
 *   the referrer's confirmed wallet invitation; with `invitation` off nothing is taken and no sign-in follows. It first
 *   follows the password wallet on both sides of the loc build (passwordWalletOn of fixtures/password-wallet.ts with the
 *   loc wallet-api): while one is off it proves that a passkey without PRF holds no wallet.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: referrers and their invitation wallets in the DFX database (fixtures/invitation.ts); for
 * PW-IN-006 a key in the format of the DFX API that it never issued, and the end of a pending invite's validity in the
 * DFX database (as after its lifetime); for PW-IN-008 an account with a referrer of its own, by SQL as in auth.spec.ts.
 */

import { createHash } from 'node:crypto';
import { ethers } from 'ethers';
import type { Page, Request } from '@playwright/test';
import { expect, test, trackRow, waitForRow } from './fixtures';
import { loginSignature } from './fixtures/auth';
import { queryOne, queryRows, withDb } from './fixtures/db';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { followInviteSwitches, followSwitch } from './fixtures/feature-switches';
import {
  createInvitationWallet,
  expectInvitationIgnored,
  expectInviteKey,
  expectWalletInvitation,
  storedInvite,
  storedInviteKey,
} from './fixtures/invitation';
import { required } from './fixtures/index';
import {
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openSettingsGroup,
  openWallet,
  registerPasswordWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { LOC_WALLET_API_URL, PASSWORD_ENV, passwordWalletOn, walletApiFeatureOn } from './fixtures/password-wallet';
import { setWalletApiReachable, walletAccountOfCredential, walletDb } from './fixtures/wallet-api';
import { expectUnknownPage } from './fixtures/switch-off';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

const INVITE_KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;
/** The personal password of the password wallet of PW-IN-007 (at least 10 characters). */
const PASSWORD = 'correct horse battery invite';

/**
 * How an invitation link works in this stack, after the DFX API's switches, which the app follows
 * (src/util/invite-switches.ts: `pendingInvite` applies only together with `invitation`):
 * - `off`: `invitation` off, the app reads no invite;
 * - `device`: `invitation` on and `pendingInvite` off, the device keeps the invite itself;
 * - `pending`: both on, the DFX API keeps the invite as a pending invite and the device only its key.
 */
type InvitationMode = 'off' | 'device' | 'pending';

/**
 * Follows the DFX API's switches `invitation` and `pendingInvite` (followInviteSwitches of fixtures/feature-switches.ts,
 * both recorded on the case in every position) and returns the mode. Outside `pending` it first proves what the DFX
 * API's invite routes answer in that position (expectInviteRoutesRefuse), so a case of any position starts from a proof
 * of the DFX API's side.
 */
async function invitationMode(walletName: string): Promise<InvitationMode> {
  const api = await followInviteSwitches();
  const mode: InvitationMode = !api.invitation ? 'off' : api.pending ? 'pending' : 'device';
  if (mode !== 'pending') await expectInviteRoutesRefuse(walletName, api.pendingInvite);
  return mode;
}

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

/** `POST /v1/auth/invite` of `walletName`, asked by the test itself: the HTTP status and the text of the answer. */
async function registerInviteDirectly(walletName: string): Promise<{ status: number; text: string }> {
  const response = await fetch(`${apiBase()}/v1/auth/invite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite: walletName }),
  });
  return { status: response.status, text: await response.text() };
}

/**
 * The DFX API's invite routes outside the pending invite, asked by the test itself: with `pendingInvite` off both answer
 * 404 (`POST /v1/auth/invite` of the invitation wallet and `GET /v1/auth/invite` of a key it never issued); with
 * `pendingInvite` on, which this reaches only while `invitation` is off, the POST is refused with 400
 * `INVITE_INVALID` (pending-invite.service.ts of the DFX API checks `pendingInvite` first, then `invitation`). Neither
 * answer keeps anything on the DFX API.
 */
async function expectInviteRoutesRefuse(walletName: string, apiPendingInvite: boolean): Promise<void> {
  const refused = await registerInviteDirectly(walletName);
  if (apiPendingInvite) {
    expect(refused.status, 'POST /v1/auth/invite while the DFX API takes no invitations').toBe(400);
    expect(refused.text).toContain('INVITE_INVALID');
    return;
  }
  expect(refused.status, 'POST /v1/auth/invite while the DFX API keeps no pending invites').toBe(404);
  expect(await inviteStatus(Buffer.from(ethers.utils.randomBytes(32)).toString('base64url'))).toBe(404);
}

/** The DFX API's answer for the pending invite of `key` (`GET /v1/auth/invite`): its status, or the HTTP status. */
async function inviteStatus(key: string): Promise<string | number> {
  const response = await fetch(`${apiBase()}/v1/auth/invite?key=${encodeURIComponent(key)}`);
  if (!response.ok) return response.status;
  return ((await response.json()) as { status: string }).status;
}

type SignIn = { address: string; wallet?: unknown; inviteKey?: unknown };

/** Records the DFX sign-ins (`POST /v1/auth`) the page sends from now on. */
function recordSignIns(page: Page): SignIn[] {
  const signIns: SignIn[] = [];
  page.on('request', (request: Request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
      signIns.push(request.postDataJSON() as SignIn);
  });
  return signIns;
}

/** Records every request of the page to the pending-invite routes (`/v1/auth/invite`), with its method and status. */
// Each answer is recorded at once, in the order the page got them; its body is read later (`body`, a promise), so an
// entry never waits for the body while the app already acts on the answer.
type InviteRequest = { method: string; key: string | null; status: number; body: Promise<unknown> };

function recordInviteRequests(page: Page): InviteRequest[] {
  const requests: InviteRequest[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname !== '/v1/auth/invite') return;
    requests.push({
      method: response.request().method(),
      key: url.searchParams.get('key'),
      status: response.status(),
      body: response.json().catch(() => undefined),
    });
  });
  return requests;
}

/** The invites the passkey wallet's own sign-in carried while the device keeps the invite (`dfx.srv.deliveredInvite`). */
async function deliveredInvites(page: Page): Promise<unknown> {
  return page.evaluate(() => JSON.parse(window.localStorage.getItem('dfx.srv.deliveredInvite') ?? 'null'));
}

/**
 * The desk signs in for an invitation at its first idle moment, before a visitor can use Settings: once a reload of the
 * data has finished, the desk has been idle, and a sign-in it would start has been sent.
 */
async function settleDesk(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Reload data' }).click();
  await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
}

/** The account the sign-in of `address` opened in the DFX database, tracked for the cleanup. */
async function accountOf(address: string): Promise<number> {
  const user = await waitForRow<{ userDataId: number }>(
    `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [address],
    20_000,
  );
  trackRow('user_data', user.userDataId);
  return user.userDataId;
}

/**
 * The DFX API's `invitation` off: the app read no invite from the link, so it sent nothing to `/v1/auth/invite` (also
 * while `pendingInvite` is on), left nothing on the device (expectInvitationIgnored of fixtures/invitation.ts), and the
 * open wallet did not sign in to DFX.
 */
async function expectNoInvitationTaken(
  page: Page,
  signIns: SignIn[],
  inviteRequests: InviteRequest[],
  walletName: string,
): Promise<void> {
  await settleDesk(page);
  expect(signIns).toEqual([]);
  await expectInvitationIgnored(
    page,
    { invite: inviteRequests.map(({ method }) => `${method} /v1/auth/invite`), signIns },
    walletName,
  );
  expect((await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'))) ?? '').not.toContain(
    walletName,
  );
}

/** Opens /wallet/new: its welcome step shows at once, with no login card. */
async function openNewEntry(page: Page, path: string): Promise<void> {
  await ensurePasskeyPage();
  await page.goto(`${PASSKEY_PAGE_ORIGIN}${path}${path.includes('?') ? '&' : '?'}lang=en`);
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toHaveCount(0);
}

/**
 * Follows the app switch walletNewEntry in the switch set of the run (followSwitch, recorded on the case). While it is
 * off, /wallet/new is no route: it shows what the app shows for a path it does not know (featureRoute of src/App.tsx),
 * no welcome step, and the page created no passkey; the case ends there.
 */
async function newEntryOn(page: Page, device: { createdCredentialIds(): readonly string[] }): Promise<boolean> {
  if (followSwitch('walletNewEntry')) return true;
  await ensurePasskeyPage();
  await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/new');
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toHaveCount(0);
  expect(device.createdCredentialIds()).toEqual([]);
  return false;
}

/** Create wallet of the welcome step of /wallet/new: the desk opens on /wallet. */
async function createFromNewEntry(page: Page, name: string): Promise<void> {
  await page.getByLabel('Wallet name').fill(name);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expectDesk(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
}

/** The wallet-api sessions of the account that were signed out (revoked). */
async function revokedWalletSessions(accountId: string): Promise<number> {
  const [row] = await walletDb<{ revoked: string }>(
    `SELECT count(*)::text AS revoked FROM wallet_session WHERE wallet_account_id = $1 AND revoked_at IS NOT NULL`,
    [accountId],
  );
  return Number(row.revoked);
}

test.describe('Passkey wallet: the invitation of a link and the wallet sign-in', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setWalletApiReachable(true, PASSWORD_ENV);
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('the invitation of the link reaches the new wallet sign-in once; a pending invite is redeemed by the key and the key deleted', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { referrer, walletName } = await createInvitationWallet('passkey-pending-invite-referrer');
    const mode = await invitationMode(walletName);
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    if (mode === 'off') {
      await registerWallet(page, 'E2E pending invite wallet');
      return expectNoInvitationTaken(page, signIns, inviteRequests, walletName);
    }

    let key: string | undefined;
    if (mode === 'pending') {
      // The link hands the invite to the DFX API at once; the device keeps only the key, which the API reports pending.
      key = await expectInviteKey(page);
      await expect.poll(() => inviteRequests.map(({ method, status }) => [method, status])).toEqual([['POST', 201]]);
      expect(((await inviteRequests[0].body) as { key?: unknown }).key).toBe(key);
      expect(await inviteStatus(key)).toBe('Pending');
    } else {
      // The device keeps the invite itself; nothing goes to the DFX API's pending invites.
      await expect.poll(() => storedInvite(page)).toBe(walletName);
      expect(await storedInviteKey(page)).toBeNull();
    }
    expect(signIns).toEqual([]);

    // The new wallet signs in to DFX on its own, with the invitation.
    await registerWallet(page, 'E2E pending invite wallet');
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].wallet).toBe(walletName);
    expect(signIns[0].inviteKey).toBe(key);

    if (key !== undefined) {
      // The DFX API redeemed the invite, and the device deleted the key and never kept the invite.
      await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
      expect(await inviteStatus(key)).toBe('Redeemed');
      expect((await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'))) ?? '').not.toContain(
        walletName,
      );
    } else {
      // The device records that the wallet's own sign-in carried the invite, and that sign-in ended it (SEC-275).
      await expect.poll(() => deliveredInvites(page)).toEqual([walletName]);
      await expect.poll(() => storedInvite(page)).toBeUndefined();
      expect(inviteRequests).toEqual([]);
    }
    await expectWalletInvitation(await accountOf(signIns[0].address), referrer.userDataId);

    // A reload neither hands the invite to the DFX API again nor signs in again for it. Whether the reload keeps this PRF
    // wallet follows the app switch walletReload (the switch set of the run, followSwitch) and the feature
    // sessionReloadSecret of the loc build's wallet-api (its GET /v1/wallet/config), both recorded on the case: while both
    // are on the wallet opens again, otherwise Log in shows and the visitor logs in with the passkey. The reload is one of
    // the same tab (no clock, the real navigation timing), so the switch walletPasskeyOnOpen leaves that alone; its
    // position is recorded too. The open desk then settles (settleDesk), so a sign-in it would start at its first idle
    // moment has been sent before the count.
    const reload = followSwitch('walletReload');
    const kept = (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL)) && reload;
    followSwitch('walletPasskeyOnOpen');
    const before = inviteRequests.length;
    await page.reload();
    if (kept) {
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    } else {
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await loginWallet(page);
    }
    await settleDesk(page);
    expect(inviteRequests.filter((request) => request.method === 'POST')).toHaveLength(mode === 'pending' ? 1 : 0);
    expect(inviteRequests.length).toBe(before);
    expect(signIns).toHaveLength(1);
  });

  // /wallet/new (switch walletNewEntry, followed in the switch set of the run; off, the route is unknown, newEntryOn): the
  // direct entry for a new wallet. The welcome step shows at once and nothing signs in or asks the authenticator before
  // Create wallet; the wallet created there signs in to DFX on its own with the invitation of the link, and the account
  // becomes the referrer's invitation.
  test('/wallet/new: the wallet created from the direct entry signs in to DFX with the invitation of its link', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { referrer, walletName } = await createInvitationWallet('passkey-new-entry-referrer');
    const mode = await invitationMode(walletName);
    const device = await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);
    const passkeyLogins = countPasskeySignIns(page);
    if (!(await newEntryOn(page, device))) {
      expect(signIns).toEqual([]);
      expect(passkeyLogins()).toBe(0);
      return;
    }

    await openNewEntry(page, `/wallet/new?invite=${encodeURIComponent(walletName)}`);
    // no passkey of any kind before Create wallet: neither a new one nor a login of an existing one
    expect(device.createdCredentialIds()).toEqual([]);
    expect(passkeyLogins()).toBe(0);
    if (mode === 'off') {
      await createFromNewEntry(page, 'E2E new entry wallet');
      return expectNoInvitationTaken(page, signIns, inviteRequests, walletName);
    }

    let key: string | undefined;
    if (mode === 'pending') {
      key = await expectInviteKey(page);
      expect(await inviteStatus(key)).toBe('Pending');
    } else {
      await expect.poll(() => storedInvite(page)).toBe(walletName);
    }
    expect(signIns).toEqual([]);

    await createFromNewEntry(page, 'E2E new entry wallet');
    expect(device.createdCredentialIds()).toHaveLength(1);
    expect(passkeyLogins()).toBe(0);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].wallet).toBe(walletName);
    expect(signIns[0].inviteKey).toBe(key);
    if (key !== undefined) await expect.poll(() => inviteStatus(key as string), { timeout: 30_000 }).toBe('Redeemed');
    await expectWalletInvitation(await accountOf(signIns[0].address), referrer.userDataId);
  });

  // /wallet/new while a wallet is open on this device: nothing is replaced until the customer confirms. The confirmed
  // "Sign out and create a new wallet" ends that wallet's wallet-api session and its own DFX session, keeps its passkey
  // (the wallet is not deleted), and shows the welcome step of the next wallet. Follows walletNewEntry (newEntryOn).
  test('/wallet/new: Sign out and create a new wallet ends the open wallet sessions only after the confirmation', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { walletName } = await createInvitationWallet('passkey-new-entry-signout-referrer');
    const mode = await invitationMode(walletName);
    const device = await installPrfAuthenticator(page);
    const signIns = recordSignIns(page);
    if (!(await newEntryOn(page, device))) {
      expect(signIns).toEqual([]);
      return;
    }

    await openNewEntry(page, `/wallet/new?invite=${encodeURIComponent(walletName)}`);
    await createFromNewEntry(page, 'E2E first wallet');
    const [credentialId] = device.createdCredentialIds();
    const account = required(await walletAccountOfCredential(credentialId), 'wallet-api account of the new passkey');
    if (mode !== 'off') {
      await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
      await expect
        .poll(() => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')))
        .not.toBeNull();
    }
    const revokedBefore = await revokedWalletSessions(account.wallet_account_id);

    // The visitor opens /wallet/new again in this tab (an in-app navigation, so the open wallet is not reloaded away).
    await page.evaluate(() => {
      window.history.pushState({}, '', '/wallet/new');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeVisible();
    expect(await revokedWalletSessions(account.wallet_account_id)).toBe(revokedBefore);

    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByRole('button', { name: 'Sign out and create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible({
      timeout: 30_000,
    });
    await expect
      .poll(() => revokedWalletSessions(account.wallet_account_id), { timeout: 30_000 })
      .toBeGreaterThan(revokedBefore);
    if (mode !== 'off') {
      await expect.poll(() => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBeNull();
    }
    // not deleted: the passkey stays valid for its wallet, and no new passkey was created
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    expect(device.createdCredentialIds()).toEqual([credentialId]);
  });

  test('a key the DFX API does not know, or whose invite expired, is deleted and a new wallet signs in on its own no more', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { walletName } = await createInvitationWallet('passkey-stale-invite-referrer');
    const mode = await invitationMode(walletName);
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);
    await openWallet(page);

    // A key in the API's format that it never issued, as an earlier start may have left it on the device.
    const unknown = Buffer.from(ethers.utils.randomBytes(32)).toString('base64url');
    expect(unknown).toMatch(INVITE_KEY_FORMAT);
    expect(await inviteStatus(unknown)).toBe(404);
    await page.evaluate((key) => window.localStorage.setItem('dfx.srv.inviteKey', key), unknown);
    await openWallet(page);
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();

    if (mode !== 'pending') {
      // Without the pending invite the start removes a stored key without asking the DFX API.
      expect(inviteRequests).toEqual([]);
    } else {
      // The start asks the DFX API, which does not know the key (404).
      await expect
        .poll(() => inviteRequests.map(({ method, key, status }) => [method, key, status]))
        .toEqual([['GET', unknown, 404]]);

      // The key of an invite whose validity ended on the DFX API (planted: the end of its lifetime).
      const registered = await fetch(`${apiBase()}/v1/auth/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invite: walletName }),
      });
      expect(registered.ok, `POST /v1/auth/invite returned ${registered.status}`).toBe(true);
      const expired = ((await registered.json()) as { key: string }).key;
      expect(expired).toMatch(INVITE_KEY_FORMAT);
      await expirePendingInvite(expired);
      expect(await inviteStatus(expired)).toBe('Expired');
      await page.evaluate((key) => window.localStorage.setItem('dfx.srv.inviteKey', key), expired);
      await openWallet(page);
      await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
      await expect
        .poll(() =>
          inviteRequests.filter((request) => request.key === expired).map(({ method, status }) => [method, status]),
        )
        .toEqual([['GET', 200]]);
      expect(await inviteRequests.find((request) => request.key === expired)?.body).toEqual({ status: 'Expired' });
    }

    // No invitation is left: the new wallet opens without signing in to DFX on its own.
    await registerWallet(page, 'E2E stale invite wallet');
    await settleDesk(page);
    expect(signIns).toEqual([]);
    expect(await storedInviteKey(page)).toBeNull();
    // Without the pending invite no request went to its routes, also not later in the visit.
    if (mode !== 'pending') expect(inviteRequests).toEqual([]);
  });

  test('a launch after the link carries the invitation and ends it; the launched account keeps its referrer and the later passkey wallet signs in on its own no more', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { walletName } = await createInvitationWallet('passkey-launch-invite-referrer');
    const mode = await invitationMode(walletName);
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    const key = mode === 'pending' ? await expectInviteKey(page) : undefined;
    if (mode === 'device') await expect.poll(() => storedInvite(page)).toBe(walletName);
    if (mode === 'off') {
      // The DFX API's invitation off: the app read no invite from the link and keeps nothing of it, so the launch's
      // sign-in below carries no invitation.
      expect(await storedInvite(page)).toBeUndefined();
      expect(await storedInviteKey(page)).toBeNull();
    }

    // A partner launches the app for an existing account that has a referrer of its own (starting state by SQL, as in
    // auth.spec.ts): its sign-up ran before, without the invitation.
    const otherReferrer = await createUser({ tag: 'passkey-launch-other-referrer', language: 'EN' });
    const otherRef =
      (await queryOne<{ ref: string | null }>(`SELECT ref FROM "user" WHERE id = $1`, [otherReferrer.userId]))?.ref ??
      `e2e-${otherReferrer.userId}`;
    const launcher = ethers.Wallet.createRandom();
    const launch = { address: launcher.address, privateKey: launcher.privateKey, mnemonic: launcher.mnemonic.phrase };
    const firstSignUp = await fetch(`${apiBase()}/v1/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: launch.address, signature: await loginSignature(launch) }),
    });
    expect(firstSignUp.ok, `POST /v1/auth returned ${firstSignUp.status}`).toBe(true);
    const launched = await accountOf(launch.address);
    await withDb(async (client) => {
      await client.query(`UPDATE "user" SET ref = $1 WHERE id = $2`, [otherRef, otherReferrer.userId]);
      await client.query(`UPDATE "user" SET "usedRef" = $1 WHERE address = $2`, [otherRef, launch.address]);
    });

    // The launch clears the session storage of the page; the invitation (its key, or the invite itself) stays.
    await page.goto(
      `${PASSKEY_PAGE_ORIGIN}/?address=${encodeURIComponent(launch.address)}&signature=${encodeURIComponent(
        await loginSignature(launch),
      )}&lang=en`,
    );
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].address).toBe(launch.address);
    expect(signIns[0].inviteKey).toBe(key);
    expect(signIns[0].wallet).toBe(mode === 'device' ? walletName : undefined);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 30_000 })
      .toBeTruthy();

    // The launched account keeps its own referrer.
    expect(
      await queryRows<{ id: number }>(`SELECT id FROM recommendation WHERE "recommendedId" = $1`, [launched]),
    ).toEqual([]);
    expect(
      required(
        await queryOne<{ usedRef: string }>(`SELECT "usedRef" AS "usedRef" FROM "user" WHERE address = $1`, [
          launch.address,
        ]),
        'launched user',
      ).usedRef,
    ).toBe(otherRef);
    if (key !== undefined) {
      // The DFX API redeemed the pending invite with the launch's sign-in.
      expect(await inviteStatus(key)).toBe('Redeemed');
    }
    // SEC-275: the sign-in that carried the invitation ended it on the device, in every position: no key and no stored
    // invite are left. The launch's sign-in is no sign-in of the passkey wallet, so nothing is recorded as delivered.
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    await expect.poll(() => storedInvite(page), { timeout: 30_000 }).toBeUndefined();
    expect(await deliveredInvites(page)).toBeNull();

    // No invitation is left for the passkey wallet created after the launch: it signs in to DFX on its own no more.
    await openWallet(page, '/wallet');
    await registerWallet(page, 'E2E invite after launch wallet');
    await settleDesk(page);
    expect(signIns).toHaveLength(1);
    expect(await storedInvite(page)).toBeUndefined();
    expect(await storedInviteKey(page)).toBeNull();
    // Without the pending invite no request went to its routes. With it: the registration of the link, and one check of
    // the kept key when the launch loaded the app (a new page load reads the key the launch left and asks the DFX API
    // for its status); the page load of the wallet afterwards finds no key and asks nothing.
    if (mode !== 'pending') {
      expect(inviteRequests).toEqual([]);
    } else {
      expect(inviteRequests.map(({ method, key, status }) => [method, key, status])).toEqual([
        ['POST', null, 201],
        ['GET', key, 200],
      ]);
    }
  });

  // PW-IN-007 and PW-XI-006: a password wallet (a passkey without PRF) created through an invitation link, on the loc
  // build against the wallet-api of the loc build, whose DFX login the harness's `api` accepts (the `loc` login text).
  test('a password wallet created through an invitation link signs in to DFX on its own as the invitation, once', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { referrer, walletName } = await createInvitationWallet('passkey-password-invite-referrer');
    const mode = await invitationMode(walletName);
    // The password wallet on both sides of the loc build (the app switch and the feature of the loc build's wallet-api):
    // while one is off, passwordWalletOn proves that a passkey without PRF holds no wallet, and the case ends there.
    if (!(await passwordWalletOn(page, 'E2E password invite switched off', 'loc'))) return;
    await installPrfAuthenticator(page, { prf: false });
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    if (mode === 'off') {
      await registerPasswordWallet(page, 'E2E password invite wallet', PASSWORD);
      return expectNoInvitationTaken(page, signIns, inviteRequests, walletName);
    }

    let key: string | undefined;
    if (mode === 'pending') {
      key = await expectInviteKey(page);
      await expect.poll(() => inviteRequests.map(({ method, status }) => [method, status])).toEqual([['POST', 201]]);
      expect(await inviteStatus(key)).toBe('Pending');
    } else {
      await expect.poll(() => storedInvite(page)).toBe(walletName);
      expect(await storedInviteKey(page)).toBeNull();
    }
    expect(signIns).toEqual([]);

    // The new password wallet signs in to DFX on its own, with the invitation, as a PRF wallet does.
    await registerPasswordWallet(page, 'E2E password invite wallet', PASSWORD);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].wallet).toBe(walletName);
    expect(signIns[0].inviteKey).toBe(key);
    if (key !== undefined) {
      await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
      expect(await inviteStatus(key)).toBe('Redeemed');
    } else {
      await expect.poll(() => deliveredInvites(page)).toEqual([walletName]);
      await expect.poll(() => storedInvite(page)).toBeUndefined();
      expect(inviteRequests).toEqual([]);
    }
    await expectWalletInvitation(await accountOf(signIns[0].address), referrer.userDataId);

    // Once: the desk does not sign in again for the invitation, and nothing more goes to the invite routes.
    const before = inviteRequests.length;
    await settleDesk(page);
    expect(signIns).toHaveLength(1);
    expect(inviteRequests.length).toBe(before);
  });
});

/**
 * Ends the validity of the pending invite of `key` in the DFX database, as after its lifetime: the DFX API keeps only
 * the SHA-256 hash of the key (`pending_invite.keyHash`) and its end (`expiry`).
 */
async function expirePendingInvite(key: string): Promise<void> {
  const keyHash = createHash('sha256').update(key).digest('hex');
  const rows = await queryRows<{ id: number }>(
    `UPDATE pending_invite SET expiry = NOW() - INTERVAL '1 minute' WHERE "keyHash" = $1 RETURNING id`,
    [keyHash],
  );
  expect(rows, 'the pending invite of the key in the DFX database').toHaveLength(1);
}
