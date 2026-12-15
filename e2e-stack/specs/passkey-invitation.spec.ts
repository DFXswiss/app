/**
 * Invitation links on the passkey wallet (switches `walletInvitation` and `walletPendingInvite`, their values in
 * `src/config/features/`; the DFX API's switch `pendingInvite`; catalogue rows PW-IN-005 to PW-IN-008 of
 * docs/passkey-wallet-scenarios.md). passkey-wallet.spec.ts covers the first sign-in of a new wallet through a link, a
 * redeemed invitation, an open DFX session of another account and the in-app browser (PW-IN-001 to PW-IN-004); this
 * file covers how the invitation reaches the wallet's own sign-in, a stale key, a password wallet and a launch after the
 * link.
 *
 * Every case follows both switches of the switch set the harness builds with (fixtures/switch-positions.ts), in each of
 * the three positions the app knows:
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
 * - PW-IN-007: a password wallet (a passkey without PRF) through an invitation link signs in to DFX on its own after its
 *   password is set, as a PRF wallet does, and not again after the next unlock. It runs on the DEV build (test.json) on
 *   http://localhost:3003, whose API name dev.api.dfx.swiss reaches the DFX API of the harness through front-api-dev,
 *   and its wallet-api in DEV has `passwordWallet` on (compose.yml, "The hosted relying parties"); it also follows the
 *   switch `passwordWallet`;
 * - PW-IN-008: an invitation link, then a launch of the app with `?address=&signature=` of an existing account that has
 *   a referrer of its own, which keeps it. Without the pending invite, the launch's sign-in sends the invite as `wallet`
 *   and the invitation outlives the launch: the passkey wallet created after it signs in with it and becomes the
 *   referrer's invitation. With the pending invite, the key outlives the launch's reset of the session storage and the
 *   launch's sign-in carries it; the DFX API redeems a pending invite with every sign-in that carries its key
 *   (auth.service.ts of the DFX API, also when the account keeps its own referrer), so the passkey wallet created after
 *   the launch signs in to DFX on its own no more.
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
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  createInvitationWallet,
  expectInviteKey,
  expectWalletInvitation,
  storedInvite,
  storedInviteKey,
} from './fixtures/invitation';
import { required } from './fixtures/index';
import { installPrfAuthenticator, openWallet, registerPasswordWallet, registerWallet } from './fixtures/passkey-wallet';
import { expectNoPasswordWallet, followAppSwitch } from './fixtures/switch-positions';
import { setWalletApiReachable } from './fixtures/wallet-api';
import { PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

// The password case runs the DEV build, which calls dev.api.dfx.swiss; only this browser resolves it, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const INVITE_KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const PASSWORD = 'correct horse battery invite';

/** How the app treats an invitation link in this build: not at all, kept on the device, or as a pending invite. */
type InvitationMode = 'off' | 'device' | 'pending';

