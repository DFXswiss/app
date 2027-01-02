import { READ_RETRY_DELAYS_MS } from '../src/util/retried-read.util';
import { readRepeats } from './helpers/read-repeats';
import { expect, Page, Route, test } from './visual/fixtures';

const OTP = 'synthetic-merge-otp';
const KYC_HASH = 'SYNTHETIC_MASTER_KYC_HASH';

const OPEN_PREVIEW = {
  status: 'Open',
  reason: 'Mail',
  addresses: ['0x12***1234'],
  accountMail: 'mast***@example.com',
};

const CHF_FIAT = {
  id: 1,
  name: 'CHF',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

// No session: the page loads only what the app loads for every visitor, and no user, KYC or bank accounts.
const GET_RESPONSES: Record<string, unknown> = {
  '/v1/language': [
    { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
    { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
  ],
  '/v1/fiat': [CHF_FIAT],
  '/v1/asset': [],
  '/v1/country': [],
  '/v1/setting/infoBanner': null,
};

/** A synthetic API answer: status code and JSON body (an error body carries the API's message). */
interface Answer {
  status: number;
  body?: unknown;
}

interface MergeAnswers {
  /** `undefined` leaves the preview unanswered, so the page keeps loading. */
  preview?: Answer;
  confirm?: Answer;
  reject?: Answer;
}

interface MergeCalls {
  confirm: number;
  reject: number;
}

const OPEN: MergeAnswers = {
  preview: { status: 200, body: OPEN_PREVIEW },
  // Confirmed from a mail app without a session: the API merges but issues no access token.
  confirm: { status: 201, body: { kycHash: KYC_HASH } },
  reject: { status: 201 },
};

// The error body of the API; `code` is the stable code of a rejection the page decides on.
function apiError(statusCode: number, message: string, code?: string): Answer {
  return { status: statusCode, body: { statusCode, message, ...(code && { code }) } };
}

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function answer(route: Route, { status, body }: Answer): Promise<void> {
  if (body === undefined) return route.fulfill({ status, body: '' });
  await json(route, body, status);
}

async function installRoutes(page: Page, answers: MergeAnswers = OPEN): Promise<MergeCalls> {
  const calls: MergeCalls = { confirm: 0, reject: 0 };

  await page.route(/\/v[12]\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/auth/merge' && url.searchParams.get('code') === OTP) {
      // No answer: the request stays open until the test ends.
      if (!answers.preview) return new Promise<void>(() => undefined);
      return answer(route, answers.preview);
    }

    if (
      method === 'POST' &&
      path === '/v1/auth/merge/confirm' &&
      request.postDataJSON()?.code === OTP &&
      answers.confirm
    ) {
      calls.confirm++;
      return answer(route, answers.confirm);
    }

    if (
      method === 'POST' &&
      path === '/v1/auth/merge/reject' &&
      request.postDataJSON()?.code === OTP &&
      answers.reject
    ) {
      calls.reject++;
      return answer(route, answers.reject);
    }

    if (method === 'GET' && path in GET_RESPONSES) return json(route, GET_RESPONSES[path]);

    if (method === 'POST' && path === '/v1/log/clientError') return json(route, {}, 201);

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  return calls;
}

async function openMergeLink(page: Page): Promise<void> {
  await page.goto(`/account-merge?otp=${OTP}&lang=en`);
}

async function expectNoButtons(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toHaveCount(0);
}

async function expectScreenshot(page: Page, name: string): Promise<void> {
  // The header logo is a picture of another host, answered from its copy (e2e/visual/fixtures.ts) after the first
  // paint. Without this wait a screenshot can be taken, and found stable, before the logo arrives (the loading state
  // did so in a gate run, with the preview request still open).
  await expect.poll(() => page.evaluate(() => Array.from(document.images).every((image) => image.complete))).toBe(true);
  await page.evaluate(() =>
    Promise.all(Array.from(document.images).map((image) => image.decode().catch(() => undefined))),
  );
  await expect(page).toHaveScreenshot(name, { fullPage: true, animations: 'disabled' });
}

test.describe('Account Merge - UI Flow', () => {
  test('shows a spinner while the preview loads', async ({ page }) => {
    await installRoutes(page, { ...OPEN, preview: undefined });

    await openMergeLink(page);

    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
    await page.waitForTimeout(1000);
    await expectScreenshot(page, 'account-merge-loading.png');
  });

  test('shows what will be added and changes nothing before a button is clicked', async ({ page }) => {
    const calls = await installRoutes(page);

    await openMergeLink(page);

    await expect(page.getByText('This wallet address will be added to the account mast***@example.com:')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('0x12***1234', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toBeEnabled();
    expect(calls).toEqual({ confirm: 0, reject: 0 });
    await expectScreenshot(page, 'account-merge-preview.png');
  });

  test('names a login key of one of the accounts before the merge', async ({ page }) => {
    await installRoutes(page, { preview: { status: 200, body: { ...OPEN_PREVIEW, loginKey: true } } });

    await openMergeLink(page);

    await expect(
      page.getByText('Whoever holds this key can log in to the account mast***@example.com after the merge.'),
    ).toBeVisible({ timeout: 15000 });
    await expectScreenshot(page, 'account-merge-login-key.png');
  });

  test('adds the address on the click and shows the My account button', async ({ page }) => {
    const calls = await installRoutes(page);

    await openMergeLink(page);
    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click({ timeout: 15000 });

    await expect(page.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'My account', exact: true })).toBeVisible();
    expect(calls).toEqual({ confirm: 1, reject: 0 });
    await expectScreenshot(page, 'account-merge-confirmed.png');
  });

  test('rejects the address on the click and confirms that nothing was merged', async ({ page }) => {
    const calls = await installRoutes(page);

    await openMergeLink(page);
    await page.getByRole('button', { name: 'Reject wallet address', exact: true }).click({ timeout: 15000 });

    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Nothing was merged. The accounts stay separate.', { exact: true })).toBeVisible();
    expect(calls).toEqual({ confirm: 0, reject: 1 });
    await expectScreenshot(page, 'account-merge-rejected.png');
  });

  // A request that is no longer open ends on a final state without buttons.
  const FINAL_PREVIEWS: [string, string, string][] = [
    ['Completed', 'Request already confirmed', 'account-merge-final-completed.png'],
    ['Rejected', 'Request rejected', 'account-merge-final-rejected.png'],
    ['Expired', 'Link expired', 'account-merge-final-expired.png'],
    // A status this page does not know: neutral, it claims nothing about what happened.
    ['SomethingNew', 'Link no longer available', 'account-merge-final-unavailable.png'],
  ];

  for (const [status, title, screenshot] of FINAL_PREVIEWS) {
    test(`shows a ${status} request as final, without buttons`, async ({ page }) => {
      await installRoutes(page, { preview: { status: 200, body: { status } } });

      await openMergeLink(page);

      await expect(page.getByText(title, { exact: true })).toBeVisible({ timeout: 15000 });
      await expectNoButtons(page);
      await expectScreenshot(page, screenshot);
    });
  }

  test('shows an invalid link for an unknown code, without buttons', async ({ page }) => {
    await installRoutes(page, { preview: apiError(404, 'Account merge information not found') });

    await openMergeLink(page);

    await expect(page.getByText('Invalid link', { exact: true })).toBeVisible({ timeout: 15000 });
    await expectNoButtons(page);
    await expectScreenshot(page, 'account-merge-final-invalid.png');
  });

  test('shows the error when the preview cannot be loaded', async ({ page }) => {
    await installRoutes(page, { preview: apiError(500, 'Internal server error') });
    // the preview fails every time: the page's clock passes the waits of the repeated read
    const passRepeats = await readRepeats(page, '/v1/auth/merge', READ_RETRY_DELAYS_MS);

    await openMergeLink(page);

    await passRepeats(page.getByText('Internal server error', { exact: true }));
    await expect(page.getByText('Internal server error', { exact: true })).toBeVisible({ timeout: 15000 });
    await expectNoButtons(page);
    await expectScreenshot(page, 'account-merge-load-failed.png');
  });

  // Answers of the add click that end the request.
  const FINAL_CONFIRMS: [string, Answer, string, string][] = [
    [
      'an already used link',
      apiError(409, 'Merge request already used'),
      'Link already used',
      'account-merge-final-used.png',
    ],
    [
      'accounts that changed since the request',
      apiError(
        400,
        'Accounts changed since the merge request, please request the merge again',
        'MERGE_ACCOUNTS_CHANGED',
      ),
      'Accounts changed',
      'account-merge-final-accounts-changed.png',
    ],
  ];

  for (const [name, confirm, title, screenshot] of FINAL_CONFIRMS) {
    test(`ends on a final state for ${name}`, async ({ page }) => {
      const calls = await installRoutes(page, { ...OPEN, confirm });

      await openMergeLink(page);
      await page.getByRole('button', { name: 'Add wallet address', exact: true }).click({ timeout: 15000 });

      await expect(page.getByText(title, { exact: true })).toBeVisible({ timeout: 15000 });
      await expectNoButtons(page);
      expect(calls).toEqual({ confirm: 1, reject: 0 });
      await expectScreenshot(page, screenshot);
    });
  }

  test('opens the rejection prompt of the mail link and changes nothing before the click', async ({ page }) => {
    const calls = await installRoutes(page);

    await page.goto(`/account-merge?otp=${OTP}&action=reject&lang=en`);

    await expect(page.getByRole('button', { name: 'Reject request', exact: true })).toBeEnabled({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Review request', exact: true })).toBeEnabled();
    await expect(page.getByText('If you did not make this request, reject it. Never confirm it.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
    expect(calls).toEqual({ confirm: 0, reject: 0 });
    await expectScreenshot(page, 'account-merge-reject-prompt.png');
  });

  test('shows the rejection prompt on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const calls = await installRoutes(page);

    await page.goto(`/account-merge?otp=${OTP}&action=reject&lang=en`);

    await expect(page.getByRole('button', { name: 'Reject request', exact: true })).toBeEnabled({ timeout: 15000 });
    expect(calls).toEqual({ confirm: 0, reject: 0 });
    await expectScreenshot(page, 'account-merge-reject-prompt-mobile.png');
  });

  test('rejects from the prompt with the keyboard and shows the outcome', async ({ page }) => {
    const calls = await installRoutes(page);

    await page.goto(`/account-merge?otp=${OTP}&action=reject&lang=en`);
    await page.getByRole('button', { name: 'Reject request', exact: true }).focus({ timeout: 15000 });
    await page.keyboard.press('Enter');

    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Nothing was merged. The accounts stay separate.', { exact: true })).toBeVisible();
    expect(calls).toEqual({ confirm: 0, reject: 1 });
  });

  test('keeps the preview and shows the error when the merge fails for another reason', async ({ page }) => {
    const calls = await installRoutes(page, { ...OPEN, confirm: apiError(400, 'The merge failed for another reason') });

    await openMergeLink(page);
    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click({ timeout: 15000 });

    await expect(page.getByText('The merge failed for another reason', { exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toBeEnabled();
    expect(calls).toEqual({ confirm: 1, reject: 0 });
    await expectScreenshot(page, 'account-merge-action-error.png');
  });
});
