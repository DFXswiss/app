// Shared by the invitation-link cases of auth.spec.ts, widget.spec.ts, passkey-wallet.spec.ts and sell-swap.spec.ts: an invitation wallet
// of a referrer, the key of the pending invite the app keeps, and the wallet invitation the API records for an account.
import { expect, type Page } from '@playwright/test';
import { queryOne, queryRows, waitForRow, withDb } from './db';
import { createUser, trackRow } from './factories';
import { required } from './index';

// A referrer that may recommend (KYC 50, trading approved, with a trade) and an invitation wallet that names the referrer's ref code.
// The wallet approves no trading by itself (autoTradeApproval false): an account's trade approval can only come from
// the invitation the API confirms.
export async function createInvitationWallet(
  tag: string,
): Promise<{ referrer: { userDataId: number }; walletName: string }> {
  const referrer = await createUser({ tag, kycLevel: 50, completePersonalData: true, language: 'EN' });
  const referrerUser = required(
    await queryOne<{ ref: string | null }>(`SELECT ref FROM "user" WHERE id = $1`, [referrer.userId]),
    'referrer user',
  );
  const ref = referrerUser.ref ?? `e2e-${referrer.userId}`;
  await withDb(async (client) => {
    await client.query(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, referrer.userId]);
    await client.query(`UPDATE user_data SET "tradeApprovalDate" = NOW(), "buyVolume" = 1000 WHERE id = $1`, [
      referrer.userDataId,
    ]);
  });
  const walletName = `E2E-Invite-${referrer.userDataId}`;
  const wallet = required(
    await queryOne<{ id: number }>(
      `INSERT INTO wallet (name, "usedRef", "autoTradeApproval") VALUES ($1, $2, false) RETURNING id`,
      [walletName, ref],
    ),
    'invitation wallet',
  );
  trackRow('wallet', wallet.id);
  return { referrer, walletName };
}

export async function storedInvite(page: Page): Promise<unknown> {
  const stored = await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'));
  return stored ? (JSON.parse(stored) as { invite?: unknown }).invite : undefined;
}

// The key of a pending invite the device keeps (`dfx.srv.inviteKey`), or null. With the DFX API switches invitation and
// pendingInvite on (the app follows them, src/util/invite-switches.ts; the cases read them from GET
// /v1/auth/invite/config, fixtures/follow-switch.ts, followInviteSwitches), the DFX API keeps the invite of a link
// until the first sign-in, and the app keeps only its key, never the invite.
export async function storedInviteKey(page: Page): Promise<string | null> {
  return page.evaluate(() => window.localStorage.getItem('dfx.srv.inviteKey'));
}

// Waits until the app has handed the invite of its link to the DFX API and kept the key, and checks that the device
// keeps no invite; returns the key.
export async function expectInviteKey(page: Page): Promise<string> {
  await expect.poll(async () => (await storedInviteKey(page)) ?? '', { timeout: 20000 }).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await storedInvite(page)).toBeUndefined();
  expect(await page.evaluate(() => window.localStorage.getItem('dfx.srv.deliveredInvite'))).toBeNull();
  return (await storedInviteKey(page)) as string;
}

/**
 * Records every request of the page to the DFX API's invite routes (`POST /v1/auth/invite`, `GET /v1/auth/invite`) and
 * every sign-in body (`POST /v1/auth`, `POST /v1/auth/mail`), for the proof of the DFX API's switch invitation off.
 */
export function recordInvitationTraffic(page: Page): { invite: string[]; signIns: Record<string, unknown>[] } {
  const recorded = { invite: [] as string[], signIns: [] as Record<string, unknown>[] };
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname === '/v1/auth/invite') recorded.invite.push(`${request.method()} ${pathname}`);
    if (request.method() === 'POST' && (pathname === '/v1/auth' || pathname === '/v1/auth/mail')) {
      recorded.signIns.push((request.postDataJSON() ?? {}) as Record<string, unknown>);
    }
  });
  return recorded;
}

/**
 * The DFX API's switch invitation off (fixtures/follow-switch.ts, followInviteSwitches): the app reads no `invite`
 * from the link, so it hands
 * nothing to the DFX API's invite routes, keeps neither the invite nor a key on the device, and no sign-in names the
 * invitation wallet or carries an invite key.
 */
export async function expectInvitationIgnored(
  page: Page,
  traffic: { invite: string[]; signIns: Record<string, unknown>[] },
  walletName: string,
): Promise<void> {
  expect(traffic.invite, 'requests to the invite routes').toEqual([]);
  expect(await storedInviteKey(page)).toBeNull();
  expect(await storedInvite(page)).toBeUndefined();
  for (const body of traffic.signIns) {
    expect(body.wallet, 'a sign-in names the invitation wallet').not.toBe(walletName);
    expect(body.inviteKey, 'a sign-in carries an invite key').toBeUndefined();
    expect(body.invite, 'a sign-in carries the invite').toBeUndefined();
  }
}

/** The account is no invitation: the API recorded no recommendation of it, so no referrer took it over. */
export async function expectNoWalletInvitation(accountId: number): Promise<void> {
  const rows = await queryRows<{ id: number }>(`SELECT id FROM recommendation WHERE "recommendedId" = $1`, [accountId]);
  expect(rows, `recommendations of account ${accountId}`).toEqual([]);
}

// The account is the referrer's confirmed wallet invitation, which approved its trading and gave every user of the
// account the referrer's ref code. An account that only signed in by mail has no user yet (`hasUser` false).
export async function expectWalletInvitation(accountId: number, referrerId: number, hasUser = true): Promise<void> {
  const invitation = await waitForRow<{ recommenderId: number; isConfirmed: boolean; type: string; method: string }>(
    `SELECT "recommenderId" AS "recommenderId", "isConfirmed" AS "isConfirmed", type, method
     FROM recommendation WHERE "recommendedId" = $1`,
    [accountId],
    20000,
  );
  expect(invitation).toEqual({ recommenderId: referrerId, isConfirmed: true, type: 'Invitation', method: 'Wallet' });
  const approval = await queryOne<{ tradeApprovalDate: Date | null }>(
    `SELECT "tradeApprovalDate" AS "tradeApprovalDate" FROM user_data WHERE id = $1`,
    [accountId],
  );
  expect(approval?.tradeApprovalDate).not.toBeNull();
  const referrerRef = required(
    await queryOne<{ ref: string }>(`SELECT ref FROM "user" WHERE "userDataId" = $1 AND ref IS NOT NULL LIMIT 1`, [
      referrerId,
    ]),
    'referrer ref',
  ).ref;
  const usedRefs = await queryRows<{ usedRef: string }>(
    `SELECT "usedRef" AS "usedRef" FROM "user" WHERE "userDataId" = $1`,
    [accountId],
  );
  expect(usedRefs.length > 0).toBe(hasUser);
  expect(usedRefs.map((row) => row.usedRef)).toEqual(usedRefs.map(() => referrerRef));
}
