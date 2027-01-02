import { expect, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';

const STAFF_ROLE = 'Admin';
// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx).
const STAFF_ACCOUNT = 1;
const USER_DATA_ID = 322190;

const READ_PERMISSIONS = {
  viewKycFiles: true,
  viewKycLogs: true,
  viewIpLogs: true,
  viewSupportIssues: true,
  canRequestLimit: true,
  canPerformTransactionActions: true,
  viewRecommendation: true,
};

const customerUserData = {
  id: USER_DATA_ID,
  created: '2026-07-31T08:00:00.000Z',
  status: 'Active',
  riskStatus: 'Normal',
  kycStatus: 'Completed',
  kycLevel: 50,
  accountType: 'Personal',
  firstname: 'Test',
  surname: 'Customer',
  verifiedName: 'Test Customer',
  mail: 'test.customer@example.com',
  language: { name: 'German', symbol: 'DE' },
  nationality: { name: 'Switzerland', symbol: 'CH' },
};

const complianceFixture = {
  userData: customerUserData,
  kycFiles: [],
  kycSteps: [],
  kycLogs: [],
  transactions: [
    {
      id: 326324,
      uid: 'synthetic-buy-crypto-130504',
      buyCryptoId: 130504,
      type: 'Buy',
      sourceType: 'BuyCrypto',
      inputAmount: 300000,
      inputAsset: 'EUR',
      outputAsset: 'BTC',
      amountInChf: 280000,
      amlCheck: 'Pass',
      amlReason: 'NA',
      isCompleted: false,
      buyCryptoIsComplete: false,
      buyCryptoStatus: 'MissingLiquidity',
      buyCryptoHasBatch: false,
      buyCryptoHasChargeback: false,
      buyCryptoReviewResetBlocked: false,
      created: '2026-07-31T08:30:00.000Z',
    },
  ],
  bankTxs: [],
  cryptoInputs: [],
  ipLogs: [],
  supportIssues: [],
  users: [
    {
      id: 1,
      address: '0x0000000000000000000000000000000000000001',
      role: 'User',
      status: 'Active',
      walletName: 'Synthetic wallet',
      created: '2026-07-31T08:00:00.000Z',
    },
  ],
  bankDatas: [],
  buyRoutes: [],
  sellRoutes: [],
  swapRoutes: [],
  virtualIbans: [],
  refRewards: [],
  notifications: [],
  notes: [],
  permissions: withAccountPermissions(READ_PERMISSIONS, STAFF_ROLE, customerUserData),
};

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: 1,
    role: STAFF_ROLE,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

interface KycStepFixture {
  id: number;
  name: string;
  status: string;
  sequenceNumber: number;
  created: string;
}

interface BankDataFixture {
  id: number;
  iban: string;
  name: string;
  type: string;
  status: string | null;
  approved: boolean | null;
  manualApproved?: boolean | null;
  active: boolean;
  created: string;
  comment?: string;
  alternatives?: { id: number; userDataId: number; name?: string; verifiedName?: string; type?: string }[];
}

// Fixtures may drop the account type, carry KYC steps, bank data or AML comments with their holds, which the base
// fixture does not
type ComplianceFixture = Omit<typeof complianceFixture, 'userData' | 'kycSteps' | 'transactions' | 'bankDatas'> & {
  userData: Omit<typeof complianceFixture.userData, 'accountType'> & { accountType?: string };
  kycSteps: KycStepFixture[];
  bankDatas: BankDataFixture[];
  transactions: (Omit<
    (typeof complianceFixture.transactions)[number],
    | 'buyCryptoId'
    | 'buyCryptoIsComplete'
    | 'buyCryptoStatus'
    | 'buyCryptoHasBatch'
    | 'buyCryptoHasChargeback'
    | 'buyCryptoReviewResetBlocked'
  > &
    Partial<(typeof complianceFixture.transactions)[number]> & {
      comment?: string;
      amlHolds?: string[];
      buyFiatId?: number;
      buyFiatReviewResetBlocked?: boolean;
    })[];
};

async function installSyntheticApi(
  page: Page,
  fixtureSource: ComplianceFixture = complianceFixture,
  // How many bank data decisions the synthetic API refuses before it accepts one. With failedNoteLogs it does not store
  // the note of an AML decision (canSendAmlNote off) and refuses that many log entries before it accepts one.
  { failedBankDataUpdates = 0, failedNoteLogs }: { failedBankDataUpdates?: number; failedNoteLogs?: number } = {},
): Promise<{ unexpectedRequests: string[]; mutations: { method: string; path: string; body: unknown }[] }> {
  const unexpectedRequests: string[] = [];
  const mutations: { method: string; path: string; body: unknown }[] = [];
  const currentFixture = structuredClone(fixtureSource);
  let bankDataRefusalsLeft = failedBankDataUpdates;
  let noteLogRefusalsLeft = failedNoteLogs ?? 0;

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === `/v1/support/${USER_DATA_ID}`) {
      await fulfillJson(route, currentFixture);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/support/issue/clerk') {
      await fulfillJson(route, { clerk: 'Test Operator' });
      return;
    }

    if (request.method() === 'GET' && /^\/v1\/support\/\d+$/.test(path)) {
      await fulfillJson(route, { userData: { verifiedName: 'Test Operator' } });
      return;
    }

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

    if (request.method() === 'PUT' && path === `/v1/userData/${USER_DATA_ID}/kycStatus/check`) {
      const body = request.postDataJSON() as unknown;
      mutations.push({ method: request.method(), path, body });
      currentFixture.userData.kycStatus = 'Check';
      await fulfillJson(route, null);
      return;
    }

    const bankDataMatch = /^\/v1\/bankData\/(\d+)$/.exec(path);
    if (request.method() === 'PUT' && bankDataMatch) {
      const body = request.postDataJSON() as { status: string; approved?: boolean; manualApproved?: boolean };
      mutations.push({ method: request.method(), path, body });
      if (bankDataRefusalsLeft > 0) {
        bankDataRefusalsLeft -= 1;
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 400, message: 'Bank data could not be updated' }),
        });
        return;
      }
      const row = currentFixture.bankDatas.find((b) => b.id === Number(bankDataMatch[1]));
      // A re-review ("Erneut prüfen") sends the status alone; the flags it does not send stay.
      if (row) {
        row.status = body.status;
        if (body.approved !== undefined) row.approved = body.approved;
        if (body.manualApproved !== undefined) row.manualApproved = body.manualApproved;
      }
      await fulfillJson(route, null);
      return;
    }

    if (request.method() === 'POST' && path === '/v1/kyc/admin/log' && failedNoteLogs !== undefined) {
      mutations.push({ method: request.method(), path, body: request.postDataJSON() as unknown });
      if (noteLogRefusalsLeft > 0) {
        noteLogRefusalsLeft -= 1;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 503, message: 'KYC log is not available' }),
        });
        return;
      }
      await fulfillJson(route, null);
      return;
    }

    // A shown error is reported to the API (useReportDisplayedError), here after the refused bank data decision or log
    // entry.
    if (
      request.method() === 'POST' &&
      path === '/v1/log/clientError' &&
      (failedBankDataUpdates > 0 || failedNoteLogs !== undefined)
    ) {
      await fulfillJson(route, null);
      return;
    }

    if (request.method() === 'PUT' && path === '/v1/buyCrypto/130504/amlCheck/reviewReset') {
      const body = request.postDataJSON() as unknown;
      mutations.push({ method: request.method(), path, body });
      currentFixture.transactions = [];
      await fulfillJson(route, null);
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
            activeAddress: { address: '0x0000000000000000000000000000000000000001' },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'German', symbol: 'DE' },
            ...(failedNoteLogs !== undefined ? { capabilities: { canSendAmlNote: false } } : {}),
          },
          STAFF_ROLE,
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

  return { unexpectedRequests, mutations };
}

