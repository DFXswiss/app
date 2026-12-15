/**
 * Invitation links on the passkey wallet (switches `walletInvitation` and `walletPendingInvite`, their values in
 * `src/config/features/`; the DFX API's switches `invitation` and `pendingInvite`; scenario IDs PW-IN-005 to PW-IN-008
 * of the passkey wallet catalogue, #1964). passkey-wallet.spec.ts covers the first sign-in of a new wallet through a link, a
 * redeemed invitation, an open DFX session of another account and the in-app browser (PW-IN-001 to PW-IN-004); this
 * file covers how the invitation reaches the wallet's own sign-in, a stale key and a launch after the link.
 *
 * Every case follows both app switches of the switch set the harness builds with (fixtures/switch-positions.ts) and the
 * DFX API's switches `invitation` (its Config.walletInvitationEnabled) and `pendingInvite` (its Config.pendingInviteEnabled),
 * as the running DFX API reports them in its public `GET /v1/auth/invite/config` (their values are in the DFX API's
 * configuration), recorded on the case as `dfx-api:invitation=on|off` and `dfx-api:pendingInvite=on|off`
 * (dfxApiInviteSwitches). Two positions of the DFX API end a case with their own proof:
 * - `pendingInvite` off while the app hands invites to it: both invite routes answer 404, the link's registration fails,
 *   the device keeps no key and no invite, and the new wallet does not sign in to DFX on its own;
 * - `invitation` off: the invite route refuses every invite, with 400 `INVITE_INVALID` while `pendingInvite` is on and
 *   with 404 while that one is off too (the route checks `pendingInvite` first); with the app's pending invite the
 *   device then keeps nothing and the new wallet does not sign in for it, without it the new wallet's sign-in sends the
 *   invite as `wallet` and the DFX API records no invitation of its account.
 * The positions the app knows:
 * - `walletInvitation` off: the app reads no invite from the link, keeps nothing of it and the new wallet does not sign
 *   in to DFX on its own;
 * - `walletInvitation` on, `walletPendingInvite` off: the device keeps the invite itself (`invite` of
 *   `dfx.srv.queryParams`), the wallet's own sign-in sends it as `wallet`, and the device records it as delivered
 *   (`dfx.srv.deliveredInvite`); no request goes to `/v1/auth/invite` and a stored key is removed;
 * - both on: the link hands the invite to the DFX API (`POST /v1/auth/invite`), the device keeps only the key, which a
 *   sign-in sends as `inviteKey`; the DFX API redeems the invite with it.
 *
 * Covered:
 * - PW-IN-005: the invitation of the link reaches the new wallet's own sign-in once; with the pending invite, the key the
 *   DFX API reports as pending is sent with that sign-in, the DFX API then reports it redeemed and the device deletes it;
 *   the account is the referrer's confirmed wallet invitation;
 * - PW-IN-006: a key the DFX API does not know, and the key of an invite that expired on the DFX API: the app asks the
 *   DFX API, deletes the key, and a new wallet signs in to DFX on its own no more (without the pending invite, the app
 *   removes a stored key at the start without asking);
 * - PW-IN-008: an invitation link, then a launch of the app with `?address=&signature=` of an existing account that has
 *   a referrer of its own, which keeps it. No session was open before, so the invitation outlives the launch's reset of
 *   the session storage, and the launch's sign-in carries it: the invite as `wallet` without the pending invite, its key
 *   with it (the DFX API redeems a pending invite with every sign-in that carries its key, auth.service.ts of the DFX
 *   API, also when the account keeps its own referrer). That sign-in ends the invitation on the device (SEC-275: an
 *   invitation is used once and ends with every change of the DFX session): no key and no stored invite are left, and
 *   the passkey wallet created after the launch signs in to DFX on its own no more.
 *
 * Not covered here: PW-IN-007, the invitation of a password wallet (a passkey without PRF). A password wallet needs
 * wallet-api's feature `passwordWallet` (its value is in wallet-api's configuration), so such a case runs on the DEV
 * build against wallet-api behind front-api-dev, as the other password cases do. That build signs its DFX login with
 * the login text of the `dev` environment (`LoginAutoSigner` of `@dfx.swiss/wallet`, environment from
 * `walletEnvForHost`), while the one DFX API of the harness (`loc`) answers with the text of `loc`: the signer refuses
 * it (`LoginMessageMismatchError`) and no sign-in is sent. The gap of
 * the harness is DFXswiss/app#2091; until it is closed, the unit tests of the invitation and the password wallet cover it
 * (docs/test-architecture.md).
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
import {
  createInvitationWallet,
  expectInviteKey,
  expectWalletInvitation,
  storedInvite,
  storedInviteKey,
} from './fixtures/invitation';
import { required } from './fixtures/index';
import { installPrfAuthenticator, openSettingsGroup, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { followAppSwitch } from './fixtures/switch-positions';
import { setWalletApiReachable } from './fixtures/wallet-api';
import { PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

const INVITE_KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/**
 * How an invitation link works in this stack:
 * - `off`: the app reads no invite (app switch `walletInvitation` off);
 * - `device`: the device keeps the invite itself (app `walletPendingInvite` off), the DFX API takes invitations;
 * - `pending`: the DFX API keeps the invite as a pending invite (both app switches and both DFX API switches on);
 * - `api-pending-off`: the app hands the invite to the DFX API, whose switch `pendingInvite` is off;
 * - `api-invitation-off`: the app takes the invite, but the DFX API's switch `invitation` (Config.walletInvitationEnabled)
 *   is off, so it applies no invitation (and keeps no pending invite).
 */
