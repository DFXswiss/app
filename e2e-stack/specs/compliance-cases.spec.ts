/**
 * Compliance area — write / decision flows.
 *
 * Routes claimed (registry/compliance.ts → this file):
 *   /compliance/user/:id/kyc
 *   /compliance/bank-tx/unassigned
 *   /compliance/bank-tx/:id
 *   /compliance/bank-tx/:id/recall
 *   /compliance/bank-tx/:id/return
 *   /compliance/mros/create
 *   /compliance/call-queues/:queue
 *   /compliance/call-queues/:queue/:userDataId
 *
 * Overview / access-control coverage lives in compliance.spec.ts.
 */

import type { Locator, Page } from '@playwright/test';
import {
  apiGet,
  apiPut,
  autofill,
  blockedBankIban,
  decryptPii,
  expect,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  required,
  test,
  waitForMatchingRow,
  waitForRow,
  withDb,
} from './fixtures';
import {
  cleanupCreatedData,
  createBankAccount,
  createBankTx,
  createBuy,
  createCallQueueEntry,
  createKycStep,
  createTransaction,
  createUser,
  syntheticSwissIban,
  TEST_IBAN,
  trackRow,
} from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import { followSwitch } from './fixtures/follow-switch';
import { expectStaffPagesClosed } from './fixtures/staff-pages';

/** The pages the cases of this file open, with a placeholder for each parameter. */
const CASE_PATHS = [
  '/compliance/user/1',
  '/compliance/user/1/kyc',
  '/compliance/bank-tx/unassigned',
  '/compliance/bank-tx/1',
  '/compliance/bank-tx/1/recall',
  '/compliance/bank-tx/1/return',
  '/compliance/mros/create',
  '/compliance/call-queues/placeholder-queue',
  '/compliance/call-queues/placeholder-queue/1',
] as const;

/** Exact TEST_IBAN text while accepting the UI's optional grouping spaces and letter case. */
function ibanTextPattern(iban: string): RegExp {
  return new RegExp(`^${iban.replace(/\s+/g, '').split('').join('\\s*')}$`, 'i');
}

/**
 * The note of an AML decision is in the customer's KYC log exactly once: written by the API where it says that it stores
 * the note (canSendAmlNote), else by the app.
 */
async function expectNoteLoggedOnce(userDataId: number, note: string): Promise<void> {
  const sql = `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1`;
  const holdsNote = (row: { comment: string | null }): boolean => (decryptPii(row.comment) ?? '').includes(note);
  await waitForMatchingRow<{ id: number; comment: string | null }>(sql, [userDataId], holdsNote, 15000);
  const rows = await queryRows<{ id: number; comment: string | null }>(sql, [userDataId]);
  expect(rows.filter(holdsNote)).toHaveLength(1);
}

/**
 * Lets the app write the KYC log entry of an AML decision itself, as with an API that does not store the note, and
 * refuses the first try, or the first `refusals`, each once `answer` resolves. Counts the entries and the AML requests of
 * the purchase the page sends. The decision reaches the real API with a stand-in note, which that API logs beside the
 * entry of the app.
 */
async function refuseFirstLogEntry(
  page: Page,
  buyCryptoId: number | undefined,
  { refusals = 1, answer }: { refusals?: number; answer?: () => Promise<void> } = {},
): Promise<{ logs: number; amlRequests: number }> {
  const sent = { logs: 0, amlRequests: 0 };
  await page.route(
    (url) => url.pathname === '/v2/user',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const user = (await response.json()) as { capabilities?: Record<string, unknown> };
      await route.fulfill({
        response,
        json: { ...user, capabilities: { ...user.capabilities, canSendAmlNote: false } },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/v1/kyc/admin/log',
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent.logs += 1;
      if (sent.logs > refusals) return route.fallback();
      await answer?.();
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 503, message: 'E2E injected 503' }),
      });
    },
  );
  // The app sends such an API no note, but the real one may refuse a decision without it.
  await page.route(
    (url) => url.pathname.startsWith(`/v1/buyCrypto/${buyCryptoId}/amlCheck`),
    async (route) => {
      const request = route.request();
      if (request.method() !== 'PUT') return route.fallback();
      const body = request.postDataJSON() as Record<string, unknown>;
      expect(body).not.toHaveProperty('note');
      await route.fallback({ postData: { ...body, note: 'E2E stand-in for an API that stores no note' } });
    },
  );
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes(`/v1/buyCrypto/${buyCryptoId}/amlCheck`))
      sent.amlRequests += 1;
  });
  return sent;
}

/**
 * Sets the asset the API takes from the buy route when it creates a buy_crypto; the seeded pending row has none. The API
 * reads it after a manual Fail, and without it that request answers 500 although the decision is saved.
 */
async function setOutputAssetOfRoute(buyCryptoId: number | undefined): Promise<void> {
  const rows = await queryRows<{ id: number }>(
    `UPDATE buy_crypto bc SET "outputAssetId" = b."assetId" FROM buy b WHERE bc.id = $1 AND b.id = bc."buyId" RETURNING bc.id`,
    [buyCryptoId],
  );
  expect(rows, `buy_crypto ${buyCryptoId} should have a buy route`).toHaveLength(1);
}

test.describe.configure({ mode: 'serial' });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Raise staff kycLevel + name so MROS caseManager and staff identity resolve. */
async function ensureStaffReady(userId: number, surname = 'Compliance'): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `UPDATE user_data SET "kycLevel" = 50, firstname = 'E2E', surname = $2
       WHERE id = (SELECT "userDataId" FROM "user" WHERE id = $1)`,
      [userId, surname],
    );
  });
}

interface BuyRouteFixture {
  buyId: number;
  assetId: number;
  assetName: string;
}

/**
 * A pending BuyCrypto of a fresh customer on one buy route, plus a second buy route of the same customer
 * with another asset, and on request a third route the customer deactivated. The routes are created and
 * deactivated through the customer's own API (POST /buy, PUT /buy/:id); the transaction rows are the
 * starting state the disabled bank-tx cron would write (see createTransaction).
 */
async function pendingBuyCryptoWithSecondRoute(
  tag: string,
  options: { amlCheck?: string; withInactiveRoute?: boolean } = {},
): Promise<{
  customer: Awaited<ReturnType<typeof createUser>>;
  from: BuyRouteFixture;
  to: BuyRouteFixture;
  inactive?: BuyRouteFixture;
  tx: Awaited<ReturnType<typeof createTransaction>>;
}> {
  const customer = await createUser({ tag, kycLevel: 30, completePersonalData: true, language: 'EN' });

  // The login wallet is EVM, so the customer may only hold buy routes on an EVM chain.
  const assets =
    await apiGet<{ id: number; name: string; blockchain?: string; buyable: boolean; comingSoon?: boolean }[]>('asset');
  const candidates = assets.filter((a) => a.buyable && !a.comingSoon && a.blockchain === 'Ethereum');
  expect(candidates.length, 'seed must include three buyable Ethereum assets').toBeGreaterThanOrEqual(3);
  const [fromAsset, toAsset, inactiveAsset] = candidates;

  const fromRoute = await createBuy(customer.jwt, { assetId: fromAsset.id });
  const toRoute = await createBuy(customer.jwt, { assetId: toAsset.id });
  expect(toRoute.buyId).not.toBe(fromRoute.buyId);

  let inactive: BuyRouteFixture | undefined;
  if (options.withInactiveRoute) {
    const inactiveRoute = await createBuy(customer.jwt, { assetId: inactiveAsset.id });
    await apiPut(`buy/${inactiveRoute.buyId}`, { active: false }, { jwt: customer.jwt });
    await waitForRow(`SELECT id FROM buy WHERE id = $1 AND active = false`, [inactiveRoute.buyId], 15000);
    inactive = { buyId: inactiveRoute.buyId, assetId: inactiveAsset.id, assetName: inactiveAsset.name };
  }

  const tx = await createTransaction({
    state: 'pending_buy',
    tag,
    userId: customer.userId,
    userDataId: customer.userDataId,
    jwt: customer.jwt,
    buyId: fromRoute.buyId,
    amlCheck: options.amlCheck,
  });
  expect(tx.buyCryptoId, 'pending buy must have a buy_crypto id').toBeTruthy();

  return {
    customer,
    from: { buyId: fromRoute.buyId, assetId: fromAsset.id, assetName: fromAsset.name },
    to: { buyId: toRoute.buyId, assetId: toAsset.id, assetName: toAsset.name },
    inactive,
    tx,
  };
}

// The `onboardingFeeUsedRef` setting as it was before the first onboarding-fee test wrote it:
// `undefined` = not captured yet, `null` = the row did not exist. Restored in afterAll.
let previousOnboardingFeeRef: string | null | undefined;

/**
 * The onboarding-fee API reads `onboardingFeeUsedRef` to attribute the named address to the
 * key-account manager. Create a customer, give it a ref, use that ref as the setting, and return it.
 * A factory user has no ref (the API assigns one only on its own KYC path at level 50), so the ref is
 * written here as starting state, in the API's `NNN-NNN` format and unused by any other user.
 */
