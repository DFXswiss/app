/**
 * The proof that the live tests of the signed-in test customer (shared/test-customer.spec.ts) turn red: the same sign-in
 * and the same check functions (fixtures/test-customer.ts) run in the test stack, first against the stack's real
 * answers, then against one endpoint whose answer this spec changes in the browser.
 *
 * Per endpoint: an HTTP 503 and an answer without content (`{}`) must fail the check, each with the message of the
 * assertion that catches it. The profile has the 503 only: an account without personal data has an empty profile, so
 * `{}` is a correct answer there. The lists of languages, countries, currencies, assets and the PDF's blockchains are
 * never empty, so there an empty list must fail as well. Lists the app uses without showing them (the PDF's blockchains, the personal
 * IBANs, the unassigned transactions on /account) also get entries it could not use, which must fail. The signed-in page
 * asks for the assets with `includePrivate=true`; a request that lost it must fail the check. A control per page passes the real answers through the same change unaltered
 * and must pass: a failure is the fault's, not the interception's.
 *
 * A request the app sends only with a switch (the mail preference) follows the switch set of the run: with it the two
 * faults must fail the check, without it the page must not ask at all.
 *
 * What the buy form shows of the currencies and the assets also runs on its own, compared with the stack's real list
 * while the page got a 503 or an empty one: so the display catches a missing list, not only the answer. A list with a
 * single asset to offer is a correct answer: the check passes with its name in the disabled selection and fails on
 * another name.
 *
 * Ci only: a live test never reroutes a request, and this spec opens an account and reads the database to remove it. The
 * account belongs to a key made here for this run; the shared file, which has no key in the stack, is skipped there. A
 * green run proves that the checks catch these faults, not that a deployed DFX API ever answers this way
 * (docs/test-architecture.md, reality declaration).
 *
 * Owns no route. What the test plants: the changed answers, in its own browser context only, and one account through
 * POST /v1/auth of the stack, removed at the end.
 */

import { expect, featureSwitch, test } from './fixtures/environment';
import { signatureLogin } from './fixtures/auth';
import { queryOne } from './fixtures/db';
import { evmSigner, randomPrivateKey } from './fixtures/evm-signer';
import { cleanupCreatedData, trackRow } from './fixtures/factories';
import { trackRequests } from './fixtures/network-quiet';
import { endPlantedAnswers, type Fault, loseAssetQuery, NOT_SERVED, plant, UNCHANGED } from './fixtures/planted-answer';
import {
  checkAccount,
  checkBuyForm,
  checkKyc,
  checkSettings,
  checkSignedInCountries,
  checkTransactions,
  expectAssetsOffered,
  expectCurrenciesOffered,
  type Fields,
  openBuyForm,
  signInMessage,
  signSignInMessage,
  testCustomer,
} from './fixtures/test-customer';
import { redactText } from './fixtures/test-environments';

const WITHOUT_CONTENT: Fault = (real) => ({ ...real, json: {} });
const EMPTY: Fault = (real) => ({ ...real, json: [] });

interface CheckedPage {
  page: string;
  check: typeof checkAccount;
  /**
   * Each endpoint on the page whose check covers it, with the assertion that must catch an answer without content;
   * `empty`: the list has entries whatever the account is, so an empty one must fail too, with this assertion;
   * `malformed`: lists that are not empty and hold an entry the app could not use, each with the assertion for it;
   * `onlyWith`: the switch without which the page must not send the request at all.
   */
  endpoints: {
    path: string;
    withoutContent?: string;
    empty?: string;
    malformed?: { name: string; list: unknown[]; reason: string }[];
    onlyWith?: string;
  }[];
}

const EMPTY_ENTRY = [{ name: 'an empty object', list: [{}], reason: 'entries without their fields' }];
/** A personal IBAN with every required field and no account behind it, but for its number, which is a text. */
const MISTYPED_IBAN = { id: '1', iban: 'none', currency: 'CHF', bank: 'none', active: true, acceptsPayments: true };

