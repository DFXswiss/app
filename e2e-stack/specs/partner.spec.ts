/**
 * /partner/onboarding-fee — the VipPartner dashboard: VipPartner key-account managers assign an onboarding fee of any whole CHF
 * amount to a customer wallet and remove it again. The amount is typed into the free amount input;
 * the dialog offers no suggested amounts.
 *
 * The screen is guarded with usePartnerOnboardingFeeGuard, which follows the canManagePartnerOnboardingFee
 * capability the API returns with the user. The API attributes the named address to the logged-in
 * partner's ref as part of the assignment; the DB assertions below prove that attribution, the fee
 * on the account and its removal. A plain User, whom the API does not grant the capability, must be
 * redirected away from the route and has no menu entry.
 *
 * The API admits the role VipPartner (DFXswiss/backend #7049) and, through its role hierarchy, Admin and SuperAdmin;
 * the legacy role value Partner and a plain User get no capability, no menu entry and are sent away from the route.
 * Only an exact VipPartner gets the first name, surname and organization name of its customers, which the overview
 * shows in the collapsed row; the staff roles get the same list without names.
 *
 * Admin and SuperAdmin reach these endpoints above VipPartner (backend PR #6857, #7049). The API grants
 * them the capability without attribution (partnerOnboardingFeeAttributesToCaller false): the screen leaves out
 * the referral-code sentence, and the DB assertions prove that the customer's usedRef and status stay
 * as they were (an NA customer stays NA) while the fee is set and removed, both audited with the
 * caller's verified name as the clerk. The API's staff path on these endpoints requires the staff KYC
 * clearance (otherwise 403 STAFF_KYC_REQUIRED and canManagePartnerOnboardingFee false): global.setup.ts
 * seeds it for the Admin and SuperAdmin role wallets, and loginAs sets their verified name.
 *
 * The fee is assigned in one dialog (the wallet address and one whole CHF amount) and removed in another, which asks
 * once more with Cancel focused. The page opens both by wallet address, and, where the API grants
 * canViewPartnerCustomerOverview, from a row of the customer overview, which is then the centre of the page. The
 * overview is covered by two cases: one lists only the partner's own customers, finds one with the search and
 * assigns, changes and removes a fee from its row; the other shows a charged fee, the paid-out buy, the partner's
 * commission and its sums, and the second page of customers. The overview lists the caller's own customers only (by
 * the caller's referral code), so the Admin and SuperAdmin cases also check that it lists none, not even the customer
 * they just gave a fee, and remove that fee by address. The stack's API grants every caller here the overview; a
 * caller without it is covered by the visual spec e2e/partner-customer-overview.spec.ts and the unit tests.
 *
 * Preconditions written here by SQL (starting state only; every outcome runs through the screen and
 * the API):
 * - every case: the partner account gets a `ref` (the API only assigns one on its own KYC path),
 *   restored in afterAll; the assign cases set the new customer's `user` and `user_data` status to `NA`.
 * - the 409 case: a second key-account manager gets a `ref`, and the customer's `user` and `user_data`
 *   are set `Active` with its `usedRef` pointing at that ref, so a partner cannot take over the
 *   attribution.
 * - the overview list case: a second key-account manager gets a `ref`, and a foreign customer's
 *   `usedRef` points at it, so the overview must not list that customer.
 * - the overview charged-fee case: 20 customers' `usedRef` set to the partner's ref (one page holds
 *   20, so "Show more" loads the 21st customer); after the fee was assigned through the screen, a
 *   completed buy of the customer (`createTransaction`, state `completed_buy`) with its referral
 *   columns on `buy_crypto` (`usedRef` = the partner's ref, `refFactor`, `refProvision`, `amountInEur`),
 *   a `fee_claim` with status `Used` for the onboarding fee on that buy, and a `Complete` `ref_reward`
 *   of the partner for that transaction. The buy processing, the fee booking and the reward jobs do
 *   not run in the stack.
 * - the account-wide case (backend switch partnerAccountOverview, on in the stack's loc configuration): a new
 *   wallet is moved into the partner account with a ref of its own (moved back and its ref cleared in `finally`),
 *   customers' `usedRef` point at either ref, a second wallet of one customer account is moved into it, and that
 *   customer gets a completed buy (`createTransaction`) with 101 `Complete` `ref_reward` rows of the moved wallet.
 */

import type { Locator, Page } from '@playwright/test';
import {
  decryptPii,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  test,
  waitForMatchingRow,
  waitForRow,
} from './fixtures';
import { cleanupCreatedData, createTransaction, createUser, trackRow } from './fixtures/factories';
import { followSwitch } from './fixtures/feature-switches';
import { recordCopiedTexts } from './fixtures/wallet-connect';

test.describe.configure({ mode: 'serial' });

/** Open the top-right nav menu (hamburger / close icon in Navigation). */
async function openNavMenu(page: Page): Promise<void> {
  await page.locator('div.absolute.right-4').click();
  await expect(page.getByRole('button', { name: /^(Logout|Login)$/ })).toBeVisible({ timeout: 10000 });
}

