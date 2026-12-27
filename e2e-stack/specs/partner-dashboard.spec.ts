/**
 * /partner-dashboard against the API of this stack, which offers no WalletPartner statistics to the session: the API on
 * `develop` does not know the feature and its company sign-in carries no `capabilities`, and an API that knows it keeps
 * `capabilities.canViewPaymentSummary` false here, because DISABLED_PROCESSES of the api service switches the process
 * PartnerPaymentSummary off. The real frontend signs the real company challenge with the injected EIP-1193 wallet and
 * must then answer like an unknown path, send no summary request and show no error of its own (CONTRIBUTING.md, "No
 * app pull request waits for the backend"). The available state is covered by the unit tests and
 * e2e/partner-dashboard.spec.ts, which answer the API themselves.
 */

import type { Page, Request } from '@playwright/test';
import { expect, queryOne, test, testWallet } from './fixtures';
import { cleanupCreatedData, trackRow } from './fixtures/factories';
import { USER_REJECTION, injectWallet, walletAnswers } from './fixtures/injected-wallet';

test.describe.configure({ mode: 'serial' });

const companyWallet = testWallet(900);
const wrongSigner = testWallet(901);
const unregisteredCompanyWallet = testWallet(903);
const SUMMARY_PATH = '/v2/kyc/client/payments/summary';

function isSignIn(request: Request): boolean {
  return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/signIn';
}

function recordSummaryRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === SUMMARY_PATH) requests.push(request.url());
  });
  return requests;
}

// What the layout puts around a screen: the wallet design, the page heading, the width and the padding.
function layoutOf(page: Page) {
  return page.locator('#app-root').evaluate((root) => {
    const content = root.querySelector('.dfx-layout-content');
    return {
      wallet: root.getAttribute('data-dfx-wallet'),
      shell: root.classList.contains('dfx-wallet-shell'),
      heading: root.querySelector('.dfx-wallet-page-heading')?.textContent ?? null,
      width: content?.getAttribute('data-dfx-width') ?? null,
      padding: content?.getAttribute('data-dfx-padding') ?? null,
    };
  });
}

async function openWithWallet(page: Page, signer = companyWallet, address = signer.address): Promise<void> {
  await injectWallet(
    page,
    walletAnswers(signer, {
      connected: () => false,
      requestAccounts: () => ({ result: [address] }),
    }),
  );
  await page.goto('/partner-dashboard?lang=en');
  await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
}

test.describe('WalletPartner dashboard without the API signal', () => {
  test.beforeAll(async () => {
    // A company wallet the company challenge knows; its rules are copied from the wallet the API seeds at boot.
    const row = await queryOne<{ id: number }>(
      `INSERT INTO wallet (name, address, "isKycClient", "amlRules", "exceptAmlRules", "autoTradeApproval")
       SELECT $1, $2, false, "amlRules", "exceptAmlRules", "autoTradeApproval"
       FROM wallet ORDER BY id LIMIT 1
       RETURNING id`,
      ['e2e-partner-dashboard', companyWallet.address],
    );
    if (!row) throw new Error('company wallet could not be inserted');
    trackRow('wallet', row.id);
  });

  test.afterAll(async () => {
    const cleanup = await cleanupCreatedData();
    expect(cleanup.errors).toEqual([]);
  });

  test('answers like an unknown path after the company sign-in and never requests the summary', async ({ page }) => {
    const summaryRequests = recordSummaryRequests(page);
    await openWithWallet(page);
    const signedIn = page.waitForResponse((response) => isSignIn(response.request()));
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    const response = await signedIn;
    expect(response.status()).toBe(201);
    const body = (await response.json()) as {
      accessToken?: unknown;
      capabilities?: { canViewPaymentSummary?: unknown };
    };
    expect(typeof body.accessToken).toBe('string');
    expect(body.capabilities?.canViewPaymentSummary).not.toBe(true);

    await expect(page.getByRole('heading', { name: 'Oh, sorry, something went wrong' })).toBeVisible();
    // the app takes `lang` out of the address bar once it has read it; the path stays
    await expect(page).toHaveURL(/\/partner-dashboard$/u);
    await expect(page.getByTestId('wallet-partner-dashboard-root')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    const layout = await layoutOf(page);

    // the same screen in the same layout as a path the app does not know
    await page.goto('/partner-dashboard-unknown?lang=en');
    await expect(page.getByRole('heading', { name: 'Oh, sorry, something went wrong' })).toBeVisible();
    expect(layout).toEqual(await layoutOf(page));
    expect(summaryRequests).toEqual([]);
  });

  test('rejects a signature made by a different key and never requests the summary', async ({ page }) => {
    const summaryRequests = recordSummaryRequests(page);
    await openWithWallet(page, wrongSigner, companyWallet.address);
    const signedIn = page.waitForResponse((response) => isSignIn(response.request()));
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    expect((await signedIn).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('Sign-in failed. Please try again.');
    expect(summaryRequests).toEqual([]);
  });

  test('rejects an unregistered company wallet in the challenge and never requests the summary', async ({ page }) => {
    const summaryRequests = recordSummaryRequests(page);
    await openWithWallet(page, unregisteredCompanyWallet);
    const challenge = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/auth/challenge',
    );
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    const challengeResponse = await challenge;
    expect(new URL(challengeResponse.url()).searchParams.get('address')?.toLowerCase()).toBe(
      unregisteredCompanyWallet.address.toLowerCase(),
    );
    expect(challengeResponse.status()).toBe(400);
    await expect(page.getByRole('alert')).toHaveText('This address is not linked to a WalletPartner account.');
    expect(summaryRequests).toEqual([]);
  });

  test('says that the wallet refused the connection and never asks for a challenge', async ({ page }) => {
    const summaryRequests = recordSummaryRequests(page);
    const challengeRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'GET' && new URL(request.url()).pathname === '/v1/auth/challenge') {
        challengeRequests.push(request.url());
      }
    });
    // the wallet throws MetaMask's rejection of a closed connection request
    const calls = await injectWallet(
      page,
      walletAnswers(companyWallet, {
        connected: () => false,
        requestAccounts: () => ({ error: USER_REJECTION }),
      }),
    );
    await page.goto('/partner-dashboard?lang=en');
    const signIn = page.getByRole('button', { name: 'Sign in with wallet' });
    await expect(signIn).toBeVisible();
    await signIn.click();

    await expect(page.getByRole('alert')).toHaveText(
      'Wallet connection rejected. Approve the connection in your wallet to sign in.',
    );
    expect(calls).toContain('eth_requestAccounts');
    expect(calls).not.toContain('personal_sign');
    await expect(signIn).toBeEnabled();
    expect(challengeRequests).toEqual([]);
    expect(summaryRequests).toEqual([]);
  });
});