/** Follows `walletInvitation` and `walletPendingInvite` (the latter applies only together with the former). */
function invitationMode(): InvitationMode {
  const invitation = followAppSwitch('walletInvitation');
  const pending = followAppSwitch('walletPendingInvite');
  if (!invitation) return 'off';
  return pending ? 'pending' : 'device';
}

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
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
function recordInviteRequests(page: Page): { method: string; key: string | null; status: number; body: unknown }[] {
  const requests: { method: string; key: string | null; status: number; body: unknown }[] = [];
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (url.pathname !== '/v1/auth/invite') return;
    const body = await response.json().catch(() => undefined);
    requests.push({
      method: response.request().method(),
      key: url.searchParams.get('key'),
      status: response.status(),
      body,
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
    const mode = invitationMode();
    const { referrer, walletName } = await createInvitationWallet('passkey-pending-invite-referrer');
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
      expect(inviteRequests.map(({ method, status }) => [method, status])).toEqual([['POST', 201]]);
      expect((inviteRequests[0].body as { key?: unknown }).key).toBe(key);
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
      // The device records that the wallet's own sign-in carried the invite.
      await expect.poll(() => deliveredInvites(page)).toEqual([walletName]);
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
    const mode = invitationMode();
    const { walletName } = await createInvitationWallet('passkey-stale-invite-referrer');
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
      expect(inviteRequests.map(({ method, key, status }) => [method, key, status])).toEqual([['GET', unknown, 404]]);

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
      expect(
        inviteRequests.filter((request) => request.key === expired).map(({ method, status }) => [method, status]),
      ).toEqual([['GET', 200]]);
    }

    // No invitation is left: the new wallet opens without signing in to DFX on its own.
    await registerWallet(page, 'E2E stale invite wallet');
    await settleDesk(page);
    expect(signIns).toEqual([]);
    expect(await storedInviteKey(page)).toBeNull();
  });

  test('a password wallet through an invitation link signs in to DFX on its own, as a PRF wallet does, and once', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const password = followAppSwitch('passwordWallet');
    const mode = invitationMode();
    const { referrer, walletName } = await createInvitationWallet('passkey-password-invite-referrer');
    await allowHostedNames(page);
    await installPrfAuthenticator(page, { prf: false });
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);
    const origin = await ensureLocalBuildPage('dev');

    await page.goto(`${origin}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    if (!password) return expectNoPasswordWallet(page, 'E2E password invite wallet');
    if (mode === 'off') {
      await registerPasswordWallet(page, 'E2E password invite wallet', PASSWORD);
      return expectNoInvitationTaken(page, signIns, inviteRequests, walletName);
    }
    const key = mode === 'pending' ? await expectInviteKey(page) : undefined;
    if (key !== undefined) expect(await inviteStatus(key)).toBe('Pending');
    else await expect.poll(() => storedInvite(page)).toBe(walletName);

    await registerPasswordWallet(page, 'E2E password invite wallet', PASSWORD);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].wallet).toBe(walletName);
    expect(signIns[0].inviteKey).toBe(key);
    if (key !== undefined) {
      await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
      expect(await inviteStatus(key)).toBe('Redeemed');
    } else {
      await expect.poll(() => deliveredInvites(page)).toEqual([walletName]);
    }
    await expectWalletInvitation(await accountOf(signIns[0].address), referrer.userDataId);

    // Signed out of the wallet and of DFX, the next unlock with the password does not sign in for the invitation again.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await openWalletAt(page, origin);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await settleDesk(page);
    expect(signIns).toHaveLength(1);
  });

  test('a launch after the link: the launched account keeps its referrer, and the invitation reaches the later passkey wallet only without the pending invite', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const mode = invitationMode();
    const { referrer, walletName } = await createInvitationWallet('passkey-launch-invite-referrer');
    await installPrfAuthenticator(page);
    const inviteRequests = recordInviteRequests(page);
    const signIns = recordSignIns(page);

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
      // The DFX API redeemed the pending invite with the launch's sign-in, and the device deleted the key.
      expect(await inviteStatus(key)).toBe('Redeemed');
      await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    }
    if (mode === 'device') {
      // The invite outlived the launch, and no wallet sign-in carried it yet.
      expect(await storedInvite(page)).toBe(walletName);
      expect(await deliveredInvites(page)).toBeNull();
    }

    await openWallet(page, '/wallet');
    await registerWallet(page, 'E2E invite after launch wallet');
    if (mode !== 'device') {
      // No invitation is left for the passkey wallet: it signs in to DFX on its own no more.
      await settleDesk(page);
      expect(signIns).toHaveLength(1);
      if (mode === 'off') expect(inviteRequests).toEqual([]);
      return;
    }
    // The passkey wallet created after the launch signs in with the invitation and becomes the referrer's invitation.
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(2);
    expect(signIns[1].wallet).toBe(walletName);
    expect(signIns[1].inviteKey).toBeUndefined();
    await expectWalletInvitation(await accountOf(signIns[1].address), referrer.userDataId);
    expect(inviteRequests).toEqual([]);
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
