/**
 * Stand-in check (test-environments.unit.spec.ts), never a spec of an environment: the test customer of
 * fixtures/test-customer.ts is signed in once per run. The first test takes the session twice and then fails, which ends
 * Playwright's worker and the session with it. Its retry and the next test each run in a new worker that knows of no
 * sign-in: they must fail without a request. The retries are set here, because the run mode itself has none.
 */

import { expect, test } from '../fixtures/environment';
import { testCustomer } from '../fixtures/test-customer';

const KEY = process.env.E2E_STAND_IN_CUSTOMER_KEY ?? '';

test.describe.configure({ retries: 1 });

test('the first test signs in and fails', async ({ request }) => {
  const customer = await testCustomer(request, KEY);
  expect((await testCustomer(request, KEY)) === customer, 'the session is shared').toBe(true);
  throw new Error('a failure after the sign-in');
});

test('the next test needs the customer', async ({ request }) => {
  await testCustomer(request, KEY);
});
