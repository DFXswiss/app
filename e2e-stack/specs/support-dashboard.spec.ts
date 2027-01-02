/**
 * Staff-facing Support dashboard routes (useSupportDashboardGuard):
 *   /support/dashboard, /support/dashboard/all, /support/dashboard/create,
 *   /support/dashboard/issue/:id, /support/user/:id, /notes, /templates
 *
 * Covers role denial for plain customers, screen-specific render assertions, and write paths
 * (create issue, update state, staff reply, notes, templates, transfer of a support attachment into
 * the KYC file, staff reply with a file) verified in Postgres, the attachment preview and download, and
 * inserting a template into a reply.
 */

import type { Locator, Page, Response } from '@playwright/test';
import * as fs from 'fs';
import {
  apiDelete,
  apiGet,
  apiPost,
  decryptPii,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  required,
  test,
  waitForMatchingRow,
  waitForRow,
} from './fixtures';
import {
  cleanupCreatedData,
  createLimitRequest,
  createSupportIssue,
  createTransaction,
  createUser,
  trackRow,
} from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import { followSecurityIssue, followSwitch } from './fixtures/follow-switch';
import { expectStaffPagesClosed } from './fixtures/staff-pages';
import { recordCopiedTexts } from './fixtures/wallet-connect';

const STAFF_ROUTES = [
  '/support/dashboard',
  '/support/dashboard/all',
  '/support/dashboard/create',
  '/support/dashboard/issue/1',
  '/support/user/1',
  '/notes',
  '/templates',
] as const;

/** Required denial coverage from the task brief (plus the rest for completeness). */
const EXPLICIT_DENIAL_ROUTES = ['/support/dashboard', '/notes', '/templates', '/support/user/1'] as const;

const MINIMAL_PDF_BASE64 =
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgMTQ0XSA+PgplbmRvYmoKdHJhaWxlcgo8PCAvU2l6ZSA0IC9Sb290IDEgMCBSID4+CjsKJSVFT0YK';

const MINIMAL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SUGGESTION_CUSTOMER_MESSAGE = 'Customer message a suggestion answers';

function waitForMessageFile(
  page: Page,
  issueUid: string,
  messageId: number,
  access: 'View' | 'Download',
): Promise<Response> {
  return page.waitForResponse(
    (res) =>
      res.request().method() === 'GET' &&
      res.url().endsWith(`/support/issue/${issueUid}/message/${messageId}/file?access=${access}`),
  );
}

async function messageFileBase64(response: Response): Promise<string> {
  const { data } = (await response.json()) as { data: { data: number[] } };
  return Buffer.from(data.data).toString('base64');
}

async function waitForPath(page: Page, expected: string, message: string, timeout = 15000): Promise<void> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout }).toBe(normPath(expected));
}

interface HeldRequest {
  isHeld: () => boolean;
  release: () => Promise<void>;
}

/**
 * Holds the next browser request to an API path ending in `path` until `release`, then lets it reach the real API
 * unchanged; every later request to that path passes at once. Nothing is answered for the API: the hold only makes
 * the screen's waiting state observable.
 */
async function holdNextRequest(page: Page, path: string): Promise<HeldRequest> {
  const pattern = `**/${path}`;
  let pass: (() => Promise<void>) | undefined;
  await page.route(pattern, async (route) => {
    if (pass !== undefined) return route.fallback();
    pass = () => route.fallback();
  });
  return {
    isHeld: () => pass !== undefined,
    release: async () => {
      await expect.poll(() => pass !== undefined, { message: `${path} must be requested`, timeout: 15000 }).toBe(true);
      await pass?.();
      await page.unroute(pattern);
    },
  };
}

/**
 * Whether the harness's DFX API offers suggested replies to the staff session `jwt`: the capability
 * `canHandleReplySuggestions` of `GET /v2/user`, off while the API does not send it (CONTRIBUTING.md, "No app pull request
 * waits for the backend"). Records the position on the case (annotation `switch`, `api:replySuggestions=on|off`).
 */
async function offersReplySuggestions(jwt: string): Promise<boolean> {
  const user = await apiGet<{ capabilities?: { canHandleReplySuggestions?: unknown } }>('user', { jwt, version: 'v2' });
  const on = user.capabilities?.canHandleReplySuggestions === true;
  test.info().annotations.push({ type: 'switch', description: `api:replySuggestions=${on ? 'on' : 'off'}` });
  return on;
}

/** Creates a customer's ticket and submits the reply suggestion `text` for it through the API, as the staff session. */
async function submitReplySuggestion(jwt: string, text: string): Promise<{ issueId: number; messageId: number }> {
  const customer = await createUser({ tag: 'supdash-suggestion', language: 'EN' });
  const seeded = await createSupportIssue(customer.jwt, {
    tag: 'supdash-suggestion-seed',
    type: 'GenericIssue',
    name: 'Suggested reply seed',
    message: SUGGESTION_CUSTOMER_MESSAGE,
  });
  const issueId = required(seeded.supportIssueId, 'createSupportIssue must return the ticket ID');
  const { messageId } = await apiPost<{ messageId: number }>(`support/issue/${issueId}/suggestion`, { text }, { jwt });
  return { issueId, messageId };
}

// thead <th> cells map to ARIA role "cell" in this app, not "columnheader".
function tableHeader(page: Page, label: string): Locator {
  return page.locator('thead').getByText(label, { exact: true });
}

/**
 * The App column follows the harness's DFX API (CONTRIBUTING.md, "No app pull request waits for the backend"): the API
 * signals the feature through the data itself, the field `source` of the rows of its ticket list (DFXswiss/backend#7226).
 * Reads the row of ticket `issueId` from the same list call the dashboard makes (`GET support/issue/list`, searched for the
 * ticket's ID, which the API matches exactly) as the staff session `jwt`, records the position on the case (annotation
 * `switch`, `api:supportIssueSource=on|off`) and returns the source the API names, undefined while it sends none.
 */
async function listedTicketSource(jwt: string, issueId: number): Promise<string | undefined> {
  const listed = await apiGet<{ data: { id: number; source?: unknown }[] }>(`support/issue/list?query=${issueId}`, {
    jwt,
  });
  const row = required(
    listed.data.find((item) => item.id === issueId),
    `GET support/issue/list must list ticket ${issueId}`,
  );
  const source = row.source ?? undefined;
  if (source !== undefined && typeof source !== 'string') {
    throw new Error(`GET support/issue/list names a source that is no text for ticket ${issueId}: ${String(source)}`);
  }
  test.info().annotations.push({
    type: 'switch',
    description: `api:supportIssueSource=${source === undefined ? 'off' : 'on'}`,
  });
  return source;
}

/**
 * Checks the App cell of the ticket row named `name` in the position the API is in: the cell reads `expected` exactly
 * while the API names the ticket's source, and `-` while it sends none. The header App is there in both positions.
 */
