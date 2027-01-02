// Visual variants: admin list, expanded admin assign form, the list of a Support staff member with the customer
// confirmation of each credit, and the confirmation dialog of the mail resend on the desktop and a mobile width. With an
// API that previews an assignment: the form with a suggestion, the check with and without warnings, refused and failed,
// its confirmation on both widths, and the notices after a save the API refused because the assignment changed.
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
  buyCandidateId?: number;
  buyCandidateReason?: string;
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

const UNASSIGNED_ROWS = [UNASSIGNED_ROW_CREDIT, UNASSIGNED_ROW_DEBIT, UNASSIGNED_ROW_MISSING_OPTIONALS];

// The credit 501 with the buy route the API suggests for it.
const ROWS_WITH_SUGGESTION: UnassignedBankTxFixture[] = [
  { ...UNASSIGNED_ROW_CREDIT, buyCandidateId: 7101, buyCandidateReason: 'BankUsage' },
  UNASSIGNED_ROW_DEBIT,
];

// The API's answer of GET bankTx/501/assignmentPreview for that route.
const PREVIEW = {
  type: 'BuyCrypto',
  bankTx: {
    id: 501,
    amount: 250.5,
    currency: 'EUR',
    bookingDate: '2026-01-15T00:00:00.000Z',
    name: 'Anna Gutschrift',
    iban: 'CH9300762011623852957',
    remittanceInfo: 'Invoice 2026-0501',
    creditDebitIndicator: 'CRDT',
    type: 'Unknown',
    boundUserDataId: 8801,
  },
  buy: {
    id: 7101,
    active: true,
    bankUsage: 'AAAA-1111-BBBB',
    asset: { name: 'USDC', blockchain: 'Ethereum' },
    targetAddress: '0x0000000000000000000000000000000000000002',
  },
  customer: {
    id: 8801,
    name: 'Anna Gutschrift',
    accountType: 'Personal',
    kycLevel: 50,
    kycStatus: 'Completed',
    status: 'Active',
  },
  effects: ['TransactionCreated', 'AmlCheck', 'CustomerMail'],
  warnings: [] as string[],
  refusals: [] as string[],
  previewToken: 'synthetic-token',
};

const PREVIEW_WITH_WARNINGS = {
  ...PREVIEW,
  customer: { ...PREVIEW.customer, id: 8804, name: 'Clara Muster', status: 'Blocked' },
  buy: { ...PREVIEW.buy, active: false },
  warnings: ['SenderNameDiffers', 'SenderIbanUnknown', 'RouteInactive', 'AccountBlocked', 'BoundToOtherAccount'],
};

interface ApiAnswer {
  status: number;
  body: unknown;
}

// What the synthetic API answers beyond the list: `previews` one answer per check in order (the last one stays), and
// whether it refuses the save because the assignment changed (409), with the list it returns from then on.
interface ApiOptions {
  capabilities?: Record<string, unknown>;
  rows?: UnassignedBankTxFixture[];
  previews?: ApiAnswer[];
  rowsAfterRefusedSave?: UnassignedBankTxFixture[];
}

// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx).
const STAFF_ACCOUNT = 1;

