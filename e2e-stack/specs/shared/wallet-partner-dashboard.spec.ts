/**
 * The WalletPartner dashboard (/partner-dashboard) as a visitor reaches it without a company wallet, against the API of
 * the environment the run tests: the company challenge refuses a wallet that is no company wallet, the page says so and
 * requests no payment summary, and the payment summary refuses a caller without a session.
 *
 * Covered:
 * - A wallet whose address is no company wallet (a random address, which no `wallet` row of any environment holds): the
 *   page asks the browser's wallet for its account, GET /v1/auth/challenge answers 400 (AuthService.getCompanyChallenge
 *   of DFXswiss/backend finds no `wallet` row with that address and stores nothing), the page shows "This address is
 *   not linked to a WalletPartner account." and sends no summary request.
 * - GET /v2/kyc/client/payments/summary without a session answers 401 (AuthGuard of KycClientSummaryController). The
 *   route exists while the API's product switch `partnerPaymentSummary` is on: in `loc` (the test stack) and on dev; on
 *   stg and prd it is off and the route answers 404, so this file stays false there.
 *
 * Not covered here, and why:
 * - The signed-in dashboard of a company wallet (`capabilities.canViewPaymentSummary` true, the dashboard root and the
 *   summary answering 200): it needs a `wallet` row with the wallet's address on the environment, the private key of
 *   that wallet in the run, a signature of the challenge (keccak-256 and secp256k1, which no package a spec of dev, stg
 *   or prd may import offers) and POST /v1/auth/signIn, a write the list of dev does not name. The test stack proves
 *   the sign-in and the screen without the signal in partner-dashboard.spec.ts; the dashboard with the signal is proven
 *   by the unit tests and e2e/partner-dashboard.spec.ts.
 * - A company wallet without the signal: on one API every company wallet gets the same answer (both company roles pass
 *   the route's role guard; only the product switch and the process PARTNER_PAYMENT_SUMMARY decide), so a running
 *   environment has no such wallet next to one with the signal. partner-dashboard.spec.ts proves that screen.
 *
 * The browser's wallet: the request guard offers no init script, so the test installs an EIP-1193 provider into the
 * loaded page with page.evaluate before it presses "Sign in with wallet". The app looks up `window.ethereum` when the
 * button is pressed (useMetaMask, injected-provider.ts), so a provider added after the load is the one it asks. The
 * provider answers the account requests with the random address and refuses every other request; it signs nothing.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /partner-dashboard is claimed by partner-dashboard.spec.ts (registry/partner.ts).
 *
 * What the test plants: nothing. No sign-in, no database, no test data.
 */

import type { Page } from '@playwright/test';
import { expect, runEnvironment, test } from '../fixtures/environment';
import { randomBytes } from 'crypto';

const SUMMARY_PATH = '/v2/kyc/client/payments/summary';
const CHALLENGE_PATH = '/v1/auth/challenge';

/** A fresh address for every run: 20 random bytes, which no company wallet of any environment holds. */
function randomAddress(): string {
  return `0x${randomBytes(20).toString('hex')}`;
}

function recordSummaryRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === SUMMARY_PATH) requests.push(request.url());
  });
  return requests;
}

/** An EIP-1193 wallet in the loaded page that offers `address` as its account and signs nothing. */
async function installWallet(page: Page, address: string): Promise<void> {
  await page.evaluate((account) => {
    const refused = (method: string) =>
      Promise.reject(Object.assign(new Error(`${method} is not offered by the test wallet`), { code: 4200 }));
    const provider = {
      isMetaMask: true,
      request: ({ method }: { method: string }): Promise<unknown> => {
        if (method === 'eth_accounts') return Promise.resolve([]);
        if (method === 'eth_requestAccounts') return Promise.resolve([account]);
        if (method === 'eth_chainId') return Promise.resolve('0x1');
        return refused(method);
      },
      on: () => provider,
      removeListener: () => provider,
    };
    (window as unknown as { ethereum?: unknown }).ethereum = provider;
  }, address);
}

test.describe('WalletPartner dashboard', () => {
  test(
    'refuses a wallet that is no company wallet and requests no payment summary',
    {
      annotation: [
        { type: 'topic-group', description: 'WalletPartner / Dashboard' },
        { type: 'topic-label', description: 'Dashboard refuses a wallet without an account' },
      ],
    },
    async ({ page }) => {
      const address = randomAddress();
      const summaryRequests = recordSummaryRequests(page);
      await page.goto('/partner-dashboard?lang=en');
      const signIn = page.getByRole('button', { name: 'Sign in with wallet' });
      await expect(signIn).toBeVisible({ timeout: 15000 });
      await installWallet(page, address);

      const challenge = page.waitForResponse(
        (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === CHALLENGE_PATH,
      );
      await signIn.click();
      const challengeResponse = await challenge;
      expect(new URL(challengeResponse.url()).searchParams.get('address')?.toLowerCase()).toBe(address);
      expect(challengeResponse.status(), 'the company challenge refuses an address that is no company wallet').toBe(400);

      await expect(page.getByRole('alert')).toHaveText('This address is not linked to a WalletPartner account.');
      await expect(signIn).toBeEnabled();
      await expect(page.getByTestId('wallet-partner-dashboard-root')).toHaveCount(0);
      expect(summaryRequests).toEqual([]);
    },
  );

  test(
    'answers the payment summary only with a session',
    {
      annotation: [
        { type: 'topic-group', description: 'WalletPartner / Dashboard' },
        { type: 'topic-label', description: 'Payment summary requires a sign-in' },
      ],
    },
    async ({ request }) => {
      const response = await request.get(`${runEnvironment().apiUrl}${SUMMARY_PATH}`);
      expect(response.status(), 'the payment summary without a session').toBe(401);
    },
  );
});