const PAGES: CheckedPage[] = [
  {
    page: '/account',
    check: checkAccount,
    endpoints: [
      { path: '/v2/user', withoutContent: "the test customer's own address" },
      { path: '/v2/user/ref', withoutContent: 'fields that are no number' },
      { path: '/v2/user/profile' },
      {
        path: '/v1/balance/pdf/blockchains',
        withoutContent: 'a list with entries',
        empty: 'a list with entries',
        malformed: [
          { name: 'null', list: [null], reason: 'entries that name no blockchain' },
          { name: 'an empty text', list: ['Ethereum', ''], reason: 'entries that name no blockchain' },
        ],
      },
      { path: '/v1/transaction/detail', withoutContent: 'a list' },
      { path: '/v1/transaction/unassigned', withoutContent: 'a list', malformed: EMPTY_ENTRY },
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
      { path: '/v1/language', withoutContent: 'a list', empty: 'number of entries' },
      { path: '/v1/bankAccount', withoutContent: 'a list' },
      { path: '/v1/mailPreference', withoutContent: 'the choice', onlyWith: 'optionalMails' },
    ],
  },
  {
    page: '/settings, the countries',
    check: checkSignedInCountries,
    endpoints: [{ path: '/v1/country', withoutContent: 'a list', empty: 'number of entries', malformed: EMPTY_ENTRY }],
  },
  {
    page: '/buy',
    check: checkBuyForm,
    endpoints: [
      {
        path: '/v1/buy/personalIban',
        withoutContent: 'a list',
        malformed: [
          ...EMPTY_ENTRY,
          { name: 'a field of another type', list: [MISTYPED_IBAN], reason: 'entries with a field of another type' },
        ],
      },
      { path: '/v1/fiat', withoutContent: 'a list', empty: 'number of entries' },
      { path: '/v1/asset', withoutContent: 'a list', empty: 'number of entries' },
    ],
  },
];

/** What the buy form shows of a list, by the message of the assertion that must fail when the page has none. */
const SELECTIONS = [
  { path: '/v1/fiat', list: 'the currencies', shown: expectCurrenciesOffered, missing: 'the currency selection' },
  { path: '/v1/asset', list: 'the assets', shown: expectAssetsOffered, missing: 'the asset selection' },
];

/** The check fails, and with this reason, which the log of a run must still hold after its redaction. */
async function failsWith(check: Promise<unknown>, reason: string): Promise<void> {
  const failure = await check.then(
    () => undefined,
    (error: unknown) => String(error),
  );
  expect(failure, 'the check fails').toBeDefined();
  expect(redactText(failure ?? ''), 'the reason in the log').toContain(reason);
}

/** The list with all but one of the assets the buy form offers (on Ethereum) taken out: the one at `place` stays. */
function onlyOffered(list: unknown, place: number): Fields[] {
  const assets = list as Fields[];
  const offered = assets.filter(
    (asset) =>
      asset.blockchain === 'Ethereum' &&
      asset.buyable === true &&
      asset.comingSoon === false &&
      asset.category === 'Public',
  );
  expect(offered.length, 'assets the stack offers on Ethereum').toBeGreaterThan(place);
  return assets.filter((asset) => asset === offered[place] || !offered.includes(asset));
}

/** Whether the page sends this request in the switch set of the run. Only inside a running case. */
function isSent(onlyWith: string | undefined): boolean {
  return onlyWith === undefined || featureSwitch(onlyWith);
}

