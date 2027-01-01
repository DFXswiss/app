/**
 * Compliance area — overview / display routes + systematic access control.
 *
 * Routes claimed (registry/compliance.ts → this file):
 *   /compliance, /compliance/user/:id, .../kyc-step/:stepId, .../support-issue/:issueId,
 *   /compliance/recommendations/:id, /compliance/scorechain/user/:id,
 *   /compliance/kyc-files, /compliance/kyc-files/details, /compliance/kyc-stats,
 *   /compliance/transactions, /compliance/custody-orders,
 *   /compliance/mros, /compliance/mros/:id, /compliance/recalls,
 *   /compliance/pending-chargebacks, /compliance/pending-merges, /compliance/call-queues,
 *   /compliance/*, /sitemap
 *
 * Write/decision routes live in compliance-cases.spec.ts.
 */

import type { Page, Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import {
  apiGet,
  decryptPii,
  expect,
  extractAppRoutes,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  resolveAppSourcePath,
  required,
  ROLE_WALLET_INDEX,
  test,
  testWallet,
  waitForMatchingRow,
  waitForRow,
  withDb,
} from './fixtures';
import {
  cleanupCreatedData,
  createCallQueueEntry,
  createKycStep,
  createMrosCase,
  createSupportIssue,
  createTransaction,
  createUser,
  trackRow,
} from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import { followSwitch } from './fixtures/follow-switch';
import { deterministicHardwareKey, serveFakeHelper, tokenClaims } from './fixtures/hardware-key';
import { expectStaffPagesClosed } from './fixtures/staff-pages';

test.describe.configure({ mode: 'serial' });

// 1x1 transparent PNG, the same file kyc.spec.ts uploads through the real KYC upload path
const E2E_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SVG_WITH_SCRIPT_BASE64 = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>window.__sec073 = document.domain</script></svg>',
).toString('base64');

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * SEC-073: uploads a real PNG and SVG bytes through the customer's own upload endpoint
 * (PUT /v2/kyc/data/<path>/:stepId with the KYC code). The API only takes PNG/JPEG/JPG/PDF as the
 * declared type, so the SVG bytes are stored under image/png. The open step the endpoint requires is
 * SQL-inserted (reality declaration in docs/test-architecture.md).
 */
