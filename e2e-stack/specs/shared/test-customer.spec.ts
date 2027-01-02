/**
 * What a signed-in customer sees, read with the dedicated test customer of the environment (docs/test-environments.md,
 * "The dedicated test customer"): the account, the transactions, the KYC status, the settings and the buy form. Each
 * test takes the answers to the requests the page itself sends, demands their status and content, and compares the page
 * with them. Nothing is demanded of the account but that it is the test customer's own: a level, a list or a volume is
 * whatever the DFX API answers, and the page must show the same.
 *
 * No page shows the currencies or the assets without a session, so master-data.spec.ts can only check their answers. Here
 * the buy form is opened with the amount 0 and must offer the answered entries in its two selections, and the settings
 * must offer the answered languages. The selections are opened and read; nothing is chosen.
 *
 * The key comes from the variable of the environment the run tests (E2E_TEST_CUSTOMER_KEY_DEV or
 * E2E_TEST_CUSTOMER_KEY_PRD). While it is not set the tests are skipped and say what they need. They are always skipped
 * in `ci`, which has no such customer: test-customer-proof.spec.ts runs the same checks there with an account of its own
 * and proves that a 503, an answer without content and an empty list of languages, currencies, assets or the PDF's
 * blockchains fail them.
 *
 * The countries are loaded by every page of the app. Signed in, that request carries the session, which decides who
 * answers it, so one test follows it on the settings page: sent with the session, its status and its list. What a page
 * does with the list is checked without a session (master-data.spec.ts); signed in, only forms that lead to a write use
 * it.
 *
 * The reads are the ground for moving signed-in endpoints to front-api later. Today the DFX API answers all of them, so
 * no test here demands the header `x-front-api`; for the currencies, the countries and the languages one line each of
 * SIGNED_IN_FROM_FRONT_API turns that demand on (fixtures/test-customer.ts).
 *
 * Not opened, because the page writes or may write by itself: /sell (GET /v1/sell/address-check can start a screening of
 * the address and store it), /swap (requests payment information for its default amount), /profile and /contact (send
 * PUT /v2/kyc), /buy without `amount-in=0` (payment information), /tx/:id (asks again and again).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /account, /tx, /kyc, /settings and /buy are claimed by the ci-only spec files that open them
 * (registry/).
 *
 * What the test stores: what a POST /v1/auth/signIn stores (allowed-requests.json, the entry's reason), once per run and
 * never a second time: after a failed test of this file the rest of them fail without a request (claimSignIn of
 * fixtures/test-customer.ts). No other write is sent, and every test proves it for its page.
 */

import { test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import {
  checkAccount,
  checkBuyForm,
  checkKyc,
  checkSettings,
  checkSignedInCountries,
  checkTransactions,
  noTestCustomer,
  testCustomer,
  testCustomerKey,
} from '../fixtures/test-customer';

test.beforeEach(({ page }) => {
  trackRequests(page);
  test.skip(testCustomerKey() === '', noTestCustomer());
});

// A test ends only when its page is quiet: in a run on dev, stg or prd a request the browser announced but the guard
// had not taken yet when the context closed counts as sent without the guard and fails the run (logUncheckedRequests,
// fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('The signed-in test customer', () => {
  test(
    'the account page shows the address, the trading volume and the KYC status of the account',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Test customer' },
        { type: 'topic-label', description: 'Account page shows the signed-in customer' },
      ],
    },
    async ({ page, request }) => {
      await checkAccount(page, await testCustomer(request, testCustomerKey()));
    },
  );

  test(
    'the transactions page lists the transactions of the account',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Test customer' },
        { type: 'topic-label', description: 'Transactions of the customer are listed' },
      ],
    },
    async ({ page, request }) => {
      await checkTransactions(page, await testCustomer(request, testCustomerKey()));
    },
  );

  test(
    'the KYC page shows level, limit and next step of the account',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Test customer' },
        { type: 'topic-label', description: 'KYC page shows level and limit' },
      ],
    },
    async ({ page, request }) => {
      await checkKyc(page, await testCustomer(request, testCustomerKey()));
    },
  );

  test(
    'the settings show the currency, the bank accounts and the address of the account',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Test customer' },
        { type: 'topic-label', description: 'Settings show currency and bank accounts' },
      ],
    },
    async ({ page, request }) => {
      await checkSettings(page, await testCustomer(request, testCustomerKey()));
    },
  );

  test(
    'a signed-in page asks for the countries with the session of the account, and the API answers the list',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Test customer' },
        { type: 'topic-label', description: 'Countries load for the signed-in customer' },
      ],
    },
    async ({ page, request }) => {
      await checkSignedInCountries(page, await testCustomer(request, testCustomerKey()));
    },
  );

  test(
    'the buy form shows currency and address of the account and offers the currencies and assets, without a quote',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Test customer' },
        { type: 'topic-label', description: 'Buy form offers the currencies and the assets' },
      ],
    },
    async ({ page, request }) => {
      await checkBuyForm(page, await testCustomer(request, testCustomerKey()));
    },
  );
});