type InvitationMode = 'off' | 'device' | 'pending' | 'api-pending-off' | 'api-invitation-off';

/**
 * Follows the app switches `walletInvitation` and `walletPendingInvite` (the latter applies only together with the
 * former) and the DFX API's switches `invitation` and `pendingInvite` (dfxApiInviteSwitches); returns the mode and the
 * DFX API's switches. The invite route of the DFX API checks `pendingInvite` first (404) and `invitation` after it
 * (400 `INVITE_INVALID`), so a mode that asks the route itself expects the answer of the first switch that is off.
 */
async function invitationMode(): Promise<{
  mode: InvitationMode;
  api: { invitation: boolean; pendingInvite: boolean };
}> {
  const invitation = followAppSwitch('walletInvitation');
  const pending = followAppSwitch('walletPendingInvite');
  const api = await dfxApiInviteSwitches();
  if (!invitation) return { mode: 'off', api };
  if (pending && !api.pendingInvite) return { mode: 'api-pending-off', api };
  if (!api.invitation) return { mode: 'api-invitation-off', api };
  return { mode: pending ? 'pending' : 'device', api };
}

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

/**
 * The DFX API's invitation switches as the running DFX API reports them (`GET /v1/auth/invite/config`, public, answered in
 * every position: `invitation` is its Config.walletInvitationEnabled, `pendingInvite` its Config.pendingInviteEnabled;
 * their values are in the DFX API's configuration), recorded on the case (annotation `switch`,
 * `dfx-api:invitation=on|off` and `dfx-api:pendingInvite=on|off`).
 */
