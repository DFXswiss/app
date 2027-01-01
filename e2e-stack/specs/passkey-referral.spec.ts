/**
 * The referral page of the passkey wallet (/wallet/referral, switch walletReferral) against the real frontend, the real
 * DFX API with its Postgres and wallet-api: the referral link and the invitations of the account page inside the wallet.
 *
 * Owns the route /wallet/referral (registry/auth-account.ts).
 *
 * What the tests plant: the starting state of the wallet's own DFX account after its first sign-in, and nothing of the
 * outcome. First a verified account (KYC level 50, a trade approval and a ref code, no trade volume), then a recommender
 * (with trade volume), written into user_data and "user" as fixtures/invitation.ts writes a referrer (no public route
 * sets them). A pending request is made the way a customer makes it: another account's KYC step Recommendation receives
 * the wallet's ref code through PUT /v2/kyc/data/recommendation/:id (the step itself is created by SQL, as in
 * compliance.spec.ts). The visitor's
 * actions (opening the page from the settings, the DFX sign-in, the stats, copying the referral link and an invitation
 * code, Confirm, Reject, Create Invitation without and with an e-mail address, and the refusal of an account without
 * trade history) run through the screen, and their outcome is read on the screen, in the clipboard, in the DFX API's
 * answer to the same session and in the recommendation table.
 *
 * Test data: invented names and e-mail addresses under example.com. The ref code of the recommender is generated for
 * this run in the harness database only; it is nobody's code.
 *
 * Each case follows the switch walletReferral in the switch set of the run (fixtures/follow-switch.ts) and never
 * skips: while it is off, the case proves on the opened wallet that Settings has no Recommendations row, that
 * /wallet/referral shows what the app shows for a path it does not know, and that the page sent no request to
 * GET /v2/user/ref or the recommendation routes, and ends there.
 *
 * Not covered here: the other refusals of POST /v1/recommendation (wallet-referral.test.tsx shows each known message) and the page while the DFX API does not
 * answer (the harness cannot take the API away for one page; Jest and the visual gate show it).
 */

import type { Locator, Page } from '@playwright/test';
import { apiGet } from './fixtures/api-client';
import { queryOne, waitForRow, withDb } from './fixtures/db';
import { createKycStep, createUser } from './fixtures/factories';
import { followSwitch } from './fixtures/follow-switch';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  closeReopenedSettings,
  expectNoSettingsEntry,
  glassOn,
  installPrfAuthenticator,
  openWallet,
  PASSKEY_PAGE_ORIGIN,
  registerWallet,
  settingsStep,
  walletPage,
} from './fixtures/passkey-wallet';
import { passwordWalletOn, registerPasswordWallet } from './fixtures/password-wallet';
import { expectUnknownPage } from './fixtures/switch-off';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The password case runs on the build of the password pair (fixtures/password-wallet.ts), whose hosted name only this
// browser resolves, to the harness's own front-api; the PRF case opens localhost.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

const NOT_VERIFIED = 'Invitations and your referral link are available once your account is verified.';

