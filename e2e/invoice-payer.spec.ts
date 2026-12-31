import { expect, test, type Page, type Route } from './visual/fixtures';

/**
 * Visual baselines for the invoice page in the words of the payer (/invoice?recipient=<route>&pay=1, the QR code a
 * merchant prints on paper invoices; switch invoicePayerMode, on in the switch set `test` of the visual gate).
 * Variants: the filled form of a printed merchant on phone and desktop, a merchant the payer types in, an unknown
 * merchant, a merchant that cannot be looked up, and an invoice the API refuses.
 * These specs answer GET /v1/paymentLink/recipient and GET /v1/paymentLink/payment themselves.
 * A green run does not prove that the API answers this way; the real test of the way from /invoice to /pl is
 * e2e-stack/specs/payment-links.spec.ts.
 */

const PHONE = { width: 390, height: 844 };

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

interface Answer {
  status: number;
  body: unknown;
}

const MERCHANT: Answer = { status: 200, body: { currency: { id: 1, name: 'CHF' } } };
const QUOTE: Answer = { status: 200, body: { quote: { id: 'plq_0123456789abcdef' } } };

async function stubApi(page: Page, recipient: Answer, payment: Answer = QUOTE): Promise<void> {
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/setting/infoBanner') return fulfillJson(route, 200, null);
    if (path === '/v1/language') {
      return fulfillJson(route, 200, [
        { id: 1, name: 'Deutsch', symbol: 'DE' },
        { id: 2, name: 'English', symbol: 'EN' },
      ]);
    }
    if (path === '/v1/paymentLink/recipient') return fulfillJson(route, recipient.status, recipient.body);
    if (path === '/v1/paymentLink/payment') return fulfillJson(route, payment.status, payment.body);
    return fulfillJson(route, 200, []);
  });
  await page.route('**/v2/**', (route) => fulfillJson(route, 200, {}));
}

async function fillInvoice(page: Page): Promise<void> {
  const invoiceNumber = page.getByPlaceholder('Invoice number');
  await expect(invoiceNumber).toBeEnabled();
  await invoiceNumber.fill('RE-2026-042');
  const amount = page.getByPlaceholder('Amount');
  await amount.fill('120.5');
  await amount.blur();
}

test.describe('Invoice page for the payer', () => {
  for (const { name, viewport } of [
    { name: 'phone', viewport: PHONE },
    { name: 'desktop', viewport: undefined },
  ]) {
    test(`visual regression - printed merchant, ${name}`, async ({ page }) => {
      if (viewport) await page.setViewportSize(viewport);
      await stubApi(page, MERCHANT);
      await page.goto('/invoice?recipient=garden-shop&pay=1&lang=en');
      await fillInvoice(page);

      await expect(page.getByRole('group', { name: 'Merchant' })).toContainText('garden-shop');
      await expect(page.getByRole('button', { name: 'Continue to payment' })).toBeEnabled();
      await expect(page).toHaveScreenshot(`invoice-payer-printed-merchant-${name}.png`, { animations: 'disabled' });
    });
  }

  test('visual regression - merchant typed in', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubApi(page, MERCHANT);
    await page.goto('/invoice?pay=1&lang=en');
    // the page focuses the empty field itself, shortly after it opened; the picture shows it with the focus
    const merchant = page.getByPlaceholder('Merchant');
    await expect(merchant).toBeFocused();
    await merchant.fill('garden-shop');

    await expect(page.getByRole('img', { name: 'Merchant found' })).toBeVisible();
    await expect(page.getByPlaceholder('Invoice number')).toBeEnabled();
    await expect(page).toHaveScreenshot('invoice-payer-typed-merchant.png', { animations: 'disabled' });
  });

  test('visual regression - unknown merchant', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubApi(page, {
      status: 404,
      body: { statusCode: 404, message: 'Payment route not found', error: 'Not Found' },
    });
    await page.goto('/invoice?recipient=garden-shop&pay=1&lang=en');

    await expect(page.getByText(/DFX does not know this merchant/)).toBeVisible();
    await expect(page).toHaveScreenshot('invoice-payer-unknown-merchant.png', { animations: 'disabled' });
  });

  test('visual regression - merchant lookup fails', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubApi(page, {
      status: 503,
      body: { statusCode: 503, message: 'Service Unavailable', error: 'Service Unavailable' },
    });
    await page.goto('/invoice?recipient=garden-shop&pay=1&lang=en');

    await expect(page.getByText('Service Unavailable', { exact: true })).toBeVisible();
    await expect(page.getByText(/DFX does not know this merchant/)).toHaveCount(0);
    await expect(page).toHaveScreenshot('invoice-payer-lookup-error.png', { animations: 'disabled' });
  });

  test('visual regression - refused invoice', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubApi(page, MERCHANT, {
      status: 409,
      body: { statusCode: 409, message: 'Payment complete', error: 'Conflict' },
    });
    await page.goto('/invoice?recipient=garden-shop&pay=1&lang=en');
    await fillInvoice(page);

    await expect(page.getByText(/This invoice is already paid or cannot be paid here/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue to payment' })).toBeDisabled();
    await expect(page).toHaveScreenshot('invoice-payer-refused.png', { animations: 'disabled' });
  });
});