async function dfxApiInviteSwitches(): Promise<{ invitation: boolean; pendingInvite: boolean }> {
  const response = await fetch(`${apiBase()}/v1/auth/invite/config`);
  expect(response.status, 'GET /v1/auth/invite/config of the DFX API').toBe(200);
  const body = (await response.json()) as { invitation?: unknown; pendingInvite?: unknown };
  if (typeof body.invitation !== 'boolean' || typeof body.pendingInvite !== 'boolean') {
    throw new Error(
      `GET /v1/auth/invite/config names no switches invitation and pendingInvite: ${JSON.stringify(body)}`,
    );
  }
  const switches = { invitation: body.invitation, pendingInvite: body.pendingInvite };
  for (const [name, on] of Object.entries(switches)) {
    test.info().annotations.push({ type: 'switch', description: `dfx-api:${name}=${on ? 'on' : 'off'}` });
  }
  return switches;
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
 * The DFX API's switch `pendingInvite` off while the app hands invites to it: both invite routes are refused (404), the
 * link's registration fails, so the device keeps no key and no invite, and the new wallet does not sign in to DFX on
 * its own for the invitation. Starts on a fresh page and ends the case.
 */
async function expectPendingInviteUnreachable(
  page: Page,
  walletName: string,
  signIns: SignIn[],
  inviteRequests: InviteRequest[],
): Promise<void> {
  expect((await registerInviteDirectly(walletName)).status, 'POST /v1/auth/invite while pendingInvite is off').toBe(
    404,
  );
  expect(await inviteStatus(Buffer.from(ethers.utils.randomBytes(32)).toString('base64url'))).toBe(404);

  await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
  await expect.poll(() => inviteRequests.map(({ method, status }) => [method, status])).toEqual([['POST', 404]]);
  expect(await storedInviteKey(page)).toBeNull();
  expect(await storedInvite(page)).toBeUndefined();
  await registerWallet(page, 'E2E invitation without pending invites');
  await settleDesk(page);
  expect(signIns).toEqual([]);
  expect(await storedInviteKey(page)).toBeNull();
}

/**
 * The DFX API's switch `invitation` off (Config.walletInvitationEnabled): it creates no invitation for a sign-in that
 * names the invitation wallet, and its invite route refuses every invite, with 400 `INVITE_INVALID` while its switch
 * `pendingInvite` is on and with 404 while that one is off too (the route checks it first). With the app's pending
 * invite on (which reaches this mode only while the DFX API's `pendingInvite` is on), the link's registration is refused
 * with 400, the device keeps no key and no invite and the new wallet does not sign in for the invitation; with it off,
 * the device keeps the invite and the new wallet's sign-in sends it as `wallet`, and the DFX API records no invitation
 * of its account. Starts on a fresh page and ends the case.
 */
async function expectNoApiInvitation(
  page: Page,
  walletName: string,
  signIns: SignIn[],
  inviteRequests: InviteRequest[],
  apiPendingInvite: boolean,
): Promise<void> {
  const refused = await registerInviteDirectly(walletName);
  if (apiPendingInvite) {
    expect(refused.status, 'POST /v1/auth/invite while the DFX API takes no invitations').toBe(400);
    expect(refused.text).toContain('INVITE_INVALID');
  } else {
    expect(refused.status, 'POST /v1/auth/invite while the DFX API keeps no pending invites').toBe(404);
  }

  await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
  if (followAppSwitch('walletPendingInvite')) {
    await expect.poll(() => inviteRequests.map(({ method, status }) => [method, status])).toEqual([['POST', 400]]);
    expect(await storedInviteKey(page)).toBeNull();
    expect(await storedInvite(page)).toBeUndefined();
    await registerWallet(page, 'E2E invitation without API invitations');
    await settleDesk(page);
    expect(signIns).toEqual([]);
    return;
  }
  await expect.poll(() => storedInvite(page)).toBe(walletName);
  await registerWallet(page, 'E2E invitation without API invitations');
  await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
  expect(signIns[0].wallet).toBe(walletName);
  expect(signIns[0].inviteKey).toBeUndefined();
  const account = await accountOf(signIns[0].address);
  expect(
    await queryRows<{ id: number }>(`SELECT id FROM recommendation WHERE "recommendedId" = $1`, [account]),
  ).toEqual([]);
  expect(inviteRequests).toEqual([]);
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

/** `walletInvitation` off: the link left nothing on the device, and the open wallet did not sign in to DFX. */
async function expectNoInvitationTaken(
  page: Page,
  signIns: SignIn[],
  inviteRequests: unknown[],
  walletName: string,
): Promise<void> {
  await settleDesk(page);
  expect(signIns).toEqual([]);
  expect(inviteRequests).toEqual([]);
  expect(await storedInviteKey(page)).toBeNull();
  expect(await storedInvite(page)).toBeUndefined();
  expect((await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'))) ?? '').not.toContain(
    walletName,
  );
}

test.describe('Passkey wallet: the invitation of a link and the wallet sign-in', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setWalletApiReachable(true, 'dev');
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('the invitation of the link reaches the new wallet sign-in once; a pending invite is redeemed by the key and the key deleted', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { mode, api } = await invitationMode();
    const { referrer, walletName } = await createInvitationWallet('passkey-pending-invite-referrer');
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);
    if (mode === 'api-pending-off') return expectPendingInviteUnreachable(page, walletName, signIns, inviteRequests);
    if (mode === 'api-invitation-off') {
      return expectNoApiInvitation(page, walletName, signIns, inviteRequests, api.pendingInvite);
    }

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

    // A reload neither hands the invite to the DFX API again nor signs in again for it.
    const before = inviteRequests.length;
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Settings' }).or(page.getByText('Log in with your passkey')),
    ).toBeVisible({ timeout: 30_000 });
    expect(inviteRequests.filter((request) => request.method === 'POST')).toHaveLength(mode === 'pending' ? 1 : 0);
    expect(inviteRequests.length).toBe(before);
    expect(signIns).toHaveLength(1);
  });

  test('a key the DFX API does not know, or whose invite expired, is deleted and a new wallet signs in on its own no more', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { mode, api } = await invitationMode();
    const { walletName } = await createInvitationWallet('passkey-stale-invite-referrer');
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);
    if (mode === 'api-pending-off') return expectPendingInviteUnreachable(page, walletName, signIns, inviteRequests);
    if (mode === 'api-invitation-off') {
      return expectNoApiInvitation(page, walletName, signIns, inviteRequests, api.pendingInvite);
    }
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
    const { mode, api } = await invitationMode();
    const { walletName } = await createInvitationWallet('passkey-launch-invite-referrer');
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);
    if (mode === 'api-pending-off') return expectPendingInviteUnreachable(page, walletName, signIns, inviteRequests);
    if (mode === 'api-invitation-off') {
      return expectNoApiInvitation(page, walletName, signIns, inviteRequests, api.pendingInvite);
    }

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    const key = mode === 'pending' ? await expectInviteKey(page) : undefined;
    if (mode === 'device') await expect.poll(() => storedInvite(page)).toBe(walletName);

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