function exampleMail(tag: string): string {
  return `referral-${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;
}

/** The form of Create Invitation: a page of its own in the glass design, a dialog over the page without it. */
function invitationForm(page: Page): Locator {
  return settingsStep(page, 'Create Invitation');
}

// Settings › Recommendations: the page signs in to DFX with the wallet's own login and shows its content.
async function openReferral(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: /^Recommendations/ })
    .click();
  await expect(page).toHaveURL(/\/wallet\/referral/);
  const referral = walletPage(page, 'Recommendations');
  await expect(referral.getByRole('status', { name: 'Loading…' })).toHaveCount(0, { timeout: 60_000 });
  return referral;
}

// Back returns to the wallet, as from DFX Ultra; the glass design opens the settings again, which are closed.
async function leaveReferral(page: Page): Promise<void> {
  await walletPage(page, 'Recommendations').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/wallet(\?|$)/);
  await closeReopenedSettings(page);
}

// The DFX account the wallet signed in to: the account and user of its DFX session token.
async function ownDfxAccount(page: Page): Promise<{ userDataId: number; userId: number }> {
  const token = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
  expect(token, 'the wallet signed in to DFX').toBeTruthy();
  const payload = JSON.parse(Buffer.from((token as string).split('.')[1], 'base64url').toString('utf8')) as {
    account: number;
    user: number;
  };
  return { userDataId: payload.account, userId: payload.user };
}

// The starting state of a verified account (see the header): KYC 50, a trade approval and a ref code of this run, without
// trade history yet.
async function makeVerified(account: { userDataId: number; userId: number }): Promise<string> {
  let ref = '';
  for (let attempt = 0; attempt < 20 && !ref; attempt += 1) {
    const candidate = `${Math.floor(Math.random() * 46656)
      .toString(36)
      .padStart(3, '0')}-e2e`;
    const taken = await queryOne(`SELECT id FROM "user" WHERE ref = $1`, [candidate]);
    if (!taken) ref = candidate;
  }
  expect(ref, 'a free ref code for this run').not.toBe('');
  await withDb(async (client) => {
    await client.query(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, account.userId]);
    await client.query(
      `UPDATE user_data SET "kycLevel" = 50, "tradeApprovalDate" = NOW(), "buyVolume" = 0, "sellVolume" = 0, "cryptoVolume" = 0 WHERE id = $1`,
      [account.userDataId],
    );
  });
  return ref;
}

// The rest of a recommender's starting state: trade volume.
async function makeRecommender(account: { userDataId: number }): Promise<void> {
  await withDb(async (client) => {
    await client.query(`UPDATE user_data SET "buyVolume" = 1000 WHERE id = $1`, [account.userDataId]);
  });
}

// The referral link of a ref code, as the account page copies it (src/util/referral-link.ts: Urls.referral with code).
function expectedReferralLink(ref: string): string {
  const link = new URL('https://dfx.swiss/app/services/');
  link.search = new URLSearchParams({ code: ref }).toString();
  return link.href;
}

async function clipboardText(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

async function recommendationRows(recommenderId: number): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM recommendation WHERE "recommenderId" = $1`,
    [recommenderId],
  );
  return row?.n ?? 0;
}