function jwt(role: StaffRole): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: 1,
    role,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function installSyntheticApi(
  page: Page,
  role: StaffRole,
  { capabilities, rows = UNASSIGNED_ROWS, previews = [], rowsAfterRefusedSave }: ApiOptions = {},
): Promise<{ unexpectedRequests: string[] }> {
  const unexpectedRequests: string[] = [];
  let listedRows = rows;
  let checks = 0;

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
      await fulfillJson(route, listedRows);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/bankTx/501/assignmentPreview' && previews.length > 0) {
      const { status, body } = previews[Math.min(checks, previews.length - 1)];
      checks += 1;
      await fulfillJson(route, body, status);
      return;
    }

    if (request.method() === 'PUT' && path === '/v1/bankTx/501' && rowsAfterRefusedSave) {
      listedRows = rowsAfterRefusedSave;
      await fulfillJson(route, { statusCode: 409, message: 'Synthetic conflict' }, 409);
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
            accountId: STAFF_ACCOUNT,
            activeAddress: {
              address: '0x0000000000000000000000000000000000000001',
              wallet: 'DFX',
            },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'German', symbol: 'DE' },
            capabilities,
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

  // An API that previews no assignment: the form saves the type and the buy ID as typed.
  test('renders the assign form expanded for an admin', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', {
      capabilities: { canPreviewBankTxAssignment: false },
    });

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

  // The assignment an API with canPreviewBankTxAssignment checks before it is saved.
  async function openFormWithSuggestion(page: Page, width: number, height: number): Promise<void> {
    await page.setViewportSize({ width, height });
    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Admin')}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Assign' }).first().click();
    await expect(page.getByTestId('buy-suggestion')).toBeVisible();
  }

  async function takeOverSuggestion(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Use this suggestion' }).click();
  }

  async function confirmSave(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this assignment?' });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }

  test('renders the suggestion in the assign form without choosing it', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', { rows: ROWS_WITH_SUGGESTION });
    await openFormWithSuggestion(page, 2000, 1000);
    await expect(page.getByRole('button', { name: 'Check assignment' })).toBeDisabled();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-06-suggestion.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  for (const [name, title, preview, marker] of [
    ['07-check', 'the credit, the customer and the buy route', PREVIEW, 'assignment-preview'],
    ['08-check-warnings', 'every warning', PREVIEW_WITH_WARNINGS, 'assignment-warnings'],
    [
      '09-check-refused',
      'why the assignment cannot be saved',
      { ...PREVIEW, refusals: ['AlreadyAssigned'], previewToken: undefined },
      'assignment-refusals',
    ],
  ] as const) {
    test(`renders the check of an assignment with ${title}`, async ({ page }) => {
      const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', {
        rows: ROWS_WITH_SUGGESTION,
        previews: [{ status: 200, body: preview }],
      });
      await openFormWithSuggestion(page, 2000, 1300);
      await takeOverSuggestion(page);
      await expect(page.getByTestId(marker)).toBeVisible();
      await resetHorizontalScroll(page);

      await expect(page).toHaveScreenshot(`compliance-bank-tx-unassigned-${name}.png`, { fullPage: true });

      expect(unexpectedRequests).toEqual([]);
    });
  }

  test('renders the failed check of an assignment', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', {
      rows: ROWS_WITH_SUGGESTION,
      previews: [{ status: 404, body: { statusCode: 404, message: 'BankTx not found' } }],
    });
    await openFormWithSuggestion(page, 2000, 1000);
    await takeOverSuggestion(page);
    await expect(page.getByTestId('assignment-check-failed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-10-check-failed.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  // The confirmation of the assignment, open on both widths, with the warnings of the check.
  for (const [name, width, height] of [
    ['11-confirm-dialog', 2000, 1300],
    ['12-confirm-dialog-mobile', 390, 844],
  ] as const) {
    test(`renders the confirmation of an assignment (${width} px)`, async ({ page }) => {
      const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', {
        rows: ROWS_WITH_SUGGESTION,
        previews: [{ status: 200, body: PREVIEW_WITH_WARNINGS }],
      });
      await openFormWithSuggestion(page, width, height);
      await takeOverSuggestion(page);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Save this assignment?' });
      await expect(dialog.getByTestId('assignment-warnings')).toBeVisible();
      await resetHorizontalScroll(page);

      await expect(page).toHaveScreenshot(`compliance-bank-tx-unassigned-${name}.png`, { fullPage: true });

      expect(unexpectedRequests).toEqual([]);
    });
  }

  test('renders the new check after a save the API refused because the assignment changed', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', {
      rows: ROWS_WITH_SUGGESTION,
      previews: [
        { status: 200, body: PREVIEW },
        { status: 200, body: PREVIEW_WITH_WARNINGS },
      ],
      rowsAfterRefusedSave: ROWS_WITH_SUGGESTION,
    });
    await openFormWithSuggestion(page, 2000, 1300);
    await takeOverSuggestion(page);
    await confirmSave(page);
    await expect(page.getByTestId('assign-notice')).toBeVisible();
    await expect(page.getByTestId('assignment-warnings')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-13-changed.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  test('renders the notice that the credit was assigned meanwhile', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(page, 'Admin', {
      rows: ROWS_WITH_SUGGESTION,
      previews: [{ status: 200, body: PREVIEW }],
      rowsAfterRefusedSave: [UNASSIGNED_ROW_DEBIT],
    });
    await openFormWithSuggestion(page, 2000, 1000);
    await takeOverSuggestion(page);
    await confirmSave(page);
    await expect(page.getByTestId('assign-notice')).toBeVisible();
    await expect(page.getByText('Anna Gutschrift')).toHaveCount(0);
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-14-assigned-meanwhile.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });
});