async function uploadPngAndSvg(
  userDataId: number,
  stepName: string,
  path: string,
  tag: string,
): Promise<{ name: string }[]> {
  const kycHash = (await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [userDataId]))
    ?.kycHash;
  expect(kycHash, 'customer must have a KYC code').toBeTruthy();

  for (const [fileTag, base64] of [
    [`${tag}-png`, E2E_PNG_BASE64],
    [`${tag}-svg`, SVG_WITH_SCRIPT_BASE64],
  ]) {
    const step = await createKycStep(userDataId, { name: stepName });
    const res = await fetch(`${process.env.E2E_API_URL ?? 'http://api:3000'}/v2/kyc/data/${path}/${step.kycStepId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-kyc-code': kycHash as string },
      body: JSON.stringify({ file: `data:image/png;base64,${base64}`, fileName: `${fileTag}.png` }),
    });
    expect(res.ok, `upload ${fileTag}: ${res.status} ${await res.text()}`).toBe(true);
  }
  const files = await queryRows<{ name: string }>(`SELECT name FROM kyc_file WHERE "userDataId" = $1 ORDER BY id`, [
    userDataId,
  ]);
  expect(files).toHaveLength(2);
  return files;
}

/** Records every blob the page turns into a URL: an app-origin blob URL of the SVG bytes is the hole. */
async function recordCreatedBlobs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const created: Blob[] = [];
    const createObjectURL = URL.createObjectURL.bind(URL);
    (window as unknown as { __sec073Blobs: Blob[] }).__sec073Blobs = created;
    URL.createObjectURL = (object: Blob | MediaSource) => {
      if (object instanceof Blob) created.push(object);
      return createObjectURL(object);
    };
  });
}

async function expectSniffedPngPreview(page: Page, name: string): Promise<void> {
  const image = page.getByRole('img', { name });
  await expect(image).toBeVisible({ timeout: 15000 });
  const src = (await image.getAttribute('src')) as string;
  expect(src).toMatch(/^blob:/);
  expect(await page.evaluate(async (url) => (await (await fetch(url)).blob()).type, src)).toBe('image/png');
}

async function expectSvgDownloadOnly(page: Page, name: string): Promise<void> {
  await expect(page.getByText('No preview for this format, download it instead.')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('img[src^="blob:"], embed[src^="blob:"], iframe, object')).toHaveCount(0);
  const blobHeads = await page.evaluate(() =>
    Promise.all((window as unknown as { __sec073Blobs: Blob[] }).__sec073Blobs.map((blob) => blob.slice(0, 4).text())),
  );
  expect(blobHeads, 'the SVG bytes must never get an app-origin blob URL for the preview').not.toContain('<svg');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toBe(name);
  expect(await page.evaluate(() => (window as unknown as { __sec073?: string }).__sec073)).toBeUndefined();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Raise staff kycLevel so STAFF_KYC_REQUIRED does not block Compliance/Admin API calls. */
async function ensureStaffKycComplete(userId: number): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `UPDATE user_data SET "kycLevel" = 50, firstname = 'E2E', surname = 'Compliance'
       WHERE id = (SELECT "userDataId" FROM "user" WHERE id = $1)`,
      [userId],
    );
  });
}

/**
 * All 26 compliance routes with concrete placeholders for param segments.
 * `:queue` uses a non-enum placeholder — the guard runs before queue validation, so denial
 * still redirects away from the path regardless of whether the queue name is valid.
 */
const ALL_COMPLIANCE_PATHS = [
  '/compliance',
  '/compliance/user/1',
  '/compliance/user/1/kyc-step/1',
  '/compliance/user/1/support-issue/1',
  '/compliance/recommendations/1',
  '/compliance/scorechain/user/1',
  '/compliance/bank-tx/1',
  '/compliance/bank-tx/1/recall',
  '/compliance/bank-tx/1/return',
  '/compliance/kyc-files',
  '/compliance/kyc-files/details',
  '/compliance/kyc-stats',
  '/compliance/transactions',
  '/compliance/custody-orders',
  '/compliance/mros',
  '/compliance/mros/create',
  '/compliance/mros/1',
  '/compliance/recalls',
  '/compliance/pending-chargebacks',
  '/compliance/pending-merges',
  '/compliance/does-not-exist',
  '/compliance/user/1/kyc',
  '/compliance/call-queues',
  '/compliance/call-queues/placeholder-queue',
  '/compliance/call-queues/placeholder-queue/1',
  '/sitemap',
] as const;

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe('Compliance area (overview)', () => {
  // Every page of this file is a staff page: each case is a function of the switch internalPages in the switch set of the
  // run, recorded on it. The API cases hold in both positions.
  test.beforeEach(() => void followSwitch('internalPages'));

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // -------------------------------------------------------------------------
  // Access control (server layer) — the redirect test below only proves the FRONTEND route
  // guard (useUserRoleGuard, driven by the JWT role claim decoded in the browser) sends a plain
  // User away from a compliance screen. That says nothing about the server: if the frontend
  // guard were ever removed while a server-side gap existed, the redirect-only test below would
  // keep passing regardless. Call a guarded compliance endpoint directly with the same denied
  // role and assert the server's own status code, so both layers are covered independently.
  // -------------------------------------------------------------------------

  test('plain User role is denied the underlying compliance API, not just the frontend route', async () => {
    const { jwt } = await loginAs('User');
    let status: number | undefined;
    await apiGet('support/kycFileStats', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/support/kycFileStats must reject a plain User role').toBe(403);
  });

  // Server-layer denial, like the endpoint above: the redirect test only proves the frontend guard, so call the endpoint
  // directly with a plain User role.
  test('plain User role is denied GET support/pending-merges', async () => {
    const { jwt } = await loginAs('User');
    let status: number | undefined;
    await apiGet('support/pending-merges', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/support/pending-merges must reject a plain User role').toBe(403);
  });

  // While the switch is off, these cases prove the pages closed in place of the ones below, which are then not declared,
  // never skipped.
  if (!testSwitch('internalPages')) {
    for (const path of ALL_COMPLIANCE_PATHS) {
      test(`${path} is no page of the app while the switch internalPages is off`, async ({ page }) => {
        await expectStaffPagesClosed(page, 'Admin', [path]);
      });
    }
    return;
  }

  // -------------------------------------------------------------------------
  // Access control — plain User must not see any of the 26 screens
  // -------------------------------------------------------------------------

  test('plain User role is denied all 26 compliance routes', async ({ page }) => {
    const { jwt } = await loginAs('User');

    for (const target of ALL_COMPLIANCE_PATHS) {
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `User role must be redirected away from ${target}`,
          timeout: 15000,
        })
        .not.toBe(normPath(target));
    }
  });

  // -------------------------------------------------------------------------
  // /compliance — search dashboard
  // -------------------------------------------------------------------------

  test('/compliance renders search form and dashboard sections', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-search',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });

    await openScreen(page, '/compliance', jwt);

    await expect(page.getByText('Database search', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox').first()).toBeVisible();
    // Dashboard sections unique to this screen (Pending Reviews always renders ordered rows)
    await expect(page.getByText(/Pending Reviews/)).toBeVisible();
    await expect(page.getByText('Quick links', { exact: true })).toBeVisible();
    await expect(page.getByText('Aktennotiz erstellen', { exact: true })).toBeVisible();

    // Search by userDataId must surface the seeded customer with correct id
    await page.getByRole('textbox').first().fill(String(customer.userDataId));
    await page.getByRole('button', { name: 'Search', exact: true }).click();

    await expect(page.getByText('Matching Entries', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Customers', { exact: true })).toBeVisible();
    await expect(page.getByText(String(customer.userDataId), { exact: true }).first()).toBeVisible();

    // The KYC Level column shows the seeded level (30) in the customer's row
    const customersTable = page.getByText('Customers', { exact: true }).locator('xpath=following::table[1]');
    // thead <th> cells map to ARIA role "cell" in this app, not "columnheader".
    await expect(customersTable.locator('thead').getByText('KYC Level', { exact: true })).toBeVisible();
    const customerRow = customersTable
      .getByRole('row')
      .filter({ hasText: String(customer.userDataId) })
      .first();
    await expect(customerRow.getByRole('cell', { name: '30', exact: true })).toBeVisible();

    // The row has one action, the arrow to the customer; the KYC review and the files download are on that page
    await expect(customerRow.getByRole('button')).toHaveCount(1);
    await customerRow.getByRole('button').click();
    await expect(page).toHaveURL(new RegExp(`/compliance/user/${customer.userDataId}(\\?|$)`));

    const kycButton = page.getByRole('button', { name: 'KYC', exact: true });
    await expect(kycButton).toBeVisible({ timeout: 20000 });
    const downloadResponse = page.waitForResponse(
      (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/v1/userData/download',
    );
    const download = page.waitForEvent('download');
    await kycButton.locator('xpath=following-sibling::*[1]').click();
    const response = await downloadResponse;
    expect(response.request().postDataJSON()).toEqual({ userDataIds: [customer.userDataId] });
    expect(response.ok()).toBe(true);
    expect((await download).suggestedFilename()).toMatch(/\.zip$/);

    await kycButton.click();
    await expect(page).toHaveURL(new RegExp(`/compliance/user/${customer.userDataId}/kyc(\\?|$)`));
  });

  test('/compliance search by transaction id lists the transaction and opens its customer', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-search-tx',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    await queryRows(`UPDATE user_data SET "verifiedName" = $1 WHERE id = $2`, [
      'E2E Verified Name',
      customer.userDataId,
    ]);
    const tx = await createTransaction({
      state: 'completed_buy',
      tag: 'cmp-search-tx',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 1234,
      inputAsset: 'CHF',
    });
    expect(tx.transactionId).toBeTruthy();

    await openScreen(page, '/compliance', jwt);

    await page.getByRole('textbox').first().fill(String(tx.transactionId));
    await page.getByRole('button', { name: 'Search', exact: true }).click();

    await expect(page.getByText('Matching Entries', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Transactions', { exact: true })).toBeVisible();

    const customersTable = page.getByText('Customers', { exact: true }).locator('xpath=following::table[1]');
    const customerRow = customersTable
      .getByRole('row')
      .filter({ hasText: String(customer.userDataId) })
      .first();
    await expect(customerRow).toBeVisible();

    const transactionsTable = page.getByText('Transactions', { exact: true }).locator('xpath=following::table[1]');
    const transactionRow = transactionsTable
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: String(tx.transactionId), exact: true }) })
      .first();
    await expect(transactionRow).toBeVisible();
    const transactionCells = transactionRow.getByRole('cell');
    await expect(transactionCells.nth(0)).toHaveText(String(tx.transactionId));
    await expect(transactionCells.nth(1)).toHaveText(String(customer.userDataId));
    await expect(transactionCells.nth(2)).toHaveText('E2E Verified Name');

    await transactionRow.getByRole('button', { name: 'Customer', exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/compliance/user/${customer.userDataId}(\\?|$)`));
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });
  });

  // -------------------------------------------------------------------------
  // /compliance/transactions
  // -------------------------------------------------------------------------

  test('/compliance/transactions lists seeded transactions with correct values', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-txlist',
      kycLevel: 30,
      completePersonalData: true,
    });
    const amount = 1847;
    const tx = await createTransaction({
      state: 'completed_buy',
      tag: 'cmp-txlist',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount,
      inputAsset: 'CHF',
    });

    // Keep eventDate in the default 3-day window
    await queryRows(`UPDATE transaction SET "eventDate" = $1 WHERE id = $2`, [
      new Date().toISOString(),
      tx.transactionId,
    ]);

    await openScreen(page, '/compliance/transactions', jwt);

    await expect(page.getByText('Created von', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Created bis', { exact: true })).toBeVisible();
    await expect(page.getByText('Nur mit KYC-File', { exact: true })).toBeVisible();
    // Table headers unique to this list
    await expect(page.getByText('AccountId', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('KycFileId', { exact: true }).first()).toBeVisible();

    // Seeded row: locate by transaction id and assert amount (CHF Value) + currency/assets in that row
    const txRow = page.locator('tbody tr', { hasText: String(tx.transactionId) }).first();
    await expect(txRow).toBeVisible({ timeout: 15000 });
    await expect(txRow.getByText(String(customer.userDataId), { exact: true }).first()).toBeVisible();
    // formatChf uses toFixed(2); assets column is the input asset symbol
    await expect(txRow.getByText('1847.00', { exact: true })).toBeVisible();
    await expect(txRow.getByText('CHF', { exact: true }).first()).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // /compliance/user/:id + kyc-step + support-issue
  // -------------------------------------------------------------------------

  test('/compliance/user/:id shows dossier tabs and links to sub-screens', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-user',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const step = await createKycStep(customer.userDataId, {
      name: 'PersonalData',
      status: 'InProgress',
      comment: 'E2E kyc step comment',
    });
    const issue = await createSupportIssue(customer.jwt, {
      tag: 'cmp-user-issue',
      type: 'GenericIssue',
      name: 'E2E compliance support issue',
      message: 'Seeded for compliance user screen',
    });
    const issueId =
      issue.supportIssueId ??
      (await queryOne<{ id: number }>(`SELECT id FROM support_issue WHERE uid = $1`, [issue.uid]))?.id;
    expect(issueId, 'seeded support issue must have a numeric id').toBeTruthy();

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    // UserDataPanel / tab bar unique features
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Personal Data', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Transactions \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /KYC Steps \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Users \(/ })).toBeVisible();
    await expect(page.getByText(String(customer.userDataId)).first()).toBeVisible();

    // KYC Steps tab shows seeded step
    await page.getByRole('button', { name: /KYC Steps \(/ }).click();
    await expect(page.getByText('PersonalData', { exact: true }).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(String(step.kycStepId), { exact: true }).first()).toBeVisible();

    // Direct open of kyc-step sub-route
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc-step/${step.kycStepId}`, jwt);
    await expect(page.getByText(`PersonalData #${step.kycStepId}`, { exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('InProgress', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'View Network', exact: true })).toBeVisible();
    // Info table labels
    await expect(page.getByText('Sequence', { exact: true })).toBeVisible();
    await expect(page.getByText('E2E kyc step comment')).toBeVisible();

    // Support-issue sub-route
    await openScreen(page, `/compliance/user/${customer.userDataId}/support-issue/${issueId}`, jwt);
    await expect(page.getByText('Issue Details', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('UID:', { exact: true })).toBeVisible();
    await expect(page.getByText(issue.uid, { exact: true })).toBeVisible();
    await expect(page.getByText('E2E compliance support issue', { exact: true })).toBeVisible();
    await expect(page.getByText('GenericIssue', { exact: true }).first()).toBeVisible();
  });

  // The clerk moves from one customer to the next inside the page (the referrer's link), so the page stays the same one:
  // the API's answer for the first customer is held back until the second one is open, and then it is lost.
  test('/compliance/user/:id keeps the files download of a customer apart from the next customer', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    const newCustomer = (tag: string) => createUser({ tag, kycLevel: 30, completePersonalData: true, language: 'EN' });
    const customer = await newCustomer('cmp-download');
    const referrer = await newCustomer('cmp-download-ref');
    const refCode = `${String(referrer.userId).padStart(6, '9').slice(-6, -3)}-${String(referrer.userId).slice(-3)}`;
    await queryRows(`UPDATE "user" SET ref = $1 WHERE id = $2`, [refCode, referrer.userId]);
    await queryRows(`UPDATE "user" SET "usedRef" = $1 WHERE id = $2`, [refCode, customer.userId]);

    let lose: () => void = () => undefined;
    const lost = new Promise<void>((resolve) => (lose = resolve));
    await page.route(
      (url) => url.pathname === '/v1/userData/download',
      async (route) => {
        const body = route.request().postDataJSON() as { userDataIds?: number[] } | null;
        if (body?.userDataIds?.[0] !== customer.userDataId) return route.fallback();
        await lost;
        return route.abort();
      },
    );
    const isDownloadOf = (request: Request, userDataId: number): boolean =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/v1/userData/download' &&
      (request.postDataJSON() as { userDataIds: number[] }).userDataIds[0] === userDataId;
    const downloadButton = page
      .getByRole('button', { name: 'KYC', exact: true })
      .locator('xpath=following-sibling::*[1]');
    const failure = page.getByText(
      'Something went wrong. Please try again. If the issue persists please reach out to our support.',
      { exact: true },
    );

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);
    const heldRequest = page.waitForRequest((request) => isDownloadOf(request, customer.userDataId));
    await downloadButton.click();
    await heldRequest;

    await page.getByRole('button', { name: new RegExp(`#${referrer.userDataId} \\(${refCode}\\)$`) }).click();
    await expect(page).toHaveURL(new RegExp(`/compliance/user/${referrer.userDataId}(\\?|$)`));
    const answer = page.waitForResponse((response) => isDownloadOf(response.request(), referrer.userDataId));
    const download = page.waitForEvent('download');
    await downloadButton.click();
    expect((await answer).ok()).toBe(true);
    expect((await download).suggestedFilename()).toMatch(/\.zip$/);

    const lostRequest = page.waitForEvent('requestfailed', (request) => isDownloadOf(request, customer.userDataId));
    lose();
    await lostRequest;
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/compliance/user/${customer.userDataId}(\\?|$)`));
    await expect(failure).toBeVisible({ timeout: 15000 });
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/compliance/user/${referrer.userDataId}(\\?|$)`));
    await expect(downloadButton).toBeVisible();
    await expect(failure).toHaveCount(0);
  });

  // A route id that is no number (a link built from an undefined id) used to reach the API as GET /v1/support/NaN.
  test('/compliance/user/:id with a non-numeric id shows Invalid ID and sends no support request', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    const supportPaths: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/v1\/support\/(NaN|undefined|abc)(\/|$)/.test(path)) supportPaths.push(path);
    });

    for (const id of ['NaN', 'undefined', 'abc']) {
      await openScreen(page, `/compliance/user/${id}`, jwt);
      await expect(page.getByText('Invalid ID', { exact: true })).toBeVisible({ timeout: 15000 });
    }

    expect(supportPaths, 'no support request may carry a non-numeric id').toEqual([]);
  });

  test('/compliance/user/:id previews a real PNG and offers uploaded SVG bytes only for download (SEC-073)', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    const customer = await createUser({ tag: 'cmp-file', kycLevel: 30, completePersonalData: true, language: 'EN' });
    const [png, svg] = await uploadPngAndSvg(customer.userDataId, 'AdditionalDocuments', 'additional', 'cmp-file');

    await recordCreatedBlobs(page);
    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await page.getByRole('cell', { name: png.name, exact: true }).click();
    await expectSniffedPngPreview(page, png.name);

    await page.getByRole('cell', { name: svg.name, exact: true }).click();
    await expectSvgDownloadOnly(page, svg.name);
  });

  test('/compliance/user/:id/kyc previews a real PNG and offers uploaded SVG bytes only for download (SEC-073)', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    const customer = await createUser({
      tag: 'cmp-review-file',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    // The residence-permit upload stores the file as ResidencePermit, which the review screen lists on that tab
    const [png, svg] = await uploadPngAndSvg(customer.userDataId, 'ResidencePermit', 'residence', 'cmp-review-file');

    await recordCreatedBlobs(page);
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /^Aufenthaltsbewilligung/ }).click();

    await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(png.name)}`) }).click();
    await expectSniffedPngPreview(page, png.name);

    await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(svg.name)}`) }).click();
    await expectSvgDownloadOnly(page, svg.name);
  });

  test('/compliance/user/:id/kyc saves the Freigabe and shows the generated onboarding PDF through the byte check (SEC-073)', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    const customer = await createUser({
      tag: 'cmp-freigabe',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const step = await createKycStep(customer.userDataId, { name: 'DfxApproval', status: 'InternalReview' });
    // Completing the step gives the customer's user the next numeric ref, which the API derives from
    // the highest existing one; a fresh stack has none, so seed one on a separate user if needed.
    const refHolder = await createUser({ tag: 'cmp-freigabe-ref', kycLevel: 0, language: 'EN' });
    await queryRows(
      `UPDATE "user" SET ref = '000-000' WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM "user" WHERE ref ~ '^[0-9]{3}-[0-9]{3}$')`,
      [refHolder.userId],
    );

    await recordCreatedBlobs(page);
    await openScreen(page, `/compliance/user/${customer.userDataId}/kyc`, jwt);
    await page.getByRole('button', { name: /^Freigabe/ }).click();
    await expect(page.getByText('GwG Kunden Onboarding')).toBeVisible({ timeout: 15000 });

    await page.locator('tr', { hasText: 'Finaler Entscheid:' }).locator('select').selectOption('Akzeptiert');
    const pdfResponse = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname.endsWith(`/support/${customer.userDataId}/onboarding-pdf`),
    );
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    const { fileName } = (await (await pdfResponse).json()) as { fileName: string };

    // The generated PDF opens in the preview through createFilePreview: an <embed> of a blob the
    // bytes identified as a PDF, never one typed by a declared content type.
    await expect(page.getByRole('heading', { name: fileName })).toBeVisible({ timeout: 15000 });
    const embed = page.locator('embed[type="application/pdf"]');
    await expect(embed).toHaveCount(1);
    const src = ((await embed.getAttribute('src')) as string).split('#')[0];
    expect(src).toMatch(/^blob:/);
    const blob = await page.evaluate(async (url) => {
      const pdf = await (await fetch(url)).blob();
      return { type: pdf.type, head: await pdf.slice(0, 5).text() };
    }, src);
    expect(blob).toEqual({ type: 'application/pdf', head: '%PDF-' });

    await waitForRow(`SELECT id FROM kyc_step WHERE id = $1 AND status = 'Completed'`, [step.kycStepId], 15000);
  });

  test('/compliance/user/:id lets Support grant and revoke provisional approval and VIP access', async ({ page }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-account-access',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByText('Provisional approval: off', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('VIP: off', { exact: true })).toBeVisible();

    const grantResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}/provisionalApproval`,
    );
    await page.getByRole('button', { name: 'Grant', exact: true }).click();
    expect((await grantResponsePromise).status()).toBe(200);
    await expect(page.getByText('Provisional approval: on', { exact: true })).toBeVisible();
    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND "provisionalApprovalDate" IS NOT NULL`,
      [customer.userDataId],
      15000,
    );

    const setVipResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}/vip`,
    );
    await page.getByRole('button', { name: 'Set VIP', exact: true }).click();
    expect((await setVipResponsePromise).status()).toBe(200);
    await expect(page.getByText('VIP: on', { exact: true })).toBeVisible();
    await waitForRow(`SELECT id FROM "user" WHERE id = $1 AND role = 'VIP'`, [customer.userId], 15000);

    const revokeResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}/provisionalApproval`,
    );
    await page.getByRole('button', { name: 'Revoke', exact: true }).click();
    expect((await revokeResponsePromise).status()).toBe(200);
    await expect(page.getByText('Provisional approval: off', { exact: true })).toBeVisible();
    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND "provisionalApprovalDate" IS NULL`,
      [customer.userDataId],
      15000,
    );

    const removeVipResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/support/${customer.userDataId}/vip`,
    );
    await page.getByRole('button', { name: 'Remove VIP', exact: true }).click();
    expect((await removeVipResponsePromise).status()).toBe(200);
    await expect(page.getByText('VIP: off', { exact: true })).toBeVisible();
    await waitForRow(`SELECT id FROM "user" WHERE id = $1 AND role = 'User'`, [customer.userId], 15000);
  });

  test('/compliance/user/:id lets Admin edit personal data and the KYC status and logs the change', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-user-data-edit',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const newMail = `e2e-edit-${Date.now()}@example.com`;
    const newStreet = 'E2E Editstrasse';
    const reason = `e2e edit ${Date.now()}`;

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByText('Personal Data', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();

    await page.getByLabel('mail', { exact: true }).fill(newMail);
    await page.getByLabel('street', { exact: true }).fill(newStreet);
    await page.getByLabel('kycStatus', { exact: true }).selectOption('Rejected');
    await page.getByLabel('Reason', { exact: true }).fill(reason);

    const mutationResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/operatorMutation`,
    );

    await page.getByRole('button', { name: 'Save', exact: true }).click();

    expect((await mutationResponsePromise).status()).toBe(200);

    await expect(page.getByRole('button', { name: 'Edit personal data', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(newMail, { exact: true })).toBeVisible();

    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND mail = $2 AND street = $3 AND "kycStatus" = 'Rejected'`,
      [customer.userDataId, newMail, newStreet],
      15000,
    );
    await waitForRow(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'ManualLog'
         AND comment LIKE $2 AND comment LIKE $3 AND comment LIKE $4 AND comment LIKE $5`,
      [
        customer.userDataId,
        '%API UserData operator mutation%',
        '%Editor: %',
        `%comment: ${reason}%`,
        `%"mail":"${newMail}"%`,
      ],
      15000,
    );
  });

  test('/compliance/user/:id lets Compliance edit mail and address without the names and logs the change', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-user-data-edit-compliance',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const newMail = `e2e-edit-compliance-${Date.now()}@example.com`;
    const newStreet = 'E2E Compliance Strasse';
    const reason = `e2e compliance edit ${Date.now()}`;

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByText('Personal Data', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();

    await expect(page.getByLabel('mail', { exact: true })).toBeVisible();
    await expect(page.getByLabel('street', { exact: true })).toBeVisible();
    await expect(page.getByLabel('firstname', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('surname', { exact: true })).toHaveCount(0);

    await page.getByLabel('mail', { exact: true }).fill(newMail);
    await page.getByLabel('street', { exact: true }).fill(newStreet);
    await page.getByLabel('Reason', { exact: true }).fill(reason);

    const mutationResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/operatorMutation`,
    );

    await page.getByRole('button', { name: 'Save', exact: true }).click();

    expect((await mutationResponsePromise).status()).toBe(200);

    await expect(page.getByRole('button', { name: 'Edit personal data', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(newMail, { exact: true })).toBeVisible();

    // The two editable fields landed, and the names the Compliance role never sent stayed as seeded.
    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND mail = $2 AND street = $3
         AND firstname = 'E2E' AND surname = 'Tester'`,
      [customer.userDataId, newMail, newStreet],
      15000,
    );
    await waitForRow(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'ManualLog'
         AND comment LIKE $2 AND comment LIKE $3 AND comment LIKE $4 AND comment LIKE $5
         AND comment NOT LIKE '%"firstname"%' AND comment NOT LIKE '%"surname"%'`,
      [
        customer.userDataId,
        '%API UserData operator mutation%',
        '%Editor: E2E Test Staff%',
        `%comment: ${reason}%`,
        `%"mail":"${newMail}"%`,
      ],
      15000,
    );
  });

  test('/compliance/user/:id refuses an invalid mail in the personal data edit form', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-user-data-edit-invalid',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();
    await page.getByLabel('mail', { exact: true }).fill('not-an-email');
    await page.getByLabel('Reason', { exact: true }).fill('Invalid mail check');

    await expect(page.getByText('mail is not a valid e-mail address', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  });

  // Starting state: an organization account with its linked organization row. Customers create both
  // through the KYC contact-data step; that step is not what these tests are about, so the rows are seeded.
  async function createOrganizationCustomer(tag: string): Promise<{ userDataId: number; organizationId: number }> {
    const customer = await createUser({ tag, kycLevel: 30, completePersonalData: true, language: 'EN' });
    const organizationId = await withDb(async (client) => {
      const { rows } = await client.query<{ id: number; countryId: number }>(
        `INSERT INTO organization (name, street, "houseNumber", zip, location, "countryId")
         SELECT 'E2E Org AG', 'Org Street', '1', '3000', 'Bern', id FROM country WHERE symbol = 'CH'
         RETURNING id`,
      );
      await client.query(`UPDATE user_data SET "accountType" = 'Organization', "organizationId" = $2 WHERE id = $1`, [
        customer.userDataId,
        rows[0].id,
      ]);
      return rows[0].id;
    });
    trackRow('organization', organizationId);
    return { userDataId: customer.userDataId, organizationId };
  }

  test('/compliance/user/:id lets Admin edit the organization data and logs the change', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffKycComplete(userId);

    const customer = await createOrganizationCustomer('cmp-organization-edit');
    const newName = `E2E Renamed Org ${Date.now()} AG`;
    const reason = `e2e organization edit ${Date.now()}`;
    const germany = required(
      await queryOne<{ id: number }>(`SELECT id FROM country WHERE symbol = 'DE'`),
      'country DE in the stack database',
    );

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByText('Organization Data', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();

    const form = page.getByTestId('organization-edit-form');
    await expect(form.getByLabel('name', { exact: true })).toHaveValue('E2E Org AG');
    await form.getByLabel('name', { exact: true }).fill(newName);
    await form.getByLabel('zip', { exact: true }).fill('3011');
    await form.getByLabel('country', { exact: true }).selectOption(String(germany.id));
    await form.getByLabel('Reason', { exact: true }).fill(reason);

    const mutationResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/operatorMutation`,
    );

    await form.getByRole('button', { name: 'Save', exact: true }).click();

    expect((await mutationResponsePromise).status()).toBe(200);

    await expect(page.getByRole('button', { name: 'Edit organization data', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(newName, { exact: true })).toBeVisible();
    await expect(page.getByText('3011 Bern', { exact: true })).toBeVisible();

    // The linked organization row changed in the requested columns only, and the account kept its type.
    await waitForRow(
      `SELECT o.id FROM organization o JOIN user_data u ON u."organizationId" = o.id
         WHERE u.id = $1 AND o.id = $2 AND o.name = $3 AND o.zip = '3011' AND o."countryId" = $4
           AND o.street = 'Org Street' AND o."houseNumber" = '1' AND o.location = 'Bern'
           AND u."accountType" = 'Organization'`,
      [customer.userDataId, customer.organizationId, newName, germany.id],
      15000,
    );
    await waitForRow(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'ManualLog'
         AND comment LIKE $2 AND comment LIKE $3 AND comment LIKE $4 AND comment LIKE $5`,
      [
        customer.userDataId,
        '%API UserData operator mutation%',
        '%Editor: %',
        `%comment: ${reason}%`,
        `%"organizationName":"${newName}"%`,
      ],
      15000,
    );
    // support_log.message is stored encrypted, so the request record is read back and decrypted here.
    const requestRecords = (
      await queryRows<{ message: string }>(`SELECT message FROM support_log WHERE "userDataId" = $1`, [
        customer.userDataId,
      ])
    )
      .map((row) => decryptPii(row.message))
      .filter((message) => message.startsWith('operatorMutation requested '));
    expect(requestRecords).toHaveLength(1);
    const [, previous, next] = /^operatorMutation requested previous=(.*) next=(.*)$/.exec(requestRecords[0]) ?? [];
    expect(JSON.parse(previous)).toMatchObject({
      organizationRow: { id: customer.organizationId, name: 'E2E Org AG', zip: '3000' },
    });
    expect(JSON.parse(next)).toEqual({
      organizationName: newName,
      organizationZip: '3011',
      organizationCountryId: germany.id,
    });
  });

  test('/compliance/user/:id refuses to clear a field in the organization data edit form', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffKycComplete(userId);

    const customer = await createOrganizationCustomer('cmp-organization-edit-invalid');

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();
    const form = page.getByTestId('organization-edit-form');
    await form.getByLabel('name', { exact: true }).fill('');
    await form.getByLabel('Reason', { exact: true }).fill('Clearing the name');

    await expect(form.getByText('name cannot be cleared', { exact: true })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await waitForRow(`SELECT id FROM organization WHERE id = $1 AND name = 'E2E Org AG'`, [customer.organizationId]);
  });

  test('/compliance/user/:id lets Compliance edit the organization address but not its name', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createOrganizationCustomer('cmp-organization-edit-compliance');
    const reason = `e2e compliance organization edit ${Date.now()}`;

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByText('E2E Org AG', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();

    const form = page.getByTestId('organization-edit-form');
    const name = form.getByLabel('name', { exact: true });
    await expect(name).toHaveValue('E2E Org AG');
    await expect(name).toHaveAttribute('readonly', '');
    await expect(name).not.toBeEditable();
    await form.getByLabel('street', { exact: true }).fill('Neugasse');
    await form.getByLabel('zip', { exact: true }).fill('3011');
    await form.getByLabel('Reason', { exact: true }).fill(reason);

    const mutationResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${customer.userDataId}/operatorMutation`,
    );

    await form.getByRole('button', { name: 'Save', exact: true }).click();

    const mutationResponse = await mutationResponsePromise;
    expect(mutationResponse.status()).toBe(200);
    // The name is never part of a Compliance request.
    expect(mutationResponse.request().postDataJSON()).toEqual({
      organizationStreet: 'Neugasse',
      organizationZip: '3011',
      comment: reason,
    });

    await expect(page.getByRole('button', { name: 'Edit organization data', exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('3011 Bern', { exact: true })).toBeVisible();

    // The linked organization row changed in the requested columns only; its name stayed.
    await waitForRow(
      `SELECT o.id FROM organization o JOIN user_data u ON u."organizationId" = o.id
         WHERE u.id = $1 AND o.id = $2 AND o.name = 'E2E Org AG' AND o.street = 'Neugasse' AND o.zip = '3011'
           AND o."houseNumber" = '1' AND o.location = 'Bern' AND u."accountType" = 'Organization'`,
      [customer.userDataId, customer.organizationId],
      15000,
    );
    await waitForRow(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'ManualLog'
         AND comment LIKE $2 AND comment LIKE $3 AND comment LIKE $4`,
      [
        customer.userDataId,
        '%API UserData operator mutation%',
        `%comment: ${reason}%`,
        '%"organizationStreet":"Neugasse"%',
      ],
      15000,
    );
  });

  test('/compliance/user/:id lets Compliance merge two accounts with a reason and logs it on both', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    // The kept account needs the higher KYC level; the form and the API both refuse the other way round.
    const master = await createUser({
      tag: 'cmp-merge-master',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const slave = await createUser({
      tag: 'cmp-merge-slave',
      kycLevel: 20,
      completePersonalData: true,
      language: 'EN',
    });
    // The merge keeps the master's mail; only a master without one takes the other account's mail.
    const masterMail = (
      await queryOne<{ mail: string }>(`SELECT mail FROM user_data WHERE id = $1`, [master.userDataId])
    )?.mail;
    const slaveMail = (await queryOne<{ mail: string }>(`SELECT mail FROM user_data WHERE id = $1`, [slave.userDataId]))
      ?.mail;
    expect(masterMail, 'seeded master must have a mail').toBeTruthy();
    expect(slaveMail, 'seeded slave must have a mail').toBeTruthy();
    expect(masterMail).not.toBe(slaveMail);
    const reason = `e2e merge ${Date.now()}`;

    await openScreen(page, `/compliance/user/${master.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Merge accounts', exact: true }).click();
    await page.locator('#account-merge-other-id').fill(String(slave.userDataId));
    await page.getByRole('button', { name: 'Load', exact: true }).click();

    await expect(page.getByText('Other account', { exact: true })).toBeVisible({ timeout: 15000 });
    const mergeTable = page.locator('table').filter({ has: page.getByText('This account', { exact: true }) });
    await expect(mergeTable.getByRole('cell', { name: String(master.userDataId), exact: true })).toBeVisible();
    await expect(mergeTable.getByRole('cell', { name: String(slave.userDataId), exact: true })).toBeVisible();
    await expect(page.getByRole('radio', { name: `Keep this account (${master.userDataId})` })).toBeChecked();
    await expect(page.getByRole('radio', { name: `Keep other account (${slave.userDataId})` })).not.toBeChecked();

    await page.locator('#account-merge-reason').fill(reason);
    const mergeButton = page.getByRole('button', { name: 'Merge', exact: true });
    await expect(mergeButton).toBeEnabled({ timeout: 15000 });
    // The account that stays keeps its own mail, so the preview shows the master's mail.
    await expect(page.getByText(`Mail after merge: ${masterMail}`, { exact: true })).toBeVisible();

    const mergeResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/userData/${master.userDataId}/operatorMerge`,
    );
    await mergeButton.click();
    expect((await mergeResponsePromise).status()).toBe(200);

    // The kept account is the one on screen, so the panel reloads it and the form closes.
    await expect(page.locator('#account-merge-other-id')).toHaveCount(0, { timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Merge accounts', exact: true })).toBeVisible({ timeout: 20000 });

    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND status = 'Merged'`, [slave.userDataId], 20000);

    // The merge keeps the master's mail instead of taking the merged account's one.
    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND mail = $2`, [master.userDataId, masterMail], 20000);

    // kyc_log.comment/result and support_log.message are stored encrypted, so they are matched after decryption.
    for (const userDataId of [master.userDataId, slave.userDataId]) {
      const kycLog = await waitForMatchingRow<{ id: number; comment: string | null; result: string | null }>(
        `SELECT id, comment, result FROM kyc_log WHERE "userDataId" = $1 AND type = 'MergeLog' ORDER BY id DESC`,
        [userDataId],
        (row) => Boolean(decryptPii(row.result)?.includes('clerk=E2E Test Staff')),
        20000,
      );
      expect(decryptPii(kycLog.comment)).toContain(reason);
      trackRow('kyc_log', kycLog.id);
    }

    for (const userDataId of [master.userDataId, slave.userDataId]) {
      const supportLog = await waitForMatchingRow<{ id: number; message: string | null; comment: string | null }>(
        `SELECT id, message, comment FROM support_log
         WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2 ORDER BY id DESC`,
        [userDataId, 'E2E Test Staff'],
        (row) => Boolean(decryptPii(row.message)?.startsWith('operatorMerge applied')),
        20000,
      );
      expect(supportLog.comment).toBe(reason);
      trackRow('support_log', supportLog.id);
    }
  });

  test('/compliance/user/:id merges accounts with different verified names after the clerk confirms it', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    const master = await createUser({
      tag: 'cmp-merge-name-master',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const slave = await createUser({
      tag: 'cmp-merge-name-slave',
      kycLevel: 20,
      completePersonalData: true,
      language: 'EN',
    });
    const keptName = 'E2E Anna Maria Muster';
    const droppedName = 'E2E A.M. Muster';
    await queryRows('UPDATE user_data SET "verifiedName" = $1 WHERE id = $2', [keptName, master.userDataId]);
    await queryRows('UPDATE user_data SET "verifiedName" = $1 WHERE id = $2', [droppedName, slave.userDataId]);
    const bodies: unknown[] = [];
    const mergePath = `/v1/userData/${master.userDataId}/operatorMerge`;
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === mergePath) {
        bodies.push(request.postDataJSON());
      }
    });
    const reason = `e2e name mismatch ${Date.now()}`;
    await openScreen(page, `/compliance/user/${master.userDataId}`, jwt);
    await page.getByRole('button', { name: 'Merge accounts', exact: true }).click();
    await page.locator('#account-merge-other-id').fill(String(slave.userDataId));
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.getByText(`Verified name after merge: ${keptName}`, { exact: true })).toBeVisible();
    await page.locator('#account-merge-reason').fill(reason);
    const mergeButton = page.getByRole('button', { name: 'Merge', exact: true });
    const refused = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === mergePath &&
        response.status() === 400,
    );
    await mergeButton.click();
    await refused;
    await expect(page.getByTestId('account-merge-name-mismatch')).toHaveText(
      `The verified names differ: account ${master.userDataId} «${keptName}», account ${slave.userDataId} «${droppedName}».`,
    );
    await expect(mergeButton).toBeDisabled();
    await page
      .getByLabel(
        `Both accounts belong to the same person. The account that stays (${master.userDataId}) keeps the verified name «${keptName}».`,
      )
      .check();
    await expect(mergeButton).toBeEnabled();
    const accepted = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === mergePath &&
        response.status() === 200,
    );
    await mergeButton.click();
    await accepted;
    expect(bodies).toEqual([
      { slaveId: slave.userDataId, comment: reason },
      { slaveId: slave.userDataId, comment: reason, acceptNameMismatch: true },
    ]);
    await expect(page.locator('#account-merge-other-id')).toHaveCount(0, { timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Merge accounts', exact: true })).toBeVisible();
    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND status = 'Merged'`, [slave.userDataId], 20000);
    await waitForRow(
      `SELECT id FROM user_data WHERE id = $1 AND "verifiedName" = $2`,
      [master.userDataId, keptName],
      20000,
    );
    for (const userDataId of [master.userDataId, slave.userDataId]) {
      const supportLog = await waitForMatchingRow<{ id: number; message: string | null }>(
        `SELECT id, message FROM support_log
         WHERE "userDataId" = $1 AND type = 'SupportLog' AND clerk = $2 ORDER BY id DESC`,
        [userDataId, 'E2E Test Staff'],
        (row) => {
          const message = decryptPii(row.message);
          return Boolean(
            message?.startsWith('operatorMerge requested') &&
            message.includes(`verifiedNameMismatchAccepted kept="${keptName}" dropped="${droppedName}"`),
          );
        },
        20000,
      );
      trackRow('support_log', supportLog.id);
    }
  });

  test('/compliance/user/:id refuses to keep the account with the lower KYC level', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const master = await createUser({
      tag: 'cmp-merge-low-kyc',
      kycLevel: 20,
      completePersonalData: true,
      language: 'EN',
    });
    const higher = await createUser({
      tag: 'cmp-merge-high-kyc',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });

    const mergeRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/operatorMerge')) {
        mergeRequests.push(request.url());
      }
    });

    await openScreen(page, `/compliance/user/${master.userDataId}`, jwt);
    await expect(page.getByText('UserData', { exact: true }).first()).toBeVisible({ timeout: 20000 });

    await page.getByRole('button', { name: 'Merge accounts', exact: true }).click();
    await page.locator('#account-merge-other-id').fill(String(higher.userDataId));
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.getByText('Other account', { exact: true })).toBeVisible({ timeout: 15000 });

    // The form preselects the account with the higher level; picking the lower one must be refused.
    await expect(page.getByRole('radio', { name: `Keep other account (${higher.userDataId})` })).toBeChecked();
    await page.getByRole('radio', { name: `Keep this account (${master.userDataId})` }).check();
    await page.locator('#account-merge-reason').fill('Keep the lower level account');

    await expect(
      page.getByText(
        `The account that stays (${master.userDataId}) has KYC level 20; the other account has 30. ` +
          'Keep the account with the higher KYC level.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Merge', exact: true })).toBeDisabled();
    expect(mergeRequests).toEqual([]);
  });

  test('/compliance/user/:id hides account access toggles after onboarding is complete', async ({ page }) => {
    const { jwt, userId } = await loginAs('Support');
    await ensureStaffKycComplete(userId);
    const customer = await createUser({
      tag: 'cmp-account-access-complete',
      kycLevel: 50,
      completePersonalData: true,
      language: 'EN',
    });

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByText(/^Provisional approval:/)).toHaveCount(0);
    await expect(page.getByText(/^VIP:/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Grant|Revoke|Set VIP|Remove VIP)$/ })).toHaveCount(0);
  });

  test('/compliance/user/:id resets a pending recommendation and persists the step and the KYC log', async ({
    page,
  }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({
      tag: 'cmp-reset',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const step = await createKycStep(customer.userDataId, {
      name: 'Recommendation',
      status: 'InternalReview',
    });
    const reason = `e2e reset ${Date.now()}`;

    await openScreen(page, `/compliance/user/${customer.userDataId}`, jwt);

    await expect(page.getByRole('heading', { name: 'Recommendation (1)' })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Reset', exact: true }).click();

    const reasonInput = page.locator('#recommendation-reset-reason');
    await reasonInput.fill(reason);
    const resetForm = page.locator('div.mt-2.flex.flex-col').filter({ has: reasonInput });
    const save = resetForm.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled({ timeout: 15000 });
    await save.click();

    await expect(
      page.getByText(
        'The request was reset. The customer gets a new Recommendation step the next time they open the KYC.',
      ),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Reset', exact: true })).toHaveCount(0);
    await expect(page.getByText('Canceled', { exact: true }).first()).toBeVisible();

    await waitForMatchingRow<{ id: number; comment: string | null }>(
      `SELECT id, comment FROM kyc_step WHERE id = $1 AND status = 'Canceled'`,
      [step.kycStepId],
      (row) => decryptPii(row.comment) === `Reset: ${reason}`,
      15000,
    );
    await waitForRow(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'ManualLog' AND comment LIKE $2`,
      [customer.userDataId, `%comment: Reset: ${reason}%`],
      15000,
    );
  });

  // -------------------------------------------------------------------------
  // /compliance/recommendations/:id
  // -------------------------------------------------------------------------

  test('/compliance/recommendations/:id renders graph shell for a user', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({ tag: 'cmp-rec', kycLevel: 30, completePersonalData: true });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, `/compliance/recommendations/${customer.userDataId}`, jwt);

    // Stats bar unique to the recommendation network screen
    await expect(page.getByText(/Nodes:/)).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/Edges:/)).toBeVisible();
    await expect(page.getByText('Current user', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Click a node to show details and load its connections', { exact: true }),
    ).toBeVisible();

    expect(pageErrors, `uncaught pageerror on recommendations empty graph: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/scorechain/user/:id
  // -------------------------------------------------------------------------

  test('/compliance/scorechain/user/:id renders empty screenings list without crash', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({ tag: 'cmp-score', kycLevel: 30, completePersonalData: true });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, `/compliance/scorechain/user/${customer.userDataId}`, jwt);

    await expect(page.getByText(new RegExp(`Screenings for user\\s*#${customer.userDataId}`))).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('No screenings found', { exact: true })).toBeVisible();

    expect(pageErrors, `uncaught pageerror on scorechain empty: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/kyc-files + details
  // -------------------------------------------------------------------------

  test('/compliance/kyc-files and /details render table headers (empty ok)', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, '/compliance/kyc-files', jwt);

    await expect(page.getByText('AccountId', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Id', { exact: true }).first()).toBeVisible();
    // Empty or populated — both valid; empty must not crash
    const emptyOrRows = page
      .getByText('No entries found', { exact: true })
      .or(page.locator('tbody tr').first())
      .first();
    await expect(emptyOrRows.first()).toBeVisible();

    await openScreen(page, '/compliance/kyc-files/details', jwt);

    await expect(page.getByText('Domizil Vertragspartei', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Eröffnungsdatum', { exact: true })).toBeVisible();
    await expect(page.getByText('Sitzgesellschaft', { exact: true })).toBeVisible();
    await expect(page.getByText('Status', { exact: true }).first()).toBeVisible();

    expect(pageErrors, `uncaught pageerror on kyc-files: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // A customer's name reaches the compliance CSV exports. A spreadsheet must read it as text: a leading
  // = becomes '=, embedded quotes are doubled, and a missing value stays a plain dash.
  test('compliance CSV exports write a formula-like customer name as text', async ({ page }) => {
    test.setTimeout(120000);
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const name = `=HYPERLINK("http://example.com","e2e-csv-${randomUUID().slice(0, 8)}")`;
    const escaped = `"'${name.replace(/"/g, '""')}"`;
    const customer = await createUser({ tag: 'cmp-csv', kycLevel: 30, completePersonalData: true });
    const kycFileId = await withDb(async (client) => {
      const { rows } = await client.query<{ id: number }>(
        `UPDATE user_data
         SET "kycFileId" = (SELECT COALESCE(MAX("kycFileId"), 0) + 1 FROM user_data),
             "verifiedName" = $1, "amlListAddedDate" = NOW(), "amlListExpiredDate" = NULL
         WHERE id = $2 RETURNING "kycFileId" AS id`,
        [name, customer.userDataId],
      );
      return rows[0].id;
    });
    const tx = await createTransaction({
      state: 'completed_buy',
      tag: 'cmp-csv',
      userId: customer.userId,
      userDataId: customer.userDataId,
      jwt: customer.jwt,
      amount: 100,
      inputAsset: 'CHF',
    });
    await queryRows(`UPDATE transaction SET "eventDate" = $1 WHERE id = $2`, [
      new Date().toISOString(),
      tx.transactionId,
    ]);

    async function exportedCsv(path: string, rowText: string): Promise<string> {
      await openScreen(page, path, jwt);
      await expect(page.locator('tbody tr', { hasText: rowText }).first()).toBeVisible({ timeout: 20000 });
      const download = page.waitForEvent('download', { timeout: 30000 });
      await page.getByTitle('Export CSV').click();
      return readFileSync(required(await (await download).path(), 'CSV download must be saved'), 'utf8');
    }

    const list = await exportedCsv('/compliance/kyc-files', name);
    const listRow = required(
      list.split('\n').find((line) => line.startsWith(`"${kycFileId}","${customer.userDataId}",`)),
      'the KYC file list export must hold the seeded file',
    );
    // Columns: KycFileId, AccountId, Type, Name — the name is the last cell.
    expect(listRow.endsWith(`,${escaped}`)).toBe(true);

    const details = await exportedCsv('/compliance/kyc-files/details', name);
    const detailsRow = required(
      details.split('\n').find((line) => line.startsWith(`"${kycFileId}","${customer.userDataId}",`)),
      'the KYC file details export must hold the seeded file',
    );
    expect(detailsRow).toContain(`,${escaped},"open",`);
    // The closing date is missing: a plain dash, not a neutralized '-.
    expect(detailsRow).toContain(',"-",');
    expect(detailsRow).not.toContain(`"'-"`);

    const transactions = await exportedCsv('/compliance/transactions', String(tx.transactionId));
    const txRow = required(
      transactions.split('\n').find((line) => line.startsWith(`"${tx.transactionId}",`)),
      'the transaction list export must hold the seeded transaction',
    );
    expect(txRow).toContain(`,"${customer.userDataId}","${kycFileId}",${escaped},`);
  });

  // -------------------------------------------------------------------------
  // /compliance/kyc-stats
  // -------------------------------------------------------------------------

  test('/compliance/kyc-stats renders yearly statistics table', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    await openScreen(page, '/compliance/kyc-stats', jwt);

    await expect(page.getByText('As of 31.12.:', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('KYC files managed on 01.01.xxxx', { exact: true })).toBeVisible();
    await expect(page.getByText('KYC files managed on 31.12.20xx', { exact: true })).toBeVisible();
    await expect(page.getByText('Internal: Highest KYC file number', { exact: true })).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // /compliance/custody-orders (Admin only)
  // -------------------------------------------------------------------------

  test('/compliance/custody-orders renders table for Admin (empty ok)', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffKycComplete(userId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, '/compliance/custody-orders', jwt);

    await expect(page.getByText('Type', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('UserData ID', { exact: true })).toBeVisible();
    await expect(page.getByText('User Name', { exact: true })).toBeVisible();
    await expect(page.getByText('Actions', { exact: true })).toBeVisible();
    // Empty state is expected: the order jobs are listed in DISABLED_PROCESSES.
    await expect(
      page.getByText('No orders found', { exact: true }).or(page.locator('tbody tr').first()).first(),
    ).toBeVisible();

    expect(pageErrors, `uncaught pageerror on custody-orders: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/mros + /compliance/mros/:id
  // -------------------------------------------------------------------------

  test('/compliance/mros lists cases and /mros/:id shows seeded detail', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const customer = await createUser({ tag: 'cmp-mros-list', kycLevel: 30, completePersonalData: true });
    const mros = await createMrosCase({
      tag: 'cmp-mros-list',
      userDataId: customer.userDataId,
      reason: 'E2E list case reason',
    });

    await openScreen(page, '/compliance/mros', jwt);

    await expect(page.getByText('UserData ID', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Authority Reference', { exact: true })).toBeVisible();
    await expect(page.getByText('Case Manager', { exact: true })).toBeVisible();
    await expect(page.getByText(String(mros.mrosId), { exact: true }).first()).toBeVisible();
    await expect(page.getByText(String(customer.userDataId), { exact: true }).first()).toBeVisible();
    await expect(page.getByText('e2e-case-manager', { exact: true }).first()).toBeVisible();

    await openScreen(page, `/compliance/mros/${mros.mrosId}`, jwt);

    await expect(page.getByText('Overview', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Report', { exact: true })).toBeVisible();
    await expect(page.getByText(String(mros.mrosId), { exact: true }).first()).toBeVisible();
    await expect(page.getByText(String(customer.userDataId), { exact: true }).first()).toBeVisible();
    // Form fields unique to detail
    await expect(page.getByText('Case Manager', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Reason (Sachverhalt)', { exact: true })).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // /compliance/recalls
  // -------------------------------------------------------------------------

  test('/compliance/recalls renders list table (empty ok)', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, '/compliance/recalls', jwt);

    await expect(page.getByText('Transaction', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Sequence', { exact: true })).toBeVisible();
    await expect(page.getByText('Reason', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Fee', { exact: true }).first()).toBeVisible();
    await expect(
      page.getByText('No recalls found', { exact: true }).or(page.locator('tbody tr').first()).first(),
    ).toBeVisible();

    expect(pageErrors, `uncaught pageerror on recalls: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // -------------------------------------------------------------------------
  // /compliance/* (catch-all)
  // -------------------------------------------------------------------------

  // Any unknown path below /compliance used to match no route at all, leaving the router's
  // errorElement to render outside every guard while the address bar kept the compliance URL.
  // The catch-all mounts a guarded screen instead, so the role check no longer depends on whether
  // a given compliance screen happens to exist.
  test('/compliance/* renders the guarded not-found screen for an unknown path', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, '/compliance/does-not-exist', jwt);

    await expect(page.getByText('/compliance/does-not-exist', { exact: true })).toBeVisible({ timeout: 15000 });

    expect(pageErrors, `uncaught pageerror on compliance catch-all: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // /compliance/pending-chargebacks
  // -------------------------------------------------------------------------

  test('/compliance/pending-chargebacks renders table headers (empty ok)', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, '/compliance/pending-chargebacks', jwt);

    await expect(page.getByText('Requested', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Transaction', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Customer', { exact: true })).toBeVisible();
    await expect(page.getByText('Block reasons', { exact: true })).toBeVisible();

    expect(pageErrors, `uncaught pageerror on pending-chargebacks: ${pageErrors.join('; ')}`).toEqual([]);
  });

  test('/compliance quick link opens /compliance/pending-chargebacks', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await openScreen(page, '/compliance', jwt);

    await expect(page.getByText('Quick links', { exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByText('Pending Chargebacks', { exact: true }).click();

    await expect(page).toHaveURL(/\/compliance\/pending-chargebacks(\?|$)/);
    await expect(page.getByText('Block reasons', { exact: true })).toBeVisible({ timeout: 15000 });

    expect(pageErrors, `uncaught pageerror on pending-chargebacks quick link: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/pending-merges
  // -------------------------------------------------------------------------

  test('/compliance/pending-merges lists an open merge request after a real login and opens the master account', async ({
    page,
  }) => {
    test.setTimeout(120000);

    // Provision the compliance wallet's role and staff KYC clearance. The browser logs in itself
    // below with the same wallet; the JWT returned here is deliberately not handed to the page.
    const { userId, jwt: provisionedJwt } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);
    // While the API requires the hardware-key proof, the browser's own login gives a pending token and the gate of
    // /compliance asks for the YubiKey: the stand-in helper answers with the account's key, which loginAs planted.
    const account = tokenClaims(provisionedJwt).account;
    if (account == null) throw new Error('the compliance token has no account');
    await serveFakeHelper(page, deterministicHardwareKey(`account-${account}`));

    const master = await createUser({ tag: 'cmp-pending-merge-master', kycLevel: 30, completePersonalData: true });
    const slave = await createUser({ tag: 'cmp-pending-merge-slave', kycLevel: 30, completePersonalData: true });

    const mergeId = await withDb(async (client) => {
      const res = await client.query<{ id: number }>(
        `INSERT INTO account_merge ("masterId", "slaveId", code, "isCompleted", expiration, reason)
           VALUES ($1, $2, $3, false, now() + interval '30 days', 'Iban') RETURNING id`,
        [master.userDataId, slave.userDataId, randomUUID()],
      );
      return res.rows[0].id;
    });
    trackRow('account_merge', mergeId);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // Real command-line wallet login, exactly as auth.spec.ts — no injected session.
    const wallet = testWallet(ROLE_WALLET_INDEX.Compliance);
    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(signature);
    await signatureInput.blur();

    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).not.toBe('/login');
    await page.waitForTimeout(3000);

    // Visitor path: compliance dashboard → quick link → pending merges.
    await page.goto('/compliance');
    await page.waitForLoadState('networkidle');
    // the gate proves the session by itself (the stand-in helper; a confirmation in the browser would start its prompt by
    // itself as well): nothing to click
    const quickLinks = page.getByText('Quick links', { exact: true });
    await expect(quickLinks).toBeVisible({ timeout: 40000 });
    await page.getByText('Pending Merges', { exact: true }).click();

    await expect(page).toHaveURL(/\/compliance\/pending-merges(\?|$)/);
    const masterCell = page.getByRole('button', { name: `#${master.userDataId}`, exact: true });
    await expect(masterCell).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: `#${slave.userDataId}`, exact: true })).toBeVisible();

    const mergeRow = page.getByRole('row').filter({ has: masterCell });
    await expect(mergeRow.getByText('Iban', { exact: true })).toBeVisible();
    await expect(mergeRow.getByText('Waiting for confirmation', { exact: true })).toBeVisible();

    await masterCell.click();

    await expect(page).toHaveURL(new RegExp(`/compliance/user/${master.userDataId}(\\?|$)`));

    expect(pageErrors, `uncaught pageerror on pending-merges: ${pageErrors.join('; ')}`).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // /compliance/call-queues
  // -------------------------------------------------------------------------

  test('/compliance/call-queues lists queues including a seeded entry', async ({ page }) => {
    const { jwt, userId } = await loginAs('Compliance');
    await ensureStaffKycComplete(userId);

    const entry = await createCallQueueEntry({
      tag: 'cmp-callq-list',
      phoneCallStatus: 'Unavailable',
    });

    await openScreen(page, '/compliance/call-queues', jwt);

    await expect(page.getByText('Queue', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Count', { exact: true }).first()).toBeVisible();

    // At least one queue row after seeding; open non-empty queues until the seeded user appears.
    const queueRows = page.locator('tbody tr');
    await expect(queueRows.first()).toBeVisible({ timeout: 15000 });
    const rowCount = await queueRows.count();
    expect(rowCount, 'at least one call queue should be listed after seeding').toBeGreaterThan(0);

    let foundUserInQueue = false;
    let queueName = '';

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

      await expect(page.getByText('User', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Phone', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('KYC', { exact: true }).first()).toBeVisible();

      const userCell = page.getByText(String(entry.userDataId), { exact: false }).first();
      if (await userCell.isVisible().catch(() => false)) {
        await expect(userCell).toBeVisible();
        foundUserInQueue = true;
        queueName = name;
        break;
      }

      await openScreen(page, '/compliance/call-queues', jwt);
      await expect(page.getByText('Queue', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    }

    expect(
      foundUserInQueue,
      `seeded userDataId ${entry.userDataId} must appear in some call queue (got last queue "${queueName}")`,
    ).toBe(true);
  });

  // -------------------------------------------------------------------------
  // /sitemap (Admin only) — links must map to real App.tsx routes
  // -------------------------------------------------------------------------

  test('/sitemap renders for Admin and all links map to declared App routes', async ({ page }) => {
    const { jwt, userId } = await loginAs('Admin');
    await ensureStaffKycComplete(userId);

    await openScreen(page, '/sitemap', jwt);

    await expect(page.getByText('Compliance', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Auth & Account', { exact: true })).toBeVisible();
    await expect(page.getByText('Compliance Dashboard')).toBeVisible();
    await expect(page.getByText('(/compliance)')).toBeVisible();

    // Extract link paths from the rendered DOM (the parenthetical path text)
    const linkPaths = await page.locator('a').evaluateAll((anchors) =>
      anchors
        .map((a) => {
          const href = a.getAttribute('href') ?? '';
          // Prefer the explicit path shown in the label "( /path )"
          const label = a.textContent ?? '';
          const m = label.match(/\((\/[^)]+)\)/);
          if (m) return m[1];
          try {
            return new URL(href, 'http://local').pathname;
          } catch {
            return href;
          }
        })
        .filter((p) => p.startsWith('/')),
    );

    expect(linkPaths.length, 'sitemap must render at least one link').toBeGreaterThan(0);

    const appRoutes = extractAppRoutes(resolveAppSourcePath());

    /**
     * A sitemap path is "declared" when it equals a route path, or when every static segment
     * matches a route that only differs by `:param` placeholders (e.g. /compliance/user/1
     * is not on the sitemap, but /compliance is).
     */
    function isDeclared(linkPath: string): boolean {
      if (appRoutes.has(linkPath)) return true;
      // Match against param routes: /foo/:id matches /foo/123 is NOT needed for sitemap
      // (sitemap only lists static paths). Also accept loader/redirect paths present in Routes.
      for (const route of appRoutes) {
        if (!route.includes(':') && route === linkPath) return true;
        if (route.includes(':')) {
          const pattern = '^' + route.replace(/:[^/]+/g, '[^/]+') + '$';
          if (new RegExp(pattern).test(linkPath)) return true;
        }
      }
      return false;
    }

    const dead: string[] = [];
    for (const p of linkPaths) {
      if (!isDeclared(p)) dead.push(p);
    }

    // Document any dead links without weakening the assertion — fixme if real dead links appear.
    if (dead.length > 0) {
      test.info().annotations.push({
        type: 'bug',
        description: `Sitemap links not present in App.tsx Routes: ${dead.join(', ')}`,
      });
    }
    expect(dead, `Sitemap has dead links not declared in App.tsx: ${dead.join(', ')}`).toEqual([]);
  });
});