async function expectAppCell(page: Page, name: string, source: string | undefined, expected: string): Promise<void> {
  if (source !== undefined) expect(source, 'the source the API names for the ticket').toBe(expected);
  await expect(tableHeader(page, 'App')).toBeVisible();
  const row = page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  await expect(row.getByRole('cell', { name: source === undefined ? '-' : expected, exact: true })).toBeVisible();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe.configure({ mode: 'serial' });

test.describe('Support dashboard (staff)', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // Every page of this file is a staff page: each case is a function of the switch internalPages in the switch set of the
  // run, recorded on it. The API case holds in both positions.
  test.beforeEach(() => void followSwitch('internalPages'));

  // Redirect-only coverage (below) proves the FRONTEND guard (useSupportDashboardGuard) reacts
  // to the role claim it decodes from the JWT itself; it says nothing about the server. This
  // call proves the server's own RoleGuard(Support) also rejects a plain, logged-in User for the
  // same area, independently of whatever the frontend does.
  test('plain User role is denied the underlying support API, not just the frontend route', async () => {
    const { jwt } = await loginAs('User');
    let status: number | undefined;
    await apiGet('support', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/support must reject a plain User role').toBe(403);
  });

  // While the switch is off, these cases prove the pages closed in place of the ones below, which are then not declared,
  // never skipped.
  if (!testSwitch('internalPages')) {
    for (const path of STAFF_ROUTES) {
      test(`${path} is no page of the app while the switch internalPages is off`, async ({ page }) => {
        await expectStaffPagesClosed(page, 'Support', [path]);
      });
    }
    return;
  }

  test('plain customer is denied all staff support routes', async ({ page }) => {
    const customer = await createUser({ tag: 'supdash-deny', language: 'EN' });

    for (const target of STAFF_ROUTES) {
      await gotoWithSession(page, target, customer.jwt);
      await page.waitForLoadState('networkidle');
      if (followSwitch('rootLoginRedirect')) {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `User role must be redirected from ${target} to /account`,
            timeout: 15000,
          })
          .toBe('/account');
      } else {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `User role must be redirected from ${target} to /`,
            timeout: 15000,
          })
          .toBe('/');
      }
    }

    // Explicit re-check of the four routes named in the task brief.
    for (const target of EXPLICIT_DENIAL_ROUTES) {
      await gotoWithSession(page, target, customer.jwt);
      await page.waitForLoadState('networkidle');
      if (followSwitch('rootLoginRedirect')) {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `explicit denial for ${target}: redirected to /account`,
            timeout: 15000,
          })
          .toBe('/account');
      } else {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `explicit denial for ${target}: redirected to /`,
            timeout: 15000,
          })
          .toBe('/');
      }
    }
  });

  test('/support/dashboard overview renders and navigates to all tickets', async ({ page }) => {
    const { jwt } = await loginAs('Support');

    await openScreen(page, '/support/dashboard', jwt);

    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View all tickets' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Limit requests' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'My tickets' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Escalations' })).toBeVisible();

    await page.getByRole('button', { name: 'View all tickets' }).click();
    await waitForPath(page, '/support/dashboard/all', 'View all tickets should go to /support/dashboard/all');
  });

  test('/support/dashboard wait-tier filter survives reload', async ({ page }) => {
    const waitFilterKey = 'dfx.support.waitFilterTier';
    const { jwt } = await loginAs('Support');

    await openScreen(page, '/support/dashboard', jwt);
    await page.evaluate((key) => window.localStorage.removeItem(key), waitFilterKey);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();

    try {
      await expect(page.getByText('Customer waiting longer than 24h for a reply', { exact: true })).toBeVisible();

      // Label lives in its own span (`New` / `12h` / `24h`); matching that span exactly
      // avoids treating `12h` as a hit for `2h` or a concatenated accessible name.
      const twelveHourPill = page
        .getByText('Waiting longer than', { exact: true })
        .locator('xpath=following-sibling::div[1]')
        .getByRole('button')
        .filter({ has: page.locator('span', { hasText: /^12h$/ }) });
      await twelveHourPill.click();
      await expect(page.getByText('Customer waiting longer than 12h for a reply', { exact: true })).toBeVisible();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
      await expect(page.getByText('Customer waiting longer than 12h for a reply', { exact: true })).toBeVisible();
    } finally {
      await page.evaluate((key) => window.localStorage.removeItem(key), waitFilterKey);
    }
  });

  test('/support/dashboard/all renders Open Issues, tabs, and action buttons', async ({ page }) => {
    const { jwt } = await loginAs('Support');

    await openScreen(page, '/support/dashboard/all', jwt);

    await expect(page.getByText('Open Issues', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Create Issue/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Notes' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Templates' })).toBeVisible();

    // Tabs: Open / Limit Requests / OnHold / Canceled / Completed
    await expect(page.getByRole('button', { name: /^Open \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Limit Requests \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^OnHold \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Canceled \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Completed \(/ })).toBeVisible();
  });

  test('/support/dashboard/all Limit Requests tab lists a LimitRequest without Open type filter', async ({ page }) => {
    const created = await createLimitRequest({ tag: 'supdash-limit-tab' });
    const issueRow = created.supportIssueId
      ? await queryOne<{ id: number; name: string }>(`SELECT id, name FROM support_issue WHERE id = $1`, [
          created.supportIssueId,
        ])
      : await queryOne<{ id: number; name: string }>(`SELECT id, name FROM support_issue WHERE uid = $1`, [
          required(created.supportIssueUid, 'createLimitRequest must return supportIssueId or supportIssueUid'),
        ]);
    const issue = required(issueRow, 'createLimitRequest must leave a support_issue row');

    // Customer LimitRequests are filed under Department.Compliance. Support's issue list is
    // restricted to Department.Support, so this listing uses Compliance (who can open the dashboard).
    const { jwt } = await loginAs('Compliance');
    await openScreen(page, '/support/dashboard/all', jwt);

    await page.getByRole('button', { name: /^Limit Requests \(/ }).click();
    await expect(page.getByText(issue.name, { exact: true })).toBeVisible({ timeout: 15000 });

    // The App column names the app the ticket was opened from. The API keeps it as the ticket's wallet, chosen when the
    // ticket is opened: the wallet named RealUnit for the X-Client `realunit-app`, else its DFX default wallet. This
    // ticket was opened without that header, so an API that names the source answers DFX for it; an API that names none
    // leaves the cell at `-`.
    const source = await listedTicketSource(jwt, issue.id);
    await expectAppCell(page, issue.name, source, 'DFX');
  });

  test('/support/dashboard/all App column follows the API for a ticket opened from the RealUnit app', async ({
    page,
  }) => {
    // Opened as the RealUnit app opens it (X-Client `realunit-app`), so the API attributes it to the wallet RealUnit.
    const customer = await createUser({ tag: 'supdash-ru-source', language: 'EN' });
    const name = `E2E RealUnit app ticket ${customer.userDataId}`;
    const created = await createSupportIssue(customer.jwt, { type: 'GenericIssue', name, client: 'realunit-app' });
    const stored = await queryOne<{ wallet: string }>(
      `SELECT w.name AS wallet FROM support_issue i JOIN wallet w ON w.id = i."walletId" WHERE i.id = $1`,
      [created.supportIssueId],
    );
    expect(stored?.wallet, 'the API attributes the ticket to the RealUnit wallet').toBe('RealUnit');

    // A generic ticket is filed under Department.Support, which the Support role sees.
    const { jwt } = await loginAs('Support');
    await openScreen(page, '/support/dashboard/all', jwt);
    await page.getByPlaceholder('Search by ID, UID, name, clerk, message...').fill(name);

    await expect(page.getByText(name, { exact: true })).toBeVisible({ timeout: 15000 });
    // RealUnit while the API names the source, `-` while it names none.
    const source = await listedTicketSource(jwt, created.supportIssueId);
    await expectAppCell(page, name, source, 'RealUnit');
  });

  // The origin of a customer follows the harness's DFX API as the App column does: the API signals the feature through the
  // field `customerOrigins` of the row itself (DFXswiss/backend#7504).
  test('/support/dashboard/all and the ticket show the wallet the customer came through while the API names it', async ({
    page,
  }) => {
    const customer = await createUser({ tag: 'supdash-origin', language: 'EN' });
    const origin = `E2E Orchid ${customer.userDataId}`;
    const wallet = required(
      await queryOne<{ id: number }>(
        `INSERT INTO wallet (name, "displayName", "autoTradeApproval") VALUES ($1, $2, false) RETURNING id`,
        [`e2e-origin-${customer.userDataId}`, origin],
      ),
      'the wallet must be written',
    );
    trackRow('wallet', wallet.id);
    await queryOne(`UPDATE "user" SET "walletId" = $1 WHERE id = $2 RETURNING id`, [wallet.id, customer.userId]);
    const name = `E2E origin ticket ${customer.userDataId}`;
    const { supportIssueId } = await createSupportIssue(customer.jwt, { type: 'GenericIssue', name });

    const { jwt } = await loginAs('Support');
    const listed = await apiGet<{ data: { id: number; customerOrigins?: string[] }[] }>(
      `support/issue/list?query=${supportIssueId}`,
      { jwt },
    );
    const answered = required(
      listed.data.find((item) => item.id === supportIssueId),
      `GET support/issue/list must list ticket ${supportIssueId}`,
    );
    const on = answered.customerOrigins != null;
    test.info().annotations.push({ type: 'switch', description: `api:customerOrigins=${on ? 'on' : 'off'}` });
    if (on) expect(answered.customerOrigins).toEqual([origin]);

    await openScreen(page, '/support/dashboard/all', jwt);
    await page.getByPlaceholder('Search by ID, UID, name, clerk, message...').fill(name);
    const row = page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByRole('img', { name: `Origin: ${origin}`, exact: true })).toHaveCount(on ? 1 : 0);

    await openScreen(page, `/support/dashboard/issue/${supportIssueId}`, jwt);
    await expect(page.getByText('Account Data', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Origin:', { exact: true })).toHaveCount(on ? 1 : 0);
    await expect(page.getByText(origin, { exact: true })).toHaveCount(on ? 1 : 0);
  });

  // The API decides who is a VIP customer (`isVipCustomer`) and leaves the field out until it knows it (CONTRIBUTING.md,
  // "No app pull request waits for the backend"): the screens show the star exactly for an answer of true. The volume is
  // a starting row, because the payment chain does not run in the harness.
  test('/support/dashboard marks the ticket of a VIP customer as the API answers it', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const position = new Set<boolean>();

    for (const { tag, buyVolume } of [
      { tag: 'vip', buyVolume: 100000.01 },
      { tag: 'novip', buyVolume: 100000 },
    ]) {
      const customer = await createUser({ tag: `supdash-${tag}`, language: 'EN' });
      await queryOne(`UPDATE user_data SET "buyVolume" = $1 WHERE id = $2`, [buyVolume, customer.userDataId]);
      const name = `E2E ${tag} ticket ${customer.userDataId}`;
      const { supportIssueId } = await createSupportIssue(customer.jwt, { type: 'GenericIssue', name });

      const listed = await apiGet<{ data: { id: number; isVipCustomer?: boolean }[] }>(
        `support/issue/list?query=${supportIssueId}`,
        { jwt },
      );
      const answered = required(
        listed.data.find((item) => item.id === supportIssueId),
        `GET support/issue/list must list ticket ${supportIssueId}`,
      ).isVipCustomer;
      position.add(answered !== undefined);
      if (answered !== undefined) expect(answered, `isVipCustomer at a volume of ${buyVolume}`).toBe(tag === 'vip');
      const stars = answered ? 1 : 0;

      await openScreen(page, '/support/dashboard/all', jwt);
      await page.getByPlaceholder('Search by ID, UID, name, clerk, message...').fill(name);
      const row = page.getByRole('row').filter({ hasText: name });
      await expect(row).toBeVisible({ timeout: 15000 });
      await expect(row.getByRole('img', { name: 'VIP customer', exact: true })).toHaveCount(stars);

      await openScreen(page, `/support/dashboard/issue/${supportIssueId}`, jwt);
      const nameRow = page.getByRole('row').filter({ has: page.getByText('DFX Name:', { exact: true }) });
      await expect(nameRow).toBeVisible({ timeout: 15000 });
      await expect(nameRow.getByRole('img', { name: 'VIP customer', exact: true })).toHaveCount(stars);

      // A ticket opened a moment ago stands in the overview's list of the wait tier New.
      await openScreen(page, '/support/dashboard', jwt);
      await page
        .getByText('Waiting longer than', { exact: true })
        .locator('xpath=following-sibling::div[1]')
        .getByRole('button')
        .filter({ has: page.locator('span', { hasText: /^New$/ }) })
        .click();
      const item = page.locator('#waiting').getByRole('listitem').filter({ hasText: name });
      await expect(item).toBeVisible({ timeout: 15000 });
      await expect(item.getByRole('img', { name: 'VIP customer', exact: true })).toHaveCount(stars);
    }

    expect(position.size, 'the API answers the field for both tickets or for none').toBe(1);
    test.info().annotations.push({
      type: 'switch',
      description: `api:supportIssueVipCustomer=${position.has(true) ? 'on' : 'off'}`,
    });
  });

  // The internal limit-request mail no longer carries the customer's source of funds (DFXswiss/backend#6279);
  // compliance reads it on the issue screen.
  test("/support/dashboard/issue/:id shows the source of funds of a limit request in the customer's words", async ({
    page,
  }) => {
    const fundOriginText = `Salary from ten years of work ${Date.now()}`;
    const created = await createLimitRequest({ tag: 'supdash-limit-origin', fundOriginText });
    const issueId = required(
      created.supportIssueId ??
        (
          await queryOne<{ id: number }>(`SELECT id FROM support_issue WHERE uid = $1`, [
            required(created.supportIssueUid, 'createLimitRequest must return supportIssueId or supportIssueUid'),
          ])
        )?.id,
      'createLimitRequest must leave a support_issue row',
    );

    const { jwt } = await loginAs('Compliance');
    await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);

    const row = page.getByRole('row').filter({ has: page.getByText('Fund Origin Details:', { exact: true }) });
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByText(fundOriginText, { exact: true })).toBeVisible();
  });

  test('/support/dashboard/create creates an issue for a searched customer', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({ tag: 'supdash-create-cust', language: 'EN' });
    expect(customer.mail, 'createUser must set mail for customer search').toBeTruthy();
    const issueTitle = 'E2E dashboard-created issue';
    const issueMessage = 'Created by staff via dashboard create form';

    await openScreen(page, '/support/dashboard/create', jwt);

    await expect(page.getByText('Customer *', { exact: true })).toBeVisible();
    await expect(page.getByPlaceholder('Search by name, email, ID, IBAN...')).toBeVisible();
    await expect(page.getByText('Issue Title *', { exact: true })).toBeVisible();

    // Search by mail (and fall back to userDataId string) — both match support search keys.
    const customerMail = required(customer.mail, 'created customer must have a mail address');
    const search = page.getByPlaceholder('Search by name, email, ID, IBAN...');
    await search.fill(customerMail);
    // Debounced search (~400ms); result buttons include mail and "ID: <userDataId>".
    const resultBtn = page
      .getByRole('button')
      .filter({ hasText: customerMail })
      .or(page.getByRole('button').filter({ hasText: `ID: ${customer.userDataId}` }))
      .first();
    await expect(resultBtn).toBeVisible({ timeout: 15000 });
    await resultBtn.click();

    // Confirm selection chip.
    await expect(page.getByText(`ID: ${customer.userDataId}`)).toBeVisible();

    // Type/Reason option values are the SupportIssueType / SupportIssueReason enum strings.
    await page
      .getByText('Type *', { exact: true })
      .locator('xpath=following-sibling::select')
      .selectOption('GenericIssue');
    await page.getByText('Reason *', { exact: true }).locator('xpath=following-sibling::select').selectOption('Other');

    await page.getByPlaceholder('Issue title').fill(issueTitle);
    await page.getByPlaceholder('Describe the issue...').fill(issueMessage);

    const createBtn = page.getByRole('button', { name: 'Create', exact: true });
    await expect(createBtn).toBeEnabled();
    await createBtn.click();

    await waitForPath(page, '/support/dashboard', 'create should navigate to dashboard overview', 20000);

    const row = await waitForRow<{
      id: number;
      name: string;
      type: string;
      userDataId: number;
    }>(
      `SELECT id, name, type, "userDataId" AS "userDataId"
       FROM support_issue
       WHERE name = $1 AND "userDataId" = $2
       ORDER BY id DESC
       LIMIT 1`,
      [issueTitle, customer.userDataId],
      20000,
    );
    expect(row.type).toBe('GenericIssue');
    expect(row.userDataId).toBe(customer.userDataId);

    // Initial staff message should also be stored.
    const msg = await waitForRow<{ message: string }>(
      `SELECT message FROM support_message WHERE "issueId" = $1 AND message = $2 LIMIT 1`,
      [row.id, issueMessage],
      15000,
    );
    expect(msg.message).toBe(issueMessage);
  });

  // The staff screens offer the ticket type SecurityIssue exactly when the API signals it, as the customer form does.
  test('staff creates a SecurityIssue and filters by it exactly when the API signals the type', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const isOffered = await followSecurityIssue(jwt);
    const customer = await createUser({ tag: 'supdash-security', language: 'EN' });
    const title = `E2E staff security issue ${customer.userDataId}`;
    const otherTitle = `E2E staff other issue ${customer.userDataId}`;
    await createSupportIssue(customer.jwt, { type: 'GenericIssue', name: otherTitle });
    const typeSelect = page.locator('select').filter({ has: page.locator('option[value="GenericIssue"]') });
    const option = typeSelect.locator('option[value="SecurityIssue"]');

    await openScreen(page, '/support/dashboard/create', jwt);
    await expect(typeSelect).toBeVisible();
    await expect(option).toHaveCount(isOffered ? 1 : 0);
    if (isOffered) {
      await page
        .getByPlaceholder('Search by name, email, ID, IBAN...')
        .fill(required(customer.mail, 'created customer must have a mail address'));
      await page
        .getByRole('button')
        .filter({ hasText: `ID: ${customer.userDataId}` })
        .first()
        .click({ timeout: 15000 });
      await typeSelect.selectOption({ label: 'Security' });
      await page.getByPlaceholder('Issue title').fill(title);
      await page.getByPlaceholder('Describe the issue...').fill('Created by staff as a security issue');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await waitForPath(page, '/support/dashboard', 'create should navigate to dashboard overview', 20000);

      const row = await waitForRow<{ type: string }>(
        `SELECT type FROM support_issue WHERE name = $1 AND "userDataId" = $2 ORDER BY id DESC LIMIT 1`,
        [title, customer.userDataId],
        20000,
      );
      expect(row.type).toBe('SecurityIssue');
    }

    await openScreen(page, '/support/dashboard/all', jwt);
    await expect(typeSelect).toBeVisible();
    await expect(option).toHaveCount(isOffered ? 1 : 0);
    if (isOffered) {
      await typeSelect.selectOption({ label: 'Security' });
      await expect(page.getByText(title, { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText(otherTitle, { exact: true })).toHaveCount(0);
    }
  });

  test('/support/dashboard/issue/:id updates state and sends a staff reply', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({ tag: 'supdash-issue-cust', language: 'EN' });
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-issue-seed',
      type: 'GenericIssue',
      name: 'Dashboard detail seed',
      message: 'Initial customer message for detail screen',
    });

    const issueId =
      seeded.supportIssueId ??
      (await queryOne<{ id: number }>(`SELECT id FROM support_issue WHERE uid = $1`, [seeded.uid]))?.id;
    expect(issueId, 'seeded issue id required').toBeTruthy();

    const before = await queryOne<{ state: string }>(`SELECT state FROM support_issue WHERE id = $1`, [issueId]);
    expect(before?.state).toBeTruthy();

    await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);

    await expect(page.getByText('Update Issue', { exact: true })).toBeVisible();
    await expect(page.getByText('Issue Details', { exact: true })).toBeVisible();
    await expect(page.getByText('Account Data', { exact: true })).toBeVisible();
    await expect(page.getByText(String(issueId), { exact: true }).first()).toBeVisible();

    // Change state to a different internal state. The <select>'s options come from the frontend's
    // bundled SupportIssueInternalState enum (@dfx.swiss/core, currently only Created/Pending/
    // Completed/Canceled — narrower than the 7-value backend enum in api/src/.../support-issue.enum.ts,
    // a real cross-package version skew), so only these four are ever actually selectable here.
    // Form uses <label>State</label><select> — InfoRow uses "State:" in a <td>, so label is unique.
    const beforeState = required(before, 'seeded support_issue row must exist').state;
    const targetState = beforeState === 'Pending' ? 'Completed' : 'Pending';
    await page
      .locator('label')
      .filter({ hasText: /^State$/ })
      .locator('xpath=following-sibling::select')
      .selectOption(targetState);
    await page.getByRole('button', { name: 'Update', exact: true }).click();

    const updated = await waitForRow<{ state: string }>(
      `SELECT state FROM support_issue WHERE id = $1 AND state = $2`,
      [issueId, targetState],
      15000,
    );
    expect(updated.state).toBe(targetState);

    // Staff reply via this screen's message form (Send button; Cmd/Ctrl+Enter also works).
    const staffReply = `E2E staff reply ${Date.now()}`;
    const msgBox = page.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)');
    await expect(msgBox).toBeVisible();
    await msgBox.fill(staffReply);
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const replyRow = await waitForRow<{ id: number; message: string; issueId: number }>(
      `SELECT id, message, "issueId" AS "issueId"
       FROM support_message
       WHERE "issueId" = $1 AND message = $2
       LIMIT 1`,
      [issueId, staffReply],
      20000,
    );
    expect(replyRow.issueId).toBe(issueId);
    expect(replyRow.message).toBe(staffReply);

    // Second reply via keyboard: Enter = newline (must not persist); Cmd/Ctrl+Enter sends.
    const staffReplyKeyboard = `E2E staff reply keyboard ${Date.now()}`;
    await msgBox.fill(staffReplyKeyboard);
    await msgBox.press('Enter');
    await expect
      .poll(
        async () =>
          queryOne<{ id: number }>(`SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2 LIMIT 1`, [
            issueId,
            staffReplyKeyboard,
          ]),
        { message: 'Enter must not create a support_message row', timeout: 3000 },
      )
      .toBeUndefined();

    await msgBox.press('Meta+Enter');
    const keyboardReplyRow = await waitForRow<{ id: number; message: string; issueId: number }>(
      `SELECT id, message, "issueId" AS "issueId"
       FROM support_message
       WHERE "issueId" = $1 AND message = $2
       LIMIT 1`,
      [issueId, staffReplyKeyboard],
      20000,
    );
    expect(keyboardReplyRow.issueId).toBe(issueId);
    expect(keyboardReplyRow.message).toBe(staffReplyKeyboard);
  });

  test('/support/dashboard/issue/:id transfers an umlaut-named attachment into the KYC file', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const customer = await createUser({ tag: 'supdash-kyc-cust', language: 'EN' });
    const attachmentName = 'Gesellschafterliste Zürich Ä.pdf';
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-kyc-seed',
      type: 'GenericIssue',
      name: 'Umlaut attachment transfer seed',
      message: 'Customer uploaded the company shareholder list.',
      file: `data:application/pdf;base64,${MINIMAL_PDF_BASE64}`,
      fileName: attachmentName,
    });
    const issueId = required(seeded.supportIssueId, 'createSupportIssue must return the issue id');
    const messageId = required(seeded.messageId, 'createSupportIssue must return the attachment message id');

    await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);

    const messagesPanel = page.locator('div.bg-white.rounded-lg.shadow-sm.p-4').filter({
      has: page.getByRole('heading', { name: /Messages/ }),
    });
    const seededMessage = 'Customer uploaded the company shareholder list.';
    await expect(messagesPanel.getByText(seededMessage)).toBeVisible({ timeout: 15000 });
    const attachmentButton = page.getByRole('button', {
      name: new RegExp(`${attachmentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
    });
    await expect(attachmentButton).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Transfer to KYC file', exact: true }).click();
    await expect(page.getByPlaceholder('Document title')).toBeVisible();
    await page.getByPlaceholder('Document title').fill('Gesellschafterliste');
    await messagesPanel.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(messagesPanel.getByText(/^In KYC file:/)).toBeVisible({ timeout: 20000 });
    await expect(messagesPanel.getByRole('button', { name: 'Transfer to KYC file', exact: true })).toHaveCount(0);

    const message = await waitForRow<{
      kycFileId: number | null;
      kycFileName: string | null;
      fileUrl: string | null;
      kycUserDataId: number | null;
    }>(
      `SELECT "kycFileId" AS "kycFileId", k.name AS "kycFileName", m."fileUrl" AS "fileUrl",
              k."userDataId" AS "kycUserDataId"
       FROM support_message m
       LEFT JOIN kyc_file k ON k.id = m."kycFileId"
       WHERE m.id = $1 AND m."kycFileId" IS NOT NULL`,
      [messageId],
      20000,
    );
    expect(message.kycFileId, 'the attachment must be linked to a real kyc_file row').toBeTruthy();
    expect(message.kycFileName).toMatch(/^\d{8}_\d{6}-gesellschafterliste-\d+\.pdf$/);
    expect(decryptPii(message.fileUrl)).toContain(encodeURIComponent(attachmentName));
    expect(message.kycUserDataId, 'the KYC file must belong to the seeded customer').toBe(customer.userDataId);

    const thread = await apiGet<{
      messages: { id: number; fileName?: string; kycFileId?: number; kycFileName?: string }[];
    }>(`support/issue/${seeded.uid}`, { jwt });
    const transferred = required(
      thread.messages.find((m) => m.id === messageId),
      'the real issue thread must still contain the attachment message',
    );
    expect(transferred.fileName?.endsWith(attachmentName)).toBe(true);
    expect(transferred.kycFileId).toBe(message.kycFileId);
    expect(transferred.kycFileName).toBe(message.kycFileName);
  });

  // FilePreviewPanel embeds a PDF and leaves saving to the browser's PDF toolbar, so only other formats
  // get a Download button; the next test downloads an image.
  test('/support/dashboard/issue/:id previews a PDF attachment', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const customer = await createUser({ tag: 'supdash-pdf-cust', language: 'EN' });
    const attachmentName = `e2e-preview-${Date.now()}.pdf`;
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-pdf-seed',
      type: 'GenericIssue',
      name: 'PDF preview seed',
      message: 'Customer uploaded a PDF.',
      file: `data:application/pdf;base64,${MINIMAL_PDF_BASE64}`,
      fileName: attachmentName,
    });
    const messageId = required(seeded.messageId, 'createSupportIssue must return the attachment message id');

    await openScreen(page, `/support/dashboard/issue/${seeded.supportIssueId}`, jwt);

    await expect(page.getByRole('heading', { name: 'File Preview', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Click a file to preview', { exact: true })).toBeVisible();

    const attachmentButton = page.getByRole('button').filter({ hasText: attachmentName });
    await expect(attachmentButton).toBeVisible({ timeout: 15000 });
    const storedName = (await attachmentButton.innerText()).trim();

    const viewResponse = waitForMessageFile(page, seeded.uid, messageId, 'View');
    await attachmentButton.click();
    expect(await messageFileBase64(await viewResponse)).toBe(MINIMAL_PDF_BASE64);

    // The stored name replaces the panel label.
    await expect(page.getByRole('heading', { name: storedName, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'File Preview', exact: true })).toHaveCount(0);
    await expect(page.locator('embed[type="application/pdf"]')).toHaveAttribute('src', /^blob:/);
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
  });

  test('/support/dashboard/issue/:id previews and downloads an image attachment', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const customer = await createUser({ tag: 'supdash-img-cust', language: 'EN' });
    const attachmentName = `e2e-preview-${Date.now()}.png`;
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-img-seed',
      type: 'GenericIssue',
      name: 'Image preview seed',
      message: 'Customer uploaded an image.',
      file: `data:image/png;base64,${MINIMAL_PNG_BASE64}`,
      fileName: attachmentName,
    });
    const messageId = required(seeded.messageId, 'createSupportIssue must return the attachment message id');

    await openScreen(page, `/support/dashboard/issue/${seeded.supportIssueId}`, jwt);

    const attachmentButton = page.getByRole('button').filter({ hasText: attachmentName });
    await expect(attachmentButton).toBeVisible({ timeout: 15000 });
    const storedName = (await attachmentButton.innerText()).trim();
    expect(storedName.endsWith(attachmentName)).toBe(true);

    const viewResponse = waitForMessageFile(page, seeded.uid, messageId, 'View');
    await attachmentButton.click();
    await viewResponse;
    await expect(page.getByRole('heading', { name: storedName, exact: true })).toBeVisible();
    const image = page.getByRole('img', { name: storedName, exact: true });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

    // The download is its own audited API call, not a save of the preview blob.
    const downloadResponse = waitForMessageFile(page, seeded.uid, messageId, 'Download');
    const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await downloadResponse;
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(storedName);
    expect(fs.readFileSync(await download.path()).toString('base64')).toBe(MINIMAL_PNG_BASE64);
  });

  test('/support/dashboard/issue/:id inserts a template resolved with the customer data', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({ tag: 'supdash-tmpl-cust', language: 'EN' });
    const customerMail = required(customer.mail, 'created customer must have a mail address');
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-tmpl-seed',
      type: 'GenericIssue',
      name: 'Template insert seed',
      message: 'Customer message for the template test',
    });
    const templateName = `E2E insert template ${Date.now()}`;
    // German only: the picker falls back to it for every customer language.
    const template = await apiPost<{ id: number }>(
      'support/template',
      {
        name: templateName,
        contents: { de: 'Konto $userData.id, Mail $userData.mail, Ticket $issue.uid' },
      },
      { jwt },
    );

    try {
      await openScreen(page, `/support/dashboard/issue/${seeded.supportIssueId}`, jwt);

      const msgBox = page.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)');
      await expect(msgBox).toBeVisible({ timeout: 15000 });
      await expect(msgBox).toHaveValue('');

      // userData.id and userData.mail come from getUserData(accountId); the issue payload carries no mail.
      const resolved = `Konto ${customer.userDataId}, Mail ${customerMail}, Ticket ${seeded.uid}`;
      const pickerTitle = page.getByText('Vorlage auswählen', { exact: true });

      const insertTemplate = async (): Promise<void> => {
        await page.getByTitle('Vorlage einfügen', { exact: true }).click();
        await expect(pickerTitle).toBeVisible({ timeout: 15000 });
        await page.getByPlaceholder('Vorlage suchen...').fill(templateName);
        await page.getByRole('button').filter({ hasText: templateName }).click();
        await page.getByRole('button', { name: 'Einfügen', exact: true }).click();
        await expect(pickerTitle).toHaveCount(0);
      };

      await insertTemplate();
      await expect(msgBox).toHaveValue(resolved);

      // The second opening reuses the loaded customer data and appends to the existing text.
      await insertTemplate();
      await expect(msgBox).toHaveValue(`${resolved}\n${resolved}`);
    } finally {
      await apiDelete(`support/template/${template.id}`, { jwt });
    }
  });

  test('/support/dashboard/issue/:id holds Send while a template is filled, while the API checks the text and while placeholders remain', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({ tag: 'supdash-tmpl-check-cust', language: 'EN' });
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-tmpl-check-seed',
      type: 'GenericIssue',
      name: 'Template check seed',
      message: 'Customer message for the placeholder check test',
    });
    const issueId = seeded.supportIssueId;
    const templateName = `E2E open placeholder template ${Date.now()}`;
    // The issue has no transaction, so the API cannot fill $transaction:issue.uid and leaves it in the text.
    const template = await apiPost<{ id: number }>(
      'support/template',
      { name: templateName, contents: { de: 'Ticket $issue.uid, Zahlung $transaction:issue.uid' } },
      { jwt },
    );

    try {
      await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);

      const msgBox = page.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)');
      const sendButton = page.getByRole('button', { name: 'Send', exact: true });
      const pickerTitle = page.getByText('Vorlage auswählen', { exact: true });
      await expect(msgBox).toBeVisible({ timeout: 15000 });

      // A text without placeholders can be sent at once.
      await msgBox.fill('Hallo');
      await expect(sendButton).toBeEnabled({ timeout: 15000 });

      await page.getByTitle('Vorlage einfügen', { exact: true }).click();
      await expect(pickerTitle).toBeVisible({ timeout: 15000 });
      await page.getByPlaceholder('Vorlage suchen...').fill(templateName);
      await page.getByRole('button').filter({ hasText: templateName }).click();
      // The preview is filled by the API; the open placeholder is named before the insert.
      await expect(page.getByText(`Ticket ${seeded.uid}, Zahlung $transaction:issue.uid`, { exact: true })).toBeVisible(
        {
          timeout: 15000,
        },
      );
      await expect(page.getByText('Es fehlen Werte für:', { exact: true })).toBeVisible();

      // While the API fills the inserted template, neither Send nor the shortcut sends the text.
      const insert = await holdNextRequest(page, 'support/template/resolve');
      await page.getByRole('button', { name: 'Einfügen', exact: true }).click();
      await expect(pickerTitle).toHaveCount(0);
      await expect.poll(insert.isHeld, { message: 'the insert must ask the API', timeout: 15000 }).toBe(true);
      await expect(sendButton).toBeDisabled();
      await msgBox.press('Meta+Enter');
      await insert.release();

      const filled = `Hallo\nTicket ${seeded.uid}, Zahlung $transaction:issue.uid`;
      await expect(msgBox).toHaveValue(filled);

      // The API finds the placeholder in the composer text: Send stays blocked and the placeholder is named.
      await expect(page.getByText('Der Text enthält noch Platzhalter:')).toBeVisible({ timeout: 15000 });
      await expect(sendButton).toBeDisabled();
      await expect(sendButton).toHaveAttribute(
        'title',
        'Text enthält noch Platzhalter: $transaction:issue.uid – bitte manuell korrigieren.',
      );

      // Send while the composer check of the corrected text is still out: the send checks that text itself and sends it.
      const corrected = `Hallo\nTicket ${seeded.uid}, Zahlung folgt`;
      const check = await holdNextRequest(page, 'support/template/placeholders');
      await msgBox.fill(corrected);
      await expect.poll(check.isHeld, { message: 'the corrected text must be checked', timeout: 15000 }).toBe(true);
      await expect(sendButton).toBeEnabled();
      const sendCheck = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().endsWith('/support/template/placeholders') &&
          (request.postDataJSON() as { content?: string }).content === corrected,
      );
      await sendButton.click();
      await sendCheck;

      const row = await waitForRow<{ message: string }>(
        `SELECT message FROM support_message WHERE "issueId" = $1 AND message = $2 LIMIT 1`,
        [issueId, corrected],
        20000,
      );
      expect(row.message).toBe(corrected);
      await check.release();
      // Neither the shortcut during the insert nor the blocked text sent anything else.
      const staffMessages = await queryOne<{ count: string }>(
        `SELECT COUNT(*) AS count FROM support_message WHERE "issueId" = $1 AND message LIKE 'Hallo%'`,
        [issueId],
      );
      expect(Number(staffMessages?.count)).toBe(1);
    } finally {
      await apiDelete(`support/template/${template.id}`, { jwt });
    }
  });

  test('/support/dashboard/issue/:id fills a transaction template with the transaction the clerk chooses', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({
      tag: 'supdash-tmpl-tx-cust',
      language: 'EN',
      kycLevel: 30,
      completePersonalData: true,
    });
    // Both transactions go through the customer's one buy route: the API refuses a second route for the same asset
    // (POST /v1/buy answers 409 "Buy route already exists"), so the second one reuses the route of the first.
    const transactions: Awaited<ReturnType<typeof createTransaction>>[] = [];
    for (const amount of [111, 222]) {
      transactions.push(
        await createTransaction({
          state: 'completed_buy',
          tag: 'supdash-tmpl-tx',
          userId: customer.userId,
          userDataId: customer.userDataId,
          jwt: customer.jwt,
          amount,
          inputAsset: 'CHF',
          buyId: transactions[0]?.buyId,
        }),
      );
    }
    const [chosen, other] = transactions;
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-tmpl-tx-seed',
      type: 'GenericIssue',
      name: 'Template transaction seed',
      message: 'Customer message for the transaction choice test',
    });
    const templateName = `E2E transaction template ${Date.now()}`;
    const template = await apiPost<{ id: number }>(
      'support/template',
      { name: templateName, contents: { de: 'Zahlung $transaction.uid' } },
      { jwt },
    );

    try {
      await openScreen(page, `/support/dashboard/issue/${seeded.supportIssueId}`, jwt);

      const msgBox = page.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)');
      await expect(msgBox).toBeVisible({ timeout: 15000 });

      await page.getByTitle('Vorlage einfügen', { exact: true }).click();
      await expect(page.getByText('Vorlage auswählen', { exact: true })).toBeVisible({ timeout: 15000 });
      await page.getByPlaceholder('Vorlage suchen...').fill(templateName);
      await page.getByRole('button').filter({ hasText: templateName }).click();
      // The customer has two transactions, so the API asks for a choice instead of picking one.
      const fill = page.getByRole('button', { name: 'Ausfüllen', exact: true });
      await expect(fill).toBeVisible({ timeout: 15000 });
      await fill.click();

      const choice = page.getByRole('heading', { name: 'Transaktion auswählen', exact: true });
      await expect(choice).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('row').filter({ hasText: other.uid })).toBeVisible();
      const chosenRequest = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().endsWith('/support/template/resolve') &&
          (request.postDataJSON() as { transactionId?: number }).transactionId === chosen.transactionId,
      );
      await page.getByRole('row').filter({ hasText: chosen.uid }).click();
      await chosenRequest;

      await expect(choice).toHaveCount(0);
      await expect(msgBox).toHaveValue(`Zahlung ${chosen.uid}`);
    } finally {
      await apiDelete(`support/template/${template.id}`, { jwt });
    }
  });

  test('/support/dashboard/issue/:id attaches, removes, re-attaches and sends the same file', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({ tag: 'supdash-file-cust', language: 'EN' });
    const seeded = await createSupportIssue(customer.jwt, {
      tag: 'supdash-file-seed',
      type: 'GenericIssue',
      name: 'Staff attachment seed',
      message: 'Customer message for the staff attachment test',
    });
    const issueId = seeded.supportIssueId;
    const fileName = `e2e-staff-file-${Date.now()}.pdf`;
    const file = {
      name: fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(MINIMAL_PDF_BASE64, 'base64'),
    };

    await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);

    const messagesPanel = page.locator('div.bg-white.rounded-lg.shadow-sm.p-4').filter({
      has: page.getByRole('heading', { name: /Messages/ }),
    });
    const fileInput = messagesPanel.locator('input[type="file"]');
    const selectedFileCount = (): Promise<number> =>
      fileInput.evaluate((input: HTMLInputElement) => input.files?.length ?? -1);
    const chip = messagesPanel.locator('span.truncate').filter({ hasText: fileName });
    const sendButton = messagesPanel.getByRole('button', { name: 'Send', exact: true });

    await fileInput.setInputFiles(file);
    await expect(chip).toHaveText(fileName);
    expect(await selectedFileCount()).toBe(1);

    await chip.locator('xpath=following-sibling::button').click();
    await expect(chip).toHaveCount(0);
    // setInputFiles always dispatches change, while a browser stays silent when the input still holds the
    // same file. The emptied input is therefore the proof that a visitor can choose the file again.
    await expect.poll(selectedFileCount, { message: 'removing the file must empty the file input' }).toBe(0);

    await fileInput.setInputFiles(file);
    await expect(chip).toHaveCount(1);

    const staffMessage = `E2E staff attachment ${Date.now()}`;
    await page.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)').fill(staffMessage);
    await expect(sendButton).toBeEnabled({ timeout: 15000 });
    await sendButton.click();

    const row = await waitForRow<{ issueId: number; message: string; fileUrl: string | null }>(
      `SELECT "issueId" AS "issueId", message, "fileUrl" AS "fileUrl"
       FROM support_message
       WHERE "issueId" = $1 AND message = $2
       LIMIT 1`,
      [issueId, staffMessage],
      20000,
    );
    expect(row.issueId).toBe(issueId);
    expect(row.message).toBe(staffMessage);
    expect(decryptPii(row.fileUrl)).toContain(fileName);

    await expect(messagesPanel.getByText(staffMessage, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(chip).toHaveCount(0);
    await expect.poll(selectedFileCount, { message: 'sending must empty the file input' }).toBe(0);
    expect(await fileInput.inputValue()).toBe('');

    await fileInput.setInputFiles(file);
    await expect(chip).toHaveText(fileName);
  });

  test('/support/dashboard/issue/:id shows a suggested reply only while the API offers them', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const on = await offersReplySuggestions(jwt);
    const text = `E2E suggested reply ${Date.now()}`;
    const { issueId } = await submitReplySuggestion(jwt, text);
    let suggestionRequests = 0;
    page.on('request', (request) => {
      if (request.url().endsWith(`/support/issue/${issueId}/suggestion`)) suggestionRequests += 1;
    });

    const userAnswered = page.waitForResponse(
      (res) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/v2/user' && res.ok(),
    );
    await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);
    await userAnswered;
    await expect(page.getByText(SUGGESTION_CUSTOMER_MESSAGE, { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Suggested reply', { exact: true })).toHaveCount(on ? 1 : 0);
    await expect(page.getByText(text, { exact: true })).toHaveCount(on ? 1 : 0);
    expect(suggestionRequests > 0, 'the screen asks for a suggestion only while the API offers the feature').toBe(on);
  });

  for (const { button, state } of [
    { button: 'Accept', state: 'Accepted' },
    { button: 'Discard', state: 'Rejected' },
  ] as const) {
    test(`/support/dashboard/issue/:id ${button} decides a suggested reply`, async ({ page }) => {
      const { jwt, userId } = await loginAs('Support');
      const on = await offersReplySuggestions(jwt);
      const text = `E2E suggested reply ${Date.now()}`;
      const { issueId, messageId } = await submitReplySuggestion(jwt, text);

      await openScreen(page, `/support/dashboard/issue/${issueId}`, jwt);
      // While the API does not offer the feature, the ticket shows nothing to decide, and the case ends there.
      if (!on) {
        await expect(page.getByText(SUGGESTION_CUSTOMER_MESSAGE, { exact: true }).first()).toBeVisible({
          timeout: 15000,
        });
        await page.waitForLoadState('networkidle');
        await expect(page.getByText(text, { exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: button, exact: true })).toHaveCount(0);
        return;
      }
      await expect(page.getByText('Suggested reply', { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText(text, { exact: true })).toBeVisible();
      const composer = page.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)');
      await expect(composer).toHaveValue('');

      await page.getByRole('button', { name: button, exact: true }).click();

      const decided = await waitForRow<{ handledById: number }>(
        `SELECT "suggestionHandledById" AS "handledById" FROM support_message WHERE id = $1 AND "suggestionState" = $2`,
        [messageId, state],
        15000,
      );
      const staff = await queryOne<{ userDataId: number }>(
        `SELECT "userDataId" AS "userDataId" FROM "user" WHERE id = $1`,
        [userId],
      );
      expect(decided.handledById).toBe(required(staff, 'the staff user must exist').userDataId);

      await expect(page.getByText('Suggested reply', { exact: true })).toHaveCount(0);
      await expect(composer).toHaveValue(state === 'Accepted' ? text : '');

      // The API offers no decided suggestion again: a new visit shows none.
      const loaded = page.waitForResponse(
        (res) => res.request().method() === 'GET' && res.url().endsWith(`/support/issue/${issueId}/suggestion`),
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      expect(((await (await loaded).json()) as { suggestion: unknown }).suggestion).toBeNull();
      await expect(composer).toBeVisible();
      await expect(page.getByText('Suggested reply', { exact: true })).toHaveCount(0);
    });
  }

  test('/support/user/:id loads the customer email for staff', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const mail = `e2e+supdash-user-${Date.now()}@dfx.swiss`;
    const customer = await createUser({ tag: 'supdash-user', language: 'EN', mail });

    await openScreen(page, `/support/user/${customer.userDataId}`, jwt);

    // UserDataPanel personal-data rows: key "mail" + the value we set.
    await expect(page.getByText(mail, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('mail', { exact: true }).first()).toBeVisible();
    // Tab strip is unique to this user detail screen (Transactions tab always present).
    await expect(page.getByRole('button', { name: /Transactions/ })).toBeVisible();
  });

  // A route id that is no number (a link built from an undefined id) used to reach the API as GET /v1/support/NaN.
  test('/support/user/:id with a non-numeric id shows Invalid ID and sends no support request', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const supportPaths: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/v1\/support\/(NaN|undefined)(\/|$)/.test(path)) supportPaths.push(path);
    });

    for (const id of ['NaN', 'undefined']) {
      await openScreen(page, `/support/user/${id}`, jwt);
      await expect(page.getByText('Invalid ID', { exact: true })).toBeVisible({ timeout: 15000 });
    }

    expect(supportPaths, 'no support request may carry a non-numeric id').toEqual([]);
  });

  test('/notes creates a support_note via NoteComposer', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const subject = `E2E note subject ${Date.now()}`;
    const content = `E2E note content body ${Date.now()}`;

    await openScreen(page, '/notes', jwt);

    await expect(page.getByRole('button', { name: '+ Neue Notiz' })).toBeVisible();
    await page.getByRole('button', { name: '+ Neue Notiz' }).click();

    await expect(page.getByPlaceholder('Neue Notiz...')).toBeVisible();
    // Support role: no department selector (Admin-only).
    await expect(page.locator('select').filter({ hasText: '— Department —' })).toHaveCount(0);

    await page.getByPlaceholder('Betreff (optional)').fill(subject);
    await page.getByPlaceholder('Neue Notiz...').fill(content);
    await page.getByRole('button', { name: 'Notiz speichern' }).click();

    const note = await waitForRow<{ id: number; subject: string; content: string }>(
      `SELECT id, subject, content FROM support_note WHERE content = $1 ORDER BY id DESC LIMIT 1`,
      [content],
      15000,
    );
    expect(note.content).toBe(content);
    expect(note.subject).toBe(subject);
  });

  // Showing and editing a note on /notes. Against an API whose notes list carries the text, the text shows at once;
  // against one whose list carries none (DFXswiss/backend#7123), the note offers "Text anzeigen", which loads it from
  // GET /v1/support/note/:id, and Edit loads it before the editor opens. Both paths end in the same visible text.
  test('/notes shows a note text and saves an edited text', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const subject = `E2E edit subject ${Date.now()}`;
    const content = `E2E edit content ${Date.now()}`;
    const edited = `E2E edited content ${Date.now()}`;

    // Starting state: the note, written through the API as the composer does.
    await apiPost('support/note', { subject, content }, { jwt });
    const created = await waitForRow<{ id: number }>(
      `SELECT id FROM support_note WHERE subject = $1 ORDER BY id DESC LIMIT 1`,
      [subject],
      15000,
    );

    await openScreen(page, '/notes', jwt);
    const card = page.locator('div.rounded-lg.p-3', { hasText: subject });
    await expect(card).toBeVisible({ timeout: 15000 });

    // Wait for either outcome before deciding: the text in the list, or the button that loads it.
    const showText = card.getByRole('button', { name: 'Text anzeigen' });
    await expect(card.getByText(content, { exact: true }).or(showText)).toBeVisible();
    if (await showText.isVisible()) {
      const single = page.waitForResponse(
        (res) => res.request().method() === 'GET' && res.url().endsWith(`/support/note/${created.id}`),
      );
      await showText.click();
      expect((await single).ok()).toBe(true);
    }
    await expect(card.getByText(content, { exact: true })).toBeVisible();

    // In the editor the subject is only an input's value, which `hasText` does not match, so the editor is found as
    // the page's one open form: the composer is closed, and the list opens one editor at a time.
    await card.getByTitle('Edit').click();
    const textarea = page.locator('textarea');
    await expect(textarea).toHaveCount(1);
    await expect(textarea).toHaveValue(content);
    await expect(page.getByPlaceholder('Betreff (optional)')).toHaveValue(subject);
    await textarea.fill(edited);
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();

    const saved = await waitForMatchingRow<{ content: string }>(
      `SELECT content FROM support_note WHERE id = $1`,
      [created.id],
      (row) => row.content === edited,
      15000,
    );
    expect(saved.content).toBe(edited);

    // After the list reloads, the note shows the saved text (loaded again where the list carries none).
    const reloaded = page.locator('div.rounded-lg.p-3', { hasText: subject });
    // The page may still show the editor or the loading box: wait for the reloaded card with either outcome.
    const showAgain = reloaded.getByRole('button', { name: 'Text anzeigen' });
    const editedText = reloaded.getByText(edited, { exact: true });
    await expect(editedText.or(showAgain)).toBeVisible({ timeout: 15000 });
    if (await showAgain.isVisible()) await showAgain.click();
    await expect(editedText).toBeVisible({ timeout: 15000 });
  });

  // The message of the notes list belongs to the newest action (DFXswiss/app#2554). Note A is deleted after the page
  // loaded, so loading its text fails for real (404); its request is held back while a newer load of note B succeeds,
  // and when A's failure answers late it shows no message. A load of A started afterwards does show its failure.
  test('/notes shows a late text load failure only while no newer action came', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const stamp = Date.now();
    const subjectA = `E2E order A ${stamp}`;
    const subjectB = `E2E order B ${stamp}`;
    const contentB = `E2E order content B ${stamp}`;

    // Starting state: two notes, written through the API as the composer does.
    await apiPost('support/note', { subject: subjectA, content: `E2E order content A ${stamp}` }, { jwt });
    await apiPost('support/note', { subject: subjectB, content: contentB }, { jwt });
    const noteA = await waitForRow<{ id: number }>(
      `SELECT id FROM support_note WHERE subject = $1 ORDER BY id DESC LIMIT 1`,
      [subjectA],
      15000,
    );

    await openScreen(page, '/notes', jwt);
    const cardA = page.locator('div.rounded-lg.p-3', { hasText: subjectA });
    const cardB = page.locator('div.rounded-lg.p-3', { hasText: subjectB });
    // The list carries no text (DFXswiss/backend#7123 with withText=false of DFXswiss/app#2526): each note offers the button.
    await expect(cardA.getByRole('button', { name: 'Text anzeigen' })).toBeVisible({ timeout: 15000 });
    await expect(cardB.getByRole('button', { name: 'Text anzeigen' })).toBeVisible();

    // Note A goes away after the page loaded, as when another staff member deletes it meanwhile.
    await apiDelete(`support/note/${noteA.id}`, { jwt });

    // A's request reaches the real API only once released; its real answer, a 404, then arrives late.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/support/note/${noteA.id}`, async (route) => {
      await held;
      await route.continue();
    });
    const lateA = page.waitForResponse((res) => res.url().endsWith(`/support/note/${noteA.id}`));
    await cardA.getByRole('button', { name: 'Text anzeigen' }).click();

    // The newer action: B's text loads and shows.
    await cardB.getByRole('button', { name: 'Text anzeigen' }).click();
    await expect(cardB.getByText(contentB, { exact: true })).toBeVisible({ timeout: 15000 });

    release();
    expect((await lateA).status()).toBe(404);
    // The page has handled the late answer once A's button is enabled again: the loading state ends in the same render
    // in which a message would show, so the check below sees the settled page, not the moment the response arrived.
    await expect(cardA.getByRole('button', { name: 'Text anzeigen' })).toBeEnabled({ timeout: 15000 });
    await expect(page.getByText('Note not found')).toHaveCount(0);

    // A load of A started now is the newest action: its failure shows.
    await page.unroute(`**/support/note/${noteA.id}`);
    await cardA.getByRole('button', { name: 'Text anzeigen' }).click();
    await expect(page.getByText('Note not found')).toBeVisible({ timeout: 15000 });
  });

  test('/templates creates a support_issue_template via TemplateComposer', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const name = `E2E Vorlage ${Date.now()}`;
    const contentDe = `Guten Tag $userData.firstname – E2E template ${Date.now()}`;

    await openScreen(page, '/templates', jwt);

    await expect(page.getByRole('button', { name: '+ Neue Vorlage' })).toBeVisible();
    await expect(page.getByText('Hilfe zur Platzhalter-Syntax')).toBeVisible();

    await page.getByRole('button', { name: '+ Neue Vorlage' }).click();

    await expect(page.getByPlaceholder('Name der Vorlage')).toBeVisible();
    await page.getByPlaceholder('Name der Vorlage').fill(name);
    await page.getByPlaceholder('Inhalt auf Deutsch – Platzhalter wie $userData.firstname einfügen').fill(contentDe);

    await page.getByRole('button', { name: 'Vorlage speichern' }).click();

    const tmpl = await waitForRow<{ id: number; name: string; contentDe: string }>(
      `SELECT id, name, "contentDe" AS "contentDe"
       FROM support_issue_template
       WHERE name = $1
       ORDER BY id DESC
       LIMIT 1`,
      [name],
      15000,
    );
    expect(tmpl.name).toBe(name);
    expect(tmpl.contentDe).toBe(contentDe);
  });

  test('/templates shows the placeholders of GET support/template/tokens and inserts one into a new template', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Support');
    const name = `E2E Vorlage Platzhalter ${Date.now()}`;

    await openScreen(page, '/templates', jwt);
    await page.getByRole('button', { name: '+ Neue Vorlage' }).click();
    const contentDe = page.getByPlaceholder('Inhalt auf Deutsch – Platzhalter wie $userData.firstname einfügen');
    await contentDe.fill('Ihre Zahlung ');

    const tokensResponse = page.waitForResponse(
      (res) => res.request().method() === 'GET' && res.url().endsWith('/support/template/tokens'),
    );
    await page.getByRole('button', { name: '+ Platzhalter einfügen', exact: true }).click();
    const response = await tokensResponse;
    expect(response.status()).toBe(200);
    const catalogue = (await response.json()) as { tokens: { key: string }[] }[];
    const keys = catalogue.flatMap((group) => group.tokens.map((token) => token.key));
    expect(keys).toEqual(
      expect.arrayContaining(['userData.mail', 'transaction.uid', 'transaction:last.uid', 'issue.uid']),
    );

    // Every token of the API is offered once, a transaction token without selector marked for the choice.
    for (const key of keys) {
      await expect(
        page.getByRole('button', { name: new RegExp(`^\\$${escapeRegExp(key)}(\\s*\\[ \\])?$`) }),
      ).toHaveCount(1);
    }
    await expect(page.getByRole('button', { name: /^\$transaction\.uid\s*\[ \]$/ })).toHaveCount(1);

    await page.getByRole('button', { name: '$transaction:last.uid', exact: true }).click();
    await expect(contentDe).toHaveValue('Ihre Zahlung $transaction:last.uid');

    await page.getByPlaceholder('Name der Vorlage').fill(name);
    await page.getByRole('button', { name: 'Vorlage speichern' }).click();
    const tmpl = await waitForRow<{ id: number; contentDe: string }>(
      `SELECT id, "contentDe" AS "contentDe" FROM support_issue_template WHERE name = $1 ORDER BY id DESC LIMIT 1`,
      [name],
      15000,
    );
    expect(tmpl.contentDe).toBe('Ihre Zahlung $transaction:last.uid');
    await apiDelete(`support/template/${tmpl.id}`, { jwt });
  });

  test('/support/dashboard/all customer search fills a template for the account and copies it', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    const customer = await createUser({ tag: 'supdash-copy-cust', language: 'EN' });
    const customerMail = required(customer.mail, 'created customer must have a mail address');
    const templateName = `E2E copy template ${Date.now()}`;
    const content = 'Konto $userData.id, Mail $userData.mail';
    const template = await apiPost<{ id: number }>(
      'support/template',
      { name: templateName, contents: { de: content } },
      { jwt },
    );

    try {
      // The stack serves the app over plain http, where the browser offers no navigator.clipboard: the app copies through
      // copy-to-clipboard, and the test records what that copies (set up before the page loads).
      const copied = await recordCopiedTexts(page);
      await openScreen(page, '/support/dashboard/all', jwt);

      await page.getByRole('button', { name: /Customer Search/ }).click();
      const searchField = page.getByPlaceholder(/Search by ID, email, phone/);
      await searchField.fill(customerMail);
      await searchField.press('Enter');
      // The search list shows the mail masked as `local@***` (the API's PII read limit); the row is the account's ID.
      const customerRow = page
        .getByRole('row')
        .filter({ has: page.getByRole('cell', { name: String(customer.userDataId), exact: true }) })
        .filter({ hasText: `${customerMail.split('@')[0]}@***` });
      await expect(customerRow).toBeVisible({ timeout: 15000 });
      // The API fills the template for the account (no issue) that the search found. The window selects its
      // first template by itself as it opens and asks once per text, so the wait starts before the click.
      const resolveRequest = page.waitForRequest((request) => {
        if (request.method() !== 'POST' || !request.url().endsWith('/support/template/resolve')) return false;
        const body = request.postDataJSON() as { content?: string; userDataId?: number; issueId?: number };
        return body.content === content && body.userDataId === customer.userDataId && body.issueId === undefined;
      });
      await customerRow.getByRole('button', { name: 'Template', exact: true }).click();

      await expect(page.getByText('Vorlage auswählen', { exact: true })).toBeVisible({ timeout: 15000 });
      await page.getByPlaceholder('Vorlage suchen...').fill(templateName);
      await page.getByRole('button').filter({ hasText: templateName }).click();
      await resolveRequest;

      const filled = `Konto ${customer.userDataId}, Mail ${customerMail}`;
      await expect(page.getByText(filled, { exact: true })).toBeVisible({ timeout: 15000 });
      const copyButton = page.getByRole('button', { name: 'Kopieren', exact: true });
      await expect(copyButton).toBeEnabled({ timeout: 15000 });
      await copyButton.click();

      await expect(page.getByText('Vorlage auswählen', { exact: true })).toHaveCount(0);
      await expect.poll(() => copied, { timeout: 10000 }).toEqual([filled]);
    } finally {
      await apiDelete(`support/template/${template.id}`, { jwt });
    }
  });
});
