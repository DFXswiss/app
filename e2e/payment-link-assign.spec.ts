import { bech32 } from 'bech32';
import { expect, test, type Page, type Route } from './visual/fixtures';

/**
 * Visual baselines for the form that assigns a blank payment link (/pl/assign).
 * The app reaches it from /pl?lightning=<lnurl> when the link answers 400 with the code PAYMENT_LINK_NOT_ASSIGNED;
 * these specs answer that GET and the PUT /v1/paymentLink/assign themselves.
 * Variants: a blank with an externalId (named in the heading), a blank whose answer carries
 * `"externalId": null` (heading without an id), and the error a failed assignment shows.
 * These specs run in the visual gate (.github/workflows/visual.yml).
 * A green run does not prove that the API answers a blank link or an assignment this way; the real
 * test of the assignment is e2e-stack/specs/payment-links.spec.ts.
 */

const UNIQUE_ID = 'pl_blank0123456789abcdef';
const LNURL_TARGET = `http://127.0.0.1:9/v1/lnurlp/${UNIQUE_ID}`;
const LIGHTNING = bech32.encode('lnurl', bech32.toWords(Buffer.from(LNURL_TARGET, 'utf8')), 1023).toUpperCase();

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function stubApi(
  page: Page,
  externalId: string | null,
  assign: { status: number; body: unknown },
): Promise<void> {
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/setting/infoBanner') return fulfillJson(route, 200, null);
    if (path === '/v1/language') {
      return fulfillJson(route, 200, [
        { id: 1, name: 'Deutsch', symbol: 'DE' },
        { id: 2, name: 'English', symbol: 'EN' },
      ]);
    }
    if (path === `/v1/lnurlp/${UNIQUE_ID}`) {
      return fulfillJson(route, 400, {
        id: UNIQUE_ID,
        externalId,
        statusCode: 400,
        message: 'Payment link not assigned',
        error: 'Bad Request',
        code: 'PAYMENT_LINK_NOT_ASSIGNED',
      });
    }
    if (path === '/v1/paymentLink/assign') return fulfillJson(route, assign.status, assign.body);
    return fulfillJson(route, 200, []);
  });
  await page.route('**/v2/**', (route) => fulfillJson(route, 200, {}));
}

async function openAssign(page: Page): Promise<void> {
  await page.goto(`/pl?lightning=${encodeURIComponent(LIGHTNING)}&lang=en`);
  await expect(page).toHaveURL(/\/pl\/assign/);
  await expect(page.getByRole('button', { name: 'Assign', exact: true })).toBeVisible();
}

test.describe('Payment link assign', () => {
  test('visual regression - blank link with externalId', async ({ page }) => {
    await stubApi(page, 'TERMINAL-42', { status: 200, body: {} });
    await openAssign(page);

    await expect(page.getByRole('heading', { name: "Assign payment link 'TERMINAL-42'" })).toBeVisible();
    await expect(page.getByPlaceholder('My organization')).toBeVisible();
    await expect(page).toHaveScreenshot('payment-link-assign-external-id.png', { animations: 'disabled' });
  });

  test('visual regression - blank link without externalId', async ({ page }) => {
    await stubApi(page, null, { status: 200, body: {} });
    await openAssign(page);

    await expect(page.getByRole('heading', { name: 'Assign payment link', exact: true })).toBeVisible();
    await expect(page.getByPlaceholder('My organization')).toBeVisible();
    await expect(page).toHaveScreenshot('payment-link-assign-no-external-id.png', { animations: 'disabled' });
  });

  test('visual regression - failed assignment', async ({ page }) => {
    await stubApi(page, null, {
      status: 404,
      body: { statusCode: 404, message: 'Payment link not found', error: 'Not Found' },
    });
    await openAssign(page);

    const publicName = page.getByPlaceholder('My organization');
    await publicName.fill('Bäckerei Muster');
    await publicName.blur();
    await page.getByRole('button', { name: 'Assign', exact: true }).click();

    await expect(page.getByText('Payment link not found', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('payment-link-assign-error.png', { animations: 'disabled' });
  });
});