async function freeRef(): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = `${String(Math.floor(Math.random() * 900) + 100)}-${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;
    const taken = await queryOne<{ id: number }>(`SELECT id FROM "user" WHERE ref = $1`, [candidate]);
    if (!taken) return candidate;
  }
  throw new Error('freeRef: no free ref found');
}

// The partner account's own ref as it was before the first test wrote one: `undefined` = not
// captured yet, `null` = the account had none. Restored in afterAll so the shared fixture user
// keeps its state after a failing run too.
let previousPartnerRef: { userId: number; ref: string | null } | undefined;

/** Give a user a ref the API can attribute customers to. */
async function seedRef(userId: number): Promise<string> {
  const ref = await freeRef();
  if (previousPartnerRef === undefined) {
    const row = await queryOne<{ ref: string | null }>(`SELECT ref FROM "user" WHERE id = $1`, [userId]);
    previousPartnerRef = { userId, ref: row?.ref ?? null };
  }
  await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, userId]);
  return ref;
}

/** Put the partner account's ref back to its value before this file's tests. */
async function restorePartnerRef(): Promise<void> {
  if (previousPartnerRef === undefined) return;
  await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [previousPartnerRef.ref, previousPartnerRef.userId]);
  previousPartnerRef = undefined;
}

/**
 * The <section> a heading belongs to, taken from the heading rather than from `filter({ hasText })`:
 * a text filter would also match any outer section once the screen is nested in one, while going up
 * to the nearest section always lands on the one the heading was rendered in.
 */
function sectionOf(page: Page, heading: string): Locator {
  return page.getByRole('heading', { name: heading, exact: true }).locator('xpath=ancestor::section[1]');
}

/** The assign dialog: the wallet address and one whole CHF amount. */
function assignDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Assign onboarding fee', exact: true });
}

/** The removal dialog: the address (when it is opened by address), then the question with Cancel and Remove. */
function removeDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Remove onboarding fee', exact: true });
}

const INTRO = 'Enter the wallet address of your customer and the onboarding fee.';
const REFERRAL_SENTENCE = 'The customer is attributed to your referral code.';
const PARTNER_INTRO = `${INTRO} ${REFERRAL_SENTENCE}`;

/** The entry "Onboarding fee" of the open navigation menu. */
function onboardingFeeMenuEntry(page: Page): Locator {
  return page.locator('#dfx-navigation-menu').getByText('Onboarding fee', { exact: true });
}

/** The page is ready once its actions by wallet address show; they are there with and without the overview. */
async function expectScreen(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Assign by address', exact: true })).toBeVisible({ timeout: 20000 });
}

/** Open the assign dialog by address and type the customer address and the amount, the way a partner does. */
async function fillAssignByAddress(page: Page, address: string, amount: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Assign by address', exact: true }).click();
  const assign = assignDialog(page);
  await assign.getByLabel('Customer address', { exact: true }).fill(address);
  await assign.getByLabel('Onboarding fee (CHF)', { exact: true }).fill(amount);
  return assign;
}

/** Remove the fee of an address through the dialog by address: the address, Continue, then the question. */
async function removeByAddress(page: Page, address: string): Promise<void> {
  await page.getByRole('button', { name: 'Remove by address', exact: true }).click();
  const remove = removeDialog(page);
  await remove.getByLabel('Customer address', { exact: true }).fill(address);
  await remove.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(remove.getByText(`Remove the onboarding fee of ${address}?`, { exact: true })).toBeVisible();
  // The safe choice has the focus.
  await expect(remove.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
}

test.describe('Partner onboarding fee', () => {
  test.afterAll(async () => {
    try {
      await restorePartnerRef();
    } finally {
      await cleanupCreatedData();
    }
  });

  test('assigns and removes an onboarding fee through the VipPartner dashboard', async ({ page }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);

    const customer = await createUser({
      tag: 'partner-onboarding-fee',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // Starting state the API transitions from: an NA account with an NA user.
    await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
    await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);

    // Enter through the real navigation, so the VipPartner menu entry is exercised too.
    await openScreen(page, '/account', jwt);
    await openNavMenu(page);
    await page.getByText('Onboarding fee', { exact: true }).first().click();

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'the VipPartner menu entry must open /partner/onboarding-fee',
        timeout: 15000,
      })
      .toBe(normPath('/partner/onboarding-fee'));
    await expect(page.getByRole('button', { name: /^(Logout|Login)$/ })).toBeHidden({ timeout: 10000 });

    await expectScreen(page);
    // The API attributes a VipPartner's customers to the VipPartner's ref, so the screen says so.
    await expect(page.getByText(PARTNER_INTRO, { exact: true })).toBeVisible();

    const assign = await fillAssignByAddress(page, customer.address, '400');
    // The dialog asks for the address and one amount, nothing else (no quick picks); the request body below proves the
    // typed value is what the screen sends. It repeats the attribution where the partner decides.
    await expect(assign.getByRole('textbox')).toHaveCount(2);
    await expect(assign.getByRole('group')).toHaveCount(0);
    await expect(assign.getByText(REFERRAL_SENTENCE, { exact: true })).toBeVisible();
    await expect(assign.getByLabel('Onboarding fee (CHF)', { exact: true })).toHaveValue('400');

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    const put = await putResponse;
    expect(put.status()).toBe(200);
    expect(put.request().postDataJSON()).toEqual({ address: customer.address, amount: 400 });

    await expect(
      page.getByText(`Onboarding fee of CHF 400 assigned to ${customer.address}.`, { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(assign).toHaveCount(0);

    // Attribution and status transition, asserted from the database.
    const userRow = await waitForRow<{ usedRef: string | null; status: string }>(
      `SELECT "usedRef", status FROM "user" WHERE id = $1 AND status = 'Active'`,
      [customer.userId],
      20000,
    );
    expect(userRow.usedRef).toBe(ref);

    const userDataRow = await waitForRow<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1 AND status = 'Active'`,
      [customer.userDataId],
      20000,
    );
    const feeIds = (userDataRow.individualFees ?? '').split(';').filter(Boolean);
    expect(feeIds.length).toBeGreaterThan(0);
    const fee = await waitForRow<{ id: number }>(
      `SELECT id FROM fee
       WHERE id = ANY($1::int[]) AND label = 'Onboarding Fixed 400' AND fixed = 400 AND active = true`,
      [feeIds.map(Number)],
      20000,
    );

    // The backend audits the attribution and the assignment names the partner as the clerk.
    const log = await waitForMatchingRow<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log
       WHERE "userDataId" = $1 AND clerk = $2`,
      [customer.userDataId, 'E2E Test Staff'],
      (row) => decryptPii(row.message)?.startsWith('Onboarding fee') ?? false,
      20000,
    );
    trackRow('support_log', log.id);

    // Remove the fee again through the UI, by address. Cancel first: it sends nothing and the fee stays.
    const requests: { method: string; pathname: string }[] = [];
    page.on('request', (request) => {
      requests.push({ method: request.method(), pathname: new URL(request.url()).pathname });
    });
    await removeByAddress(page, customer.address);
    await removeDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(removeDialog(page)).toHaveCount(0);
    expect(requests.filter((request) => request.method === 'DELETE')).toEqual([]);
    const kept = await queryOne<{ individualFees: string | null }>(
      `SELECT "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    expect((kept?.individualFees ?? '').split(';').filter(Boolean)).toContain(String(fee.id));

    await removeByAddress(page, customer.address);
    const deleteResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await removeDialog(page).getByRole('button', { name: 'Remove', exact: true }).click();
    expect((await deleteResponse).status()).toBe(200);

    await expect(page.getByText(`Onboarding fee of ${customer.address} removed.`, { exact: true })).toBeVisible({
      timeout: 20000,
    });

    await expect
      .poll(
        async () => {
          const row = await queryOne<{ individualFees: string | null }>(
            `SELECT "individualFees" FROM user_data WHERE id = $1`,
            [customer.userDataId],
          );
          if (!row) {
            throw new Error(`the customer's user_data row ${customer.userDataId} must still exist after removal`);
          }
          return (row.individualFees ?? '').split(';').filter(Boolean).includes(String(fee.id));
        },
        { timeout: 20000, message: 'the onboarding fee id must be gone from user_data.individualFees' },
      )
      .toBe(false);
  });

  test('assigns a typed onboarding fee of any whole CHF amount', async ({ page }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);

    const customer = await createUser({
      tag: 'partner-onboarding-fee-free',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // Starting state the API transitions from: an NA account with an NA user.
    await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
    await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);

    await openScreen(page, '/partner/onboarding-fee', jwt);
    await expectScreen(page);

    const assign = await fillAssignByAddress(page, customer.address, '14000');
    // The agreed amount is typed into the free input; the dialog offers no quick-pick amounts.
    await expect(assign.getByRole('button', { name: /^CHF / })).toHaveCount(0);

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    const assignButton = assign.getByRole('button', { name: 'Assign', exact: true });
    await expect(assignButton).toBeEnabled({ timeout: 10000 });
    await assignButton.click();
    const put = await putResponse;
    expect(put.status()).toBe(200);
    expect(put.request().postDataJSON()).toEqual({ address: customer.address, amount: 14000 });

    // The notice shows the amount with the Swiss thousands separator; the separator character
    // depends on the browser's locale data, so only its position is fixed here.
    const notice = new RegExp(`^Onboarding fee of CHF 14.000 assigned to ${customer.address}\\.$`);
    await expect(page.getByText(notice)).toBeVisible({ timeout: 20000 });

    const userRow = await waitForRow<{ usedRef: string | null; status: string }>(
      `SELECT "usedRef", status FROM "user" WHERE id = $1 AND status = 'Active'`,
      [customer.userId],
      20000,
    );
    expect(userRow.usedRef).toBe(ref);

    const userDataRow = await waitForRow<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1 AND status = 'Active'`,
      [customer.userDataId],
      20000,
    );
    const feeIds = (userDataRow.individualFees ?? '').split(';').filter(Boolean);
    expect(feeIds.length).toBeGreaterThan(0);
    await waitForRow<{ id: number }>(
      `SELECT id FROM fee
       WHERE id = ANY($1::int[]) AND label = 'Onboarding Fixed 14000' AND fixed = 14000 AND active = true`,
      [feeIds.map(Number)],
      20000,
    );

    const log = await waitForMatchingRow<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log
       WHERE "userDataId" = $1 AND clerk = $2`,
      [customer.userDataId, 'E2E Test Staff'],
      (row) => decryptPii(row.message)?.startsWith('Onboarding fee') ?? false,
      20000,
    );
    trackRow('support_log', log.id);
  });

  test('refuses an amount outside the allowed range and assigns the upper bound', async ({ page }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);

    const customer = await createUser({
      tag: 'partner-onboarding-fee-range',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // Starting state the API transitions from: an NA account with an NA user.
    await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
    await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);

    // Every request the page sends is recorded, so the refusal is proven by the absence of a PUT and
    // not only by the disabled button.
    const requests: { method: string; pathname: string }[] = [];
    page.on('request', (request) => {
      requests.push({ method: request.method(), pathname: new URL(request.url()).pathname });
    });

    await openScreen(page, '/partner/onboarding-fee', jwt);
    await expectScreen(page);

    // The screen fills the bounds with the Swiss grouping; the separator character depends on the
    // browser's locale data, so only its position is fixed here. The dialog names the range below the
    // field from the start and marks the field invalid once it is left with an amount outside it.
    const rangeSentence = /^Enter a whole CHF amount between 1 and 1.000.000\.$/;
    const assign = await fillAssignByAddress(page, customer.address, '0');
    const amountInput = assign.getByLabel('Onboarding fee (CHF)', { exact: true });
    const assignButton = assign.getByRole('button', { name: 'Assign', exact: true });
    await expect(amountInput).toHaveAccessibleDescription(rangeSentence);

    await amountInput.blur();
    await expect(amountInput).toHaveAttribute('aria-invalid', 'true');
    await expect(assignButton).toBeDisabled();
    // Enter in the field sends nothing either.
    await amountInput.press('Enter');

    await amountInput.fill('1000001');
    await amountInput.blur();
    await expect(amountInput).toHaveAttribute('aria-invalid', 'true');
    await expect(amountInput).toHaveAccessibleDescription(rangeSentence);
    await expect(assignButton).toBeDisabled();

    const refusedPuts = requests.filter(
      (request) => request.method === 'PUT' && request.pathname === '/v1/partner/onboardingFee',
    );
    expect(refusedPuts).toEqual([]);

    const refusedUser = await queryOne<{ status: string }>(`SELECT status FROM "user" WHERE id = $1`, [
      customer.userId,
    ]);
    expect(refusedUser?.status).toBe('NA');
    const refusedUserData = await queryOne<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    expect(refusedUserData?.status).toBe('NA');
    expect((refusedUserData?.individualFees ?? '').split(';').filter(Boolean)).toEqual([]);

    // The upper bound itself is a valid amount, typed the way the range sentence shows it (Swiss
    // grouping with the typographic apostrophe): the screen sends it as a plain number and the real
    // API stores it.
    await amountInput.fill('1’000’000');
    await amountInput.blur();
    await expect(amountInput).toHaveAttribute('aria-invalid', 'false');
    await expect(assignButton).toBeEnabled({ timeout: 10000 });

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await assignButton.click();
    const put = await putResponse;
    expect(put.status()).toBe(200);
    expect(put.request().postDataJSON()).toEqual({ address: customer.address, amount: 1000000 });

    const notice = new RegExp(`^Onboarding fee of CHF 1.000.000 assigned to ${customer.address}\\.$`);
    await expect(page.getByText(notice)).toBeVisible({ timeout: 20000 });

    const userRow = await waitForRow<{ usedRef: string | null; status: string }>(
      `SELECT "usedRef", status FROM "user" WHERE id = $1 AND status = 'Active'`,
      [customer.userId],
      20000,
    );
    expect(userRow.usedRef).toBe(ref);

    const userDataRow = await waitForRow<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1 AND status = 'Active'`,
      [customer.userDataId],
      20000,
    );
    const feeIds = (userDataRow.individualFees ?? '').split(';').filter(Boolean);
    expect(feeIds.length).toBeGreaterThan(0);
    await waitForRow<{ id: number }>(
      `SELECT id FROM fee
       WHERE id = ANY($1::int[]) AND label = 'Onboarding Fixed 1000000' AND fixed = 1000000 AND active = true`,
      [feeIds.map(Number)],
      20000,
    );

    const log = await waitForMatchingRow<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log
       WHERE "userDataId" = $1 AND clerk = $2`,
      [customer.userDataId, 'E2E Test Staff'],
      (row) => decryptPii(row.message)?.startsWith('Onboarding fee') ?? false,
      20000,
    );
    trackRow('support_log', log.id);
  });

  test('refuses to assign a fee to a customer another key-account manager already owns', async ({ page }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    await seedRef(userId);

    // A second key-account manager owns this ref; the customer already points at it.
    const otherManager = await createUser({ tag: 'partner-other-manager', kycLevel: 30 });
    const foreignRef = await seedRef(otherManager.userId);

    const customer = await createUser({
      tag: 'partner-onboarding-conflict',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    await queryRows(`UPDATE "user" SET status = 'Active', "usedRef" = $2 WHERE id = $1`, [customer.userId, foreignRef]);
    await queryRows(`UPDATE user_data SET status = 'Active' WHERE id = $1`, [customer.userDataId]);

    const beforeUser = await queryOne<{ usedRef: string | null; status: string }>(
      `SELECT "usedRef", status FROM "user" WHERE id = $1`,
      [customer.userId],
    );
    const beforeUserData = await queryOne<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );

    await openScreen(page, '/partner/onboarding-fee', jwt);
    await expectScreen(page);

    const assign = await fillAssignByAddress(page, customer.address, '400');

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    const response = await putResponse;
    expect(response.status()).toBe(409);

    // The dialog stays open with the fields and reports exactly the API's conflict message; a 409 without one
    // would be a broken API contract, not a silently skipped assertion.
    const body = (await response.json()) as { message?: unknown };
    expect(typeof body.message).toBe('string');
    expect(body.message).not.toBe('');
    await expect(assign.getByRole('alert')).toHaveText(body.message as string, { timeout: 20000 });
    await expect(assign.getByLabel('Customer address', { exact: true })).toHaveValue(customer.address);
    await expect(page.getByText(/assigned to/)).toHaveCount(0);

    const afterUser = await queryOne<{ usedRef: string | null; status: string }>(
      `SELECT "usedRef", status FROM "user" WHERE id = $1`,
      [customer.userId],
    );
    const afterUserData = await queryOne<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    expect(afterUser).toEqual(beforeUser);
    expect(afterUserData).toEqual(beforeUserData);
  });

  test('lists only the own customers and sets and removes their fee from the overview', async ({ page }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);

    const customer = await createUser({
      tag: 'partner-overview-customer',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // Starting state the API transitions from: an NA account with an NA user.
    await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
    await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);

    // A customer of another key-account manager: the overview must not show it.
    const otherManager = await createUser({ tag: 'partner-overview-other-manager', kycLevel: 30 });
    const foreignRef = await seedRef(otherManager.userId);
    const foreignCustomer = await createUser({ tag: 'partner-overview-foreign', kycLevel: 30 });
    await queryRows(`UPDATE "user" SET "usedRef" = $2 WHERE id = $1`, [foreignCustomer.userId, foreignRef]);

    // The stack serves the app over plain http, where the browser offers no navigator.clipboard: the app copies through
    // copy-to-clipboard, and the test records what that copies (set up before the page loads).
    const copied = await recordCopiedTexts(page);
    await openScreen(page, '/partner/onboarding-fee', jwt);
    await expect(page.getByRole('heading', { name: 'Your customers', exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('heading', { name: 'Your commission', exact: true })).toBeVisible();
    await expect(page.getByText('You have no customers yet.', { exact: true })).toBeVisible({ timeout: 20000 });

    // Assign by address: the customer is not listed yet. The overview reloads from the API and lists it with its fee.
    const assign = await fillAssignByAddress(page, customer.address, '400');
    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    expect((await putResponse).status()).toBe(200);

    const item = page.getByTestId('partner-customer').filter({ hasText: customer.address });
    await expect(item.getByText('Assigned, not yet charged', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(item.getByText('CHF 400', { exact: true })).toBeVisible();
    await expect(page.getByTestId('partner-customer')).toHaveCount(1);
    await expect(page.getByText(foreignCustomer.address)).toHaveCount(0);

    // The row shows the address the API listed shortened in the middle, with the whole address as its tooltip, and its
    // copy button puts the whole address on the clipboard.
    const shortened = `${customer.address.slice(0, 8)}…${customer.address.slice(-6)}`;
    await expect(item.getByText(shortened, { exact: true })).toBeVisible();
    await expect(item.locator('p.font-mono').first()).toHaveAttribute('title', customer.address);
    await item.getByRole('button', { name: 'Copy address', exact: true }).click();
    await expect(item.getByRole('button', { name: 'Address copied', exact: true })).toBeVisible();
    await expect.poll(() => copied, { timeout: 10000 }).toEqual([customer.address]);

    // The search finds the customer by a part of its address, in any case, and nothing for the foreign one.
    const search = page.getByRole('searchbox', { name: 'Search customers' });
    await search.fill(customer.address.slice(2, 12).toUpperCase());
    await expect(page.getByTestId('partner-customer')).toHaveCount(1);
    await search.fill(foreignCustomer.address);
    await expect(page.getByText('No customer matches your search.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(item).toBeVisible();

    // The details come from the API: a new customer has no buys and no commission yet.
    const detailResponse = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/v1/partner/customer',
    );
    await item.getByRole('button', { name: 'Show details', exact: true }).click();
    expect((await detailResponse).status()).toBe(200);
    await expect(item.getByText('No buys yet.', { exact: true })).toBeVisible({ timeout: 20000 });
    // The details spell the whole address out.
    await expect(item.locator('code').getByText(customer.address, { exact: true })).toBeVisible();

    // "Assign fee" of the row opens the dialog with the customer's address, shown in full and read-only, and its fee;
    // the partner changes the amount.
    await item.getByRole('button', { name: 'Assign fee', exact: true }).click();
    await expect(assign.getByLabel('Customer address', { exact: true })).toHaveText(customer.address);
    await expect(assign.getByRole('textbox')).toHaveCount(1);
    const amount = assign.getByLabel('Onboarding fee (CHF)', { exact: true });
    await expect(amount).toHaveValue('400');
    await expect(amount).toBeFocused();
    await amount.fill('800');
    const changeResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    const change = await changeResponse;
    expect(change.status()).toBe(200);
    expect(change.request().postDataJSON()).toEqual({ address: customer.address, amount: 800 });
    await expect(item.getByText('CHF 800', { exact: true })).toBeVisible({ timeout: 20000 });

    // "Remove fee" of the row asks at once, with the address spelled out, then removes the fee.
    await item.getByRole('button', { name: 'Remove fee', exact: true }).click();
    const remove = removeDialog(page);
    await expect(remove.getByText(`Remove the onboarding fee of ${customer.address}?`, { exact: true })).toBeVisible();
    const deleteResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    expect((await deleteResponse).status()).toBe(200);

    await expect(item.getByText('Not assigned', { exact: true })).toBeVisible({ timeout: 20000 });
    // Without a fee the row offers no removal any more.
    await expect(item.getByRole('button', { name: 'Remove fee', exact: true })).toHaveCount(0);

    const userRow = await queryOne<{ usedRef: string | null }>(`SELECT "usedRef" FROM "user" WHERE id = $1`, [
      customer.userId,
    ]);
    expect(userRow?.usedRef).toBe(ref);
    const userDataRow = await queryOne<{ individualFees: string | null }>(
      `SELECT "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    expect((userDataRow?.individualFees ?? '').split(';').filter(Boolean)).toEqual([]);

    const log = await waitForMatchingRow<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log
       WHERE "userDataId" = $1 AND clerk = $2`,
      [customer.userDataId, 'E2E Test Staff'],
      (row) => decryptPii(row.message)?.startsWith('Onboarding fee removed') ?? false,
      20000,
    );
    trackRow('support_log', log.id);
  });

  // The names of the customer accounts reach an exact VipPartner only (DFXswiss/backend #7049): the API reads them from
  // the customer's account, leaves a blank or missing value out, and the overview shows what it sent in the collapsed row,
  // below the wallet address. Synthetic names, written by SQL as the starting state; the list is read through the API.
  test('shows the names and organization of the own customers in their collapsed rows, on desktop and phone', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);

    const LONG_ORGANIZATION = 'Synthetische Beispiel Holding und Beteiligungsverwaltungsgesellschaft AG';
    async function customerWithNames(
      tag: string,
      names: { firstname: string | null; surname: string | null; organizationName: string | null },
    ) {
      const customer = await createUser({ tag, kycLevel: 30, language: 'EN' });
      await queryRows(`UPDATE "user" SET "usedRef" = $2 WHERE id = $1`, [customer.userId, ref]);
      await queryRows(`UPDATE user_data SET firstname = $2, surname = $3, "organizationName" = $4 WHERE id = $1`, [
        customer.userDataId,
        names.firstname,
        names.surname,
        names.organizationName,
      ]);
      return customer;
    }
    const full = await customerWithNames('vip-partner-names-full', {
      firstname: 'Ada',
      surname: 'Example',
      organizationName: 'Example Test AG',
    });
    const partial = await customerWithNames('vip-partner-names-partial', {
      firstname: 'Bea',
      surname: '',
      organizationName: null,
    });
    const absent = await customerWithNames('vip-partner-names-absent', {
      firstname: null,
      surname: null,
      organizationName: null,
    });
    const long = await customerWithNames('vip-partner-names-long', {
      firstname: null,
      surname: null,
      organizationName: LONG_ORGANIZATION,
    });

    const listRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/v1/partner/customer')) listRequests.push(pathname);
    });
    const listResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/partner/customers',
    );
    await openScreen(page, '/partner/onboarding-fee', jwt);
    await expect(page.getByRole('heading', { name: 'Your customers', exact: true })).toBeVisible({ timeout: 20000 });

    // The API sends the names it has, and leaves a blank or missing one out.
    const list = (await (await listResponse).json()) as { customers: Record<string, unknown>[] };
    const sent = (address: string) => list.customers.find((customer) => customer.address === address);
    expect(sent(full.address)).toMatchObject({
      firstname: 'Ada',
      surname: 'Example',
      organizationName: 'Example Test AG',
    });
    expect(sent(partial.address)).toMatchObject({ firstname: 'Bea' });
    expect(sent(partial.address)).not.toHaveProperty('surname');
    for (const key of ['firstname', 'surname', 'organizationName'])
      expect(sent(absent.address)).not.toHaveProperty(key);

    const row = (address: string) => page.getByTestId('partner-customer').filter({ hasText: address });
    const names = (address: string) => row(address).getByTestId('vip-partner-customer-name').locator('p');
    const expectNames = async (): Promise<void> => {
      await expect(names(full.address)).toHaveText(['Ada Example', 'Example Test AG'], { timeout: 20000 });
      await expect(names(partial.address)).toHaveText(['Bea']);
      await expect(row(absent.address).getByTestId('vip-partner-customer-name')).toHaveCount(0);
      await expect(row(absent.address)).toBeVisible();
      await expect(names(long.address)).toHaveText([LONG_ORGANIZATION]);
      // The row keeps its address, shortened as the compact row shows it (8 characters, an ellipsis, the last 6), its
      // copy button and its actions next to the names.
      const shortened = `${full.address.slice(0, 8)}…${full.address.slice(-6)}`;
      await expect(row(full.address).getByText(shortened, { exact: true })).toBeVisible();
      await expect(row(full.address).getByRole('button', { name: 'Copy address', exact: true })).toBeVisible();
      await expect(row(full.address).getByRole('button', { name: 'Assign fee', exact: true })).toBeVisible();
      // Nothing is wider than the page, also with the long organization name.
      const overflow = await page.locator('.dfx-wallet-scroll').evaluate((node) => node.scrollWidth - node.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    };

    await page.setViewportSize({ width: 1280, height: 800 });
    await expectNames();
    // The phone cards show the same names.
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNames();

    // The names come with the one list request: no request per customer, no details opened.
    expect(listRequests).toEqual(['/v1/partner/customers']);
  });

  test('shows a charged fee, the paid-out buy, the commission and further pages of customers', async ({ page }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);

    // More customers than one page holds, registered before the customer below so that it is listed first.
    const pageCustomers = [];
    for (let i = 0; i < 20; i++) {
      const user = await createUser({ tag: `partner-overview-page-${i}` });
      await queryRows(`UPDATE "user" SET "usedRef" = $2 WHERE id = $1`, [user.userId, ref]);
      pageCustomers.push(user);
    }

    const customer = await createUser({
      tag: 'partner-overview-charged',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
    await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);

    // The fee is assigned through the real screen and API.
    await openScreen(page, '/partner/onboarding-fee', jwt);
    await expectScreen(page);
    const assign = await fillAssignByAddress(page, customer.address, '600');
    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
    );
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    expect((await putResponse).status()).toBe(200);
    const fee = await waitForRow<{ id: number }>(
      `SELECT id FROM fee WHERE label = 'Onboarding Fixed 600' AND fixed = 600 AND active = true`,
      [],
      20000,
    );

    // Starting state of a payout: the buy processing and its fee booking are switched off in the stack, so the
    // paid-out buy with the partner's ref, the booked use of the fee and the partner's bonus reward are written
    // by SQL. What the partner sees of them comes from the real API.
    const buy = await createTransaction({
      state: 'completed_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 1000,
      tag: 'partner-overview-buy',
    });
    await queryRows(
      `UPDATE buy_crypto SET "usedRef" = $2, "refFactor" = 1, "refProvision" = 0.5, "amountInEur" = 950 WHERE id = $1`,
      [buy.buyCryptoId, ref],
    );
    const claim = await queryOne<{ id: number }>(
      `INSERT INTO fee_claim ("feeId", "userDataId", "buyCryptoId", "txVolume", status)
       VALUES ($1, $2, $3, 1000, 'Used') RETURNING id`,
      [fee.id, customer.userDataId, buy.buyCryptoId],
    );
    trackRow('fee_claim', claim?.id);
    const reward = await queryOne<{ id: number }>(
      `INSERT INTO ref_reward ("userId", status, "amountInChf", "amountInEur", "sourceTransactionId")
       VALUES ($1, 'Complete', 12.5, 13, $2) RETURNING id`,
      [userId, buy.transactionId],
    );
    trackRow('ref_reward', reward?.id);

    await page.reload();
    const item = page.getByTestId('partner-customer').filter({ hasText: customer.address });
    await expect(item.getByText('Charged', { exact: true })).toBeVisible({ timeout: 20000 });
    // The cells of the row: buys, commission and bonus.
    await expect(item.getByText('EUR 4.75', { exact: true })).toBeVisible();
    await expect(item.getByText('CHF 12.50', { exact: true })).toBeVisible();

    const detailResponse = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/v1/partner/customer',
    );
    await item.getByRole('button', { name: 'Show details', exact: true }).click();
    expect((await detailResponse).status()).toBe(200);
    // The charge with its transaction is in the details of the row.
    await expect(item.getByText(new RegExp(`^CHF 600 on transaction ${buy.transactionId} \\(`))).toBeVisible();
    await expect(item.getByText('Paid out', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(item.getByText('Onboarding fee charged', { exact: true })).toBeVisible();
    await expect(item.getByText('Commission: EUR 4.75', { exact: true })).toBeVisible();

    // The partner's commission names the customer the bonus came from, and its sums include the new reward.
    // The Partner wallet is shared with other files, so the expected sums are read from its reward rows.
    const commission = sectionOf(page, 'Your commission');
    await expect(commission.getByText(customer.address, { exact: true })).toBeVisible();
    const sums = await queryOne<{ total: number | null; complete: number | null; open: number | null }>(
      `SELECT SUM(CASE WHEN status <> 'Failed' THEN "amountInChf" END) AS total,
              SUM(CASE WHEN status IN ('Complete', 'UserSwitch') THEN "amountInChf" END) AS complete,
              SUM(CASE WHEN status NOT IN ('Complete', 'UserSwitch', 'Failed') THEN "amountInChf" END) AS open
       FROM ref_reward WHERE "userId" = $1`,
      [userId],
    );
    expect(Number(sums?.complete)).toBeGreaterThanOrEqual(12.5);
    const chf = (value: number | null | undefined): string =>
      `CHF ${new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
        Number(value ?? 0),
      )}`;
    const summaryValue = (label: string): Locator =>
      commission.locator('dl').getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
    await expect(summaryValue('Total')).toHaveText(chf(sums?.total));
    await expect(summaryValue('Paid out')).toHaveText(chf(sums?.complete));
    await expect(summaryValue('Open')).toHaveText(chf(sums?.open));

    // One page holds 20 customers; the next page comes with "Show more".
    await expect(page.getByTestId('partner-customer')).toHaveCount(20);
    const moreResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/v1/partner/customers' &&
        new URL(response.url()).searchParams.get('skip') === '20',
    );
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    expect((await moreResponse).status()).toBe(200);
    await expect(page.getByTestId('partner-customer')).toHaveCount(21);
    await expect(page.getByRole('button', { name: 'Show more', exact: true })).toHaveCount(0);
    await expect(page.getByText(pageCustomers[0].address, { exact: true })).toBeVisible();
  });

  test('lists the customers and commissions of every ref of the partner account and pages through them', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('VipPartner');
    const ref = await seedRef(userId);
    const partnerAccount = await queryOne<{ userDataId: number }>(`SELECT "userDataId" FROM "user" WHERE id = $1`, [
      userId,
    ]);
    const partnerAccountId = Number(partnerAccount?.userDataId);

    // An ordinary User wallet of the partner account with a ref of its own (moved back in `finally`).
    const legacyWallet = await createUser({ tag: 'partner-account-legacy-wallet', kycLevel: 30 });
    const legacyRef = await freeRef();
    // One customer on the partner's ref, and one customer account with a wallet on each ref (the second wallet is
    // moved back to its own account in `finally`).
    const ownCustomer = await createUser({ tag: 'partner-account-own-customer', kycLevel: 30 });
    const legacyCustomer = await createUser({
      tag: 'partner-account-legacy-customer',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const secondWallet = await createUser({ tag: 'partner-account-second-wallet', kycLevel: 30 });

    try {
      await queryRows(`UPDATE "user" SET "userDataId" = $2, ref = $3 WHERE id = $1`, [
        legacyWallet.userId,
        partnerAccountId,
        legacyRef,
      ]);
      await queryRows(`UPDATE "user" SET "usedRef" = $2 WHERE id = $1`, [ownCustomer.userId, ref]);
      await queryRows(`UPDATE "user" SET "usedRef" = $2 WHERE id = $1`, [legacyCustomer.userId, legacyRef]);
      await queryRows(`UPDATE "user" SET "usedRef" = $2, "userDataId" = $3 WHERE id = $1`, [
        secondWallet.userId,
        ref,
        legacyCustomer.userDataId,
      ]);

      // 101 rewards of the legacy wallet from the legacy customer's transactions: more than one page (100) of the
      // commission list and of the customer's commission history. The API keeps one reward per source transaction
      // (ref_reward."sourceTransactionId" is unique), so each reward has a transaction of its own: a paid-out buy and
      // 100 further transactions of the customer, written by SQL like the rewards, because the reward jobs do not run
      // in the stack. The customer's history follows the reward's transaction to the customer (source.user).
      const buy = await createTransaction({
        state: 'completed_buy',
        userId: legacyCustomer.userId,
        userDataId: legacyCustomer.userDataId,
        jwt: legacyCustomer.jwt,
        amount: 1000,
        tag: 'partner-account-buy',
      });
      const furtherTransactions = await queryRows<{ id: number }>(
        `INSERT INTO transaction ("sourceType", type, uid, "amountInChf", assets, "amlCheck", "userId", "userDataId",
                                  "eventDate", "outputDate")
         SELECT 'BankTx', 'BuyCrypto', $1 || '-R' || n, 10, 'CHF', 'Pass', $2, $3, now(), now()
         FROM generate_series(1, 100) AS n RETURNING id`,
        [buy.uid, legacyCustomer.userId, legacyCustomer.userDataId],
      );
      for (const transaction of furtherTransactions) trackRow('transaction', transaction.id);
      const sourceTransactionIds = [buy.transactionId, ...furtherTransactions.map((transaction) => transaction.id)];
      const rewards = await queryRows<{ id: number }>(
        `INSERT INTO ref_reward ("userId", status, "amountInChf", "amountInEur", "sourceTransactionId")
         SELECT $1, 'Complete', 1, 1.05, source FROM unnest($2::int[]) AS source RETURNING id`,
        [legacyWallet.userId, sourceTransactionIds],
      );
      expect(rewards).toHaveLength(101);
      for (const reward of rewards) trackRow('ref_reward', reward.id);

      await openScreen(page, '/partner/onboarding-fee', jwt);
      await expect(page.getByText('Wallets: 3, customer accounts: 2', { exact: true })).toBeVisible({
        timeout: 20000,
      });
      await expect(page.getByTestId('partner-customer')).toHaveCount(3);

      const item = (address: string): Locator => page.getByTestId('partner-customer').filter({ hasText: address });
      for (const [customer, customerRef] of [
        [ownCustomer, ref],
        [secondWallet, ref],
        [legacyCustomer, legacyRef],
      ] as const) {
        await expect(item(customer.address).getByText(`Ref: ${customerRef}`, { exact: true })).toBeVisible();
      }

      // The fee actions act on the ref of the login only; the customer of the legacy ref is read-only.
      await expect(item(ownCustomer.address).getByRole('button', { name: 'Assign fee', exact: true })).toBeVisible();
      await expect(item(legacyCustomer.address).getByRole('button', { name: 'Assign fee', exact: true })).toHaveCount(
        0,
      );
      await expect(item(legacyCustomer.address).getByText('Managed via ref', { exact: true })).toBeVisible();

      // The commission per ref: the legacy wallet's CHF rewards and, apart from them, its EUR credit.
      await expect(page.getByTestId('partner-ref-commission').filter({ hasText: `${legacyRef}:` })).toHaveText(
        `${legacyRef}: total CHF 101.00, credit not yet paid out EUR 0.00`,
      );

      // Every commission of both wallets, page by page, each once.
      const expected = await queryOne<{ count: string }>(
        `SELECT COUNT(*) AS count FROM ref_reward WHERE "userId" = ANY($1::int[])`,
        [[userId, legacyWallet.userId]],
      );
      const commission = sectionOf(page, 'Your commission');
      const commissionRows = commission.locator('li:not([data-testid="partner-ref-commission"])');
      await expect(commissionRows).toHaveCount(100, { timeout: 20000 });
      const showMoreCommissions = page.getByRole('button', { name: 'Show more commissions', exact: true });
      while (await showMoreCommissions.isVisible()) {
        const before = await commissionRows.count();
        await showMoreCommissions.click();
        await expect.poll(() => commissionRows.count(), { timeout: 20000 }).toBeGreaterThan(before);
      }
      await expect(commissionRows).toHaveCount(Number(expected?.count));

      // The legacy customer's commission history pages past the first 100 entries.
      const legacyItem = item(legacyCustomer.address);
      await legacyItem.getByRole('button', { name: 'Show details', exact: true }).click();
      const historyRows = legacyItem.getByText('Complete', { exact: true });
      await expect(historyRows).toHaveCount(100, { timeout: 20000 });
      const pageResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/v1/partner/customer' &&
          new URL(response.url()).searchParams.get('commissionSkip') === '100',
      );
      await legacyItem.getByRole('button', { name: 'Show more history', exact: true }).click();
      expect((await pageResponse).status()).toBe(200);
      await expect(historyRows).toHaveCount(101, { timeout: 20000 });
      await expect(legacyItem.getByRole('button', { name: 'Show more history', exact: true })).toHaveCount(0);
    } finally {
      // The shared Partner account keeps only its own wallets for the other cases, and every wallet returns to the
      // account it was created with, so the cleanup removes each account with its wallet.
      await queryRows(`UPDATE "user" SET "userDataId" = $2, ref = NULL WHERE id = $1`, [
        legacyWallet.userId,
        legacyWallet.userDataId,
      ]);
      await queryRows(`UPDATE "user" SET "userDataId" = $2 WHERE id = $1`, [
        secondWallet.userId,
        secondWallet.userDataId,
      ]);
    }
  });

  for (const role of ['Admin', 'SuperAdmin'] as const) {
    test(`${role} assigns and removes an onboarding fee without becoming the referrer`, async ({ page }) => {
      const { jwt } = await loginAs(role);

      const customer = await createUser({
        tag: `staff-onboarding-fee-${role.toLowerCase()}`,
        kycLevel: 30,
        completePersonalData: true,
        language: 'EN',
      });
      // The same starting state as the VipPartner cases: an NA account with an NA user.
      await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
      await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);
      // The customer's referrer and status as the API must leave them: a staff caller neither becomes
      // the referrer nor activates the customer.
      const customerState = () =>
        queryOne<{ usedRef: string | null; status: string; accountStatus: string }>(
          `SELECT u."usedRef", u.status, ud.status AS "accountStatus"
           FROM "user" u JOIN user_data ud ON ud.id = u."userDataId" WHERE u.id = $1`,
          [customer.userId],
        );
      const before = await customerState();
      if (!before) throw new Error(`the customer's user row ${customer.userId} must exist`);
      expect(before).toMatchObject({ status: 'NA', accountStatus: 'NA' });

      // Enter through the real navigation: the API grants the capability, so the menu offers the entry.
      await openScreen(page, '/account', jwt);
      await openNavMenu(page);
      await onboardingFeeMenuEntry(page).click();

      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `the ${role} menu entry must open /partner/onboarding-fee`,
          timeout: 15000,
        })
        .toBe(normPath('/partner/onboarding-fee'));
      await expectScreen(page);

      // The API does not attribute the customer to a staff caller, so the screen does not claim it, neither in the
      // intro nor in the dialog.
      await expect(page.getByText(INTRO, { exact: true })).toBeVisible();
      await expect(page.getByText(REFERRAL_SENTENCE)).toHaveCount(0);

      const assign = await fillAssignByAddress(page, customer.address, '400');
      await expect(assign.getByText(REFERRAL_SENTENCE)).toHaveCount(0);
      const putResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
      );
      const assignButton = assign.getByRole('button', { name: 'Assign', exact: true });
      await expect(assignButton).toBeEnabled({ timeout: 10000 });
      await assignButton.click();
      const put = await putResponse;
      expect(put.status()).toBe(200);
      expect(put.request().postDataJSON()).toEqual({ address: customer.address, amount: 400 });

      await expect(
        page.getByText(`Onboarding fee of CHF 400 assigned to ${customer.address}.`, { exact: true }),
      ).toBeVisible({ timeout: 20000 });

      // The overview reloads after the assignment and lists the caller's own customers only (by the caller's
      // referral code): the staff caller did not become the referrer, so it lists none, not this customer either.
      await expect(page.getByRole('heading', { name: 'Your customers', exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('You have no customers yet.', { exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.getByTestId('partner-customer')).toHaveCount(0);

      // The fee is on the account, written by the real API.
      const fee = await waitForRow<{ id: number }>(
        `SELECT f.id FROM user_data ud
         JOIN fee f ON f.id = ANY(string_to_array(NULLIF(ud."individualFees", ''), ';')::int[])
         WHERE ud.id = $1 AND f.label = 'Onboarding Fixed 400' AND f.fixed = 400 AND f.active = true`,
        [customer.userDataId],
        20000,
      );
      const feeIds = async (): Promise<string[]> => {
        const row = await queryOne<{ individualFees: string | null }>(
          `SELECT "individualFees" FROM user_data WHERE id = $1`,
          [customer.userDataId],
        );
        if (!row) throw new Error(`the customer's user_data row ${customer.userDataId} must still exist`);
        return (row.individualFees ?? '').split(';').filter(Boolean);
      };

      // The assignment is audited with the caller's verified name as the clerk and names the unchanged
      // referrer with the user and account status the API re-read under its row lock (here NA, NA).
      const setLog = await waitForMatchingRow<{ id: number; message: string | null }>(
        `SELECT id, message FROM support_log
         WHERE "userDataId" = $1 AND clerk = $2`,
        [customer.userDataId, 'E2E Test Staff'],
        (row) =>
          decryptPii(row.message) ===
          `Onboarding fee set for user ${customer.userId}; usedRef unchanged (${before.usedRef}, ${before.status}, account ${before.accountStatus})`,
        20000,
      );
      trackRow('support_log', setLog.id);

      // Referrer and status stay what they were: no attribution, no activation.
      expect(await customerState()).toEqual(before);

      // Remove the fee again through the UI, by address: the customer is no customer of the caller's list.
      await removeByAddress(page, customer.address);

      const deleteResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'DELETE' && new URL(response.url()).pathname === '/v1/partner/onboardingFee',
      );
      await removeDialog(page).getByRole('button', { name: 'Remove', exact: true }).click();
      expect((await deleteResponse).status()).toBe(200);
      await expect(page.getByText(`Onboarding fee of ${customer.address} removed.`, { exact: true })).toBeVisible({
        timeout: 20000,
      });

      await expect
        .poll(async () => (await feeIds()).includes(String(fee.id)), {
          timeout: 20000,
          message: 'the onboarding fee id must be gone from user_data.individualFees',
        })
        .toBe(false);

      // The removal is audited with the clerk too.
      const removeLog = await waitForMatchingRow<{ id: number; message: string | null }>(
        `SELECT id, message FROM support_log
         WHERE "userDataId" = $1 AND clerk = $2`,
        [customer.userDataId, 'E2E Test Staff'],
        (row) => decryptPii(row.message)?.startsWith('Onboarding fee removed: ') ?? false,
        20000,
      );
      trackRow('support_log', removeLog.id);

      expect(await customerState()).toEqual(before);
    });
  }

  // A staff caller with a ref of its own: the API lists the customers on that ref (never account-wide) but sends no
  // names, because it is no exact VipPartner (DFXswiss/backend #7049), and the page shows the row without names. The
  // ref and a named customer on it are the starting state, written by SQL; the staff user's ref is put back afterwards.
  for (const role of ['Admin', 'SuperAdmin'] as const) {
    test(`lists the own customers of ${role} without their names`, async ({ page }) => {
      const { jwt, userId } = await loginAs(role);
      const previous = await queryOne<{ ref: string | null }>(`SELECT ref FROM "user" WHERE id = $1`, [userId]);
      const ref = await freeRef();
      await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, userId]);
      try {
        const customer = await createUser({ tag: `vip-partner-names-staff-${role.toLowerCase()}`, kycLevel: 30 });
        await queryRows(`UPDATE "user" SET "usedRef" = $2 WHERE id = $1`, [customer.userId, ref]);
        await queryRows(`UPDATE user_data SET firstname = $2, surname = $3, "organizationName" = $4 WHERE id = $1`, [
          customer.userDataId,
          'Ada',
          'Example',
          'Example Test AG',
        ]);

        const listResponse = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/partner/customers',
        );
        await openScreen(page, '/partner/onboarding-fee', jwt);

        // The API lists the customer and leaves every name out.
        const list = (await (await listResponse).json()) as { customers: Record<string, unknown>[] };
        const sent = list.customers.find((entry) => entry.address === customer.address);
        expect(sent).toBeDefined();
        for (const key of ['firstname', 'surname', 'organizationName']) expect(sent).not.toHaveProperty(key);

        // The page shows the row with its address and actions, and no names.
        const row = page.getByTestId('partner-customer').filter({ hasText: customer.address });
        await expect(row).toBeVisible({ timeout: 20000 });
        await expect(row.getByRole('button', { name: 'Assign fee', exact: true })).toBeVisible();
        await expect(page.getByTestId('vip-partner-customer-name')).toHaveCount(0);
        await expect(page.getByText('Example Test AG')).toHaveCount(0);
      } finally {
        await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [previous?.ref ?? null, userId]);
      }
    });
  }

  // A plain User and the legacy role value Partner: the API grants neither the dashboard capability, so neither gets the
  // menu entry, both are sent away from the route, and the page asks the API for no customer data.
  for (const role of ['User', 'Partner'] as const) {
    test(`redirects a ${role === 'Partner' ? 'legacy Partner' : 'plain User'} away from the VipPartner dashboard and offers no menu entry`, async ({
      page,
    }) => {
      const { jwt } = await loginAs(role);
      const customerRequests: string[] = [];
      page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith('/v1/partner/')) customerRequests.push(`${request.method()} ${pathname}`);
      });

      // No entry in the menu: the API does not grant this role the capability.
      await openScreen(page, '/account', jwt);
      await openNavMenu(page);
      await expect(page.locator('#dfx-navigation-menu').getByText('Settings', { exact: true })).toBeVisible();
      await expect(onboardingFeeMenuEntry(page)).toHaveCount(0);

      await gotoWithSession(page, '/partner/onboarding-fee', jwt);
      await page.waitForLoadState('networkidle');

      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `${role === 'Partner' ? 'the legacy role Partner' : 'a plain User'} must be sent through the root from /partner/onboarding-fee (usePartnerOnboardingFeeGuard)`,
          timeout: 15000,
        })
        .toBe(followSwitch('rootLoginRedirect') ? '/account' : '/');
      // Nothing of the dashboard was requested: no customer list, no commission, no names.
      expect(customerRequests).toEqual([]);
      await expect(page.getByTestId('vip-partner-customer-name')).toHaveCount(0);
    });
  }
});
