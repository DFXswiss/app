/**
 * Link parameters that would change the customer's account: the mail address, the KYC personal data and the
 * special code (SEC-082), and the stored parameters of an earlier visit (SEC-075).
 *
 * A link is written by whoever sent it. For a signed-in customer the app sends none of these values by itself: the
 * mail and the KYC data pre-fill their forms and are sent when the customer submits them, and the special code is
 * added only after the customer confirms it. The values are never stored for a later visit, and the parameters an
 * earlier visit stored are dropped when another account logs in.
 *
 * Browser drives the real frontend; the API and Postgres are real. Claims no routes (registry/cross-cutting.ts).
 */

import type { Page } from '@playwright/test';
import {
  cleanupCreatedData,
  createUser,
  decodeJwtPayload,
  e2eMail,
  expect,
  gotoWithSession,
  queryOne,
  test,
  trackRow,
  waitForMatchingRow,
  waitForRow,
  withDb,
} from './fixtures';
import { injectWallet, walletAnswers } from './fixtures/injected-wallet';

test.describe.configure({ mode: 'serial' });

const QUERY_PARAMS_KEY = 'dfx.srv.queryParams';
const STEP_PROMPT = /Do you want to start the step/;

/** Every request of the page that changes the account with link data: mail, KYC data, special code. */
function recordAccountChanges(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' || request.method() === 'OPTIONS') return;
    const path = new URL(request.url()).pathname;
    if (/\/user\/(mail|data|specialCodes)$|\/kyc\/data\//.test(path)) sent.push(`${request.method()} ${path}`);
  });
  return sent;
}

async function storedParams(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate((key) => {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  }, QUERY_PARAMS_KEY);
}

/** Lets every effect of the loaded page run, so a request it would send automatically has been sent. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
}

/**
 * createUser always sets a mail; an account without one is the case the backend sets a new mail at once for. Setting
 * the mail completed the account's contact step, which an account without a mail still has open.
 */
async function clearMail(userDataId: number): Promise<void> {
  await withDb(async (client) => {
    await client.query(`UPDATE user_data SET mail = NULL WHERE id = $1`, [userDataId]);
    await client.query(
      `UPDATE kyc_step SET status = 'InProgress', result = NULL WHERE "userDataId" = $1 AND name = 'ContactData'`,
      [userDataId],
    );
  });
}

async function mailOf(userDataId: number): Promise<string | null | undefined> {
  return (await queryOne<{ mail: string | null }>(`SELECT mail FROM user_data WHERE id = $1`, [userDataId]))?.mail;
}