async function seedOnboardingFeeRef(): Promise<string> {
  const owner = await createUser({ tag: 'cmp-onboarding-ref-owner', kycLevel: 30, completePersonalData: true });
  let ref: string | undefined;
  for (let attempt = 0; attempt < 20 && !ref; attempt++) {
    const candidate = `${String(Math.floor(Math.random() * 900) + 100)}-${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;
    const taken = await queryOne<{ id: number }>(`SELECT id FROM "user" WHERE ref = $1`, [candidate]);
    if (!taken) ref = candidate;
  }
  if (!ref) throw new Error('seedOnboardingFeeRef: no free ref found');
  await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, owner.userId]);

  if (previousOnboardingFeeRef === undefined) {
    const row = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = 'onboardingFeeUsedRef'`);
    previousOnboardingFeeRef = row?.value ?? null;
  }
  await queryRows(
    `INSERT INTO setting (key, value) VALUES ('onboardingFeeUsedRef', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [ref],
  );
  return ref;
}

/** Put the `onboardingFeeUsedRef` setting back to its value before this file's tests. */
async function restoreOnboardingFeeRef(): Promise<void> {
  if (previousOnboardingFeeRef === undefined) return;
  if (previousOnboardingFeeRef === null) {
    await queryRows(`DELETE FROM setting WHERE key = 'onboardingFeeUsedRef'`);
  } else {
    await queryRows(`UPDATE setting SET value = $1 WHERE key = 'onboardingFeeUsedRef'`, [previousOnboardingFeeRef]);
  }
  previousOnboardingFeeRef = undefined;
}

/**
 * Open a StyledDropdown by its field label, then pick an option by visible label text.
 *
 * The openable button is a sibling of the label's *wrapper*, not of the label itself, so the
 * XPath has to step up two levels to the field container first. `#dropDownButton` repeats on
 * every dropdown on the page, which is why it stays scoped to that container.
 */
async function selectStyledDropdown(page: Page, fieldLabel: string, optionLabel: string): Promise<void> {
  const fieldContainer = page.getByText(fieldLabel, { exact: true }).locator('xpath=../..');
  await fieldContainer.locator('#dropDownButton').click();
  await fieldContainer.getByRole('button', { name: optionLabel, exact: true }).click();
}

/**
 * The input of a StyledInput, found by its field label.
 *
 * `name` on the React component does not become the DOM `name` attribute — StyledInput derives that
 * from its `autocomplete` prop, which these fields do not set, so `input[name="fee"]` matches
 * nothing. The label is the stable handle; the input sits in the same field container, two levels
 * up from the label text node, exactly like the dropdown button above.
 */
function styledInput(page: Page, fieldLabel: string): Locator {
  // Nearest ancestor that actually holds an input, rather than a fixed number of levels: two
  // levels up lands on a container wide enough to also cover the neighbouring field, so 'Comment'
  // would resolve to the numeric Fee input sitting above it.
  return page
    .getByText(fieldLabel, { exact: true })
    .first()
    .locator('xpath=ancestor::*[.//input or .//textarea][1]')
    .locator('input, textarea')
    .first();
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe('Compliance area (cases)', () => {
  test.afterAll(async () => {
    // Before the cleanup deletes the ref owner the setting points at.
    try {
      await restoreOnboardingFeeRef();
    } finally {
      await cleanupCreatedData();
    }
  });

  // Every page of this file is a staff page: each case is a function of the switch internalPages in the switch set of the
  // run, recorded on it. While it is off, one case per page proves it closed in place of the cases below, which are then
  // not declared, never skipped.
  test.beforeEach(() => void followSwitch('internalPages'));

  if (!testSwitch('internalPages')) {
    for (const path of CASE_PATHS) {
      test(`${path} is no page of the app while the switch internalPages is off`, async ({ page }) => {
        await expectStaffPagesClosed(page, 'Admin', [path]);
      });
    }
    return;
  }

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — BankData Approve via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id/kyc approves ManualReview bank data via UI', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const customer = await createUser({
      tag: 'cmp-kyc-bd',
      kycLevel: 30,
      completePersonalData: true,
    });
    // Ensure verifiedName aligns with bank data name to avoid mismatch UI noise
    await queryRows(`UPDATE user_data SET "verifiedName" = $1 WHERE id = $2`, ['E2E Tester', customer.userDataId]);

    // The case approves the row, and an approved IBAN belongs to one account only: a fresh IBAN, not TEST_IBAN.
    const iban = syntheticSwissIban();
    const ba = await createBankAccount(customer.jwt, { iban, label: 'E2E ManualReview BA' });
    await queryRows(
      `UPDATE bank_data
       SET status = 'ManualReview', type = 'User', name = $1, approved = false
       WHERE id = $2`,
      ['E2E Tester', ba.bankAccountId],
    );

    const before = await queryOne<{ status: string }>(`SELECT status FROM bank_data WHERE id = $1`, [ba.bankAccountId]);
    expect(before?.status).toBe('ManualReview');

    // openScreen compares pathname only — do not put ?tab= in the path argument
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);

    // Review header unique fields
    await expect(page.getByText('UserDataId', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('KYC Level', { exact: true })).toBeVisible();
    await expect(page.getByText(String(customer.userDataId), { exact: true }).first()).toBeVisible();

    // Ensure BankData Review tab is active
    const bankTab = page.getByRole('button', { name: /BankData Review/ });
    await expect(bankTab).toBeVisible({ timeout: 15000 });
    await bankTab.click();

    await expect(page.getByText('Die Bank-Daten werden:', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Checks', { exact: true })).toBeVisible();
    await expect(page.getByText(ibanTextPattern(iban)).first()).toBeVisible();

    await page
      .getByText('Die Bank-Daten werden:', { exact: true })
      .locator('xpath=following-sibling::select')
      .selectOption('Akzeptiert');

    await expect(page.getByText('Editor:', { exact: true })).toBeVisible();
    await expect(page.getByText('Editor:', { exact: true }).locator('xpath=following-sibling::select')).toHaveCount(0);

    const saveBtn = page.getByRole('button', { name: 'Speichern', exact: true });
    await expect(saveBtn).toBeEnabled({ timeout: 5000 });
    await saveBtn.click();

    const after = await waitForRow<{ status: string; approved: boolean }>(
      `SELECT status, approved FROM bank_data WHERE id = $1 AND status = 'Completed'`,
      [ba.bankAccountId],
      20000,
    );
    expect(after.status).toBe('Completed');
    expect(after.approved).toBe(true);
    // The API writes the decision's KYC log itself, with the verified name of the Compliance session.
    await waitForMatchingRow<{ id: number; comment: string | null }>(
      `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1`,
      [customer.userDataId],
      (row) =>
        /^Services - BankData; Editor: .+; result: bankData-approved-true, bankData-manualApproved-true, bankData-status-Completed$/.test(
          decryptPii(row.comment) ?? '',
        ),
      15000,
    );
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — customer-entered bank data (type User, no status): approve / reject via UI
  // -------------------------------------------------------------------------

  for (const [decision, expected] of [
    ['Akzeptiert', { status: 'Completed', approved: true, manualApproved: true }],
    ['Abgelehnt', { status: 'Failed', approved: false, manualApproved: false }],
  ] as const) {
    test(`/compliance/user/:id/kyc decides customer-entered bank data without status via UI: ${decision}`, async ({
      page,
    }) => {
      const { jwt, userId } = await loginAs('Compliance');
      await ensureStaffReady(userId);

      const customer = await createUser({ tag: 'cmp-kyc-bd-user', kycLevel: 30, completePersonalData: true });
      await queryRows(`UPDATE user_data SET "verifiedName" = $1 WHERE id = $2`, ['E2E Tester', customer.userDataId]);

      // The customer enters the IBAN through the API, as on the account page. The API's verification job never
      // checks type User, so the starting state is the one it leaves: no status and no decision. Each case takes a
      // fresh IBAN: an approved IBAN belongs to one account only, and no other account's row may share it.
      const iban = syntheticSwissIban();
      const ba = await createBankAccount(customer.jwt, { iban, label: `E2E customer BA ${decision}` });
      await queryRows(
        `UPDATE bank_data SET type = 'User', status = NULL, approved = NULL, "manualApproved" = NULL, name = $1
         WHERE id = $2`,
        ['M E2E Tester', ba.bankAccountId],
      );

      await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
      await expect(page.getByText('UserDataId', { exact: true }).first()).toBeVisible({ timeout: 20000 });
      const bankTab = page.getByRole('button', { name: /BankData Review/ });
      await expect(bankTab).toBeVisible({ timeout: 15000 });
      await bankTab.click();

      await expect(page.getByText(/Vom Kunden erfasste IBAN ohne automatische Prüfung/)).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByText(ibanTextPattern(iban)).first()).toBeVisible();
      // No other account holds this IBAN, so the row offers no alternatives.
      await expect(page.getByText('Alternative bankData mit gleicher IBAN:')).toHaveCount(0);
      // The strict name match of the API fails for this sender name; the screen shows the mismatch question.
      await expect(page.getByText(/Handelt es sich bei "E2E Tester" und "M E2E Tester"/)).toBeVisible();

      await page
        .getByText('Die Bank-Daten werden:', { exact: true })
        .locator('xpath=following-sibling::select')
        .selectOption(decision);
      const saveBtn = page.getByRole('button', { name: 'Speichern', exact: true });
      await expect(saveBtn).toBeEnabled({ timeout: 5000 });
      await saveBtn.click();

      const after = await waitForRow<{ status: string; approved: boolean; manualApproved: boolean }>(
        `SELECT status, approved, "manualApproved" FROM bank_data WHERE id = $1 AND status = $2`,
        [ba.bankAccountId, expected.status],
        20000,
      );
      expect(after).toEqual(expected);
      await waitForMatchingRow<{ id: number; comment: string | null }>(
        `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1`,
        [customer.userDataId],
        (row) =>
          (decryptPii(row.comment) ?? '').includes(
            `result: bankData-approved-${expected.approved}, bankData-manualApproved-${expected.manualApproved}, ` +
              `bankData-status-${expected.status}`,
          ),
        15000,
      );
      // A decided row is no longer offered for a decision.
      await expect(page.getByText('Keine Bank-Daten zur Prüfung vorhanden.')).toBeVisible({ timeout: 15000 });
    });
  }

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — a row Compliance rejected goes back to manual review ("Erneut prüfen", switch
  // complianceBankDataReReview)
  // -------------------------------------------------------------------------

  test('/compliance/user/:id/kyc sends a rejected bank data row back to manual review via UI', async ({ page }) => {
    const reReviewOn = followSwitch('complianceBankDataReReview');
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const customer = await createUser({ tag: 'cmp-kyc-bd-rereview', kycLevel: 30, completePersonalData: true });
    await queryRows(`UPDATE user_data SET "verifiedName" = $1 WHERE id = $2`, ['E2E Tester', customer.userDataId]);

    // The state a Compliance rejection leaves: Failed, approved and manualApproved false.
    const iban = syntheticSwissIban();
    const ba = await createBankAccount(customer.jwt, { iban, label: 'E2E customer BA re-review' });
    await queryRows(
      `UPDATE bank_data SET type = 'BankIn', status = 'Failed', approved = false, "manualApproved" = false, name = $1
       WHERE id = $2`,
      ['E2E Tester', ba.bankAccountId],
    );

    const supportResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}`,
    );
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    // The page loads the rejected row in both positions of the switch; the switch decides only what it shows of it.
    const loaded = (await (await supportResponse).json()) as { bankDatas: { id: number; status?: string }[] };
    expect(loaded.bankDatas.find((row) => row.id === ba.bankAccountId)?.status).toBe('Failed');
    await expect(page.getByText('UserDataId', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    const bankTab = page.getByRole('button', { name: /BankData Review/ });
    await expect(bankTab).toBeVisible({ timeout: 15000 });
    await bankTab.click();

    // Switch off: the panel shows only its empty state, its answer to the loaded rows, and the row stays rejected.
    if (!reReviewOn) {
      await expect(page.getByText('Keine Bank-Daten zur Prüfung vorhanden.')).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Abgelehnte Bank-Daten:', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Erneut prüfen', exact: true })).toHaveCount(0);
      await expect(page.getByText('Die Bank-Daten werden:', { exact: true })).toHaveCount(0);
      expect(
        await queryOne<{ status: string; approved: boolean; manualApproved: boolean }>(
          `SELECT status, approved, "manualApproved" FROM bank_data WHERE id = $1`,
          [ba.bankAccountId],
        ),
      ).toEqual({ status: 'Failed', approved: false, manualApproved: false });
      return;
    }

    // The rejected row is listed read only, without a decision form.
    await expect(page.getByText('Abgelehnte Bank-Daten:', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Keine Bank-Daten zur Prüfung vorhanden.')).toBeVisible();
    await expect(page.getByText('Die Bank-Daten werden:', { exact: true })).toHaveCount(0);

    const reReview = page.getByRole('button', { name: 'Erneut prüfen', exact: true });
    await expect(reReview).toBeEnabled({ timeout: 5000 });
    page.once('dialog', (dialog) => void dialog.accept());
    await reReview.click();

    // Only the status changes; the flags stay for the next decision to overwrite.
    const after = await waitForRow<{ status: string; approved: boolean; manualApproved: boolean }>(
      `SELECT status, approved, "manualApproved" FROM bank_data WHERE id = $1 AND status = 'ManualReview'`,
      [ba.bankAccountId],
      20000,
    );
    expect(after).toEqual({ status: 'ManualReview', approved: false, manualApproved: false });
    // The API writes the change's KYC log itself, with the verified name of the Compliance session.
    await waitForMatchingRow<{ id: number; comment: string | null }>(
      `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1`,
      [customer.userDataId],
      (row) =>
        /^Services - BankData; Editor: .+; result: bankData-approved-false, bankData-status-ManualReview$/.test(
          decryptPii(row.comment) ?? '',
        ),
      15000,
    );

    // The row is pending again: the decision form is back and the rejected list is gone.
    await expect(page.getByText('Die Bank-Daten werden:', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(ibanTextPattern(iban)).first()).toBeVisible();
    await expect(page.getByText('Abgelehnte Bank-Daten:', { exact: true })).toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — BuyFiat AML reset via UI + DB and KYC log proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id/kyc resets a failed BuyFiat AML check via UI and logs it', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-bf-reset', kycLevel: 50, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-bf-reset',
      state: 'pending_sell',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Fail',
      amlReason: 'HighRiskKycNeeded',
    });
    expect(tx.buyFiatId).toBeDefined();
    const before = await queryOne<{ amlCheck: string }>(`SELECT "amlCheck" FROM buy_fiat WHERE id = $1`, [
      tx.buyFiatId,
    ]);
    expect(before?.amlCheck).toBe('Fail');

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /AML Pending/ }).click();
    const heading = page.getByRole('heading', { name: `BuyFiat ${tx.buyFiatId}`, exact: true });
    await expect(heading).toBeVisible({ timeout: 20000 });
    const card = heading.locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
    await expect(card.getByText(/AML Fail · HighRiskKycNeeded/)).toBeVisible();
    const resetButton = card.getByRole('button', { name: 'AML-Check zurücksetzen' });
    const note = 'E2E sell reset: documents received';
    await expect(resetButton).toBeDisabled();
    await card.getByLabel('Notiz *').fill(note);
    await expect(resetButton).toBeEnabled();
    page.once('dialog', (d) => {
      expect(d.message()).toContain(`AML-Check für BuyFiat ${tx.buyFiatId} wirklich zurücksetzen?`);
      void d.accept();
    });
    await resetButton.click();

    await waitForRow(`SELECT id FROM buy_fiat WHERE id = $1 AND "amlCheck" IS NULL`, [tx.buyFiatId], 20000);
    // the entry leaves with the reload, after every request of the save
    await expect(heading).toHaveCount(0);
    await expectNoteLoggedOnce(customer.userDataId, note);
    const after = await queryOne<{ comment: string | null }>(`SELECT comment FROM buy_fiat WHERE id = $1`, [
      tx.buyFiatId,
    ]);
    expect(after?.comment ?? '').not.toContain(note);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — BuyCrypto AML reset and decision via UI, each with its note + DB and KYC log proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id/kyc resets a failed BuyCrypto AML check with a note via UI and logs it', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-bc-reset', kycLevel: 50, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-bc-reset',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Fail',
      amlReason: 'HighRiskKycNeeded',
    });
    expect(tx.buyCryptoId).toBeDefined();

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /AML Pending/ }).click();
    const heading = page.getByRole('heading', { name: `BuyCrypto ${tx.buyCryptoId}`, exact: true });
    await expect(heading).toBeVisible({ timeout: 20000 });
    const card = heading.locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
    const resetButton = card.getByRole('button', { name: 'AML-Check zurücksetzen' });
    const note = 'E2E buy reset: documents received';
    await card.getByLabel('Notiz *').fill('   ');
    await expect(resetButton).toBeDisabled();
    await card.getByLabel('Notiz *').fill(note);
    await expect(resetButton).toBeEnabled();
    page.once('dialog', (d) => void d.accept());
    await resetButton.click();

    await waitForRow(`SELECT id FROM buy_crypto WHERE id = $1 AND "amlCheck" IS NULL`, [tx.buyCryptoId], 20000);
    await expect(heading).toHaveCount(0);
    await expectNoteLoggedOnce(customer.userDataId, note);
  });

  test('/compliance/user/:id/kyc fails a pending ManualCheck with a note via UI and logs it', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-bc-decide', kycLevel: 50, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-bc-decide',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    });
    await setOutputAssetOfRoute(tx.buyCryptoId);

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /AML Pending/ }).click();
    // The decision form: after the Fail the transaction gets a reset card with a note field of its own on the same tab.
    const form = page
      .getByRole('heading', { name: 'Entscheid', exact: true })
      .locator('xpath=ancestor::div[.//textarea][1]');
    await expect(form).toBeVisible({ timeout: 20000 });
    await form.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Fail');
    await form
      .getByText('AmlReason', { exact: true })
      .locator('xpath=following-sibling::select')
      .selectOption('HighRiskKycNeeded');
    const save = form.getByRole('button', { name: 'Speichern', exact: true });
    const note = 'E2E decision: source of funds not proven';
    await expect(save).toBeDisabled();
    await form.getByLabel('Notiz *').fill(note);
    await expect(save).toBeEnabled();
    const answer = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === `/v1/buyCrypto/${tx.buyCryptoId}`,
    );
    await save.click();
    expect((await answer).status()).toBe(200);
    // the form leaves with the reload, after every request of the save
    await expect(form).toHaveCount(0);

    await waitForRow(
      `SELECT id FROM buy_crypto WHERE id = $1 AND "amlCheck" = 'Fail' AND "amlReason" = 'HighRiskKycNeeded'`,
      [tx.buyCryptoId],
      20000,
    );
    await expectNoteLoggedOnce(customer.userDataId, note);
    // the comment column carries the AML errors the release matches on, never the note
    const after = await queryOne<{ comment: string | null }>(`SELECT comment FROM buy_crypto WHERE id = $1`, [
      tx.buyCryptoId,
    ]);
    expect(after?.comment ?? '').not.toContain(note);
  });

  test('/compliance/user/:id/kyc writes only the missing log entry of a saved AML reset again', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-bc-log-retry', kycLevel: 50, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-bc-log-retry',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Fail',
      amlReason: 'HighRiskKycNeeded',
    });

    const sent = await refuseFirstLogEntry(page, tx.buyCryptoId);

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /AML Pending/ }).click();
    const heading = page.getByRole('heading', { name: `BuyCrypto ${tx.buyCryptoId}`, exact: true });
    await expect(heading).toBeVisible({ timeout: 20000 });
    const card = heading.locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
    const note = 'E2E buy reset: log entry written later';
    await card.getByLabel('Notiz *').fill(note);
    page.once('dialog', (d) => void d.accept());
    await card.getByRole('button', { name: 'AML-Check zurücksetzen' }).click();

    const retry = page.getByRole('button', { name: 'Nur den Log-Eintrag nochmals schreiben' });
    await expect(retry).toBeEnabled({ timeout: 20000 });
    await waitForRow(`SELECT id FROM buy_crypto WHERE id = $1 AND "amlCheck" IS NULL`, [tx.buyCryptoId], 20000);
    await retry.click();
    await expect(retry).toHaveCount(0);

    await expectNoteLoggedOnce(customer.userDataId, note);
    const rows = await queryRows<{ comment: string | null }>(`SELECT comment FROM kyc_log WHERE "userDataId" = $1`, [
      customer.userDataId,
    ]);
    const entry = rows.map((row) => decryptPii(row.comment) ?? '').find((comment) => comment.includes(note));
    expect(entry).toContain(`buyCrypto-id-${tx.buyCryptoId}, transaction-id-${tx.transactionId}`);
    expect(entry).toContain('buyCrypto-previousAmlCheck-Fail, buyCrypto-previousAmlReason-HighRiskKycNeeded');
    expect(sent).toEqual({ logs: 2, amlRequests: 1 });
  });

  test('/compliance/user/:id/kyc keeps a log entry that fails after the account was left and opened again', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-bc-log-late', kycLevel: 50, completePersonalData: true });
    const other = await createUser({ tag: 'cmp-bc-log-late-other', kycLevel: 50, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-bc-log-late',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Fail',
      amlReason: 'HighRiskKycNeeded',
    });

    // Each refusal waits until the account was left and opened again.
    const answers: (() => void)[] = [];
    const sent = await refuseFirstLogEntry(page, tx.buyCryptoId, {
      refusals: 2,
      answer: () => new Promise((resolve) => answers.push(resolve)),
    });
    await page.addInitScript(() => {
      const counted = window as unknown as { __e2eScrolls: number };
      const scrollIntoView = Element.prototype.scrollIntoView;
      counted.__e2eScrolls = 0;
      Element.prototype.scrollIntoView = function (...args) {
        counted.__e2eScrolls += 1;
        return scrollIntoView.apply(this, args);
      };
    });
    const scrolls = (): Promise<number> =>
      page.evaluate(() => (window as unknown as { __e2eScrolls: number }).__e2eScrolls);
    // Another account and then this one again, inside the app: a page load would end the screen with its open request.
    const leaveAndReturn = async (): Promise<void> => {
      for (const { userDataId } of [other, customer]) {
        const loaded = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            new URL(response.url()).pathname === `/v1/support/${userDataId}` &&
            response.ok(),
        );
        await page.evaluate((path) => {
          window.history.pushState(null, '', path);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }, `/compliance/user/${userDataId}/kyc`);
        await loaded;
        await expect(page.getByRole('button', { name: /AML Pending/ })).toBeVisible();
      }
    };

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /AML Pending/ }).click();
    const heading = page.getByRole('heading', { name: `BuyCrypto ${tx.buyCryptoId}`, exact: true });
    await expect(heading).toBeVisible({ timeout: 20000 });
    const card = heading.locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
    const note = 'E2E buy reset: log entry failed late';
    await card.getByLabel('Notiz *').fill(note);
    page.once('dialog', (d) => void d.accept());
    await card.getByRole('button', { name: 'AML-Check zurücksetzen' }).click();
    await expect.poll(() => answers.length, { timeout: 20000 }).toBe(1);

    const retry = page.getByRole('button', { name: 'Nur den Log-Eintrag nochmals schreiben' });
    // without the reason of the refused try, which belongs to the visit that was left
    const message = page.getByText(/The AML check was reset, but the note could not be logged$/);
    await leaveAndReturn();
    await expect(retry).toHaveCount(0);
    const scrollsBefore = await scrolls();
    answers[0]();
    await expect(retry).toBeEnabled({ timeout: 20000 });
    await expect(message).toBeVisible();
    await expect(page.getByText(note)).toBeVisible();
    expect(await scrolls()).toBe(scrollsBefore);

    await retry.click();
    await expect.poll(() => answers.length, { timeout: 20000 }).toBe(2);
    await leaveAndReturn();
    await expect(retry).toBeDisabled();
    answers[1]();
    await expect(retry).toBeEnabled({ timeout: 20000 });
    await expect(message).toBeVisible();

    await retry.click();
    await expect(retry).toHaveCount(0, { timeout: 20000 });
    await expectNoteLoggedOnce(customer.userDataId, note);
    expect(sent).toEqual({ logs: 3, amlRequests: 1 });
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — AML holds of a pending ManualCheck, derived by the API from the comment
  // -------------------------------------------------------------------------

  test('/compliance/user/:id/kyc shows the Scorechain hold, its Reset hint and link from the API holds', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-hold-scorechain', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-hold-scorechain',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    });
    expect(tx.buyCryptoId).toBeDefined();
    // Starting state the AML run leaves: the comment lists the AML errors, ';'-separated, here with an unrelated one.
    const comment = 'KycLevelTooLow;ScorechainHighRisk';
    await queryRows(`UPDATE buy_crypto SET comment = $1 WHERE id = $2`, [comment, tx.buyCryptoId]);

    const supportResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}`,
    );
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    const body = (await (await supportResponse).json()) as {
      transactions: { buyCryptoId?: number; comment?: string; amlHolds?: string[] }[];
    };
    const apiTx = body.transactions.find((t) => t.buyCryptoId === tx.buyCryptoId);
    expect(apiTx?.comment).toBe(comment);
    expect(apiTx?.amlHolds).toEqual(['ScorechainHighRisk']);

    await page.getByRole('button', { name: /AML Pending/ }).click();
    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Scorechain-Warnung blockiert die Zahlung', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scorechain quittieren', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Monatslimit quittieren', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben', exact: true })).toHaveCount(0);

    await page.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Reset');
    await expect(
      page.getByText(/Reset hilft hier nicht: Die Scorechain-Warnung kommt bei jeder Prüfung wieder/),
    ).toBeVisible();

    // The comment links to the Scorechain screening of this transaction.
    await page.getByRole('button', { name: comment, exact: true }).click();
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15000 })
      .toBe(`/compliance/scorechain/user/${customer.userDataId}`);
    expect(new URL(page.url()).searchParams.get('highlight')).toBe(`buyCrypto:${tx.buyCryptoId}`);
  });

  test('/compliance/user/:id/kyc shows the monthly-limit and referrer holds of a BuyFiat from the API holds', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-hold-limit', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-hold-limit',
      state: 'pending_sell',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    });
    expect(tx.buyFiatId).toBeDefined();
    // The API trims the members of the comment.
    const comment = 'InvalidKycStatusRefUser ; MonthlyLimitReached';
    await queryRows(`UPDATE buy_fiat SET comment = $1 WHERE id = $2`, [comment, tx.buyFiatId]);

    const supportResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}`,
    );
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    const body = (await (await supportResponse).json()) as {
      transactions: { buyFiatId?: number; amlHolds?: string[] }[];
    };
    expect(body.transactions.find((t) => t.buyFiatId === tx.buyFiatId)?.amlHolds).toEqual([
      'MonthlyLimitReached',
      'InvalidKycStatusRefUser',
    ]);

    await page.getByRole('button', { name: /AML Pending/ }).click();
    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Monatslimit blockiert die Zahlung', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Monatslimit quittieren', exact: true })).toBeVisible();
    await expect(page.getByText('Empfehler blockiert die Zahlung', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scorechain quittieren', exact: true })).toHaveCount(0);
    // Without a Scorechain hold the comment is plain text, not a link.
    await expect(page.getByText(comment, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: comment, exact: true })).toHaveCount(0);

    await page.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Reset');
    await expect(
      page.getByText(/Reset hilft hier nicht: Das Monatslimit kommt bei jeder Prüfung wieder/),
    ).toBeVisible();
    await expect(page.getByText(/Reset hilft hier nicht: Der Empfehler blockiert die Zahlung/)).toBeVisible();
  });

  test('/compliance/user/:id/kyc shows the Scorechain-unavailable row and the name-check hint from the API holds', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-hold-unavailable', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-hold-unavailable',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    });
    expect(tx.buyCryptoId).toBeDefined();
    const comment = 'ScorechainUnavailable;NameCheckUnavailable';
    await queryRows(`UPDATE buy_crypto SET comment = $1 WHERE id = $2`, [comment, tx.buyCryptoId]);

    const supportResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}`,
    );
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    const body = (await (await supportResponse).json()) as {
      transactions: { buyCryptoId?: number; amlHolds?: string[] }[];
    };
    expect(body.transactions.find((t) => t.buyCryptoId === tx.buyCryptoId)?.amlHolds).toEqual([
      'ScorechainUnavailable',
      'NameCheckUnavailable',
    ]);

    await page.getByRole('button', { name: /AML Pending/ }).click();
    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByText('Der Namenscheck konnte nicht ausgeführt werden. Das ist kein Treffer. Reset wiederholt ihn.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText('Scorechain-Prüfung ohne Ergebnis', { exact: true })).toBeVisible();
    await expect(page.getByText('Scorechain-Warnung blockiert die Zahlung', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Scorechain quittieren', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Monatslimit quittieren', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben', exact: true })).toHaveCount(0);
    // Only the high-risk hold links the comment to the screening.
    await expect(page.getByText(comment, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: comment, exact: true })).toHaveCount(0);

    // Reset resolves both holds: no "Reset hilft hier nicht" hint, neither for Scorechain nor for the name check.
    await page.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Reset');
    await expect(page.getByText(/Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate/)).toBeVisible();
    await expect(page.getByText(/Reset hilft hier nicht/)).toHaveCount(0);
  });

  test('/compliance/user/:id links the comment of an expanded transaction to its Scorechain screening', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-tx-scorechain', kycLevel: 30, completePersonalData: true });
    // The second transaction takes the buy route of the first: the API refuses a second identical route (409).
    const seed = (tag: string, buyId?: number) =>
      createTransaction({
        tag,
        state: 'pending_buy',
        userId: customer.userId,
        userDataId: customer.userDataId,
        jwt: customer.jwt,
        buyId,
        amlCheck: 'Pending',
        amlReason: 'ManualCheck',
      });
    const held = await seed('cmp-tx-scorechain-held');
    const plain = await seed('cmp-tx-scorechain-plain', held.buyId);
    expect(held.buyCryptoId).toBeDefined();
    expect(plain.buyCryptoId).toBeDefined();
    await queryRows(`UPDATE buy_crypto SET comment = $1 WHERE id = $2`, [
      'KycLevelTooLow;ScorechainHighRisk',
      held.buyCryptoId,
    ]);
    await queryRows(`UPDATE buy_crypto SET comment = $1 WHERE id = $2`, ['KycLevelTooLow', plain.buyCryptoId]);

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByRole('button', { name: /Transactions \(/ }).click();

    // Without the hold the comment of the expanded detail is plain text.
    await page.getByText(plain.uid, { exact: true }).click();
    const commentLabel = page.getByText('Comment:', { exact: true });
    await expect(commentLabel).toBeVisible({ timeout: 20000 });
    const plainComment = commentLabel.locator('xpath=following-sibling::td[1]');
    await expect(plainComment).toHaveText('KycLevelTooLow');
    await expect(plainComment.getByRole('button')).toHaveCount(0);

    // With the hold the comment links to the screening of this transaction.
    await page.getByText(held.uid, { exact: true }).click();
    const heldComment = page.getByRole('button', { name: 'KycLevelTooLow;ScorechainHighRisk', exact: true });
    await expect(heldComment).toBeVisible({ timeout: 20000 });
    await heldComment.click();
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15000 })
      .toBe(`/compliance/scorechain/user/${customer.userDataId}`);
    expect(new URL(page.url()).searchParams.get('highlight')).toBe(`buyCrypto:${held.buyCryptoId}`);
  });

  test('/compliance/user/:id keeps the details of an expanded transaction after a tab switch', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-tx-tab', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-tx-tab',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    });

    // Every load of the details after the first one waits on its way to the API until the test releases it.
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let detailLoads = 0;
    const isDetailUrl = (url: URL): boolean =>
      url.pathname === '/v1/transaction/single' && url.searchParams.get('uid') === tx.uid;
    await page.route(isDetailUrl, async (route) => {
      if (route.request().method() === 'GET' && ++detailLoads > 1) await released;
      await route.continue();
    });

    const uid = page.getByText(tx.uid, { exact: true });
    // Both show only with the loaded details of the expanded row.
    const amlReason = page.getByText('AmlReason:', { exact: true });
    const transactionPdf = page.getByRole('button', { name: 'Transaction PDF (DE)', exact: true });

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await uid.click({ timeout: 20000 });
    await expect(amlReason).toBeVisible({ timeout: 20000 });
    await expect(transactionPdf).toBeVisible();
    expect(detailLoads).toBe(1);

    await page.getByRole('button', { name: /^KYC Steps \(/ }).click();
    await expect(uid).toHaveCount(0);
    await page.getByRole('button', { name: /^Transactions \(/ }).click();

    // Back on the tab, nobody clicks the row: it shows its details while their reload still waits.
    await expect.poll(() => detailLoads).toBe(2);
    await expect(uid).toBeVisible();
    await expect(amlReason).toBeVisible();
    await expect(transactionPdf).toBeVisible();

    // The answer of the reload keeps them.
    const reloaded = page.waitForResponse(
      (response) => response.request().method() === 'GET' && isDetailUrl(new URL(response.url())),
    );
    release();
    expect((await reloaded).status()).toBe(200);
    await expect(amlReason).toBeVisible();
    await expect(transactionPdf).toBeVisible();

    // One click closes the row, so it was open all the time.
    await uid.click();
    await expect(amlReason).toHaveCount(0);
    await expect(transactionPdf).toHaveCount(0);
    expect(detailLoads).toBe(2);
  });

  test('/compliance/user/:id/kyc shows no referrer hold for the comment InvalidKycStatus', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const customer = await createUser({ tag: 'cmp-hold-none', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-hold-none',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    });
    expect(tx.buyCryptoId).toBeDefined();
    await queryRows(`UPDATE buy_crypto SET comment = 'InvalidKycStatus' WHERE id = $1`, [tx.buyCryptoId]);

    const supportResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}`,
    );
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    const body = (await (await supportResponse).json()) as {
      transactions: { buyCryptoId?: number; amlHolds?: string[] }[];
    };
    expect(body.transactions.find((t) => t.buyCryptoId === tx.buyCryptoId)?.amlHolds).toEqual([]);

    await page.getByRole('button', { name: /AML Pending/ }).click();
    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('InvalidKycStatus', { exact: true })).toBeVisible();
    await expect(page.getByText('Empfehler blockiert die Zahlung', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Scorechain quittieren', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Monatslimit quittieren', exact: true })).toHaveCount(0);

    await page.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Reset');
    await expect(page.getByText(/Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate/)).toBeVisible();
    await expect(page.getByText(/Reset hilft hier nicht/)).toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — Statutes on an account without account type: reject via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id/kyc rejects a ManualReview Statutes step on an account without account type', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const customer = await createUser({ tag: 'cmp-kyc-statutes', kycLevel: 0 });
    const account = await queryOne<{ accountType: string | null }>(
      `SELECT "accountType" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    expect(account?.accountType).toBeNull();

    const step = await createKycStep(customer.userDataId, { name: 'Statutes', status: 'ManualReview' });

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await expect(page.getByText('UserDataId', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    // The Statutes tab is limited to Organization accounts but shows because the account has the step
    const statutesTab = page.getByRole('button', { name: /^Statuten/ });
    await expect(statutesTab).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: /^Operational Activity/ })).toHaveCount(0);
    await statutesTab.click();

    const decision = page.getByText('Die Statuten werden:', { exact: true }).locator('xpath=following-sibling::select');
    await expect(decision).toBeVisible({ timeout: 15000 });
    await decision.selectOption('Abgelehnt');
    await page
      .getByText('Kommentar:', { exact: true })
      .locator('xpath=following-sibling::select')
      .selectOption('Falsches Dokument');

    const saveBtn = page.getByRole('button', { name: 'Speichern', exact: true });
    await expect(saveBtn).toBeEnabled({ timeout: 5000 });
    await saveBtn.click();

    const after = await waitForRow<{ status: string; comment: string | null }>(
      `SELECT status, comment FROM kyc_step WHERE id = $1 AND status = 'Failed'`,
      [step.kycStepId],
      20000,
    );
    expect(decryptPii(after.comment)).toBe('Falsches Dokument');
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id/kyc — a new video ident in ManualReview beside an older completed auto ident
  // -------------------------------------------------------------------------

  // The API counts the sequence number per account, name and type, so a new SumsubVideo ident starts at 0 while the
  // older SumsubAuto ident has 1. The review must show the open video ident and let the clerk accept it (#2435).
  test('/compliance/user/:id/kyc accepts a new video ident in ManualReview beside a completed auto ident', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const customer = await createUser({ tag: 'cmp-kyc-video-ident', kycLevel: 30, language: 'EN' });
    const auto = await createKycStep(customer.userDataId, {
      name: 'Ident',
      type: 'SumsubAuto',
      status: 'Completed',
      sequenceNumber: 1,
    });
    const video = await createKycStep(customer.userDataId, {
      name: 'Ident',
      type: 'SumsubVideo',
      status: 'ManualReview',
      sequenceNumber: 0,
    });
    expect(video.kycStepId).toBeGreaterThan(auto.kycStepId);

    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await expect(page.getByText('UserDataId', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    // The tab speaks about the open video ident: not green, with the yellow dot of an open step
    const identTab = page.getByRole('button', { name: /^Ident/ });
    await expect(identTab).toBeVisible({ timeout: 15000 });
    await expect(identTab).not.toHaveClass(/bg-dfxGreen-100\/20/);
    await expect(identTab.locator('span.bg-dfxYellow-500')).toHaveCount(1);
    await identTab.click();

    const decision = page.getByText('Identifikation wird:', { exact: true }).locator('xpath=following-sibling::select');
    await expect(decision).toBeVisible({ timeout: 15000 });
    await decision.selectOption('Akzeptiert');

    const saveBtn = page.getByRole('button', { name: 'Speichern', exact: true });
    await expect(saveBtn).toBeEnabled({ timeout: 5000 });
    await saveBtn.click();

    await waitForRow(`SELECT id FROM kyc_step WHERE id = $1 AND status = 'Completed'`, [video.kycStepId], 20000);
    const untouched = await queryOne<{ status: string }>(`SELECT status FROM kyc_step WHERE id = $1`, [auto.kycStepId]);
    expect(untouched?.status).toBe('Completed');
  });

  // -------------------------------------------------------------------------
  // /compliance/bank-tx/unassigned — pending credit visible with role-based assignment action
  // -------------------------------------------------------------------------

  // Only Admin assigns a credit a type (PUT bankTx/:id). Staff never assign a customer's payment to a buy route: the
  // customer confirms it through the unassigned-transaction mail, so Compliance sees the list without an assignment.
  test('/compliance/bank-tx/unassigned lists pending credits with the assignment for Admin only', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffReady(userId);

    const btx = await createBankTx({
      tag: 'cmp-btx-unassigned',
      amount: 432.1,
      type: 'Pending',
      withTransaction: false,
    });
    trackRow('bank_tx', btx.bankTxId);

    await openScreen(page, '/compliance/bank-tx/unassigned', jwt);

    const bankTxRow = page.getByRole('cell', { name: String(btx.bankTxId), exact: true }).locator('..');
    await expect(bankTxRow).toBeVisible({ timeout: 15000 });
    await expect(bankTxRow.getByText('E2E Bank Sender', { exact: true })).toBeVisible();
    await expect(bankTxRow.getByRole('button', { name: 'Assign', exact: true })).toBeVisible();

    const { jwt: complianceJwt, userId: complianceUserId } = await loginAs('Compliance');
    await ensureStaffReady(complianceUserId);
    await openScreen(page, '/compliance/bank-tx/unassigned', complianceJwt);

    const complianceBankTxRow = page.getByRole('cell', { name: String(btx.bankTxId), exact: true }).locator('..');
    await expect(complianceBankTxRow).toBeVisible({ timeout: 15000 });
    await expect(complianceBankTxRow.getByRole('button', { name: 'Assign', exact: true })).toHaveCount(0);
    // thead <th> cells map to ARIA role "cell" in this app, not "columnheader": a columnheader query would never match.
    await expect(page.locator('thead').getByText('Assign', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Buy candidate', { exact: true })).toHaveCount(0);
  });

  // The admin assigns a credit to a customer's buy route through the screen. The case follows the API: where it previews
  // an assignment (canPreviewBankTxAssignment of GET /v2/user), the admin checks it, sees the customer and the route and
  // confirms; where it does not, the form saves the type and the buy ID as typed. Both end in the same booking.
  test('/compliance/bank-tx/unassigned assigns a credit to a buy route as Admin', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffReady(userId);

    const customer = await createUser({ tag: 'cmp-btx-assign', kycLevel: 30, completePersonalData: true });
    const { buyId } = await createBuy(customer.jwt);
    const btx = await createBankTx({ tag: 'cmp-btx-assign', amount: 180, type: 'Pending' });
    trackRow('bank_tx', btx.bankTxId);
    // the amounts a bank statement brings and the booking of the buy reads
    await queryRows(
      `UPDATE bank_tx SET "txAmount" = amount, "txCurrency" = currency, "chargeAmount" = 0, "chargeCurrency" = currency WHERE id = $1`,
      [btx.bankTxId],
    );

    const user = await apiGet<{ capabilities?: { canPreviewBankTxAssignment?: boolean } }>('user', {
      jwt,
      version: 'v2',
    });
    const isPreviewed = user.capabilities?.canPreviewBankTxAssignment === true;

    await openScreen(page, '/compliance/bank-tx/unassigned', jwt);
    const row = page.getByRole('cell', { name: String(btx.bankTxId), exact: true }).locator('..');
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.getByRole('button', { name: 'Assign', exact: true }).click();

    const form = row.locator('xpath=following-sibling::tr[1]');
    await form.locator('#dropDownButton').click();
    await form.getByRole('button', { name: 'BuyCrypto', exact: true }).click();
    await form.getByPlaceholder('Buy ID', { exact: true }).fill(String(buyId));

    const saveAnswer = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith(`/bankTx/${btx.bankTxId}`),
    );
    if (isPreviewed) {
      await expect(form.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
      await form.getByRole('button', { name: 'Check assignment', exact: true }).click();
      await expect(
        form.getByRole('button', { name: `Customer #${customer.userDataId}`, exact: true }).first(),
      ).toBeVisible({ timeout: 15000 });
      await expect(form.getByRole('region', { name: 'Buy route', exact: true })).toContainText(String(buyId));
      await form.getByRole('button', { name: 'Save', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Save this assignment?' });
      await expect(dialog).toContainText(`#${customer.userDataId}`);
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    } else {
      await form.getByRole('button', { name: 'Save', exact: true }).click();
    }
    expect((await saveAnswer).ok()).toBe(true);

    const buyCrypto = await waitForRow<{ id: number }>(
      `SELECT id FROM buy_crypto WHERE "bankTxId" = $1 AND "buyId" = $2`,
      [btx.bankTxId, buyId],
      20000,
    );
    trackRow('buy_crypto', buyCrypto.id);
    const assigned = await queryOne<{ type: string }>(`SELECT type FROM bank_tx WHERE id = $1`, [btx.bankTxId]);
    expect(assigned?.type).toBe('BuyCrypto');
    await expect(row).toHaveCount(0, { timeout: 15000 });
  });

  // The customer confirms an unassigned credit himself through the unassigned-transaction mail; Support resends that
  // mail for a credit bound to a customer (PUT bankTx/:id/unassignedMail, DFXswiss/backend#7140, behind the API
  // switch unassignedTxApprovalMail). The case reads the switch's effect from the API (mailResendAllowed of the bound
  // credit in GET /v1/bankTx/unassigned) and follows it: allowed, Support orders the resend (202, the order and the
  // request's audit entry); not allowed, the row offers no resend and the route answers 404. Starting state: a customer with a mail address, an unassigned credit bound to that customer by
  // staff (as a bank data approval leaves it) whose last mail is an old one, and a Support account with a verified name
  // (the clerk of the support log entry).
  test('/compliance/bank-tx/unassigned shows the bound customer and Support orders the unassigned-transaction mail again', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffReady(userId, 'Support');
    await queryRows(
      `UPDATE user_data SET "verifiedName" = 'E2E Support' WHERE id = (SELECT "userDataId" FROM "user" WHERE id = $1)`,
      [userId],
    );

    const customer = await createUser({ tag: 'cmp-btx-resend', kycLevel: 30, completePersonalData: true });
    expect(customer.mail, 'the bound customer has a mail address').toBeTruthy();
    const btx = await createBankTx({
      tag: 'cmp-btx-resend',
      amount: 210,
      type: 'Pending',
      userDataId: customer.userDataId,
    });
    trackRow('bank_tx', btx.bankTxId);
    const transactionId = required(btx.transactionId, 'transaction of the credit');
    // bound by staff, mailed long ago: the mail job (mails only a credit without a mail date) leaves it alone
    const oldMailDate = '2026-01-02T12:00:00.000Z';
    await queryRows(`UPDATE transaction SET "userDataAssignedByStaffId" = $1, "mailSendDate" = $2 WHERE id = $3`, [
      customer.userDataId,
      oldMailDate,
      transactionId,
    ]);

    await openScreen(page, '/compliance/bank-tx/unassigned', jwt);
    const row = page.getByRole('cell', { name: String(btx.bankTxId), exact: true }).locator('..');
    await expect(row).toBeVisible({ timeout: 15000 });
    // thead <th> cells map to ARIA role "cell" in this app, not "columnheader".
    await expect(page.locator('thead').getByText('Customer confirmation', { exact: true })).toBeVisible();
    await expect(row.getByText('Waits for customer confirmation', { exact: true })).toBeVisible();
    await expect(row.getByText('Bound by staff', { exact: true })).toBeVisible();
    await expect(row.getByText('Mail sent 02.01.2026', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: `Customer #${customer.userDataId}`, exact: true })).toBeVisible();

    // the API decides whether the resend is offered (its switch unassignedTxApprovalMail); the case follows its answer
    const listed = await apiGet<{ id: number; mailResendAllowed?: boolean }[]>('/bankTx/unassigned', { jwt });
    const resendAllowed = listed.find((entry) => entry.id === btx.bankTxId)?.mailResendAllowed === true;
    if (!resendAllowed) {
      await expect(row.getByRole('button', { name: 'Resend mail', exact: true })).toHaveCount(0);
      let status = 0;
      await apiPut(
        `/bankTx/${btx.bankTxId}/unassignedMail`,
        {},
        { jwt, expectOk: false, onStatus: (code) => (status = code) },
      );
      expect(status, 'PUT bankTx/:id/unassignedMail while the API offers no resend').toBe(404);
      return;
    }

    await row.getByRole('button', { name: 'Resend mail', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Resend the mail?' });
    await expect(dialog).toBeVisible();
    const resendAnswer = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname.endsWith(`/bankTx/${btx.bankTxId}/unassignedMail`),
    );
    await dialog.getByRole('button', { name: 'Resend mail', exact: true }).click();
    // the API accepts the order and answers at once; a job of the worker sends the mail (DFXswiss/backend#7140)
    expect((await resendAnswer).status()).toBe(202);

    await expect(row.getByText('The mail will be sent shortly.', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(dialog).toHaveCount(0);
    await expect(row.getByText('Waits for customer confirmation', { exact: true })).toBeVisible();

    // The order: one processing event of the credit, stored with the request. The harness's API runs no process outside
    // its DISABLED_PROCESSES allowlist (env/api.env), which does not hold UnassignedMailResend, so the job never sends
    // here: the mail, its new mail date and the outcome entry of the job are not checked by this case.
    const order = await waitForRow<{ id: number }>(
      `SELECT id FROM processing_event WHERE type = 'UnassignedMailResend' AND "entityType" = 'BankTx' AND "entityId" = $1`,
      [btx.bankTxId],
      20000,
    );
    trackRow('processing_event', order.id);
    // the request's audit: support_log.message is stored encrypted (PII column), so the entry is matched on its text
    const log = await waitForMatchingRow<{ id: number; clerk: string | null; message: string | null }>(
      `SELECT id, clerk, message FROM support_log WHERE "userDataId" = $1`,
      [customer.userDataId],
      (entry) => decryptPii(entry.message) === `bankTx ${btx.bankTxId} unassigned mail resend requested`,
      20000,
    );
    trackRow('support_log', log.id);
    expect(log.clerk).toBe('E2E Support');
  });

  test('/compliance/bank-tx/unassigned offers no resend for a credit bound to nobody', async ({ page }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffReady(userId, 'Support');

    const btx = await createBankTx({ tag: 'cmp-btx-unbound', amount: 95, type: 'Pending' });
    trackRow('bank_tx', btx.bankTxId);
    // an old mail date keeps the mail job (and its owner rule) away from the credit, so it stays bound to nobody
    await queryRows(`UPDATE transaction SET "mailSendDate" = '2026-01-02T12:00:00.000Z' WHERE id = $1`, [
      required(btx.transactionId, 'transaction of the credit'),
    ]);

    await openScreen(page, '/compliance/bank-tx/unassigned', jwt);
    const row = page.getByRole('cell', { name: String(btx.bankTxId), exact: true }).locator('..');
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByText('Not bound to a customer', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Resend mail', exact: true })).toHaveCount(0);
    await expect(row.getByRole('button', { name: /^Customer #/ })).toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // /compliance/bank-tx/:id — detail from sessionStorage cache
  // -------------------------------------------------------------------------

  test('/compliance/bank-tx/:id shows details from search cache', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const btx = await createBankTx({ tag: 'cmp-btx-detail', amount: 321, type: 'Unknown' });

    // Navigate the real app path: search on /compliance, then click the row's forward icon,
    // which internally calls cacheBankTx() and routes to /compliance/bank-tx/<id> — sessionStorage
    // seeded manually across two separate page.goto() calls was not reliably picked up.
    await openScreen(page, '/compliance', jwt);
    await page.getByRole('textbox').first().fill('E2E Bank Sender');
    await page.getByRole('button', { name: 'Search', exact: true }).click();

    const bankTxSection = page
      .getByText('Bank Transactions', { exact: true })
      .locator('xpath=following-sibling::div[1]');
    const bankTxRow = bankTxSection.locator('tbody tr', { hasText: btx.accountServiceRef }).first();
    await expect(bankTxRow).toBeVisible({ timeout: 15000 });
    await bankTxRow.locator('button, [role="button"]').last().click();

    await expect
      .poll(() => new URL(page.url()).pathname, {
        message: 'clicking the bank-tx row should navigate to /compliance/bank-tx/<id>',
        timeout: 15000,
      })
      .toBe(`/compliance/bank-tx/${btx.bankTxId}`);

    await expect(page.getByText('Bank Transaction', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(String(btx.bankTxId), { exact: true }).first()).toBeVisible();
    await expect(page.getByText(btx.accountServiceRef, { exact: true })).toBeVisible();
    await expect(page.getByText('321 CHF', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recall erfassen', exact: true })).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // /compliance/bank-tx/:id/recall — create recall via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/bank-tx/:id/recall creates a recall via UI', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const btx = await createBankTx({ tag: 'cmp-btx-recall', amount: 150, type: 'BuyCrypto' });
    const comment = 'E2E recall comment n.a.';

    await openScreen(page, `/compliance/bank-tx/${btx.bankTxId}/recall`, jwt);

    await expect(page.getByText('Reason', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Fee', { exact: true })).toBeVisible();
    await expect(page.getByText('Comment', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create recall', exact: true })).toBeVisible();

    await selectStyledDropdown(page, 'Reason', 'DUPL');
    await styledInput(page, 'Fee').fill('500');
    await styledInput(page, 'Comment').fill(comment);

    const submit = page.getByRole('button', { name: 'Create recall', exact: true });
    await expect(submit).toBeEnabled({ timeout: 10000 });
    await submit.click();

    await expect(page.getByText('Recall created successfully', { exact: true })).toBeVisible({
      timeout: 20000,
    });

    const row = await waitForRow<{
      id: number;
      bankTxId: number;
      reason: string;
      fee: number;
      comment: string;
      sequence: number;
    }>(
      `SELECT id, "bankTxId" AS "bankTxId", reason, fee, comment, sequence
       FROM recall
       WHERE "bankTxId" = $1
       ORDER BY id DESC
       LIMIT 1`,
      [btx.bankTxId],
      20000,
    );
    expect(row.bankTxId).toBe(btx.bankTxId);
    expect(row.reason).toBe('DUPL');
    expect(Number(row.fee)).toBe(500);
    expect(row.comment).toBe(comment);
    expect(row.sequence).toBe(1);
  });

  // -------------------------------------------------------------------------
  // /compliance/bank-tx/:id/return — refund form (id = transactionId)
  // -------------------------------------------------------------------------

  test('/compliance/bank-tx/:id/return submits refund for a pending buy transaction', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    // Refundable pending buy (amlCheck not PASS) — same shape as customer /tx/:id/refund coverage.
    // Route param is transactionId; ChargebackBase fee is seeded in global.setup.
    const customer = await createUser({
      tag: 'cmp-btx-return',
      kycLevel: 30,
      completePersonalData: true,
    });
    const tx = await createTransaction({
      state: 'pending_buy',
      tag: 'cmp-btx-return',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 88,
      inputAsset: 'CHF',
    });
    expect(tx.transactionId, 'createTransaction must yield a transaction id').toBeGreaterThan(0);
    expect(tx.buyCryptoId, 'pending buy must have buy_crypto id').toBeTruthy();

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, `/compliance/bank-tx/${tx.transactionId}/return`, jwt);

    await expect(page.getByText('Chargeback IBAN', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Confirm refund', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

    // Address the fields by placeholder, not by their label text: the summary block above the form
    // repeats "Name" and "IBAN" as read-only rows, and resolving a label to the nearest ancestor
    // holding an input walked up to the form and filled its first field instead — the IBAN field
    // ended up with a person's name in it and the API answered "Refund iban not valid".
    await page.getByPlaceholder('CH...').fill(TEST_IBAN);
    await page.getByPlaceholder('John Doe').fill('E2E Creditor');
    await page.getByPlaceholder('Street', { exact: true }).fill('Bahnhofstrasse');
    await page.getByPlaceholder('xx', { exact: true }).fill('1');
    await page.getByPlaceholder('12345').fill('8001');
    await page.getByPlaceholder('City', { exact: true }).fill('Zurich');

    // Country is a StyledSearchDropdown (autocomplete="country" → input[name="country"]).
    const countryInput = page.locator('input[name="country"]');
    await expect(countryInput).toBeVisible({ timeout: 10000 });
    await countryInput.click();
    await countryInput.fill('Switzerland');
    await page.getByText('Switzerland', { exact: true }).first().click();

    const confirm = page.getByRole('button', { name: 'Confirm refund', exact: true });
    await expect(confirm).toBeEnabled({ timeout: 10000 });
    await confirm.click();

    await expect(page.getByText('Return initiated successfully', { exact: true })).toBeVisible({
      timeout: 20000,
    });

    await expect
      .poll(
        async () => {
          const row = await queryOne<{
            chargebackAmount: string | number | null;
            chargebackIban: string | null;
          }>(
            `SELECT "chargebackAmount", "chargebackIban"
             FROM buy_crypto WHERE id = $1`,
            [tx.buyCryptoId],
          );
          if (!row) return null;
          return {
            amountPositive: row.chargebackAmount != null && Number(row.chargebackAmount) > 0,
            hasIban: row.chargebackIban != null && row.chargebackIban.length > 0,
          };
        },
        { timeout: 20000, message: 'buy_crypto chargeback columns must be written after Confirm refund' },
      )
      .toEqual({ amountPositive: true, hasIban: true });

    // The return writes rows of its own that point at what this test created: a recall, and a
    // chargeback bank_tx on the same transaction. Register them so teardown removes them before
    // their parents — without that, deleting the transaction fails on a foreign key and the rows
    // stay behind for whatever runs next.
    const followUpBankTxIds = await queryRows<{ id: number }>(
      `SELECT id FROM bank_tx WHERE "transactionId" = $1 ORDER BY id ASC`,
      [tx.transactionId],
    );
    const recall = await queryOne<{ id: number }>(
      `SELECT r.id FROM recall r
       JOIN bank_tx b ON b.id = r."bankTxId"
       WHERE b."transactionId" = $1
       ORDER BY r.id DESC LIMIT 1`,
      [tx.transactionId],
    );
    for (const row of followUpBankTxIds) trackRow('bank_tx', row.id);
    if (recall) trackRow('recall', recall.id);

    expect(pageErrors, `uncaught pageerror on bank-tx return: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id — change the buy route of a pending BuyCrypto
  // -------------------------------------------------------------------------

  test('/compliance/user/:id moves a pending BuyCrypto to another buy route of the customer', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const { customer, from, to, inactive, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change', {
      withInactiveRoute: true,
    });
    expect(inactive, 'the case needs a deactivated route').toBeDefined();

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    const txRow = page.locator('tr', { hasText: tx.uid }).first();
    await expect(txRow).toBeVisible({ timeout: 20000 });
    await expect(txRow).not.toContainText(to.assetName);

    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Change route', exact: true }).click();
    await expect(page.getByText('Route ändern', { exact: true })).toBeVisible();

    // The API names the current route of the transaction.
    await expect(page.getByText(`Aktuelle Route: #${from.buyId} · `)).toContainText(`${from.assetName} (Ethereum)`);

    // The seeded buy's AML check is Pending, so the API says the change resets the mail send date.
    await expect(page.getByText(/Die Änderung setzt das Mail-Versanddatum zurück/)).toBeVisible();

    // The API offers the other active route of the customer only: not the current one, not the deactivated one.
    const select = page.getByLabel('Neue Kaufroute');
    await expect(select.locator('option', { hasText: `#${to.buyId} · ` })).toContainText(`${to.assetName} (Ethereum)`);
    await expect(select.locator('option', { hasText: `#${from.buyId} · ` })).toHaveCount(0);
    await expect(select.locator('option', { hasText: `#${inactive?.buyId} · ` })).toHaveCount(0);

    const confirm = page.getByRole('button', { name: 'Change route', exact: true }).last();
    await expect(confirm).toBeDisabled();
    await select.selectOption(String(to.buyId));
    await expect(confirm).toBeEnabled();

    const responsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === `/v1/buyCrypto/${tx.buyCryptoId}`,
    );
    await confirm.click();
    const response = await responsePromise;
    expect(response.request().postDataJSON()).toEqual({ buyId: to.buyId });
    expect(response.status()).toBe(200);

    // The dialog closes and the reloaded list shows the asset of the new route as output.
    await expect(page.getByText('Route ändern', { exact: true })).not.toBeVisible();
    await expect(page.locator('tr', { hasText: tx.uid }).first()).toContainText(to.assetName, { timeout: 15000 });

    await waitForRow(
      `SELECT id FROM buy_crypto WHERE id = $1 AND "buyId" = $2 AND "outputAssetId" = $3 AND "outputReferenceAssetId" = $3`,
      [tx.buyCryptoId, to.buyId, to.assetId],
      15000,
    );
  });

  test('/compliance/user/:id offers no second route change after a tab switch while the first one runs', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const { customer, from, to, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change-tab');

    // The change waits on its way to the API until the test releases it.
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sentBodies: unknown[] = [];
    await page.route(
      (url) => url.pathname === `/v1/buyCrypto/${tx.buyCryptoId}`,
      async (route) => {
        if (route.request().method() === 'PUT') {
          sentBodies.push(route.request().postDataJSON());
          await released;
        }
        await route.continue();
      },
    );

    const transactionPdf = page.getByRole('button', { name: 'Transaction PDF (DE)', exact: true });
    const changeRoute = page.getByRole('button', { name: 'Change route', exact: true });

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click({ timeout: 20000 });
    await changeRoute.click();
    await page.getByLabel('Neue Kaufroute').selectOption(String(to.buyId));
    await changeRoute.last().click();
    await expect.poll(() => sentBodies).toEqual([{ buyId: to.buyId }]);

    // The dialog covers the page while the change runs, but the keyboard reaches the tabs behind it.
    await page.getByRole('button', { name: /^KYC Steps \(/ }).press('Enter');
    await expect(page.getByText(tx.uid, { exact: true })).toHaveCount(0);
    await expect(page.getByText('Route ändern', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /^Transactions \(/ }).click();

    // Back on the tab, the row opens again and shows its actions, but offers no second change.
    await expect(async () => {
      if (!(await transactionPdf.isVisible())) await page.getByText(tx.uid, { exact: true }).click();
      await expect(transactionPdf).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await expect(changeRoute).toHaveCount(0);
    const before = await queryOne<{ buyId: number }>(`SELECT "buyId" AS "buyId" FROM buy_crypto WHERE id = $1`, [
      tx.buyCryptoId,
    ]);
    expect(before?.buyId).toBe(from.buyId);

    release();
    await waitForRow(
      `SELECT id FROM buy_crypto WHERE id = $1 AND "buyId" = $2 AND "outputAssetId" = $3`,
      [tx.buyCryptoId, to.buyId, to.assetId],
      15000,
    );

    // Reloaded, the row shows the new route and offers the next change from it.
    await expect(page.locator('tr', { hasText: tx.uid }).first()).toContainText(to.assetName, { timeout: 15000 });
    await expect(changeRoute).toBeVisible({ timeout: 15000 });
    await changeRoute.click();
    await expect(page.getByText(`Aktuelle Route: #${to.buyId} · `)).toBeVisible();
    expect(sentBodies).toHaveLength(1);
  });

  test('/compliance/user/:id does not offer a route change for a stopped BuyCrypto', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const { customer, from, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change-stopped');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.locator('tr', { hasText: tx.uid }).first()).toBeVisible({ timeout: 20000 });

    // Stop the transaction through the screen's own Stop action.
    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByText('Transaktion stoppen', { exact: true })).toBeVisible();
    const stopResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/v1/transaction/admin/${tx.transactionId}/stop`,
    );
    const dossierReloadPromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}`,
    );
    await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
    expect((await stopResponsePromise).status()).toBeLessThan(300);
    expect((await dossierReloadPromise).status()).toBe(200);
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible({ timeout: 15000 });
    await waitForRow(`SELECT id FROM buy_crypto WHERE id = $1 AND status = 'Stopped'`, [tx.buyCryptoId], 15000);

    // The API refuses a route change for a stopped transaction (it would resume it), so the action is gone right
    // after Stop ...
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);

    // ... and after a reload of the customer.
    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);

    const row = await queryOne<{ buyId: number; status: string }>(
      `SELECT "buyId" AS "buyId", status FROM buy_crypto WHERE id = $1`,
      [tx.buyCryptoId],
    );
    expect(row).toEqual({ buyId: from.buyId, status: 'Stopped' });
  });

  test('/compliance/user/:id does not offer a route change for a BuyCrypto in a payout batch', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const { customer, from, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change-batch');

    // Starting state the disabled batch cron would write: the buy belongs to a payout batch whose
    // liquidity is ordered; the API refuses the change for the batch link, not for that status.
    const batch = await queryOne<{ id: number }>(
      `INSERT INTO buy_crypto_batch (status, blockchain) VALUES ('PendingLiquidity', 'Ethereum') RETURNING id`,
    );
    expect(batch?.id, 'seeded batch must have an id').toBeTruthy();
    trackRow('buy_crypto_batch', batch?.id as number);
    await queryRows(`UPDATE buy_crypto SET "batchId" = $1, status = 'PendingLiquidity' WHERE id = $2`, [
      batch?.id,
      tx.buyCryptoId,
    ]);

    try {
      await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
      await page.getByText(tx.uid, { exact: true }).click();
      await expect(page.getByRole('button', { name: 'Transaction PDF (DE)', exact: true })).toBeVisible({
        timeout: 20000,
      });
      await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);

      const row = await queryOne<{ buyId: number }>(`SELECT "buyId" AS "buyId" FROM buy_crypto WHERE id = $1`, [
        tx.buyCryptoId,
      ]);
      expect(row?.buyId).toBe(from.buyId);
    } finally {
      // Unlink so teardown removes the batch without touching the buy through it.
      await queryRows(`UPDATE buy_crypto SET "batchId" = NULL WHERE id = $1`, [tx.buyCryptoId]);
    }
  });

  test('/compliance/user/:id shows the API refusal of a route change and keeps the route', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const { customer, from, to, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change-refused');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.locator('tr', { hasText: tx.uid }).first()).toBeVisible({ timeout: 20000 });

    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Change route', exact: true }).click();
    await page.getByLabel('Neue Kaufroute').selectOption(String(to.buyId));

    // The payout starts while the dialog is open: the transaction is batched in the meantime.
    await queryRows(`UPDATE buy_crypto SET status = 'Batched' WHERE id = $1`, [tx.buyCryptoId]);

    const responsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === `/v1/buyCrypto/${tx.buyCryptoId}`,
    );
    await page.getByRole('button', { name: 'Change route', exact: true }).last().click();
    expect((await responsePromise).status()).toBe(400);

    await expect(
      page.getByText('Cannot update route: payout already in progress or completed', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Route ändern', { exact: true })).toBeVisible();

    // The reloaded row carries the API's refusal: the open dialog names it, no longer offers the change and cannot
    // be confirmed again.
    await expect(
      page.getByText('Die Route kann nicht mehr geändert werden: die Auszahlung läuft oder ist abgeschlossen.', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByLabel('Neue Kaufroute')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change route', exact: true }).last()).toBeDisabled();

    const row = await queryOne<{ buyId: number }>(`SELECT "buyId" AS "buyId" FROM buy_crypto WHERE id = $1`, [
      tx.buyCryptoId,
    ]);
    expect(row?.buyId).toBe(from.buyId);

    // The refusal reloaded the row: without a new page load it no longer offers the change.
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByText('Route ändern', { exact: true })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0, { timeout: 15000 });

    // Reloaded, the batched transaction still does not offer the change.
    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Transaction PDF (DE)', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);
  });

  test('/compliance/user/:id does not offer a route change to Support', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffReady(userId);

    const { customer, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change-support');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Transaction PDF (DE)', exact: true })).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);
  });

  test('/compliance/user/:id offers no route change target when the customer has no other active buy route', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const { customer, from, to, tx } = await pendingBuyCryptoWithSecondRoute('cmp-route-change-none');
    // The customer deactivates its second route through its own API; only the current route stays active.
    await apiPut(`buy/${to.buyId}`, { active: false }, { jwt: customer.jwt });
    await waitForRow(`SELECT id FROM buy WHERE id = $1 AND active = false`, [to.buyId], 15000);

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Change route', exact: true }).click();

    await expect(page.getByText('Keine andere wählbare Kaufroute vorhanden.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Neue Kaufroute')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change route', exact: true }).last()).toBeDisabled();

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    const row = await queryOne<{ buyId: number }>(`SELECT "buyId" AS "buyId" FROM buy_crypto WHERE id = $1`, [
      tx.buyCryptoId,
    ]);
    expect(row?.buyId).toBe(from.buyId);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id — Stop/Resume and Chargeback from the transactions tab
  // -------------------------------------------------------------------------

  test('/compliance/user/:id shows the API refusal of a stop and of a resume inside the dialog', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    // AML check Pending: the API stops such a transaction but refuses to resume it.
    const { customer, tx } = await pendingBuyCryptoWithSecondRoute('cmp-tx-stop-refused');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();

    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    const stopDialog = page
      .locator('div', { has: page.getByRole('heading', { name: 'Transaktion stoppen', exact: true }) })
      .last();
    await expect(stopDialog).toBeVisible();

    // Another clerk stops the transaction while this dialog is open.
    await queryRows(`UPDATE buy_crypto SET status = 'Stopped' WHERE id = $1`, [tx.buyCryptoId]);

    const stopResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/v1/transaction/admin/${tx.transactionId}/stop`,
    );
    await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
    expect((await stopResponsePromise).status()).toBe(400);
    await expect(stopDialog.getByText('Transaction is already stopped', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByText('Transaction is already stopped', { exact: true })).toHaveCount(0);
    // The refused stop reloaded the row: it shows the other clerk's stop and offers no route change.
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);

    // Reloaded, the stopped transaction offers Resume; the API refuses it because the AML check is not passed.
    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Resume', exact: true }).click({ timeout: 15000 });
    const resumeDialog = page
      .locator('div', { has: page.getByRole('heading', { name: 'Transaktion fortsetzen', exact: true }) })
      .last();
    await expect(resumeDialog).toBeVisible();

    const resumeResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/v1/transaction/admin/${tx.transactionId}/resume`,
    );
    await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
    expect((await resumeResponsePromise).status()).toBe(400);
    await expect(
      resumeDialog.getByText('Only transactions with passed AML check can be resumed', { exact: true }),
    ).toBeVisible();

    const row = await queryOne<{ status: string }>(`SELECT status FROM buy_crypto WHERE id = $1`, [tx.buyCryptoId]);
    expect(row?.status).toBe('Stopped');

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByText('Only transactions with passed AML check can be resumed', { exact: true })).toHaveCount(
      0,
    );
  });

  test('/compliance/user/:id stops and resumes a pending BuyCrypto from the transactions tab', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    // The API resumes only a transaction whose AML check passed.
    const { customer, tx } = await pendingBuyCryptoWithSecondRoute('cmp-tx-resume', { amlCheck: 'Pass' });

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();

    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByText('Transaktion stoppen', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible({ timeout: 15000 });
    await waitForRow(`SELECT id FROM buy_crypto WHERE id = $1 AND status = 'Stopped'`, [tx.buyCryptoId], 15000);

    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(page.getByText('Transaktion fortsetzen', { exact: true })).toBeVisible();
    const resumeResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/v1/transaction/admin/${tx.transactionId}/resume`,
    );
    await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
    expect((await resumeResponsePromise).status()).toBeLessThan(300);

    await expect(page.getByText('Transaktion fortsetzen', { exact: true })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0, { timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
    await waitForRow(`SELECT id FROM buy_crypto WHERE id = $1 AND status = 'Created'`, [tx.buyCryptoId], 15000);
    // While stopped the API refused a route change; resumed, it allows it again.
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toBeVisible({ timeout: 15000 });
  });

  test('/compliance/user/:id refunds a pending BuyCrypto through Chargeback in the transactions tab', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    // A pending AML check is a refundable state (CheckPending); the ChargebackBase fee is seeded in global.setup.
    const { customer, tx } = await pendingBuyCryptoWithSecondRoute('cmp-tx-chargeback');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Chargeback', exact: true }).click();
    await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible({ timeout: 15000 });

    await page.getByPlaceholder('CH...').fill(TEST_IBAN);
    await page.getByPlaceholder('John Doe').fill('E2E Creditor');
    await page.getByPlaceholder('Musterstrasse 1').fill('Bahnhofstrasse 1');
    await page.getByPlaceholder('10115').fill('8001');
    await page.getByPlaceholder('City', { exact: true }).fill('Zurich');
    const countryInput = page.locator('input[name="creditorCountry"]');
    await expect(countryInput).toBeVisible({ timeout: 10000 });
    await countryInput.click();
    await countryInput.fill('Switzerland');
    // Pick the dropdown option: the customer data behind the modal also shows a "Switzerland" cell.
    await page.getByRole('button', { name: 'Switzerland', exact: true }).click();

    const confirm = page.getByRole('button', { name: 'Confirm refund', exact: true });
    await expect(confirm).toBeEnabled({ timeout: 10000 });
    const refundResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/support/transaction/${tx.transactionId}/refund`,
    );
    await confirm.click();
    expect((await refundResponsePromise).status()).toBeLessThan(300);

    // The modal closes and the reloaded details no longer offer a chargeback.
    await expect(page.getByText('Transaction refund', { exact: true })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Chargeback', exact: true })).toHaveCount(0, { timeout: 15000 });
    // With the refund released, the API refuses the route change (it would move the refund): the screen shows no
    // change while it reloads and none after the reload, and none after opening it again.
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);
    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByText(tx.uid, { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Transaction PDF (DE)', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);

    await expect
      .poll(
        async () => {
          const row = await queryOne<{ chargebackAmount: string | number | null; chargebackIban: string | null }>(
            `SELECT "chargebackAmount", "chargebackIban" FROM buy_crypto WHERE id = $1`,
            [tx.buyCryptoId],
          );
          return {
            amountPositive: row?.chargebackAmount != null && Number(row.chargebackAmount) > 0,
            hasIban: row?.chargebackIban != null && row.chargebackIban.length > 0,
          };
        },
        { timeout: 20000, message: 'buy_crypto chargeback columns must be written after Confirm refund' },
      )
      .toEqual({ amountPositive: true, hasIban: true });

    // The refund writes rows of its own that point at what this test created; register them so teardown
    // removes them before their parents (same as the bank-tx return case above).
    const followUpBankTxIds = await queryRows<{ id: number }>(
      `SELECT id FROM bank_tx WHERE "transactionId" = $1 ORDER BY id ASC`,
      [tx.transactionId],
    );
    const recall = await queryOne<{ id: number }>(
      `SELECT r.id FROM recall r
       JOIN bank_tx b ON b.id = r."bankTxId"
       WHERE b."transactionId" = $1
       ORDER BY r.id DESC LIMIT 1`,
      [tx.transactionId],
    );
    for (const row of followUpBankTxIds) trackRow('bank_tx', row.id);
    if (recall) trackRow('recall', recall.id);
  });

  // The API stores the creditor of a return as JSON with the country symbol (backend buy-crypto.entity.ts,
  // chargebackFillUp: `chargebackCreditorData: JSON.stringify(creditorData)`).
  test('/compliance/bank-tx/:id/return names the reason for an unknown country and stores one autofilled in German', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const customer = await createUser({ tag: 'cmp-btx-return-country', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      state: 'pending_buy',
      tag: 'cmp-btx-return-country',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 86,
      inputAsset: 'CHF',
    });
    expect(tx.buyCryptoId, 'pending buy must have buy_crypto id').toBeTruthy();

    await openScreen(page, `/compliance/bank-tx/${tx.transactionId}/return`, jwt);
    await expect(page.getByText('Chargeback IBAN', { exact: true })).toBeVisible({ timeout: 20000 });

    await page.getByPlaceholder('CH...').fill(TEST_IBAN);
    await page.getByPlaceholder('John Doe').fill('E2E Creditor');
    await page.getByPlaceholder('Street', { exact: true }).fill('Bahnhofstrasse');
    await page.getByPlaceholder('xx', { exact: true }).fill('1');
    await page.getByPlaceholder('12345').fill('8001');
    await page.getByPlaceholder('City', { exact: true }).fill('Zurich');
    const country = page.locator('input[name="country"]');
    await autofill(country, 'Schwei');

    // a country text that names no country: the button stays enabled, names the reason and sends nothing
    const confirm = page.getByRole('button', { name: 'Confirm refund', exact: true });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(page.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const untouched = await queryOne<{ chargebackCreditorData: string | null; chargebackAmount: number | null }>(
      `SELECT "chargebackCreditorData", "chargebackAmount" FROM buy_crypto WHERE id = $1`,
      [tx.buyCryptoId],
    );
    expect(untouched?.chargebackCreditorData ?? null).toBeNull();
    expect(untouched?.chargebackAmount ?? null).toBeNull();

    await autofill(country, 'Schweiz');
    await confirm.click();
    await expect(page.getByText('Return initiated successfully', { exact: true })).toBeVisible({ timeout: 20000 });

    await expect
      .poll(
        async () => {
          const row = await queryOne<{ chargebackCreditorData: string | null }>(
            `SELECT "chargebackCreditorData" FROM buy_crypto WHERE id = $1`,
            [tx.buyCryptoId],
          );
          return row?.chargebackCreditorData
            ? (JSON.parse(row.chargebackCreditorData) as { country?: string }).country
            : null;
        },
        { timeout: 20000, message: 'buy_crypto.chargebackCreditorData must carry the country after Confirm refund' },
      )
      .toBe('CH');

    // the return writes rows that point at this transaction; teardown removes them before their parents
    const followUpBankTxIds = await queryRows<{ id: number }>(
      `SELECT id FROM bank_tx WHERE "transactionId" = $1 ORDER BY id ASC`,
      [tx.transactionId],
    );
    const recall = await queryOne<{ id: number }>(
      `SELECT r.id FROM recall r
       JOIN bank_tx b ON b.id = r."bankTxId"
       WHERE b."transactionId" = $1
       ORDER BY r.id DESC LIMIT 1`,
      [tx.transactionId],
    );
    for (const row of followUpBankTxIds) trackRow('bank_tx', row.id);
    if (recall) trackRow('recall', recall.id);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id — chargeback modal of a transaction via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id chargeback names the reason for an unknown country and stores one autofilled in French', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);

    const customer = await createUser({ tag: 'cmp-chargeback', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      state: 'pending_buy',
      tag: 'cmp-chargeback',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 87,
      inputAsset: 'CHF',
    });
    expect(tx.buyCryptoId, 'pending buy must have buy_crypto id').toBeTruthy();

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await page.getByRole('button', { name: /Transactions \(/ }).click({ timeout: 20000 });
    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Chargeback', exact: true }).click({ timeout: 20000 });

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Chargeback IBAN', { exact: true })).toBeVisible({ timeout: 20000 });

    await dialog.getByPlaceholder('CH...').fill(TEST_IBAN);
    await dialog.getByPlaceholder('John Doe').fill('E2E Creditor');
    await dialog.getByPlaceholder('Musterstrasse 1').fill('Bahnhofstrasse 1');
    await dialog.getByPlaceholder('10115').fill('8001');
    await dialog.getByPlaceholder('City', { exact: true }).fill('Zurich');
    const country = dialog.getByPlaceholder('Select...');
    await autofill(country, 'Schwei');

    // a country text that names no country: the button stays enabled, names the reason and sends nothing
    const confirm = dialog.getByRole('button', { name: 'Confirm refund', exact: true });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const untouched = await queryOne<{ chargebackCreditorData: string | null; chargebackAmount: number | null }>(
      `SELECT "chargebackCreditorData", "chargebackAmount" FROM buy_crypto WHERE id = $1`,
      [tx.buyCryptoId],
    );
    expect(untouched?.chargebackCreditorData ?? null).toBeNull();
    expect(untouched?.chargebackAmount ?? null).toBeNull();

    await autofill(country, 'Suisse');
    await confirm.click();
    await expect(dialog).toHaveCount(0, { timeout: 20000 });

    await expect
      .poll(
        async () => {
          const row = await queryOne<{ chargebackCreditorData: string | null }>(
            `SELECT "chargebackCreditorData" FROM buy_crypto WHERE id = $1`,
            [tx.buyCryptoId],
          );
          return row?.chargebackCreditorData
            ? (JSON.parse(row.chargebackCreditorData) as { country?: string }).country
            : null;
        },
        { timeout: 20000, message: 'buy_crypto.chargebackCreditorData must carry the country after Confirm refund' },
      )
      .toBe('CH');

    // the chargeback writes rows that point at this transaction; teardown removes them before their parents
    const followUpBankTxIds = await queryRows<{ id: number }>(
      `SELECT id FROM bank_tx WHERE "transactionId" = $1 ORDER BY id ASC`,
      [tx.transactionId],
    );
    const recall = await queryOne<{ id: number }>(
      `SELECT r.id FROM recall r
       JOIN bank_tx b ON b.id = r."bankTxId"
       WHERE b."transactionId" = $1
       ORDER BY r.id DESC LIMIT 1`,
      [tx.transactionId],
    );
    for (const row of followUpBankTxIds) trackRow('bank_tx', row.id);
    if (recall) trackRow('recall', recall.id);
  });

  // -------------------------------------------------------------------------
  // Staff refund to a blocked bank: the API refuses with the code BIC_NOT_ALLOWED (DFXswiss/backend#7039), and both
  // staff refund screens show the blocked-bank hint for that code
  // -------------------------------------------------------------------------

  const BLOCKED_BANK_HINT = 'This bank is not supported by DFX. Please use an account at a different bank.';

  // A pending bank buy whose payer IBAN belongs to a blocked bank. createTransaction writes the shared TEST_IBAN as the
  // payer, so the payer IBAN is replaced by SQL: listing a BIC for TEST_IBAN would block every other case.
  async function pendingBuyFromBlockedBank(tag: string) {
    const iban = await blockedBankIban();
    const customer = await createUser({ tag, kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      state: 'pending_buy',
      tag,
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 86,
      inputAsset: 'CHF',
    });
    await queryRows(`UPDATE bank_tx SET iban = $1 WHERE id = $2`, [iban, required(tx.bankTxId, 'bankTxId')]);
    return { customer, tx, iban };
  }

  // Submits the staff refund and proves the coded refusal, the hint and that nothing was released.
  async function expectBlockedBankRefusal(page: Page, confirm: Locator, buyCryptoId: number | undefined) {
    const refusal = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        /^\/v1\/support\/transaction\/\d+\/refund$/.test(new URL(response.url()).pathname),
    );
    await expect(confirm).toBeEnabled({ timeout: 10000 });
    await confirm.click();

    const response = await refusal;
    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual(expect.objectContaining({ code: 'BIC_NOT_ALLOWED' }));

    await expect(page.getByText(BLOCKED_BANK_HINT, { exact: true })).toBeVisible({ timeout: 15000 });
    const row = await queryOne<{
      chargebackAmount: string | number | null;
      chargebackIban: string | null;
      chargebackAllowedDate: string | Date | null;
    }>(`SELECT "chargebackAmount", "chargebackIban", "chargebackAllowedDate" FROM buy_crypto WHERE id = $1`, [
      required(buyCryptoId, 'buyCryptoId'),
    ]);
    expect(row).toEqual({ chargebackAmount: null, chargebackIban: null, chargebackAllowedDate: null });
  }

  test('/compliance/bank-tx/:id/return shows the blocked-bank hint for a refund to a blocked bank', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const { tx, iban } = await pendingBuyFromBlockedBank('cmp-btx-return-bic');

    await openScreen(page, `/compliance/bank-tx/${tx.transactionId}/return`, jwt);
    await expect(page.getByText('Chargeback IBAN', { exact: true })).toBeVisible({ timeout: 20000 });

    // the same fields as the successful return above, by placeholder
    await page.getByPlaceholder('CH...').fill(iban);
    await page.getByPlaceholder('John Doe').fill('E2E Creditor');
    await page.getByPlaceholder('Street', { exact: true }).fill('Bahnhofstrasse');
    await page.getByPlaceholder('xx', { exact: true }).fill('1');
    await page.getByPlaceholder('12345').fill('8001');
    await page.getByPlaceholder('City', { exact: true }).fill('Zurich');
    const countryInput = page.locator('input[name="country"]');
    await countryInput.click();
    await countryInput.fill('Switzerland');
    await page.getByText('Switzerland', { exact: true }).first().click();

    await expectBlockedBankRefusal(
      page,
      page.getByRole('button', { name: 'Confirm refund', exact: true }),
      tx.buyCryptoId,
    );
    await expect(page.getByText('Return initiated successfully', { exact: true })).toHaveCount(0);
  });

  test('/compliance/user/:id chargeback dialog shows the blocked-bank hint for a refund to a blocked bank', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId);
    const { customer, tx, iban } = await pendingBuyFromBlockedBank('cmp-chargeback-bic');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    // the transactions tab opens first; the uid opens the detail with its actions
    await page.getByText(tx.uid, { exact: true }).click();
    await page.getByRole('button', { name: 'Chargeback', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Transaction refund' });
    await expect(dialog.getByPlaceholder('CH...')).toBeVisible({ timeout: 20000 });
    await dialog.getByPlaceholder('CH...').fill(iban);
    await dialog.getByPlaceholder('John Doe').fill('E2E Creditor');
    await dialog.getByPlaceholder('Musterstrasse 1').fill('Bahnhofstrasse 1');
    await dialog.getByPlaceholder('10115').fill('8001');
    await dialog.getByPlaceholder('City', { exact: true }).fill('Zurich');
    const countryInput = dialog.getByPlaceholder('Select...');
    await countryInput.click();
    await countryInput.fill('Switzerland');
    await dialog.getByText('Switzerland', { exact: true }).first().click();

    await expectBlockedBankRefusal(
      page,
      dialog.getByRole('button', { name: 'Confirm refund', exact: true }),
      tx.buyCryptoId,
    );
    await expect(dialog).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // /compliance/mros/create — create via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/mros/create creates an MROS case via UI', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId, 'MrosClerk');

    const customer = await createUser({
      tag: 'cmp-mros-create',
      kycLevel: 30,
      completePersonalData: true,
    });
    const authorityRef = `E2E-MROS-${customer.userDataId}`;

    await openScreen(page, '/compliance/mros/create', jwt);

    await expect(page.getByText('User Data ID', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Status', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Submission Date', { exact: true })).toBeVisible();
    await expect(page.getByText('MROS ID', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create MROS', exact: true })).toBeVisible();

    await styledInput(page, 'User Data ID').fill(String(customer.userDataId));
    // Status defaults to Draft via form defaultValues
    await styledInput(page, 'MROS ID').fill(authorityRef);

    const createBtn = page.getByRole('button', { name: 'Create MROS', exact: true });
    // Disabled while caseManager (from getProfile) is empty
    await expect(createBtn).toBeEnabled({ timeout: 15000 });
    await createBtn.click();

    await expect(page.getByText('MROS created successfully', { exact: true })).toBeVisible({
      timeout: 20000,
    });

    const row = await waitForRow<{
      id: number;
      userDataId: number;
      status: string;
      authorityReference: string;
      caseManager: string;
    }>(
      `SELECT id, "userDataId" AS "userDataId", status,
              "authorityReference" AS "authorityReference",
              "caseManager" AS "caseManager"
       FROM mros
       WHERE "userDataId" = $1 AND "authorityReference" = $2
       ORDER BY id DESC
       LIMIT 1`,
      [customer.userDataId, authorityRef],
      20000,
    );
    expect(row.userDataId).toBe(customer.userDataId);
    expect(row.status).toBe('Draft');
    expect(row.authorityReference).toBe(authorityRef);
    expect(row.caseManager.length).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // /compliance/call-queues/:queue + /:userDataId — outcome via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/call-queues/:queue and detail save a call outcome', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId, 'CallClerk');

    const entry = await createCallQueueEntry({
      tag: 'cmp-callq-outcome',
      phoneCallStatus: 'Unavailable',
    });

    // Discover the real queue name from the overview DOM (do not guess CallQueue enum strings)
    await openScreen(page, '/compliance/call-queues', jwt);
    await expect(page.getByText('Queue', { exact: true }).first()).toBeVisible({ timeout: 15000 });

    // Find the row that will contain our user: open each non-zero queue until we see userDataId,
    // or pick the first queue if only one is populated.
    const queueRows = page.locator('tbody tr');
    await expect(queueRows.first()).toBeVisible({ timeout: 15000 });
    const rowCount = await queueRows.count();
    expect(rowCount, 'at least one call queue should be listed after seeding').toBeGreaterThan(0);

    let queueName = '';
    let foundUserInQueue = false;

    for (let i = 0; i < rowCount; i++) {
      // The row shows the queue's label; its key (the URL segment) is on the row.
      const name = ((await queueRows.nth(i).getAttribute('data-queue')) ?? '').trim();
      const countText = (await queueRows.nth(i).locator('td').nth(1).innerText()).trim();
      if (!name || countText === '0') continue;

      await queueRows.nth(i).click();
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `queue row should navigate to /compliance/call-queues/${name}`,
          timeout: 15000,
        })
        .toBe(`/compliance/call-queues/${name}`);

      // Queue list unique headers
      await expect(page.getByText('User', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Phone', { exact: true }).first()).toBeVisible();

      const body = await page.locator('body').innerText();
      if (body.includes(String(entry.userDataId))) {
        queueName = name;
        foundUserInQueue = true;
        break;
      }

      // Go back to overview for next attempt
      await openScreen(page, '/compliance/call-queues', jwt);
      await expect(page.getByText('Queue', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    }

    expect(foundUserInQueue, `seeded userDataId ${entry.userDataId} must appear in some call queue`).toBe(true);
    expect(queueName.length).toBeGreaterThan(0);

    // Open the user detail (row click). Prefer the row that contains the userDataId.
    const userRow = page
      .locator('tbody tr')
      .filter({ hasText: String(entry.userDataId) })
      .first();
    await expect(userRow).toBeVisible();
    await userRow.click();
    await page.waitForLoadState('networkidle');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'queue item click should open detail',
        timeout: 15000,
      })
      .toBe(`/compliance/call-queues/${queueName}/${entry.userDataId}`);

    // Detail screen unique content
    await expect(page.getByText('User Info', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Save Outcome', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Signature', { exact: true })).toBeVisible();
    await expect(page.getByText('Outcome', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save Outcome', exact: true })).toBeVisible();
    await expect(page.getByText('Signature', { exact: true }).locator('xpath=following-sibling::select')).toHaveCount(
      0,
    );

    const outcomeSelect = page.getByText('Outcome', { exact: true }).locator('xpath=following-sibling::select');
    await outcomeSelect.selectOption('Completed');
    await page.locator('textarea').fill('E2E call outcome: user reached, identity confirmed');

    const saveOutcome = page.getByRole('button', { name: 'Save Outcome', exact: true });
    await expect(saveOutcome).toBeEnabled({ timeout: 5000 });
    await saveOutcome.click();

    // On success the detail navigates back to the queue list
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'successful outcome should navigate back to queue list',
        timeout: 20000,
      })
      .toBe(`/compliance/call-queues/${queueName}`);

    const ud = await waitForRow<{ phoneCallStatus: string }>(
      `SELECT "phoneCallStatus" AS "phoneCallStatus"
       FROM user_data
       WHERE id = $1 AND "phoneCallStatus" = 'Completed'`,
      [entry.userDataId],
      20000,
    );
    expect(ud.phoneCallStatus).toBe('Completed');
  });

  test('/compliance/call-queues/:queue/:userDataId fails the AML check with the note of the call', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId, 'CallClerk');
    const customer = await createUser({ tag: 'cmp-callq-aml', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-callq-aml',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheckPhone',
    });
    await setOutputAssetOfRoute(tx.buyCryptoId);

    await openScreen(
      page,
      `/compliance/call-queues/ManualCheckPhone/${customer.userDataId}?txId=${tx.transactionId}`,
      jwt,
    );
    await expect(page.getByText('User Info', { exact: true })).toBeVisible({ timeout: 20000 });
    const outcome = page.getByText('Outcome', { exact: true }).locator('xpath=following-sibling::select');
    await outcome.selectOption('Unavailable');
    await page.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Fail');
    const save = page.getByRole('button', { name: 'Save Outcome', exact: true });
    const note = 'E2E call: nobody reached, payment refused';
    await expect(save).toBeDisabled();
    await page.locator('textarea').fill(note);
    await expect(save).toBeEnabled({ timeout: 5000 });
    await save.click();
    // A refused save stays on the page and names its step: show that message instead of the unchanged path.
    const failure = page.getByText(/^Failed at step/);
    await expect
      .poll(
        async () =>
          (await failure.count()) ? await failure.first().innerText() : normPath(new URL(page.url()).pathname),
        { timeout: 20000 },
      )
      .toBe('/compliance/call-queues/ManualCheckPhone');

    await waitForRow(
      `SELECT id FROM buy_crypto WHERE id = $1 AND "amlCheck" = 'Fail' AND "amlReason" = 'ManualCheckPhoneFailed'`,
      [tx.buyCryptoId],
      20000,
    );
    await expectNoteLoggedOnce(customer.userDataId, note);
  });

  test('/compliance/call-queues/:queue/:userDataId writes only the missing log entry of a saved outcome again', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffReady(userId, 'CallClerk');
    const customer = await createUser({ tag: 'cmp-callq-log-retry', kycLevel: 30, completePersonalData: true });
    const tx = await createTransaction({
      tag: 'cmp-callq-log-retry',
      state: 'pending_buy',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amlCheck: 'Pending',
      amlReason: 'ManualCheckPhone',
    });
    await setOutputAssetOfRoute(tx.buyCryptoId);
    const sent = await refuseFirstLogEntry(page, tx.buyCryptoId);

    const detail = `/compliance/call-queues/ManualCheckPhone/${customer.userDataId}`;
    await openScreen(page, `${detail}?txId=${tx.transactionId}`, jwt);
    await expect(page.getByText('User Info', { exact: true })).toBeVisible({ timeout: 20000 });
    await page
      .getByText('Outcome', { exact: true })
      .locator('xpath=following-sibling::select')
      .selectOption('Unavailable');
    await page.getByText('AmlCheck', { exact: true }).locator('xpath=following-sibling::select').selectOption('Fail');
    const note = 'E2E call: log entry written later';
    await page.locator('textarea').fill(note);
    const save = page.getByRole('button', { name: 'Save Outcome', exact: true });
    await expect(save).toBeEnabled({ timeout: 5000 });
    await save.click();

    const retry = page.getByRole('button', { name: 'Write only the log entry again' });
    await expect(retry).toBeEnabled({ timeout: 20000 });
    await expect(save).toBeDisabled();
    expect(normPath(new URL(page.url()).pathname)).toBe(detail);
    await waitForRow(
      `SELECT id FROM buy_crypto WHERE id = $1 AND "amlCheck" = 'Fail' AND "amlReason" = 'ManualCheckPhoneFailed'`,
      [tx.buyCryptoId],
      20000,
    );
    await retry.click();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 })
      .toBe('/compliance/call-queues/ManualCheckPhone');

    await expectNoteLoggedOnce(customer.userDataId, note);
    expect(sent).toEqual({ logs: 2, amlRequests: 1 });
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id — onboarding fee (Admin) via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id sets and removes an onboarding fee and attributes the address', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffReady(userId);

    const ref = await seedOnboardingFeeRef();

    const customer = await createUser({
      tag: 'cmp-onboarding-fee',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // Starting state the API transitions from: an NA account with an NA user.
    await queryRows(`UPDATE "user" SET status = 'NA' WHERE id = $1`, [customer.userId]);
    await queryRows(`UPDATE user_data SET status = 'NA' WHERE id = $1`, [customer.userDataId]);

    const before = await queryOne<{ usedRef: string | null }>(`SELECT "usedRef" FROM "user" WHERE id = $1`, [
      customer.userId,
    ]);
    expect(before?.usedRef).not.toBe(ref);

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Set onboarding fee', exact: true }).click();
    await expect(page.locator('#onboarding-fee-amount')).toBeVisible({ timeout: 15000 });

    // The field is a free input without a list of suggested amounts.
    await expect(page.locator('#onboarding-fee-amount')).not.toHaveAttribute('list', /.*/);

    // The amount is typed like the clerk does, so the case proves that the Admin route accepts and
    // stores an agreed free amount. It is typed with the
    // Swiss grouping the editor shows, using the ASCII apostrophe a keyboard produces (the Partner case
    // covers the typographic one), and the PUT below proves it is sent as a plain number.
    await page.locator('#onboarding-fee-amount').fill("14'000");
    await page.locator('#onboarding-fee-address').selectOption(customer.address);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled({ timeout: 15000 });

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/onboardingFee`,
    );
    await save.click();
    const put = await putResponse;
    expect(put.status()).toBe(200);
    expect(put.request().postDataJSON()).toEqual({ amount: 14000, address: customer.address });

    // The notice shows the amount with the Swiss thousands separator; the separator character
    // depends on the browser's locale data, so only its position is fixed here.
    const notice = new RegExp(
      `^Onboarding fee of CHF 14.000 set; ${customer.address} attributed to the key account manager\\.$`,
    );
    await expect(page.getByText(notice)).toBeVisible({ timeout: 20000 });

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
    const assignedFeeIds = (userDataRow.individualFees ?? '').split(';').filter(Boolean);
    expect(assignedFeeIds.length).toBeGreaterThan(0);
    const feeRow = await waitForRow<{ id: number }>(
      `SELECT id FROM fee
       WHERE id = ANY($1::int[]) AND label = 'Onboarding Fixed 14000' AND fixed = 14000 AND active = true`,
      [assignedFeeIds.map(Number)],
      20000,
    );

    const attributionMessage = new RegExp(
      `^Onboarding fee usedRef of user ${customer.userId} [\\s\\S]* -> ${ref}; status NA -> Active; account status NA -> Active$`,
    );
    const log = await waitForMatchingRow<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log
       WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2`,
      [customer.userDataId, 'E2E Test Staff'],
      (row) => attributionMessage.test(decryptPii(row.message) ?? ''),
      20000,
    );
    trackRow('support_log', log.id);

    // The reloaded Users tab shows the new status. That table has no usedRef column, so the
    // attribution itself is proven by the database assertion above.
    await page.getByRole('button', { name: /Users \(/ }).click();
    const usersRow = page.locator('tbody tr').filter({ hasText: customer.address }).first();
    await expect(usersRow).toContainText('Active', { timeout: 20000 });

    // Remove the fee again through the UI.
    await page.getByRole('button', { name: 'Remove onboarding fee', exact: true }).click();
    await expect(page.getByText('Remove the onboarding fee of this account?', { exact: true })).toBeVisible();
    const deleteResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/onboardingFee`,
    );
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    expect((await deleteResponse).status()).toBe(200);
    await expect(page.getByText('Onboarding fee removed.', { exact: true })).toBeVisible({ timeout: 20000 });

    await expect
      .poll(
        async () => {
          const row = await queryOne<{ individualFees: string | null }>(
            `SELECT "individualFees" FROM user_data WHERE id = $1`,
            [customer.userDataId],
          );
          return (row?.individualFees ?? '').split(';').filter(Boolean).includes(String(feeRow.id));
        },
        { timeout: 20000, message: 'the onboarding fee id must be gone from user_data.individualFees' },
      )
      .toBe(false);
  });

  test('/compliance/user/:id refuses an onboarding fee outside the allowed range and sends nothing', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffReady(userId);
    await seedOnboardingFeeRef();

    const customer = await createUser({
      tag: 'cmp-onboarding-fee-range',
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

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Set onboarding fee', exact: true }).click();
    const amountInput = page.locator('#onboarding-fee-amount');
    await expect(amountInput).toBeVisible({ timeout: 15000 });
    // The address is chosen first and the clerk is loaded, so the amount is what keeps Save disabled,
    // which the positive control at the end of this case proves.
    await page.locator('#onboarding-fee-address').selectOption(customer.address);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    // The editor writes the maximum with the Swiss grouping; the separator character depends on the
    // browser's locale data, so only its position is fixed here.
    const rangeHint = /^Enter a whole CHF amount between 1 and 1.000.000\.$/;

    await amountInput.fill('0');
    await expect(page.getByText(rangeHint)).toBeVisible({ timeout: 10000 });
    await expect(save).toBeDisabled();

    await amountInput.fill('1000001');
    await expect(page.getByText(rangeHint)).toBeVisible({ timeout: 10000 });
    await expect(save).toBeDisabled();

    const refusedPuts = requests.filter(
      (request) => request.method === 'PUT' && request.pathname === `/v1/userData/${customer.userDataId}/onboardingFee`,
    );
    expect(refusedPuts).toEqual([]);

    const userData = await queryOne<{ individualFees: string | null }>(
      `SELECT "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    expect(userData).toBeTruthy();
    expect((userData?.individualFees ?? '').split(';').filter(Boolean)).toEqual([]);

    // Positive control: with the same address and clerk a valid amount enables Save, so the disabled
    // button above was caused by the amount alone. The amount is typed with the Swiss grouping and the
    // ASCII apostrophe a keyboard produces, which the editor accepts as well. Save is not clicked.
    await amountInput.fill("1'000'000");
    await expect(page.getByText(rangeHint)).toHaveCount(0);
    await expect(save).toBeEnabled({ timeout: 15000 });
  });

  test('/compliance/user/:id shows the blocked-address error for an onboarding fee and changes nothing', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffReady(userId);
    await seedOnboardingFeeRef();

    const customer = await createUser({
      tag: 'cmp-onboarding-fee-blocked',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    await queryRows(`UPDATE "user" SET status = 'Blocked' WHERE id = $1`, [customer.userId]);

    const beforeUser = await queryOne<{ usedRef: string | null; status: string }>(
      `SELECT "usedRef", status FROM "user" WHERE id = $1`,
      [customer.userId],
    );
    const beforeUserData = await queryOne<{ status: string; individualFees: string | null }>(
      `SELECT status, "individualFees" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Set onboarding fee', exact: true }).click();
    await expect(page.locator('#onboarding-fee-amount')).toBeVisible({ timeout: 15000 });
    await page.locator('#onboarding-fee-amount').fill('400');
    await page.locator('#onboarding-fee-address').selectOption(customer.address);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled({ timeout: 15000 });

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/onboardingFee`,
    );
    await save.click();
    expect((await putResponse).status()).toBe(400);

    await expect(page.getByText('Address is blocked or deleted', { exact: true })).toBeVisible({ timeout: 20000 });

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

    // The refusal itself is audited: one rejection row naming the clerk, the amount, the address and
    // the reason - and no attribution row.
    await waitForMatchingRow<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log
       WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2 AND comment = $3`,
      [customer.userDataId, 'E2E Test Staff', 'Address is blocked or deleted'],
      (row) => decryptPii(row.message) === `Onboarding fee 400 CHF for ${customer.address} rejected`,
      15000,
    );
    const supportLogs = await queryRows<{ id: number; message: string | null }>(
      `SELECT id, message FROM support_log WHERE "userDataId" = $1`,
      [customer.userDataId],
    );
    const attributionLogs = supportLogs.filter((row) =>
      decryptPii(row.message)?.startsWith('Onboarding fee usedRef of user '),
    );
    expect(attributionLogs).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id — risk status (Support and up) via UI + DB proof
  // -------------------------------------------------------------------------

  test('/compliance/user/:id sets a risk status and the account shows it', async ({ page }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffReady(userId);

    const customer = await createUser({
      tag: 'cmp-risk-status',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });

    const blockedReason = 'E2E risk status: blocked for review';
    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
    await expect(page.locator('#risk-status-value')).toBeVisible({ timeout: 15000 });
    await page.locator('#risk-status-value').selectOption('Blocked');
    await page.locator('#risk-status-reason').fill(blockedReason);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled({ timeout: 15000 });

    const putResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/riskStatus`,
    );
    await save.click();
    expect((await putResponse).status()).toBe(200);

    await expect(page.getByText('Risk status set to Blocked.', { exact: true })).toBeVisible({ timeout: 20000 });

    // The reloaded UserData row shows the new value.
    await expect(page.getByText('riskStatus', { exact: true }).locator('xpath=following-sibling::td')).toHaveText(
      'Blocked',
      { timeout: 20000 },
    );
    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND "riskStatus" = 'Blocked'`,
      [customer.userDataId],
      20000,
    );

    const blockedKycLog = await waitForRow<{ id: number; comment: string }>(
      `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog' ORDER BY id DESC LIMIT 1`,
      [customer.userDataId],
      20000,
    );
    expect(blockedKycLog.comment).toContain('result: riskStatus: Blocked;');
    expect(blockedKycLog.comment).toContain('Editor: E2E Test Staff;');
    expect(blockedKycLog.comment).toContain(blockedReason);
    trackRow('kyc_log', blockedKycLog.id);

    const blockedKycLogs = await queryRows<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog' ORDER BY id`,
      [customer.userDataId],
    );
    expect(blockedKycLogs).toHaveLength(1);

    const blockedSupportLogs = await queryRows<{ id: number; message: string; comment: string | null }>(
      `SELECT id, message, comment FROM support_log WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2 ORDER BY id`,
      [customer.userDataId, 'E2E Test Staff'],
    );
    expect(blockedSupportLogs).toHaveLength(1);
    expect(decryptPii(blockedSupportLogs[0].message)).toBe(
      'riskStatus requested previous={"riskStatus":"NA"} next={"riskStatus":"Blocked"}',
    );
    expect(blockedSupportLogs[0].comment).toBe(blockedReason);
    blockedSupportLogs.forEach((row) => trackRow('support_log', row.id));

    // Set Released the same way; the form shows the value the reload brought in.
    const releasedReason = 'E2E risk status: released after review';
    await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
    await expect(page.locator('#risk-status-value')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Current: Blocked', { exact: true })).toBeVisible();
    await page.locator('#risk-status-value').selectOption('Released');
    await page.locator('#risk-status-reason').fill(releasedReason);
    const saveReleased = page.getByRole('button', { name: 'Save', exact: true });
    await expect(saveReleased).toBeEnabled({ timeout: 15000 });

    const releasedPutResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/riskStatus`,
    );
    await saveReleased.click();
    expect((await releasedPutResponse).status()).toBe(200);

    await expect(page.getByText('Risk status set to Released.', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('riskStatus', { exact: true }).locator('xpath=following-sibling::td')).toHaveText(
      'Released',
      { timeout: 20000 },
    );
    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND "riskStatus" = 'Released'`,
      [customer.userDataId],
      20000,
    );

    const releasedKycLog = await waitForRow<{ id: number; comment: string }>(
      `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog' ORDER BY id DESC LIMIT 1`,
      [customer.userDataId],
      20000,
    );
    expect(releasedKycLog.id).not.toBe(blockedKycLog.id);
    expect(releasedKycLog.comment).toContain('result: riskStatus: Released;');
    expect(releasedKycLog.comment).toContain('Editor: E2E Test Staff;');
    expect(releasedKycLog.comment).toContain(releasedReason);
    trackRow('kyc_log', releasedKycLog.id);

    const releasedKycLogs = await queryRows<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog' ORDER BY id`,
      [customer.userDataId],
    );
    expect(releasedKycLogs).toHaveLength(2);

    const releasedSupportLogs = await queryRows<{ id: number; message: string; comment: string | null }>(
      `SELECT id, message, comment FROM support_log WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2 ORDER BY id`,
      [customer.userDataId, 'E2E Test Staff'],
    );
    expect(releasedSupportLogs).toHaveLength(2);
    expect(decryptPii(releasedSupportLogs[1].message)).toBe(
      'riskStatus requested previous={"riskStatus":"Blocked"} next={"riskStatus":"Released"}',
    );
    expect(releasedSupportLogs[1].comment).toBe(releasedReason);
    releasedSupportLogs.forEach((row) => trackRow('support_log', row.id));
  });

  test('/compliance/user/:id keeps Save disabled without a reason and changes nothing', async ({ page }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffReady(userId);

    const customer = await createUser({
      tag: 'cmp-risk-status-no-reason',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });

    const beforeUserData = await queryOne<{ riskStatus: string | null }>(
      `SELECT "riskStatus" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    const beforeKycLogs = await queryRows<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog'`,
      [customer.userDataId],
    );
    const beforeSupportLogs = await queryRows<{ id: number }>(
      `SELECT id FROM support_log WHERE "userDataId" = $1 AND type = 'SupportLog'`,
      [customer.userDataId],
    );

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
    await expect(page.locator('#risk-status-value')).toBeVisible({ timeout: 15000 });
    await page.locator('#risk-status-value').selectOption('Blocked');
    await page.locator('#risk-status-reason').fill('   ');

    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();

    const afterUserData = await queryOne<{ riskStatus: string | null }>(
      `SELECT "riskStatus" FROM user_data WHERE id = $1`,
      [customer.userDataId],
    );
    const afterKycLogs = await queryRows<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog'`,
      [customer.userDataId],
    );
    const afterSupportLogs = await queryRows<{ id: number }>(
      `SELECT id FROM support_log WHERE "userDataId" = $1 AND type = 'SupportLog'`,
      [customer.userDataId],
    );
    expect(afterUserData).toEqual(beforeUserData);
    expect(afterKycLogs).toEqual(beforeKycLogs);
    expect(afterSupportLogs).toEqual(beforeSupportLogs);
  });

  for (const riskStatus of ['Suspicious', 'BlockedBuyCrypto', 'BlockedBuyFiat']) {
    test(`/compliance/user/:id sets the risk status ${riskStatus}`, async ({ page }) => {
      const { jwt, userId } = await loginAs('Support');
      await ensureStaffReady(userId);

      const customer = await createUser({
        tag: `cmp-risk-status-${riskStatus.toLowerCase()}`,
        kycLevel: 30,
        completePersonalData: true,
        language: 'EN',
      });
      const reason = `E2E risk status: ${riskStatus}`;

      await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
      await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

      await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
      await page.locator('#risk-status-value').selectOption(riskStatus);
      await page.locator('#risk-status-reason').fill(reason);
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await expect(save).toBeEnabled({ timeout: 15000 });

      const putResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' &&
          new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/riskStatus`,
      );
      await save.click();
      expect((await putResponse).status()).toBe(200);

      await expect(page.getByText(`Risk status set to ${riskStatus}.`, { exact: true })).toBeVisible({
        timeout: 20000,
      });
      await expect(page.getByText('riskStatus', { exact: true }).locator('xpath=following-sibling::td')).toHaveText(
        riskStatus,
        { timeout: 20000 },
      );
      await waitForRow(
        `SELECT id FROM user_data WHERE id = $1 AND "riskStatus" = $2`,
        [customer.userDataId, riskStatus],
        20000,
      );

      const kycLog = await waitForRow<{ id: number; comment: string }>(
        `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog'`,
        [customer.userDataId],
        20000,
      );
      expect(kycLog.comment).toBe(
        `API UserData risk status; result: riskStatus: ${riskStatus}; Editor: E2E Test Staff; Reason: ${reason}`,
      );
      trackRow('kyc_log', kycLog.id);

      const supportLogs = await queryRows<{ id: number; message: string; comment: string | null }>(
        `SELECT id, message, comment FROM support_log WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2`,
        [customer.userDataId, 'E2E Test Staff'],
      );
      expect(supportLogs).toHaveLength(1);
      expect(decryptPii(supportLogs[0].message)).toBe(
        `riskStatus requested previous={"riskStatus":"NA"} next={"riskStatus":"${riskStatus}"}`,
      );
      expect(supportLogs[0].comment).toBe(reason);
      supportLogs.forEach((row) => trackRow('support_log', row.id));
    });
  }

  test('/compliance/user/:id shows the error when the API cannot store the risk status', async ({ page }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffReady(userId);

    const customer = await createUser({
      tag: 'cmp-risk-status-refused',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const reason = 'E2E risk status: refused by the database';

    // Starting state: the database refuses this one account's change, so the real API fails after its audit
    // records, the way a failing database write does in production.
    const constraint = `e2e_risk_status_refused_${customer.userDataId}`;
    await queryRows(
      `ALTER TABLE user_data ADD CONSTRAINT ${constraint} CHECK (id <> ${customer.userDataId} OR "riskStatus" <> 'Suspicious')`,
    );

    try {
      await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
      await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

      await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
      await page.locator('#risk-status-value').selectOption('Suspicious');
      await page.locator('#risk-status-reason').fill(reason);
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await expect(save).toBeEnabled({ timeout: 15000 });

      const putResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' &&
          new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/riskStatus`,
      );
      await save.click();
      const refused = await putResponse;
      expect(refused.status()).toBe(500);
      const refusedBody = (await refused.json()) as { message?: unknown };
      expect(typeof refusedBody.message).toBe('string');

      // The form stays open and shows the API's message; nothing claims the change was made.
      await expect(page.getByText(refusedBody.message as string, { exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.locator('#risk-status-value')).toBeVisible();
      await expect(page.getByText('Risk status set to Suspicious.', { exact: true })).toHaveCount(0);
    } finally {
      await queryRows(`ALTER TABLE user_data DROP CONSTRAINT IF EXISTS ${constraint}`);
    }

    const userData = await queryOne<{ riskStatus: string | null }>(`SELECT "riskStatus" FROM user_data WHERE id = $1`, [
      customer.userDataId,
    ]);
    expect(userData?.riskStatus).toBe('NA');

    const supportLogs = await queryRows<{ id: number; message: string }>(
      `SELECT id, message FROM support_log WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2 ORDER BY id`,
      [customer.userDataId, 'E2E Test Staff'],
    );
    expect(supportLogs.map((row) => decryptPii(row.message))).toEqual([
      'riskStatus requested previous={"riskStatus":"NA"} next={"riskStatus":"Suspicious"}',
      'riskStatus failed ["riskStatus"]',
    ]);
    supportLogs.forEach((row) => trackRow('support_log', row.id));

    const kycLogs = await queryRows<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'RiskStatusLog'`,
      [customer.userDataId],
    );
    expect(kycLogs).toHaveLength(1);
    kycLogs.forEach((row) => trackRow('kyc_log', row.id));
  });
});