/** Without its switch the page asks for nothing: the check passes and the changed answer was never given. */
async function neverAsked(check: Promise<void>, planted: { answers: number }): Promise<void> {
  await check;
  expect(planted.answers, 'requests of a section that is not built in').toBe(0);
}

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

  test.afterEach(({ page }) => endPlantedAnswers(page));

  for (const { page: name, check, endpoints } of PAGES) {
    test(`${name}: the real answers pass`, async ({ page, request }) => {
      const customer = await testCustomer(request, key);
      const controls = [];
      for (const { path, onlyWith } of endpoints) {
        controls.push({ sent: isSent(onlyWith), planted: await plant(page, path, UNCHANGED) });
      }
      await check(page, customer);
      for (const { sent, planted } of controls) {
        expect(planted.answers > 0, 'the control went through the interception').toBe(sent);
      }
    });

    for (const { path, withoutContent, empty, malformed = [], onlyWith } of endpoints) {
      test(`${name}: a 503 of GET ${path} fails`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        const planted = await plant(page, path, NOT_SERVED);
        if (!isSent(onlyWith)) return neverAsked(check(page, customer), planted);
        await failsWith(check(page, customer), `GET ${path}, status`);
        expect(planted.answers).toBeGreaterThan(0);
      });

      for (const { name: entry, list, reason } of malformed) {
        test(`${name}: a list of GET ${path} with ${entry} fails`, async ({ page, request }) => {
          const customer = await testCustomer(request, key);
          const planted = await plant(page, path, (real) => ({ ...real, json: list }));
          await failsWith(check(page, customer), `GET ${path}, ${reason}`);
          expect(planted.answers).toBeGreaterThan(0);
        });
      }

      if (withoutContent === undefined) continue;
      test(`${name}: an answer of GET ${path} without content fails`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        const planted = await plant(page, path, WITHOUT_CONTENT);
        if (!isSent(onlyWith)) return neverAsked(check(page, customer), planted);
        await failsWith(check(page, customer), `GET ${path}, ${withoutContent}`);
        expect(planted.answers).toBeGreaterThan(0);
      });

      if (empty === undefined) continue;
      test(`${name}: an empty list of GET ${path} fails`, async ({ page, request }) => {
        const customer = await testCustomer(request, key);
        const planted = await plant(page, path, EMPTY);
        await failsWith(check(page, customer), `GET ${path}, ${empty}`);
        expect(planted.answers).toBeGreaterThan(0);
      });
    }
  }

  test('/buy: a request of the signed-in page for the assets without includePrivate=true fails', async ({
    page,
    request,
  }) => {
    const customer = await testCustomer(request, key);
    await loseAssetQuery(page);
    await failsWith(checkBuyForm(page, customer), "GET /v1/asset, the app's request carries includePrivate=true");
  });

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
        await openBuyForm(page, customer);
        // The real list to compare with is there once the page got its changed one.
        await expect.poll(() => planted.answers).toBeGreaterThan(0);
        await failsWith(shown(page, real as Fields[]), missing);
      });
    }
  }

  test('/buy: a list with a single asset to offer passes, its name shown in the disabled selection', async ({
    page,
    request,
  }) => {
    const customer = await testCustomer(request, key);
    const planted = await plant(page, '/v1/asset', (real) => ({ ...real, json: onlyOffered(real.json, 0) }));
    await checkBuyForm(page, customer);
    expect(planted.answers).toBeGreaterThan(0);
  });

  test('the buy form alone shows another single asset than the list has: the asset selection fails', async ({
    page,
    request,
  }) => {
    const customer = await testCustomer(request, key);
    let real: unknown;
    const planted = await plant(page, '/v1/asset', (answer) => {
      real = answer.json;
      return { ...answer, json: onlyOffered(real, 0) };
    });
    await openBuyForm(page, customer);
    await expect.poll(() => planted.answers).toBeGreaterThan(0);
    await failsWith(expectAssetsOffered(page, onlyOffered(real, 1)), 'the asset selection shows its single asset');
  });

  test('an address without an account gets no session, and the sign-in opens none', async ({ request }) => {
    const unknown = randomPrivateKey();
    await failsWith(testCustomer(request, unknown), 'POST /v1/auth/signIn, status');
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
      expect(() => signSignInMessage(signer, 'prd', message)).toThrow('Not signed');
    }
  });
});