/** A JWT-shaped token; the frontend only decodes it, the API never accepts it. */
function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' }), 'utf8').toString('base64url');
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${header}.${body}.e2e`;
}

test.describe('Account-changing link parameters (SEC-082, SEC-075)', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('a mail link changes nothing for a signed-in account without a mail; the KYC contact form takes it on Confirm', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const user = await createUser({ tag: 'sec082-mail', kycLevel: 0, language: 'EN' });
    await clearMail(user.userDataId);
    const linkMail = e2eMail('sec082-link');
    const sent = recordAccountChanges(page);

    await gotoWithSession(page, '/', user.jwt);
    await page.goto(`/?mail=${encodeURIComponent(linkMail)}`);
    await settle(page);

    // On develop the app sent PUT /v2/user/mail here, which sets the first mail of an account at once.
    expect(sent).toEqual([]);
    expect(await mailOf(user.userDataId)).toBeNull();
    expect(new URL(page.url()).searchParams.has('mail')).toBe(false);
    expect((await storedParams(page))?.mail).toBeUndefined();

    // The customer's own step: the contact form shows the address of the link and sends it after the confirmation.
    await page.goto(`/kyc?step=ContactData&mail=${encodeURIComponent(linkMail)}`);
    await expect(page.getByText(STEP_PROMPT)).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Start' }).click();

    const mailInput = page.locator('input[name="email"]');
    await expect(mailInput).toHaveValue(linkMail, { timeout: 25000 });
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Is this email address correct?')).toBeVisible({ timeout: 10000 });
    expect(sent).toEqual([]);

    await page.getByRole('button', { name: 'Confirm' }).click();

    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND mail = $2`, [user.userDataId, linkMail], 20000);
    // only the KYC step the customer submitted, never the direct mail change
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((request) => !/\/kyc\/data\//.test(request))).toEqual([]);
  });

  test('the mail form after a purchase shows the mail of a link and sets it only after Finish and Confirm', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const user = await createUser({ tag: 'sec082-buy-mail', kycLevel: 30, completePersonalData: true, language: 'EN' });
    await clearMail(user.userDataId);
    const linkMail = e2eMail('sec082-buy-link');
    const sent = recordAccountChanges(page);

    // The completion a purchase returns to (/buy/success without a card payment id renders BuyCompletion);
    // an account without a mail gets the mail form there.
    await gotoWithSession(page, '/', user.jwt);
    await page.goto(`/buy/success?mail=${encodeURIComponent(linkMail)}`);

    const mailInput = page.locator('input[name="email"]');
    await expect(mailInput).toHaveValue(linkMail, { timeout: 25000 });
    await settle(page);
    // On develop the app sent PUT /v2/user/mail with the link's mail as soon as the page loaded.
    expect(sent).toEqual([]);
    expect(await mailOf(user.userDataId)).toBeNull();

    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.getByText('Is this email address correct?')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(linkMail, { exact: true })).toBeVisible();
    await settle(page);
    expect(sent).toEqual([]);
    expect(await mailOf(user.userDataId)).toBeNull();

    const saved = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/user/mail'),
    );
    await page.getByRole('button', { name: 'Confirm' }).click();

    expect((await saved).ok()).toBe(true);
    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND mail = $2`, [user.userDataId, linkMail], 20000);
    expect(sent).toEqual([expect.stringMatching(/^PUT .*\/user\/mail$/)]);
  });

  test('the KYC data of a link only pre-fill the personal-data form and are sent when the customer submits it', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const user = await createUser({ tag: 'sec082-kyc', kycLevel: 0, language: 'EN' });
    const sent = recordAccountChanges(page);
    const link = new URLSearchParams({
      step: 'PersonalData',
      'account-type': 'Personal',
      'first-name': 'Linda',
      'last-name': 'Link',
      street: 'Linkstrasse',
      'house-number': '5',
      zip: '3000',
      city: 'Bern',
      country: 'CH',
      phone: '+41791234567',
    });

    await gotoWithSession(page, '/', user.jwt);
    await page.goto(`/kyc?${link.toString()}`);
    await expect(page.getByText(STEP_PROMPT)).toBeVisible({ timeout: 15000 });
    await settle(page);

    // On develop the app sent POST /v1/user/data with these values as soon as account-type was in the link.
    expect(sent).toEqual([]);
    expect(
      (await queryOne<{ firstname: string | null }>(`SELECT firstname FROM user_data WHERE id = $1`, [user.userDataId]))
        ?.firstname ?? null,
    ).not.toBe('Linda');
    const stored = await storedParams(page);
    for (const key of ['accountType', 'firstName', 'lastName', 'street', 'zip', 'city', 'country', 'phone']) {
      expect(stored ?? {}).not.toHaveProperty(key);
    }

    await page.getByRole('button', { name: 'Start' }).click();

    await expect(page.locator('input[name="firstname"]')).toHaveValue('Linda', { timeout: 25000 });
    await expect(page.locator('input[name="lastname"]')).toHaveValue('Link');
    await expect(page.locator('input[name="street"]')).toHaveValue('Linkstrasse');
    await expect(page.locator('input[name="house-number"]')).toHaveValue('5');
    await expect(page.locator('input[name="zip"]')).toHaveValue('3000');
    await expect(page.locator('input[name="city"]')).toHaveValue('Bern');
    await expect(page.locator('input[name="phone"]')).toHaveValue('+41791234567');
    expect(sent).toEqual([]);

    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled({ timeout: 10000 });
    await page.getByRole('button', { name: 'Next' }).click();

    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND firstname = 'Linda' AND surname = 'Link'`,
      [user.userDataId],
      20000,
    );
    // only the KYC step the customer submitted, never POST /v1/user/data
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((request) => !/\/kyc\/data\//.test(request))).toEqual([]);
  });

  test('a special code of a link is shown and added only when the customer confirms it', async ({ page }) => {
    test.setTimeout(120000);
    const user = await createUser({ tag: 'sec082-code', language: 'EN' });
    const code = `E2E-SEC082-${Date.now()}`;
    // starting state: a discount code that exists; adding it is the customer's action below
    const fee = await withDb((client) =>
      client.query<{ id: number }>(
        `INSERT INTO fee (label, type, rate, fixed, "blockchainFactor", "payoutRefBonus", active, usages, "txUsages", "specialCode")
         VALUES ($1, 'Discount', 0.001, 0, 1, true, true, 0, 0, $2) RETURNING id`,
        [`E2E SEC-082 ${code}`, code],
      ),
    );
    const feeId = fee.rows[0].id;
    trackRow('fee', feeId);
    const feesOf = async () =>
      (
        (
          await queryOne<{ individualFees: string | null }>(`SELECT "individualFees" FROM user_data WHERE id = $1`, [
            user.userDataId,
          ])
        )?.individualFees ?? ''
      )
        .split(';')
        .filter(Boolean)
        .map(Number);
    const sent = recordAccountChanges(page);
    const dialog = page.getByRole('dialog', { name: 'Special code' });

    await gotoWithSession(page, '/', user.jwt);
    await page.goto(`/account?special-code=${encodeURIComponent(code)}`);

    await expect(dialog).toBeVisible({ timeout: 20000 });
    await expect(dialog.getByText(code, { exact: true })).toBeVisible();
    await settle(page);
    // On develop the app sent PUT /v1/user/specialCodes here without any action of the customer.
    expect(sent).toEqual([]);
    expect(await feesOf()).not.toContain(feeId);
    expect((await storedParams(page))?.specialCode).toBeUndefined();

    await dialog.getByRole('button', { name: 'Dismiss' }).click();
    await expect(dialog).toHaveCount(0);
    await settle(page);
    expect(sent).toEqual([]);

    await page.goto(`/account?special-code=${encodeURIComponent(code)}`);
    await expect(dialog).toBeVisible({ timeout: 20000 });
    const added = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/user/specialCodes'),
    );
    await dialog.getByRole('button', { name: 'Add special code' }).click();

    expect((await added).ok()).toBe(true);
    await expect(dialog).toHaveCount(0);
    await waitForMatchingRow<{ individualFees: string | null }>(
      `SELECT "individualFees" FROM user_data WHERE id = $1`,
      [user.userDataId],
      (row) => (row.individualFees ?? '').split(';').map(Number).includes(feeId),
      20000,
    );
    expect(sent).toEqual([expect.stringMatching(/^PUT .*\/user\/specialCodes$/)]);
  });

  test('account data of a link are not stored, older stored ones are dropped, and stored params go at another login', async ({
    page,
  }) => {
    test.setTimeout(150000);
    const first = await createUser({ tag: 'sec075-first', language: 'EN' });
    const second = await createUser({ tag: 'sec075-second', language: 'EN' });
    await injectWallet(
      page,
      walletAnswers(second.wallet, {
        connected: () => true,
        requestAccounts: () => ({ result: [second.wallet.address] }),
      }),
    );
    const sent = recordAccountChanges(page);

    // A visit of the first account with a link that carries account data.
    await gotoWithSession(page, '/', first.jwt);
    await page.goto(
      '/buy?asset-out=ETH&amount-in=150&mail=first-link%40example.com&account-type=Personal&first-name=Eve&special-code=E2E-NONE',
    );
    await settle(page);
    const stored = await storedParams(page);
    expect(stored).toMatchObject({ assetOut: 'ETH', amountIn: '150' });
    for (const key of ['mail', 'accountType', 'firstName', 'specialCode']) expect(stored).not.toHaveProperty(key);

    // What an older version of the app left in the store: it is dropped before it is read.
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [
        QUERY_PARAMS_KEY,
        JSON.stringify({
          assetOut: 'ETH',
          amountIn: '150',
          mail: 'old@example.com',
          firstName: 'Old',
          specialCode: 'OLD',
        }),
      ],
    );
    await page.goto('/account');
    await settle(page);
    expect(await storedParams(page)).toEqual({ assetOut: 'ETH', amountIn: '150' });
    await expect(page.getByRole('dialog', { name: 'Special code' })).toHaveCount(0);
    expect(sent).toEqual([]);
    expect(await mailOf(first.userDataId)).toBe(first.mail);

    // The first account's session expires in this browser (the stored token stays, as it does in a real browser),
    // and another person logs in with a wallet. The SDK never counts the expired session as logged in.
    const claims = decodeJwtPayload(first.jwt);
    const expired = makeJwt({ ...claims, exp: Math.floor(Date.now() / 1000) - 3600 });
    await page.evaluate((token) => window.localStorage.setItem('dfx.authenticationToken', token), expired);
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect
      .poll(
        async () => {
          const token = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
          return token && token !== expired ? decodeJwtPayload(token).account : undefined;
        },
        { timeout: 30000 },
      )
      .toBe(decodeJwtPayload(second.jwt).account);
    await settle(page);

    // On develop the first visit's parameters stayed and were applied to the second account.
    const after = await storedParams(page);
    expect(after?.assetOut).toBeUndefined();
    expect(after?.amountIn).toBeUndefined();
    expect(sent).toEqual([]);
  });
});
