// Visual variants: admin list, expanded admin assign form, the list of a Support staff member with the customer
// confirmation of each credit, and the confirmation dialog of the mail resend on the desktop and a mobile width.
import { expect, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withStaffCapabilities } from './helpers/staff-capabilities';

// The API decides who assigns and answers it in the capabilities of GET /v2/user: only Admin assigns a credit a type
// (canAssignBankTx, PUT bankTx/:id). Staff never assign a customer's payment to a buy route here; the customer confirms
// it through the unassigned-transaction mail, so every other staff session sees the list read-only.
type StaffRole = 'Admin' | 'Support';

type UnassignedBankTxFixture = {
  id: number;
  transactionId?: number;
  accountServiceRef: string;
  bookingDate?: string;
  amount: number;
  currency: string;
  creditDebitIndicator?: 'CRDT' | 'DBIT';
  type: string;
  name?: string;
  iban?: string;
  remittanceInfo?: string;
  endToEndId?: string;
  boundUserDataId?: number;
  boundByStaff: boolean;
  mailSendDate?: string;
  mailResendAllowed: boolean;
};

const UNASSIGNED_ROW_CREDIT: UnassignedBankTxFixture = {
  id: 501,
  accountServiceRef: 'ASR-SYN-000501',
  bookingDate: '2026-01-15T00:00:00.000Z',
  endToEndId: 'E2E-SYN-000501',
  amount: 250.5,
  currency: 'EUR',
  creditDebitIndicator: 'CRDT',
  name: 'Anna Gutschrift',
  iban: 'CH9300762011623852957',
  remittanceInfo: 'Invoice 2026-0501',
  type: 'Unknown',
  // bound to its customer, who was mailed and has not confirmed yet
  boundUserDataId: 8801,
  boundByStaff: false,
  mailSendDate: '2026-01-15T09:30:00.000Z',
  mailResendAllowed: true,
};

const UNASSIGNED_ROW_DEBIT: UnassignedBankTxFixture = {
  id: 502,
  accountServiceRef: 'ASR-SYN-000502',
  bookingDate: '2026-01-16T00:00:00.000Z',
  endToEndId: 'E2E-SYN-000502',
  amount: 100,
  currency: 'CHF',
  creditDebitIndicator: 'DBIT',
  name: 'Bruno Lastschrift',
  iban: 'CH5604835012345678009',
  remittanceInfo: 'Refund request 0502',
  type: 'Unknown',
  boundByStaff: false,
  mailResendAllowed: false,
};

const UNASSIGNED_ROW_MISSING_OPTIONALS: UnassignedBankTxFixture = {
  id: 503,
  accountServiceRef: 'ASR-SYN-000503',
  endToEndId: 'E2E-SYN-000503',
  amount: 42,
  currency: 'EUR',
  creditDebitIndicator: 'CRDT',
  type: 'Unknown',
  // bound by staff (a bank data approval), no mail recorded yet
  boundUserDataId: 8803,
  boundByStaff: true,
  mailResendAllowed: true,
};

function jwt(role: StaffRole): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function installSyntheticApi(page: Page, role: StaffRole): Promise<{ unexpectedRequests: string[] }> {
  const unexpectedRequests: string[] = [];

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (
      request.method() === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      await fulfillJson(route, []);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') {
      await fulfillJson(route, null);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/bankTx/unassigned') {
      await fulfillJson(route, [UNASSIGNED_ROW_CREDIT, UNASSIGNED_ROW_DEBIT, UNASSIGNED_ROW_MISSING_OPTIONALS]);
      return;
    }

    unexpectedRequests.push(`${request.method()} ${path}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      await fulfillJson(
        route,
        withStaffCapabilities(
          {
            id: 1,
            activeAddress: {
              address: '0x0000000000000000000000000000000000000001',
              wallet: 'DFX',
            },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'German', symbol: 'DE' },
          },
          role,
        ),
      );
      return;
    }

    unexpectedRequests.push(`${request.method()} ${path}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  return { unexpectedRequests };
}

/**
 * The table lives in an `overflow-x-auto` container and is wider than the layout column, so the
 * browser scrolls it sideways when a control on the right edge is clicked. Left unhandled, the
 * assign form - which sits at the left of the expanded row - ends up cut off in the screenshot.
 * Resetting the scroll before capturing keeps both shots deterministic and shows the form whole.
 */
async function resetHorizontalScroll(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelectorAll('.overflow-x-auto').forEach((el) => (el.scrollLeft = 0));
  });
}

test.describe('Compliance: unassigned bank transactions', () => {
  // formatSwissDate has no timeZone option; fixture dates are absolute UTC.
  test.use({ timezoneId: 'Europe/Zurich' });

  test('renders the unassigned list with the debit row highlighted', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin');

    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Admin')}`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Anna Gutschrift')).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-01-list.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('renders the assign form expanded for an admin', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin');

    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Admin')}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'Assign' }).first().click();
    await expect(page.getByText('Buy ID')).toBeVisible();
    // Wait on the save button rather than the dropdown placeholder: the placeholder is built from a
    // translated string and therefore changes with the language, while the button only exists once
    // the row's form is open.
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-02-assign-form.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  // Support assigns nothing: the list shows without the Assign column, with the customer confirmation of each credit.
  test('renders the read-only list for a Support staff member', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page, 'Support');

    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Support')}`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Anna Gutschrift')).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Assign' })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Assign' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Resend mail' })).toHaveCount(2);
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-03-support-read-only.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  // The confirmation dialog of the mail resend (CONTRIBUTING.md, "Overlays": shown open on both widths). Opening it sends
  // nothing; only its confirmation calls PUT bankTx/:id/unassignedMail.
  for (const [name, width, height] of [
    ['04-resend-dialog', 2000, 1000],
    ['05-resend-dialog-mobile', 390, 844],
  ] as const) {
    test(`renders the confirmation dialog of the mail resend (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { unexpectedRequests } = await installSyntheticApi(page, 'Support');

      await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Support')}`);
      await page.waitForLoadState('networkidle');

      await page.getByRole('button', { name: 'Resend mail' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Resend the mail?' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Resend mail' })).toBeVisible();

      await expect(page).toHaveScreenshot(`compliance-bank-tx-unassigned-${name}.png`, { fullPage: true });

      expect(unexpectedRequests).toEqual([]);
    });
  }
});
