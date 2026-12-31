/**
 * The proof that the live tests of the signed-in test customer (shared/test-customer.spec.ts) turn red: the same sign-in
 * and the same check functions (fixtures/test-customer.ts) run in the test stack, first against the stack's real
 * answers, then against one endpoint whose answer this spec changes in the browser.
 *
 * Per endpoint: an HTTP 503 and an answer without content (`{}`) must fail the check, each with the message of the
 * assertion that catches it. The profile has the 503 only: an account without personal data has an empty profile, so
 * `{}` is a correct answer there. The lists of languages, currencies and assets are never empty, so there an empty list
 * must fail as well. A control per page passes the real answers through the same change unaltered and must pass: a
 * failure is the fault's, not the interception's.
 *
 * What the buy form shows of the currencies and the assets also runs on its own, compared with the stack's real list
 * while the page got a 503 or an empty one: so the display catches a missing list, not only the answer.
 *
 * Ci only: a live test never reroutes a request, and this spec opens an account and reads the database to remove it. The
 * account belongs to a key made here for this run; the shared file, which has no key in the stack, is skipped there. A
 * green run proves that the checks catch these faults, not that a deployed DFX API ever answers this way
 * (docs/test-architecture.md, reality declaration).
 *
 * Owns no route. What the test plants: the changed answers, in its own browser context only, and one account through
 * POST /v1/auth of the stack, removed at the end.
 */

import { expect, test } from './fixtures/environment';
import { signatureLogin } from './fixtures/auth';
import { queryOne } from './fixtures/db';
import { evmSigner, randomPrivateKey } from './fixtures/evm-signer';
import { cleanupCreatedData, trackRow } from './fixtures/factories';
import { trackRequests } from './fixtures/network-quiet';
import { type Fault, NOT_SERVED, plant, UNCHANGED } from './fixtures/planted-answer';
import {
  checkAccount,
  checkBuyForm,
  checkBuySelections,
  checkKyc,
  checkSettings,
  checkTransactions,
  expectAssetsOffered,
  expectCurrenciesOffered,
  type Fields,
  openBuySelections,
  signInMessage,
  signSignInMessage,
  testCustomer,
} from './fixtures/test-customer';

const WITHOUT_CONTENT: Fault = (real) => ({ ...real, json: {} });
const EMPTY: Fault = (real) => ({ ...real, json: [] });

interface CheckedPage {
  page: string;
  check: typeof checkAccount;
  /**
   * Each endpoint on the page whose check covers it, with the assertion that must catch an answer without content;
   * `neverEmpty`: the list has entries whatever the account is, so an empty one must fail too.
   */
  endpoints: { path: string; withoutContent?: string; neverEmpty?: boolean }[];
}

const PAGES: CheckedPage[] = [
  {
    page: '/account',
    check: checkAccount,
    endpoints: [
      { path: '/v2/user', withoutContent: "the test customer's own address" },
      { path: '/v2/user/ref', withoutContent: 'fields that are no number' },
      { path: '/v2/user/profile' },
      { path: '/v1/balance/pdf/blockchains', withoutContent: 'a list with entries' },
      { path: '/v1/transaction/detail', withoutContent: 'a list' },
      { path: '/v2/kyc', withoutContent: 'a KYC level' },
    ],
  },
  {
    page: '/tx',
    check: checkTransactions,
    endpoints: [
      { path: '/v1/transaction/detail', withoutContent: 'a list' },
      { path: '/v1/transaction/unassigned', withoutContent: 'a list' },
    ],
  },
  { page: '/kyc', check: checkKyc, endpoints: [{ path: '/v2/kyc', withoutContent: 'a KYC level' }] },
  {
    page: '/settings',
    check: checkSettings,
    endpoints: [
      { path: '/v1/language', withoutContent: 'a list', neverEmpty: true },
      { path: '/v1/bankAccount', withoutContent: 'a list' },
    ],
  },
  { page: '/buy', check: checkBuyForm, endpoints: [{ path: '/v1/buy/personalIban', withoutContent: 'a list' }] },
  {
    page: '/buy, its selections',
    check: checkBuySelections,
    endpoints: [
      { path: '/v1/fiat', withoutContent: 'a list', neverEmpty: true },
      { path: '/v1/asset', withoutContent: 'a list', neverEmpty: true },
    ],
  },
];