test.describe('Compliance review KYC and AML actions', () => {
  test('shows the BuyFiat AML reset for a failed sell', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    const fixture: ComplianceFixture = structuredClone(complianceFixture);
    fixture.transactions = [
      {
        id: 326400,
        uid: 'transaction-326400',
        buyFiatId: 90001,
        type: 'Sell',
        sourceType: 'CryptoInput',
        inputAmount: 0.5,
        inputAsset: 'ETH',
        outputAsset: 'EUR',
        amountInChf: 1500,
        amlCheck: 'Fail',
        amlReason: 'HighRiskKycNeeded',
        isCompleted: false,
        buyFiatReviewResetBlocked: false,
        created: '2026-08-01T00:00:00.000Z',
      },
    ];
    const { unexpectedRequests } = await installSyntheticApi(page, fixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);
    await expect(page.getByRole('heading', { name: 'BuyFiat 90001' })).toBeVisible();
    await expect(page.getByText('Transaction 326400 · AML Fail · HighRiskKycNeeded')).toBeVisible();
    await expect(page.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeDisabled();
    await page.getByLabel('Notiz *').fill('Unterlagen geprüft');
    await expect(page.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeEnabled();
    await expect(page).toHaveScreenshot('compliance-review-aml-pending-buy-fiat-reset.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the KYC Check transition and BuyCrypto AML reset', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    const { unexpectedRequests, mutations } = await installSyntheticApi(page);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);

    await expect(page.getByText('KYC Management')).toBeVisible();
    // KYC Check remains an independent staff action; it must not gate the BuyCrypto reset.
    await expect(page.getByRole('button', { name: 'Auf Check setzen' })).toBeVisible();
    await expect(page.getByText('BuyCrypto 130504')).toBeVisible();
    await expect(page.getByText('Transaction 326324 · AML Pass · NA · Status MissingLiquidity')).toBeVisible();
    await expect(page.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeDisabled();
    await page.getByLabel('Notiz *').fill('Unterlagen geprüft');
    await expect(page.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeEnabled();
    await expect(page.getByText(/KYC-Status auf Check/)).toHaveCount(0);

    await expect(page).toHaveScreenshot('compliance-review-kyc-status-and-aml-reset.png', {
      fullPage: true,
    });

    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('AML-Check für BuyCrypto 130504 wirklich zurücksetzen?');
      await dialog.accept();
    });
    await page.getByRole('button', { name: 'AML-Check zurücksetzen' }).click();
    await expect(page.getByText('BuyCrypto 130504')).toHaveCount(0);
    await expect(page.getByText('Keine pendenten AML-Prüfungen vorhanden.')).toBeVisible();

    expect(mutations).toEqual([
      {
        method: 'PUT',
        path: '/v1/buyCrypto/130504/amlCheck/reviewReset',
        body: { expectedAmlCheck: 'Pass', expectedAmlReason: 'NA', note: 'Unterlagen geprüft' },
      },
    ]);
    expect(unexpectedRequests).toEqual([]);
  });

  test('writes only the missing log entry of a saved AML reset again', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    const { unexpectedRequests, mutations } = await installSyntheticApi(page, complianceFixture, { failedNoteLogs: 1 });

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);
    await page.getByLabel('Notiz *').fill('Unterlagen geprüft');
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'AML-Check zurücksetzen' }).click();

    const retry = page.getByRole('button', { name: 'Nur den Log-Eintrag nochmals schreiben' });
    await expect(retry).toBeEnabled();
    await expect(page.getByText(/The AML check was reset, but the note could not be logged/)).toBeInViewport();
    await expect(page.getByText('Keine pendenten AML-Prüfungen vorhanden.')).toBeVisible();
    await expect(page).toHaveScreenshot('compliance-review-aml-missing-log-entry.png', { fullPage: true });

    await retry.click();
    await expect(retry).toHaveCount(0);

    const entry = {
      method: 'POST',
      path: '/v1/kyc/admin/log',
      body: {
        type: 'ManualLog',
        userData: { id: USER_DATA_ID },
        comment:
          'Services - AmlCheck; Editor: Test Operator; result: buyCrypto-id-130504, transaction-id-326324, buyCrypto-amlCheck-Reset, buyCrypto-previousAmlCheck-Pass, buyCrypto-previousAmlReason-NA; comment: Unterlagen geprüft',
      },
    };
    expect(mutations).toEqual([
      {
        method: 'PUT',
        path: '/v1/buyCrypto/130504/amlCheck/reviewReset',
        body: { expectedAmlCheck: 'Pass', expectedAmlReason: 'NA' },
      },
      entry,
      entry,
    ]);
    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the pending ManualCheck Fail and Reset decision variants', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    const pendingFixture: ComplianceFixture = structuredClone(complianceFixture);
    pendingFixture.transactions = [
      {
        id: 326324,
        uid: 'synthetic-buy-crypto-130504',
        buyCryptoId: 130504,
        type: 'Buy',
        sourceType: 'BuyCrypto',
        inputAmount: 300000,
        inputAsset: 'EUR',
        outputAsset: 'BTC',
        amountInChf: 280000,
        amlCheck: 'Pending',
        amlReason: 'ManualCheck',
        isCompleted: false,
        buyCryptoIsComplete: false,
        buyCryptoStatus: 'MissingLiquidity',
        buyCryptoHasBatch: false,
        buyCryptoHasChargeback: false,
        buyCryptoReviewResetBlocked: false,
        created: '2026-07-31T08:30:00.000Z',
        comment: 'InvalidKycStatusRefUser',
        amlHolds: ['InvalidKycStatusRefUser'],
      },
    ];

    const { unexpectedRequests } = await installSyntheticApi(page, pendingFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);

    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible();
    await expect(page.getByText('Empfehler blockiert die Zahlung')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben' })).toBeVisible();

    await page.locator('select').first().selectOption('Fail');

    await expect(page.getByText('AmlReason', { exact: true })).toBeVisible();
    await expect(page.getByText('priceDefinitionAllowedDate setzen')).toHaveCount(0);
    await expect(page.getByText(/Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate/)).toHaveCount(0);

    await page.getByText('AmlCheck', { exact: true }).scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-fail.png', {
      fullPage: true,
    });

    await page.locator('select').first().selectOption('Reset');

    await expect(page.getByText(/Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate/)).toBeVisible();
    await expect(page.getByText('priceDefinitionAllowedDate setzen')).toHaveCount(0);
    await expect(page.getByText('AmlReason', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Reset hilft hier nicht: Der Empfehler blockiert die Zahlung/)).toBeVisible();

    await page.getByText(/Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate/).scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-reset-hint.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the Scorechain acknowledgement row and the Reset warning for a high-risk hold', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    const pendingFixture: ComplianceFixture = structuredClone(complianceFixture);
    pendingFixture.transactions = [
      {
        id: 336963,
        uid: 'synthetic-buy-crypto-136855',
        buyCryptoId: 136855,
        type: 'Buy',
        sourceType: 'BuyCrypto',
        inputAmount: 11.2,
        inputAsset: 'EUR',
        outputAsset: 'WBTC',
        amountInChf: 10.45,
        amlCheck: 'Pending',
        amlReason: 'ManualCheck',
        isCompleted: false,
        buyCryptoIsComplete: false,
        buyCryptoStatus: 'Created',
        buyCryptoHasBatch: false,
        buyCryptoHasChargeback: false,
        buyCryptoReviewResetBlocked: false,
        created: '2026-09-28T07:32:35.000Z',
        comment: 'ScorechainHighRisk',
        amlHolds: ['ScorechainHighRisk'],
      },
    ];

    const { unexpectedRequests } = await installSyntheticApi(page, pendingFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);

    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible();
    await expect(page.getByText('Scorechain-Warnung blockiert die Zahlung')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scorechain quittieren' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben' })).toHaveCount(0);

    await page.getByText('Scorechain-Warnung blockiert die Zahlung').scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-scorechain.png', {
      fullPage: true,
    });

    await page.locator('select').first().selectOption('Reset');

    await expect(
      page.getByText(/Reset hilft hier nicht: Die Scorechain-Warnung kommt bei jeder Prüfung wieder/),
    ).toBeVisible();

    await page.getByText(/Reset hilft hier nicht/).scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-scorechain-reset-hint.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the monthly-limit acknowledgement row and the Reset warning', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    const pendingFixture: ComplianceFixture = structuredClone(complianceFixture);
    pendingFixture.transactions = [
      {
        id: 336963,
        uid: 'synthetic-buy-crypto-136855',
        buyCryptoId: 136855,
        type: 'Buy',
        sourceType: 'BuyCrypto',
        inputAmount: 11.2,
        inputAsset: 'EUR',
        outputAsset: 'WBTC',
        amountInChf: 10.45,
        amlCheck: 'Pending',
        amlReason: 'ManualCheck',
        isCompleted: false,
        buyCryptoIsComplete: false,
        buyCryptoStatus: 'Created',
        buyCryptoHasBatch: false,
        buyCryptoHasChargeback: false,
        buyCryptoReviewResetBlocked: false,
        created: '2026-09-28T07:32:35.000Z',
        comment: 'MonthlyLimitReached',
        amlHolds: ['MonthlyLimitReached'],
      },
    ];

    const { unexpectedRequests } = await installSyntheticApi(page, pendingFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);

    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible();
    await expect(page.getByText('Monatslimit blockiert die Zahlung')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Monatslimit quittieren' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scorechain quittieren' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Empfehler-Check aufheben' })).toHaveCount(0);

    await page.getByText('Monatslimit blockiert die Zahlung').scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-monthly-limit.png', {
      fullPage: true,
    });

    await page.locator('select').first().selectOption('Reset');

    await expect(
      page.getByText(/Reset hilft hier nicht: Das Monatslimit kommt bei jeder Prüfung wieder/),
    ).toBeVisible();

    await page
      .getByText(/Reset hilft hier nicht: Das Monatslimit kommt bei jeder Prüfung wieder/)
      .scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-monthly-limit-reset-hint.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the Scorechain acknowledgement row for an unavailable result', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    const pendingFixture: ComplianceFixture = structuredClone(complianceFixture);
    pendingFixture.transactions = [
      {
        id: 336963,
        uid: 'synthetic-buy-crypto-136855',
        buyCryptoId: 136855,
        type: 'Buy',
        sourceType: 'BuyCrypto',
        inputAmount: 11.2,
        inputAsset: 'EUR',
        outputAsset: 'WBTC',
        amountInChf: 10.45,
        amlCheck: 'Pending',
        amlReason: 'ManualCheck',
        isCompleted: false,
        buyCryptoIsComplete: false,
        buyCryptoStatus: 'Created',
        buyCryptoHasBatch: false,
        buyCryptoHasChargeback: false,
        buyCryptoReviewResetBlocked: false,
        created: '2026-09-28T07:32:35.000Z',
        comment: 'ScorechainUnavailable',
        amlHolds: ['ScorechainUnavailable'],
      },
    ];

    const { unexpectedRequests } = await installSyntheticApi(page, pendingFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);

    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible();
    await expect(page.getByText('Scorechain-Prüfung ohne Ergebnis')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scorechain quittieren' })).toBeVisible();
    await expect(
      page.getByText(/Reset hilft hier nicht: Die Scorechain-Warnung kommt bei jeder Prüfung wieder/),
    ).toHaveCount(0);

    await page.getByText('Scorechain-Prüfung ohne Ergebnis').scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-scorechain-unavailable.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the Reset hint for a name check that could not be completed', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    const pendingFixture: ComplianceFixture = structuredClone(complianceFixture);
    pendingFixture.transactions = [
      {
        id: 400001,
        uid: 'synthetic-buy-crypto-150001',
        buyCryptoId: 150001,
        type: 'Buy',
        sourceType: 'BuyCrypto',
        inputAmount: 100,
        inputAsset: 'EUR',
        outputAsset: 'BTC',
        amountInChf: 93.5,
        amlCheck: 'Pending',
        amlReason: 'ManualCheck',
        isCompleted: false,
        buyCryptoIsComplete: false,
        buyCryptoStatus: 'Created',
        buyCryptoHasBatch: false,
        buyCryptoHasChargeback: false,
        buyCryptoReviewResetBlocked: false,
        created: '2026-10-01T09:00:00.000Z',
        comment: 'NameCheckUnavailable',
        amlHolds: ['NameCheckUnavailable'],
      },
    ];

    const { unexpectedRequests } = await installSyntheticApi(page, pendingFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=amlPending`);

    await expect(page.getByText('AmlCheck', { exact: true })).toBeVisible();
    const hint = page.getByText(
      'Der Namenscheck konnte nicht ausgeführt werden. Das ist kein Treffer. Reset wiederholt ihn.',
    );
    await expect(hint).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scorechain quittieren' })).toHaveCount(0);

    await hint.scrollIntoViewIfNeeded();

    await expect(page).toHaveScreenshot('compliance-review-aml-pending-name-check-unavailable.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the Statutes decision for a step opened on an account without an account type', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    // A level-0 account without an account type whose Statutes step waits in ManualReview.
    const { accountType: _accountType, ...userDataWithoutAccountType } = complianceFixture.userData;
    const statutesUserData = { ...userDataWithoutAccountType, kycLevel: 0, kycStatus: 'NA' };
    const statutesFixture: ComplianceFixture = {
      ...structuredClone(complianceFixture),
      userData: statutesUserData,
      permissions: withAccountPermissions(READ_PERMISSIONS, STAFF_ROLE, statutesUserData),
      transactions: [],
      kycSteps: [
        {
          id: 861016,
          name: 'Statutes',
          status: 'ManualReview',
          sequenceNumber: 0,
          created: '2026-10-29T04:53:40.000Z',
        },
      ],
    };

    const { unexpectedRequests } = await installSyntheticApi(page, statutesFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=statutes`);

    await expect(page.getByRole('button', { name: /^Statuten/ })).toBeVisible();
    await expect(page.getByText('Die Statuten werden:')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Operational Activity/ })).toHaveCount(0);

    await page
      .locator('select')
      .filter({ has: page.locator('option[value="Abgelehnt"]') })
      .selectOption('Abgelehnt');
    await expect(page.getByText('Kommentar:')).toBeVisible();

    await expect(page).toHaveScreenshot('compliance-review-statutes-without-account-type.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('shows the decision form for customer-entered bank data without status', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    // The customer entered the IBAN; the API never checks type User, so the row has no status and no decision.
    const bankDataFixture: ComplianceFixture = {
      ...structuredClone(complianceFixture),
      transactions: [],
      kycSteps: [],
      bankDatas: [
        {
          id: 81001,
          iban: 'CH9300762011623852957',
          name: 'T Customer',
          type: 'User',
          status: null,
          approved: null,
          active: true,
          created: '2026-11-20T09:15:00.000Z',
          // Another account already holds this IBAN approved: the panel asks its two questions in a yellow box.
          alternatives: [
            { id: 81234, userDataId: 322191, name: 'T Customer', verifiedName: 'Tina Customer', type: 'User' },
          ],
        },
      ],
    };

    // The first save is refused, so the screen shows the save error; the second one is accepted.
    const { unexpectedRequests } = await installSyntheticApi(page, bankDataFixture, {
      failedBankDataUpdates: 1,
    });

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=bankDataReview`);

    await expect(page.getByText(/Vom Kunden erfasste IBAN ohne automatische Prüfung/)).toBeVisible();
    await expect(page.getByText('Die Bank-Daten werden:')).toBeVisible();
    await expect(
      page.getByText(/Handelt es sich bei "Test Customer" und "T Customer" um die selbe Person/),
    ).toBeVisible();
    await expect(page.getByText('Alternative bankData mit gleicher IBAN:')).toBeVisible();
    await expect(page.getByText(/Handelt es sich bei "Test Customer" und "Tina Customer" wirklich/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeDisabled();

    await expect(page).toHaveScreenshot('compliance-review-bank-data-customer-unchecked.png', {
      fullPage: true,
    });

    const decision = page.locator('select').filter({ has: page.locator('option[value="Akzeptiert"]') });
    await decision.selectOption('Akzeptiert');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();

    // the screenshot is the viewport: the chosen decision has to be in it
    await decision.scrollIntoViewIfNeeded();
    await expect(decision).toBeInViewport();
    await expect(page).toHaveScreenshot('compliance-review-bank-data-customer-accept.png', {
      fullPage: true,
    });

    const saveButton = page.getByRole('button', { name: 'Speichern', exact: true });
    await saveButton.click();
    const saveError = page.getByText('Bank data could not be updated');
    await expect(saveError).toBeVisible();
    await expect(saveButton).toBeEnabled();

    // the error hint sits above the panel: it has to be in the viewport the screenshot takes
    await saveError.scrollIntoViewIfNeeded();
    await expect(saveError).toBeInViewport();
    await expect(page).toHaveScreenshot('compliance-review-bank-data-customer-save-error.png', {
      fullPage: true,
    });

    await saveButton.click();
    await expect(page.getByText('Keine Bank-Daten zur Prüfung vorhanden.')).toBeVisible();
    await expect(page.getByText('Bank data could not be updated')).toHaveCount(0);

    await expect(page).toHaveScreenshot('compliance-review-bank-data-customer-saved.png', {
      fullPage: true,
    });

    // What the decision wrote is checked by the full-stack case in e2e-stack/specs/compliance-cases.spec.ts.
    expect(unexpectedRequests).toEqual([]);
  });

  // "Erneut prüfen" (switch complianceBankDataReReview, on in the test switch set): a row Compliance rejected is listed
  // read only and goes back to manual review. The handbook shows the list, the refused request and the row pending
  // again; what the request wrote is checked by the full-stack case in e2e-stack/specs/compliance-cases.spec.ts.
  const rejectedBankData: BankDataFixture = {
    id: 81002,
    iban: 'CH5604835012345678009',
    name: 'Test Customer',
    type: 'BankIn',
    status: 'Failed',
    approved: false,
    manualApproved: false,
    active: true,
    created: '2026-11-18T14:05:00.000Z',
    comment: 'Name mismatch',
  };

  test('lists a rejected bank data row and sends it back to manual review', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });

    const bankDataFixture: ComplianceFixture = {
      ...structuredClone(complianceFixture),
      transactions: [],
      kycSteps: [],
      bankDatas: [structuredClone(rejectedBankData)],
    };
    // The first request is refused, so the screen shows its error; the second one is accepted.
    const { unexpectedRequests } = await installSyntheticApi(page, bankDataFixture, { failedBankDataUpdates: 1 });
    page.on('dialog', (dialog) => void dialog.accept());

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=bankDataReview`);

    const reReview = page.getByRole('button', { name: 'Erneut prüfen', exact: true });
    await expect(page.getByText('Abgelehnte Bank-Daten:')).toBeVisible();
    await expect(page.getByText('Keine Bank-Daten zur Prüfung vorhanden.')).toBeVisible();
    await expect(reReview).toBeEnabled();
    await expect(page).toHaveScreenshot('compliance-review-bank-data-rejected.png', { fullPage: true });

    await reReview.click();
    const error = page.getByText('Bank data could not be updated');
    await expect(error).toBeVisible();
    await expect(reReview).toBeEnabled();
    await error.scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('compliance-review-bank-data-rejected-error.png', { fullPage: true });

    await reReview.click();
    await expect(page.getByText('Die Bank-Daten werden:')).toBeVisible();
    await expect(page.getByText('Abgelehnte Bank-Daten:')).toHaveCount(0);
    await expect(page.getByText('Bank data could not be updated')).toHaveCount(0);
    await expect(page).toHaveScreenshot('compliance-review-bank-data-rejected-pending-again.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  test('lists a rejected bank data row below a row in manual review', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1400 });

    const bankDataFixture: ComplianceFixture = {
      ...structuredClone(complianceFixture),
      transactions: [],
      kycSteps: [],
      bankDatas: [
        {
          id: 81003,
          iban: 'CH9300762011623852957',
          name: 'Test Customer',
          type: 'BankIn',
          status: 'ManualReview',
          approved: null,
          active: true,
          created: '2026-11-21T10:00:00.000Z',
        },
        structuredClone(rejectedBankData),
      ],
    };
    const { unexpectedRequests } = await installSyntheticApi(page, bankDataFixture);

    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${jwt()}&tab=bankDataReview`);

    await expect(page.getByText('Die Bank-Daten werden:')).toBeVisible();
    await expect(page.getByText('Abgelehnte Bank-Daten:')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erneut prüfen', exact: true })).toBeEnabled();
    await expect(page).toHaveScreenshot('compliance-review-bank-data-rejected-with-pending.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });
});
