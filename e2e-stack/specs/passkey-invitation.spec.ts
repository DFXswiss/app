/**
 * Invitation links on the passkey wallet with the pending invite of the DFX API (switches `walletInvitation` and
 * `walletPendingInvite`, their values in `src/config/features/`; the DFX API's switch `pendingInvite`; catalogue rows
 * PW-IN-005 to PW-IN-008 of docs/passkey-wallet-scenarios.md). passkey-wallet.spec.ts covers the first sign-in of a new
 * wallet through a link, a redeemed invitation, an open DFX session of another account and the in-app browser
 * (PW-IN-001 to PW-IN-004); this file covers the key of the pending invite itself, a stale key, a password wallet and a
 * launch after the link.
 *
 * Covered:
 * - PW-IN-005: the link hands the invite to the DFX API (`POST /v1/auth/invite`), the device keeps only its key, which
 *   the DFX API reports as pending; the new wallet's own sign-in sends exactly that key, the DFX API reports the invite
 *   redeemed, the device deletes the key, and the account is the referrer's confirmed wallet invitation;
 * - PW-IN-006: a key the DFX API does not know, and the key of an invite that expired on the DFX API: the app asks the
 *   DFX API, deletes the key, and a new wallet signs in to DFX on its own no more;
 * - PW-IN-007: a password wallet (a passkey without PRF) through an invitation link signs in to DFX on its own with the
 *   key after its password is set, as a PRF wallet does. It runs on the DEV build (test.json) on http://localhost:3003,
 *   whose API name dev.api.dfx.swiss reaches the DFX API of the harness through front-api-dev, and its wallet-api in DEV
 *   has `passwordWallet` on (compose.yml, "The hosted relying parties");
 * - PW-IN-008: an invitation link, then a launch of the app with `?address=&signature=` of an existing account that has
 *   a referrer of its own: the key outlives the launch's reset of the session storage, and the launch's sign-in carries
 *   it. The DFX API redeems a pending invite with every sign-in that carries its key (auth.service.ts of the DFX API,
 *   also when the account keeps its own referrer), so the invitation does not reach the passkey wallet created after
 *   the launch: it signs in to DFX on its own no more. The launched account keeps its referrer.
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
  storedInviteKey,
} from './fixtures/invitation';
import { required } from './fixtures/index';
import { installPrfAuthenticator, openWallet, registerPasswordWallet, registerWallet } from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';
import { PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

// The password case runs the DEV build, which calls dev.api.dfx.swiss; only this browser resolves it, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const INVITE_KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;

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

/**
 * The desk signs in for a pending invitation at its first idle moment, before a visitor can use Settings: once a reload
 * of the data has finished, the desk has been idle, and a sign-in it would start has been sent.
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

test.describe('Passkey wallet: the pending invite of an invitation link', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setWalletApiReachable(true, 'dev');
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('the key of the pending invite is sent with the wallet sign-in, redeemed by the DFX API and deleted after it', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { referrer, walletName } = await createInvitationWallet('passkey-pending-invite-referrer');
    await installPrfAuthenticator(page);
    const registrations: { status: number; body: unknown }[] = [];
    page.on('response', async (response) => {
      const request = response.request();
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/invite')
        registrations.push({ status: response.status(), body: await response.json().catch(() => undefined) });
    });
    const signIns = recordSignIns(page);

    // The link hands the invite to the DFX API at once; the device keeps only the key, which the API reports pending.
    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    const key = await expectInviteKey(page);
    expect(registrations).toHaveLength(1);
    expect(registrations[0].status).toBe(201);
    expect((registrations[0].body as { key?: unknown }).key).toBe(key);
    expect(await inviteStatus(key)).toBe('Pending');
    expect(signIns).toEqual([]);

    // The new wallet signs in to DFX on its own with exactly that key.
    await registerWallet(page, 'E2E pending invite wallet');
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].inviteKey).toBe(key);
    expect(signIns[0].wallet).toBe(walletName);

    // The DFX API redeemed the invite, and the device deleted the key.
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    expect(await inviteStatus(key)).toBe('Redeemed');
    expect((await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'))) ?? '').not.toContain(
      walletName,
    );
    await expectWalletInvitation(await accountOf(signIns[0].address), referrer.userDataId);

    // A reload neither registers the invite again nor signs in again for it.
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Settings' }).or(page.getByText('Log in with your passkey')),
    ).toBeVisible({ timeout: 30_000 });
    expect(registrations).toHaveLength(1);
    expect(signIns).toHaveLength(1);
  });

  test('a key the DFX API does not know, or whose invite expired, is deleted and a new wallet signs in on its own no more', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { walletName } = await createInvitationWallet('passkey-stale-invite-referrer');
    await installPrfAuthenticator(page);
    const checks: { key: string; status: number }[] = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'GET' && url.pathname === '/v1/auth/invite')
        checks.push({ key: url.searchParams.get('key') ?? '', status: response.status() });
    });
    const signIns = recordSignIns(page);
    await openWallet(page);

    // A key in the API's format that it never issued: the start asks the DFX API, which does not know it (404).
    const unknown = Buffer.from(ethers.utils.randomBytes(32)).toString('base64url');
    expect(unknown).toMatch(INVITE_KEY_FORMAT);
    expect(await inviteStatus(unknown)).toBe(404);
    await page.evaluate((key) => window.localStorage.setItem('dfx.srv.inviteKey', key), unknown);
    await openWallet(page);
    await expect
      .poll(() => checks.filter((check) => check.key === unknown).map((check) => check.status))
      .toEqual([404]);
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();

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
    await expect
      .poll(() => checks.filter((check) => check.key === expired).map((check) => check.status))
      .toEqual([200]);
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();

    // No invitation is left: the new wallet opens without signing in to DFX on its own.
    await registerWallet(page, 'E2E stale invite wallet');
    await settleDesk(page);
    expect(signIns).toEqual([]);
    expect(await storedInviteKey(page)).toBeNull();
  });

  test('a password wallet through an invitation link signs in to DFX on its own with the key, as a PRF wallet does', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { referrer, walletName } = await createInvitationWallet('passkey-password-invite-referrer');
    await allowHostedNames(page);
    await installPrfAuthenticator(page, { prf: false });
    const signIns = recordSignIns(page);
    const origin = await ensureLocalBuildPage('dev');

    await page.goto(`${origin}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    const key = await expectInviteKey(page);
    expect(await inviteStatus(key)).toBe('Pending');

    await registerPasswordWallet(page, 'E2E password invite wallet', 'correct horse battery invite');
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].inviteKey).toBe(key);
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    expect(await inviteStatus(key)).toBe('Redeemed');
    await expectWalletInvitation(await accountOf(signIns[0].address), referrer.userDataId);

    // Signed out and in again with the password, the wallet does not sign in for the redeemed invitation again.
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await openWalletAt(page, origin);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery invite');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await settleDesk(page);
    expect(signIns).toHaveLength(1);
  });

  test('a launch after the link carries the key and redeems the invitation; the passkey wallet after it signs in on its own no more', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { walletName } = await createInvitationWallet('passkey-launch-invite-referrer');
    await installPrfAuthenticator(page);
    const signIns = recordSignIns(page);

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    const key = await expectInviteKey(page);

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

    // The launch clears the session storage of the page and keeps the key of the pending invite: its sign-in carries it.
    await page.goto(
      `${PASSKEY_PAGE_ORIGIN}/?address=${encodeURIComponent(launch.address)}&signature=${encodeURIComponent(
        await loginSignature(launch),
      )}&lang=en`,
    );
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].address).toBe(launch.address);
    expect(signIns[0].inviteKey).toBe(key);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 30_000 })
      .toBeTruthy();

    // The DFX API redeemed the invite with that sign-in, and the launched account kept its own referrer.
    expect(await inviteStatus(key)).toBe('Redeemed');
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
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

    // The passkey wallet created after the launch finds no invitation: it signs in to DFX on its own no more.
    await openWallet(page, '/wallet');
    await registerWallet(page, 'E2E invite after launch wallet');
    await settleDesk(page);
    expect(signIns).toHaveLength(1);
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