// Another customer asks the recommender for a recommendation: the KYC step Recommendation with the recommender's ref
// code, through the DFX API's own KYC route.
async function requestRecommendation(ref: string, tag: string): Promise<{ userDataId: number; mail: string }> {
  const mail = exampleMail(tag);
  const customer = await createUser({ tag: `referral-${tag}`, mail, kycLevel: 30, completePersonalData: true });
  const step = await createKycStep(customer.userDataId, { name: 'Recommendation', status: 'InProgress' });
  const kyc = await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [
    customer.userDataId,
  ]);
  // The customer's own KYC code (x-kyc-code), as the KYC screens send it (kyc.spec.ts does the same).
  const res = await fetch(`${apiBase()}/v2/kyc/data/recommendation/${step.kycStepId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-kyc-code': kyc?.kycHash as string },
    body: JSON.stringify({ key: ref }),
  });
  expect(res.ok, `PUT /v2/kyc/data/recommendation: ${res.status} ${await res.text()}`).toBe(true);
  return { userDataId: customer.userDataId, mail };
}

// The requests of the page to the DFX API's referral and recommendation routes from now on: method and path.
function recordReferralRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/v2\/user\/ref$/.test(path) || /\/v1\/recommendation(\/|$)/.test(path)) {
      sent.push(`${request.method()} ${path}`);
    }
  });
  return sent;
}

/**
 * The switch walletReferral in the set of the run (fixtures/follow-switch.ts), for a wallet open on `origin`. Off,
 * the referral page is unreachable: Settings has no Recommendations row, /wallet/referral shows what the app shows for
 * a path it does not know, and the page asked the DFX API for no ref data and no recommendation. Returns whether the
 * case goes on with the function.
 */
async function referralOn(page: Page, origin: string, sent: readonly string[]): Promise<boolean> {
  if (followSwitch('walletReferral')) return true;
  await expectNoSettingsEntry(page, [/^Recommendations/]);
  await expectUnknownPage(page, origin, '/wallet/referral');
  expect(sent, 'no request to GET /v2/user/ref or the recommendation routes').toEqual([]);
  return false;
}

test.describe('Passkey wallet: referral page with the DFX API', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
  });

  test('a new wallet sees the hint of an unverified account, then its referral link, requests and invitations', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PASSKEY_PAGE_ORIGIN });
    const sent = recordReferralRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E referral wallet');
    if (!(await referralOn(page, PASSKEY_PAGE_ORIGIN, sent))) return;

    // A new DFX account has no ref code and is below KYC level 50: only the hint, no button, no way into the main app.
    let referral = await openReferral(page);
    await expect(referral.getByText(NOT_VERIFIED)).toBeVisible();
    await expect(referral.getByRole('button', { name: 'Create Invitation' })).toHaveCount(0);
    await expect(referral.getByRole('link')).toHaveCount(0);
    const account = await ownDfxAccount(page);
    const jwt = (await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))) as string;
    await leaveReferral(page);

    // Verified and approved, but without a trade yet: the referral link and its stats show what the DFX API answers this
    // session, the copied link is the link of the account page, and an invitation is refused with the API's reason.
    const ref = await makeVerified(account);
    referral = await openReferral(page);
    await expect(referral.getByText(ref, { exact: true })).toBeVisible();
    await referral.getByRole('button', { name: 'Copy referral link' }).click();
    await expect(referral.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await clipboardText(page)).toBe(expectedReferralLink(ref));

    const answered = await apiGet<{
      commission: number;
      volume: number;
      credit: number;
      paidCredit: number;
      userCount: number;
      activeUserCount: number;
    }>('user/ref', { jwt, version: 'v2' });
    await expect(referral.getByText('Referral commission').locator('..')).toContainText(
      `${(answered.commission * 100).toFixed(2)}%`,
    );
    const stats = referral.getByRole('button', { name: 'Your referral stats' });
    await stats.click();
    await expect(stats).toHaveAttribute('aria-expanded', 'true');
    const statsBox = referral.locator(`[id="${await stats.getAttribute('aria-controls')}"]`);
    await expect(statsBox.getByRole('term')).toHaveText([
      'Volume',
      'Credit',
      'Paid credit',
      'User count',
      'Active user count',
    ]);
    const values = await statsBox.getByRole('definition').allTextContents();
    expect(values.slice(0, 3).every((value) => value.endsWith(' EUR'))).toBe(true);
    expect(values.slice(3)).toEqual([String(answered.userCount), String(answered.activeUserCount)]);

    const before = await recommendationRows(account.userDataId);
    await referral.getByRole('button', { name: 'Create Invitation' }).click();
    let form = invitationForm(page);
    await form.getByLabel('Name').fill('Erika Example');
    await form.getByLabel('Name').blur();
    await form.getByRole('button', { name: 'Create Invitation' }).click();
    await expect(form.getByRole('alert')).toHaveText('For an invitation, you first need a purchase or sale with DFX.', {
      timeout: 30_000,
    });
    expect(await recommendationRows(account.userDataId)).toBe(before);
    await form.getByRole('button', { name: glassOn() ? 'Back' : 'Close', exact: true }).click();
    await expect(form).toHaveCount(0);
    await leaveReferral(page);

    // The account becomes a recommender, and two customers ask it for a recommendation.
    await makeRecommender(account);
    const accepted = await requestRecommendation(ref, 'accept');
    const refused = await requestRecommendation(ref, 'refuse');

    referral = await openReferral(page);
    await expect(referral.getByText('Referral link', { exact: true })).toBeVisible();
    await expect(referral.getByText(ref, { exact: true })).toBeVisible();
    const requests = referral.locator('section');
    await expect(requests.filter({ hasText: accepted.mail })).toBeVisible();
    await expect(requests.filter({ hasText: refused.mail })).toBeVisible();

    // Confirm one request: the DFX API confirms it and the list loads again without it.
    await requests.filter({ hasText: accepted.mail }).getByRole('button', { name: 'Confirm' }).click();
    await expect(requests.filter({ hasText: accepted.mail })).toHaveCount(0, { timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM recommendation WHERE "recommenderId" = $1 AND "recommendedId" = $2 AND "isConfirmed" = true`,
      [account.userDataId, accepted.userDataId],
      20_000,
    );

    // Reject the other one.
    await requests.filter({ hasText: refused.mail }).getByRole('button', { name: 'Reject' }).click();
    await expect(requests.filter({ hasText: refused.mail })).toHaveCount(0, { timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM recommendation WHERE "recommenderId" = $1 AND "recommendedId" = $2 AND "isConfirmed" = false`,
      [account.userDataId, refused.userDataId],
      20_000,
    );

    // An invitation without an e-mail address: the form closes and the new invitation is in the list.
    const name = `Erika Example ${Date.now().toString(36)}`;
    await referral.getByRole('button', { name: 'Create Invitation' }).click();
    form = invitationForm(page);
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('Name').blur();
    await form.getByRole('button', { name: 'Create Invitation' }).click();
    await expect(form).toHaveCount(0, { timeout: 30_000 });
    const row = referral.getByRole('button', { name: new RegExp(`^${name}`) });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Created');
    const created = await waitForRow<{ code: string }>(
      `SELECT code FROM recommendation WHERE "recommenderId" = $1 AND type = 'Invitation' AND method = 'RecommendationCode' AND "recommendedAlias" = $2`,
      [account.userDataId, name],
      20_000,
    );
    await row.click();
    // The code as the Code detail shows it, beside its Copy code control: the Link detail ends in the same code (its
    // whole end, wallet-referral.tsx Detail keepFrom), so the page holds that text twice.
    const codeDetail = referral
      .getByRole('definition')
      .filter({ has: page.getByRole('button', { name: 'Copy code', exact: true }) });
    await expect(codeDetail.getByText(created.code, { exact: true })).toBeVisible();
    await referral.getByRole('button', { name: 'Copy code' }).click();
    await expect(referral.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await clipboardText(page)).toBe(created.code);

    // An invitation with an e-mail address: the DFX API keeps it as an invitation by mail to the new address.
    const invitedName = `Lea Example ${Date.now().toString(36)}`;
    const invitedMail = exampleMail('invite');
    await referral.getByRole('button', { name: 'Create Invitation' }).click();
    form = invitationForm(page);
    await form.getByLabel('Name').fill(invitedName);
    await form.getByLabel('Email').fill(invitedMail);
    await form.getByLabel('Email').blur();
    await form.getByRole('button', { name: 'Create Invitation' }).click();
    await expect(form).toHaveCount(0, { timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM recommendation WHERE "recommenderId" = $1 AND type = 'Invitation' AND method = 'Mail' AND "recommendedMail" = $2`,
      [account.userDataId, invitedMail],
      20_000,
    );
    const invitedRow = referral.getByRole('button', { name: new RegExp(`^${invitedName}`) });
    await expect(invitedRow).toBeVisible();
    await invitedRow.click();
    await expect(referral.getByText(invitedMail, { exact: true })).toBeVisible();

    // The DFX API holds for the same session at least the two requests and the two invitations the page acted on.
    const listed = await apiGet<{ id: number }[]>('recommendation', { jwt });
    expect(listed.length).toBeGreaterThanOrEqual(4);
  });

  test('a password wallet reaches the same page through the same row', async ({ page }) => {
    test.setTimeout(300_000);
    // While the password wallet is off on either side, passwordWalletOn proves that a passkey without PRF holds no
    // wallet, and the case ends there.
    if (!(await passwordWalletOn(page, 'E2E referral password wallet'))) return;
    const sent = recordReferralRequests(page);
    const { origin } = await registerPasswordWallet(page, 'E2E referral password wallet');
    if (!(await referralOn(page, origin, sent))) return;

    const referral = await openReferral(page);
    await expect(referral.getByText(NOT_VERIFIED)).toBeVisible();
    await leaveReferral(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  });
});
