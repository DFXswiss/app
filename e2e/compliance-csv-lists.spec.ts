import { test, expect, APIRequestContext, Page, Route } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { createTestCredentials } from './test-wallet';

/**
 * Handbook baselines: the compliance lists whose CSV export writes every cell through the shared
 * escaper — KYC file list, KYC file details and transaction list.
 *
 * Auth is REAL (admin seed of the local API, as in compliance-chargeback-list.spec.ts). The list data
 * is MOCKED with synthetic fixtures via page.route(...), so the baselines are deterministic and hold
 * no real data. One customer name starts with "=", the case the export writes as text.
 *
 * These are handbook baselines, not the real test of the export; that is
 * e2e-stack/specs/compliance.spec.ts ("compliance CSV exports write a formula-like customer name as text").
 */

const API_URL = process.env.REACT_APP_API_URL! + '/v1';

function getAdminSeed(): string {
  const apiEnvPath = path.join(__dirname, '../../api/.env');
  if (!fs.existsSync(apiEnvPath)) {
    throw new Error(`API .env file not found at ${apiEnvPath}. Run 'npm run setup' in the API directory first.`);
  }
  const content = fs.readFileSync(apiEnvPath, 'utf8');
  const match = content.match(/^ADMIN_SEED=(.*)$/m);
  if (!match || !match[1]) {
    throw new Error('ADMIN_SEED not found in API .env file. Run "npm run setup" in the API directory first.');
  }
  return match[1];
}

async function getAdminAuth(request: APIRequestContext): Promise<string> {
  const credentials = await createTestCredentials(getAdminSeed());
  const response = await request.post(`${API_URL}/auth`, { data: credentials });
  if (!response.ok()) {
    const body = await response.text().catch(() => 'unknown');
    throw new Error(`Admin auth failed: ${response.status()} - ${body}`);
  }
  return (await response.json()).accessToken;
}

const FORMULA_NAME = '=HYPERLINK("http://example.com","Anna")';

const KYC_FILES = [
  {
    id: 9101,
    kycFileId: 801,
    amlAccountType: 'Natural',
    verifiedName: FORMULA_NAME,
    country: { name: 'Switzerland' },
    allBeneficialOwnersDomicile: 'Switzerland',
    amlListAddedDate: '2026-01-15T10:00:00.000Z',
    newOpeningInAuditPeriod: true,
    highRisk: false,
    pep: false,
    complexOrgStructure: false,
    totalVolumeChfAuditPeriod: 1250,
    totalCustodyBalanceChfAuditPeriod: 0,
  },
  {
    id: 9102,
    kycFileId: 802,
    amlAccountType: 'Sitzgesellschaft',
    verifiedName: 'Bruno Beispiel AG',
    country: { name: 'Liechtenstein' },
    allBeneficialOwnersDomicile: 'Germany',
    amlListAddedDate: '2025-06-01T10:00:00.000Z',
    amlListExpiredDate: '2026-02-01T10:00:00.000Z',
    newOpeningInAuditPeriod: false,
    highRisk: true,
    pep: true,
    complexOrgStructure: true,
    totalVolumeChfAuditPeriod: 98000,
    totalCustodyBalanceChfAuditPeriod: 1500,
  },
];

const TRANSACTIONS = [
  {
    id: 9201,
    type: 'BuyCrypto',
    accountId: 9101,
    kycFileId: 801,
    name: FORMULA_NAME,
    domicile: 'Switzerland',
    created: '2026-01-15T10:00:00.000Z',
    eventDate: '2026-01-15T10:05:00.000Z',
    outputDate: '2026-01-15T11:00:00.000Z',
    assets: 'CHF-BTC',
    amountInChf: 1250,
    highRisk: false,
  },
  {
    id: 9202,
    type: 'BuyFiat',
    accountId: 9102,
    kycFileId: 802,
    name: 'Bruno Beispiel AG',
    domicile: 'Liechtenstein',
    created: '2026-01-16T10:00:00.000Z',
    eventDate: '2026-01-16T10:05:00.000Z',
    assets: 'ETH-EUR',
    amountInChf: 98000,
    highRisk: true,
  },
];

async function installListRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const url = route.request().url();
    if (/\/v1\/support\/kycFileList/.test(url)) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(KYC_FILES) });
      return;
    }
    if (/\/v1\/support\/transactionList/.test(url)) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TRANSACTIONS) });
      return;
    }
    await route.continue();
  });
}

async function open(page: Page, screenPath: string, token: string): Promise<void> {
  await installListRoutes(page);
  await page.goto(`${screenPath}?session=${token}`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(FORMULA_NAME).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
}

test.describe('Compliance CSV lists - Visual Regression Tests', () => {
  let token: string;

  test.beforeAll(async ({ request }) => {
    token = await getAdminAuth(request);
  });

  test('1. KYC file list', async ({ page }) => {
    await open(page, '/compliance/kyc-files', token);

    await expect(page).toHaveScreenshot('compliance-csv-lists-01-kyc-files.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });

  test('2. KYC file details', async ({ page }) => {
    await open(page, '/compliance/kyc-files/details', token);

    await expect(page).toHaveScreenshot('compliance-csv-lists-02-kyc-files-details.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });

  test('3. transaction list', async ({ page }) => {
    await open(page, '/compliance/transactions', token);

    await expect(page).toHaveScreenshot('compliance-csv-lists-03-transactions.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });
});