/** What the buy form shows of a list, by the message of the assertion that must fail when the page has none. */
const SELECTIONS = [
  { path: '/v1/fiat', list: 'the currencies', shown: expectCurrenciesOffered, missing: 'the currency selection' },
  { path: '/v1/asset', list: 'the assets', shown: expectAssetsOffered, missing: 'the asset selection' },
];

test.describe('The live tests of the signed-in test customer turn red', () => {
  const key = randomPrivateKey();
  const { address } = evmSigner(key);

  test.beforeAll(async () => {
    await signatureLogin({ address, privateKey: key, mnemonic: '' });
    const user = await queryOne<{ id: number; userDataId: number }>(
      'SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1',
      [address],
    );
    trackRow('user_data', user?.userDataId);
    trackRow('user', user?.id);
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test.beforeEach(({ page }) => trackRequests(page));

  for (const { page: name, check, endpoints } of PAGES) {
    test(`${name}: the real answers pass`, async ({ page, request }) => {
      const customer = await testCustomer(request, key);
      const controls = [];
      for (const { path } of endpoints) controls.push(await plant(page, path, UNCHANGED));
      await check(page, customer);
      for (const control of controls) {
        expect(control.answers, 'the control went through the interception').toBeGreaterThan(0);
      }
    });

    for (const { path, withoutContent, neverEmpty } of endpoints) {
      test(`${name}: a 503 of GET ${path} fails`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        const planted = await plant(page, path, NOT_SERVED);
        await expect(check(page, customer)).rejects.toThrow(`GET ${path}: status`);
        expect(planted.answers).toBeGreaterThan(0);
      });

      if (withoutContent === undefined) continue;
      test(`${name}: an answer of GET ${path} without content fails`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        const planted = await plant(page, path, WITHOUT_CONTENT);
        await expect(check(page, customer)).rejects.toThrow(`GET ${path}: ${withoutContent}`);
        expect(planted.answers).toBeGreaterThan(0);
      });

      if (!neverEmpty) continue;
      test(`${name}: an empty list of GET ${path} fails`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        const planted = await plant(page, path, EMPTY);
        await expect(check(page, customer)).rejects.toThrow(`GET ${path}: number of entries`);
        expect(planted.answers).toBeGreaterThan(0);
      });
    }
  }

  for (const { path, list, shown, missing } of SELECTIONS) {
    for (const [name, fault] of [
      ['a 503', NOT_SERVED],
      ['an empty list', EMPTY],
    ] as const) {
      test(`the buy form alone shows ${name} of ${list}: nothing is offered`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        let real: unknown;
        const planted = await plant(page, path, (answer) => {
          real = answer.json;
          return fault(answer);
        });
        await openBuySelections(page, customer);
        await expect(shown(page, real as Fields[])).rejects.toThrow(missing);
        expect(planted.answers).toBeGreaterThan(0);
      });
    }
  }

  test('an address without an account gets no session, and the sign-in opens none', async ({ request }) => {
    const unknown = randomPrivateKey();
    await expect(testCustomer(request, unknown)).rejects.toThrow('POST /v1/auth/signIn: status');
    const row = await queryOne('SELECT id FROM "user" WHERE address = $1', [evmSigner(unknown).address]);
    expect(row).toBeUndefined();
  });

  test('the key signs the sign-in message of its own address and environment, and nothing else', () => {
    const signer = evmSigner(key);
    const other = evmSigner(randomPrivateKey()).address;
    const own = signInMessage('prd', address);
    expect(signSignInMessage(signer, 'prd', own) === signer.signMessage(own)).toBe(true);
    for (const message of [
      signInMessage('prd', other),
      signInMessage('dev', address),
      `${own} `,
      'another text',
      undefined,
    ]) {
      expect(() => signSignInMessage(signer, 'prd', message)).toThrow('No signature');
    }
  });
});
