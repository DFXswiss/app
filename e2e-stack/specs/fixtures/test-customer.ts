/**
 * The dedicated test customer of the live tests (docs/test-environments.md, "The dedicated test customer"): its key, its
 * sign-in, and the checks of the signed-in reads (shared/test-customer.spec.ts). They live here and not in the spec,
 * because test-customer-proof.spec.ts (ci only) runs the same functions against a planted 503 and an answer without
 * content and demands that they fail.
 *
 * The sign-in is made in the test process, never in the page (signIn below): GET /v1/auth/signMessage, a comparison of
 * the message with the one text this customer signs, and POST /v1/auth/signIn with the address and the signature alone.
 * That is a write: the DFX API stores one ip_log row for it (allowed-requests.json, the entry's reason). signIn answers
 * 404 for an unknown address and never opens an account, unlike POST /v1/auth and POST /v1/auth/signUp, which no test
 * here sends. On prd the guard sends that write only for the claimed request of this file (sendClaimedWrite), never for a
 * page or another request. The entry of the list matches method, host and path only; that it is the test customer who
 * signs in is this file's and the review's to keep. A run on a real environment signs in once and never a second time,
 * also while another run is under way (claimSignIn below).
 *
 * Secrets: the key stays in this process and reaches no page. The session token goes into the app's own storage as an
 * argument of page.evaluate, never into an address. The key, the signature, the token and the customer's KYC code
 * (`kyc.hash`) stand in no step, no message and no comparison an `expect` could print; those compare booleans.
 *
 * In a message a comma follows the path, never a colon: the log cuts a text after a sensitive word with a colon behind it
 * (redactText of test-environments.ts), and paths hold such words (`sig`, `iban`, `mail`), so the reason would be lost.
 *
 * Every read of a signed-in page is answered by the DFX API behind front-api: a request with an Authorization header is
 * forwarded, also one for the languages or the currencies; GET /v1/asset, sent without that header, is forwarded for its
 * query `includePrivate=true`; and GET /v2/kyc, which carries the KYC code instead, is a path front-api does not serve.
 * So no check here demands the header `x-front-api` today. What the pages show of the lists is shown from the forwarded
 * answers; the answers front-api gives itself are checked without a session (master-data.ts). For the three lists
 * front-api may one day answer signed in as well, SIGNED_IN_FROM_FRONT_API below holds one line each: turned to true, the
 * read of that path demands the header.
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): its own requests are the two of the sign-in, through
 * the guarded `request` fixture; on the pages it opens it only opens and closes selections to read their entries. It
 * chooses nothing, fills nothing and saves nothing. The one file it writes is the marker of the run's sign-in, in the
 * directory SIGN_IN_MARKERS beside the output directory; there it also removes the markers of runs older than a day.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, featureSwitch, runEnvironment, sendClaimedWrite, test } from './environment';
import { evmSigner, type EvmSigner } from './evm-signer';
import { ANSWERED_BY_FRONT_API, answerTo, APP_LANGUAGES, ASSET_QUERY, expectFromApi } from './master-data';
import { waitForNetworkQuiet } from './network-quiet';
import { readMarkerFile, runId, runIdStart } from './run-wallet';

/** How long a page may take to show what an answer says. */
const SHOWN_MS = 15_000;

// ---------------------------------------------------------------------------------------------------------------------
// The key and the sign-in
// ---------------------------------------------------------------------------------------------------------------------

/** The variable that holds the test customer's private key, per environment; the test stack has none. */
const KEY_VARIABLES: Record<string, string | undefined> = {
  dev: 'E2E_TEST_CUSTOMER_KEY_DEV',
  prd: 'E2E_TEST_CUSTOMER_KEY_PRD',
};

/** The key of the environment this run tests, never that of another one; empty while its variable is not set. */
export function testCustomerKey(): string {
  const variable = KEY_VARIABLES[runEnvironment().name];
  return variable === undefined ? '' : (process.env[variable]?.trim() ?? '');
}

/** Why the tests are skipped without a key, and what they need. */
export function noTestCustomer(): string {
  const { name } = runEnvironment();
  const variable = KEY_VARIABLES[name];
  if (variable === undefined) {
    return (
      `No test customer for ${name}: only dev and prd have one. In the test stack test-customer-proof.spec.ts runs ` +
      'the same checks with an account of its own.'
    );
  }
  return (
    `No test customer for ${name}: ${variable} is not set. The test needs the private key of an address that already ` +
    'has an account there (docs/test-environments.md, "The dedicated test customer").'
  );
}

/**
 * How the configuration of the DFX API marks the sign-in message of each environment; prd has no mark. The last one is
 * the local stand-in's own (environment-stand-in.ts), which no DFX API uses.
 */
const MESSAGE_MARKS: Record<string, string | undefined> = {
  ci: '[loc]_',
  dev: '[dev]_',
  stg: '[stg]_',
  prd: '',
  'stand-in': '[stand-in]_',
};

/** The one text the test customer signs: the API's static sign-in message for exactly this address. */
export function signInMessage(environment: string, address: string): string {
  const mark = MESSAGE_MARKS[environment];
  if (mark === undefined) throw new Error(`No sign-in message is known for ${environment}`);
  return (
    `${mark}By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._` +
    `Your_ID:_${address}`
  );
}

/** The signature of the sign-in message; every other text gets none, whatever the API answered. */
export function signSignInMessage(signer: EvmSigner, environment: string, message: unknown): string {
  if (message !== signInMessage(environment, signer.address)) {
    throw new Error(`Not signed, GET /v1/auth/signMessage answered another text than the sign-in of ${environment}`);
  }
  return signer.signMessage(message);
}

export interface TestCustomer {
  /** The EIP-55 address of the key. */
  address: string;
  /** The session of the DFX API. Never in a message, a step or an address. */
  token: string;
}

async function signIn(request: APIRequestContext, key: string): Promise<TestCustomer> {
  const signer = evmSigner(key);
  const { name, apiUrl } = runEnvironment();
  const auth = `${apiUrl.replace(/\/$/u, '')}/v1/auth`;

  const asked = await request.get(`${auth}/signMessage`, { params: { address: signer.address }, maxRedirects: 0 });
  expect(asked.status(), 'GET /v1/auth/signMessage, status').toBe(200);
  const offered = (await asked.json().catch(() => null)) as { message?: unknown } | null;
  const signature = signSignInMessage(signer, name, offered?.message);

  const signInUrl = `${auth}/signIn`;
  const answer = await sendClaimedWrite('POST', signInUrl, () =>
    request.post(signInUrl, { data: { address: signer.address, signature }, maxRedirects: 0 }),
  );
  expect(answer.status(), 'POST /v1/auth/signIn, status (404 without an account)').toBe(201);
  const body = (await answer.json().catch(() => null)) as { accessToken?: unknown } | null;
  const token = typeof body?.accessToken === 'string' ? body.accessToken : '';
  expect(token.length > 0, 'POST /v1/auth/signIn, a session').toBe(true);
  return { address: signer.address, token };
}

/**
 * The directory with the markers of the runs' sign-ins, one file per run, beside the output directory. The output
 * directory itself belongs to every run against the same environment, and each runner empties it at its start, also while
 * another run is under way; this directory no start and no clean-up of a run empties.
 */
export const SIGN_IN_MARKERS = 'sign-ins';

/**
 * How long a marker is kept. No run takes its sign-in this long after its start (claimSignIn refuses it), so a marker
 * of an older run can no longer change anything. With a run every 5 minutes at most about 290 small files stay.
 */
export const SIGN_IN_MARKER_KEPT_MS = 24 * 60 * 60 * 1000;

/** The marker of the run `run` (runId of run-wallet.ts) whose output directory is `outputDir`. */
export function signInMarker(outputDir: string, run: string): string {
  return path.join(path.dirname(outputDir), SIGN_IN_MARKERS, `${run}.json`);
}

/** The test that took the sign-in, as the marker names it; undefined for a text that names none. */
function signedInBy(text: string | undefined): string | undefined {
  try {
    const parsed = JSON.parse(text ?? '') as unknown;
    return isFields(parsed) && typeof parsed.test === 'string' ? parsed.test : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Takes the one sign-in of the run `run` for the test `title`, or throws: when this run took it already, when it started
 * more than SIGN_IN_MARKER_KEPT_MS ago, and when its marker cannot be written. The caller sends its first request only
 * after this returned, so a sign-in that fails or a worker that dies in it counts as well.
 *
 * The marker is a file named after the run, so runs that overlap never read, replace or remove each other's. It holds the
 * ID of the run, the test and the time, and nothing of the customer. Removed are only the markers of runs so old that
 * their own claim would be refused; a file that is not named after a run stays.
 *
 * Unlike a test of the run's wallet (markerDecision of run-wallet.ts) a refused one fails here and is not skipped: what it
 * should have checked must not pass for a harmless skip.
 */
export function claimSignIn(outputDir: string, run: string, title: string, now = Date.now()): void {
  const notAgain = (why: string): Error =>
    new Error(
      `The test customer is not signed in again, ${why}. Each sign-in is stored, so a run makes at most one. This test ` +
        'sent nothing and checked nothing; the next run checks it.',
    );
  const expired = (id: string): boolean => {
    const start = runIdStart(id);
    return start !== undefined && now - start > SIGN_IN_MARKER_KEPT_MS;
  };
  if (runIdStart(run) === undefined) throw notAgain('this run has no ID to keep its one sign-in by');
  if (expired(run)) throw notAgain('this run started more than a day ago and its marker may be gone');

  const file = signInMarker(outputDir, run);
  const markers = path.dirname(file);
  fs.mkdirSync(markers, { recursive: true });
  for (const name of fs.readdirSync(markers)) {
    if (name.endsWith('.json') && expired(name.slice(0, -'.json'.length))) {
      fs.rmSync(path.join(markers, name), { force: true });
    }
  }
  try {
    // `wx` creates the file or throws: two claims of a run never both pass.
    const content = { run, test: title, time: new Date(now).toISOString() };
    fs.writeFileSync(file, `${JSON.stringify(content)}\n`, { flag: 'wx' });
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'EEXIST') throw error;
    const by = signedInBy(readMarkerFile(() => fs.readFileSync(file, 'utf8')).text);
    throw notAgain(
      by === undefined
        ? 'its marker cannot be read and this run may have used its one sign-in already'
        : `this run used its one sign-in in "${by}" and a failed test ended that worker`,
    );
  }
}

/** The customers this worker has signed in, by key: the tests of a file share one sign-in. */
const signedIn = new Map<string, TestCustomer>();

/**
 * The signed-in customer of `key`. A run on a real environment signs in once and never a second time: the tests of a
 * worker share the session, and after a failed test, which ends the worker and the session with it, also in a retry,
 * every further signed-in test fails in claimSignIn before a request is sent. In `ci` each worker signs in an account of
 * its own that the proof opens and removes in the stack, so there is no marker, as for the run's wallet.
 */
export async function testCustomer(request: APIRequestContext, key: string): Promise<TestCustomer> {
  const known = signedIn.get(key);
  if (known) return known;
  if (!runEnvironment().ci) {
    const { project, titlePath } = test.info();
    claimSignIn(project.outputDir, runId(process.env), titlePath.filter(Boolean).join(' > '));
  }
  const customer = await signIn(request, key);
  signedIn.set(key, customer);
  return customer;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pages and answers
// ---------------------------------------------------------------------------------------------------------------------

/** A small static file of the app: a document of the app's origin that starts no app and asks the API for nothing. */
const ORIGIN_PAGE = '/robots.txt';
/** Where the app keeps its session (store.hook.js of @dfx.swiss/react); it reads it when a page loads. */
const SESSION_STORAGE_KEY = 'dfx.authenticationToken';

export type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The query the page's own request of a path must carry, where the query decides who answers it. */
const REQUIRED_QUERY: Record<string, string | undefined> = { '/v1/asset': ASSET_QUERY };

/**
 * Whether front-api answers the signed-in GET of a list itself, one line per path. Today it forwards every request with
 * an Authorization header to the DFX API, so these answers have no header `x-front-api` and no read demands one. Once
 * front-api answers the signed-in request of a path itself, its line turns true and every read of that path on a
 * signed-in page demands the header (docs/test-environments.md, "Who answers, and the one step that demands it"). While
 * a line is false the header is neither demanded nor refused, so the tests pass before and after front-api changes.
 */
export const SIGNED_IN_FROM_FRONT_API: Record<string, boolean | undefined> = {
  '/v1/fiat': false,
  '/v1/country': false,
  '/v1/language': false,
};

interface OpenedPage {
  /**
   * The JSON of the answer to the page's own GET of `path`, after it was checked that the tested API gave it directly, to
   * a request with its query (expectFromApi), its status and, where SIGNED_IN_FROM_FRONT_API says so, its header.
   */
  read(path: string): Promise<unknown>;
  /** Demands that the page sent its GET of `path` with the session of the customer, as a signed-in browser does. */
  sentWithSession(path: string): Promise<void>;
  /** Waits until the page is quiet and demands that it sent nothing but reads, and none of the paths in `never`. */
  onlyReads(never?: readonly string[]): Promise<void>;
}

/**
 * Opens `address` as the signed-in customer and follows its GETs of `paths`. The session is put into the app's storage
 * on a static file of its origin, so `address` is the only page of the app a test loads, and it starts with the session.
 * The page's requests must be tracked (trackRequests of network-quiet.ts).
 */
async function openSignedIn(
  page: Page,
  customer: TestCustomer,
  address: string,
  paths: readonly string[],
): Promise<OpenedPage> {
  await page.goto(ORIGIN_PAGE);
  await page.evaluate(({ name, value }) => window.localStorage.setItem(name, value), {
    name: SESSION_STORAGE_KEY,
    value: customer.token,
  });

  const reads = new Set<string>();
  const writes: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) reads.add(pathname);
    else writes.push(`${request.method()} ${pathname}`);
  });
  const answers = new Map(paths.map((path) => [path, answerTo(page, path)]));
  // Each is reported by the read() that awaits it; one the check never reached must not end as an unhandled rejection.
  for (const answer of answers.values()) answer.catch(() => undefined);
  await page.goto(address);

  return {
    read: async (path) => {
      const answer = answers.get(path);
      if (answer === undefined) throw new Error(`GET ${path} is not followed on this page`);
      const response = await answer;
      expectFromApi(response, `GET ${path},`, REQUIRED_QUERY[path]);
      expect(response.status(), `GET ${path}, status`).toBe(200);
      if (SIGNED_IN_FROM_FRONT_API[path] === true) {
        expect(ANSWERED_BY_FRONT_API, `GET ${path}, header x-front-api`).toContain(response.headers()['x-front-api']);
      }
      return response.json().catch(() => undefined);
    },
    sentWithSession: async (path) => {
      const answer = answers.get(path);
      if (answer === undefined) throw new Error(`GET ${path} is not followed on this page`);
      const sent = await (await answer).request().allHeaders();
      // A boolean, so no message prints the session.
      expect(sent['authorization'] === `Bearer ${customer.token}`, `GET ${path}, sent with the session`).toBe(true);
    },
    onlyReads: async (never = []) => {
      await waitForNetworkQuiet(page);
      expect(writes, 'requests other than reads').toEqual([]);
      const unexpected = never.filter((path) => reads.has(path));
      expect(unexpected, 'reads this page must not send').toEqual([]);
    },
  };
}

async function readFields(opened: OpenedPage, path: string): Promise<Fields> {
  const body = await opened.read(path);
  expect(isFields(body), `GET ${path}, an object`).toBe(true);
  return body as Fields;
}

/** The entries of a list, each with its fields. The message gives their number only, never what they hold. */
function expectList(body: unknown, path: string, fields: readonly string[]): Fields[] {
  expect(Array.isArray(body), `GET ${path}, a list`).toBe(true);
  const entries = body as unknown[];
  const incomplete = entries.filter(
    (entry) => !isFields(entry) || fields.some((name) => entry[name] === undefined || entry[name] === null),
  );
  expect(incomplete.length, `GET ${path}, entries without their fields`).toBe(0);
  return entries as Fields[];
}

async function readList(opened: OpenedPage, path: string, fields: readonly string[]): Promise<Fields[]> {
  return expectList(await opened.read(path), path, fields);
}

const PDF_BLOCKCHAINS = '/v1/balance/pdf/blockchains';
const PERSONAL_IBANS = '/v1/buy/personalIban';

/** The blockchains of the PDF: never empty, each entry the name of one (Blockchain of @dfx.swiss/react). */
export function expectPdfBlockchains(body: unknown): void {
  expect(Array.isArray(body) && body.length > 0, `GET ${PDF_BLOCKCHAINS}, a list with entries`).toBe(true);
  const unnamed = (body as unknown[]).filter((entry) => typeof entry !== 'string' || entry.trim() === '');
  expect(unnamed.length, `GET ${PDF_BLOCKCHAINS}, entries that name no blockchain`).toBe(0);
}

/** The required fields of a personal IBAN and their types (VirtualIban of @dfx.swiss/core). */
const PERSONAL_IBAN_FIELDS: Record<string, 'number' | 'string' | 'boolean'> = {
  id: 'number',
  iban: 'string',
  currency: 'string',
  bank: 'string',
  active: 'boolean',
  acceptsPayments: 'boolean',
};

/** The personal IBANs: the list may be empty, and each entry has its required fields, each of its type. */
export function expectPersonalIbans(body: unknown): void {
  const entries = expectList(body, PERSONAL_IBANS, Object.keys(PERSONAL_IBAN_FIELDS));
  const malformed = entries.filter((entry) =>
    Object.entries(PERSONAL_IBAN_FIELDS).some(([name, type]) => typeof entry[name] !== type || entry[name] === ''),
  );
  expect(malformed.length, `GET ${PERSONAL_IBANS}, entries with a field of another type`).toBe(0);
}

/** A list that is never empty: the master data, which do not depend on the account. */
async function readFilledList(opened: OpenedPage, path: string, fields: readonly string[]): Promise<Fields[]> {
  const entries = await readList(opened, path, fields);
  expect(entries.length, `GET ${path}, number of entries`).toBeGreaterThan(0);
  return entries;
}

interface CustomerAnswer {
  currency: string;
  /** The volumes of buying, selling and swapping added up, as the account page shows them. */
  totalVolume: number;
}

/** GET /v2/user: the account of the customer who signed in, with what the pages below show of it. */
async function readCustomer(opened: OpenedPage, customer: TestCustomer): Promise<CustomerAnswer> {
  const path = '/v2/user';
  const user = await readFields(opened, path);
  const own = (entry: unknown): boolean =>
    isFields(entry) && String(entry.address).toLowerCase() === customer.address.toLowerCase();
  expect(own(user.activeAddress), `GET ${path}, the test customer's own address`).toBe(true);
  expect(Array.isArray(user.addresses) && user.addresses.some(own), `GET ${path}, the address in its list`).toBe(true);
  const kyc = isFields(user.kyc) ? user.kyc : {};
  expect(typeof kyc.hash === 'string' && kyc.hash !== '', `GET ${path}, a KYC code`).toBe(true);
  expect(Number.isInteger(kyc.level), `GET ${path}, a KYC level`).toBe(true);
  const currency = isFields(user.currency) ? String(user.currency.name) : '';
  expect(currency, `GET ${path}, the currency of the account`).toMatch(/^[A-Z]{3}$/);
  const volumes = isFields(user.volumes) ? user.volumes : {};
  const totals = ['buy', 'sell', 'swap'].map((side) => {
    const volume = volumes[side];
    return isFields(volume) ? volume.total : undefined;
  });
  expect(
    totals.every((total) => typeof total === 'number'),
    `GET ${path}, the volumes`,
  ).toBe(true);
  return { currency, totalVolume: (totals as number[]).reduce((sum, total) => sum + total, 0) };
}

interface KycAnswer {
  level: string;
  limit: string;
  /** The button that leads into the KYC flow, or undefined when every step is done. */
  button?: 'Start' | 'Continue';
}

const LIMIT_PERIODS: Record<string, string | undefined> = { Day: 'per 24h', Month: 'per 30 days', Year: 'per year' };
const STEPS_DONE = ['InReview', 'OnHold', 'Completed'];

/** A number as the app writes amounts (Utils.formatAmount of @dfx.swiss/core): groups of three with a space between. */
function amount(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** GET /v2/kyc: level, limit and steps, and what a page shows of them (kyc-status.tsx, kyc-helper.hook.ts). */
async function readKyc(opened: OpenedPage): Promise<KycAnswer> {
  const path = '/v2/kyc';
  const kyc = await readFields(opened, path);
  expect(Number.isInteger(kyc.kycLevel), `GET ${path}, a KYC level`).toBe(true);
  const limit = isFields(kyc.tradingLimit) ? kyc.tradingLimit : {};
  const period = LIMIT_PERIODS[String(limit.period)];
  expect(typeof limit.limit === 'number' && period !== undefined, `GET ${path}, a trading limit`).toBe(true);
  expect(Array.isArray(kyc.kycSteps), `GET ${path}, a list of steps`).toBe(true);
  const steps = (kyc.kycSteps as unknown[]).map((step) => (isFields(step) ? step : {}));
  expect(
    steps.every((step) => typeof step.name === 'string' && typeof step.status === 'string'),
    `GET ${path}, steps with name and status`,
  ).toBe(true);

  const level = Number(kyc.kycLevel);
  const started = steps.some((step) => step.status !== 'NotStarted');
  const done = steps.every((step) => STEPS_DONE.includes(String(step.status)));
  return {
    level: level === -10 ? 'Terminated' : level === -20 ? 'Rejected' : `Level ${level}`,
    limit: `${amount(Number(limit.limit), 0)} CHF ${period}`,
    button: done ? undefined : started ? 'Continue' : 'Start',
  };
}

/** The value beside the label of a row of the app's data tables. */
function rowValue(page: Page, label: string) {
  return page.getByText(label, { exact: true }).first().locator('xpath=following-sibling::*[1]');
}

async function expectKycShown(page: Page, kyc: KycAnswer): Promise<void> {
  await expect(rowValue(page, 'KYC level'), 'the KYC level on the page').toHaveText(kyc.level, { timeout: SHOWN_MS });
  await expect(page.getByText(kyc.limit, { exact: true }).first(), 'the trading limit on the page').toBeVisible({
    timeout: SHOWN_MS,
  });
}

async function expectAddressShown(page: Page, customer: TestCustomer): Promise<void> {
  // The API keeps the address as it was registered, so the page may show it in another case than EIP-55.
  await expect(
    page.getByText(new RegExp(`^${customer.address}$`, 'i')).first(),
    "the test customer's address on the page",
  ).toBeVisible({ timeout: SHOWN_MS });
}

/** The names of these entries, in one order for both sides of a comparison: a page sorts its entries by its own rule. */
function sortedNames(entries: Fields[]): string[] {
  return entries.map((entry) => String(entry.name).trim()).sort();
}

/**
 * A list without a single entry the page would offer is a failure of the answer. Its message names no selection, so the
 * proof can tell it from a page that shows none.
 */
function expectSomethingToOffer(offered: Fields[]): void {
  expect(offered.length, 'the answered list: entries the page offers').toBeGreaterThan(0);
}

/** Demands that the open selection shows exactly `offered`, by name, the first line of each entry. */
async function expectEntriesShown(entries: Locator, offered: Fields[], selection: string): Promise<void> {
  await expect
    .poll(
      () =>
        entries.evaluateAll((buttons) =>
          buttons.map((button) => (button as HTMLElement).innerText.trim().split('\n')[0].trim()).sort(),
        ),
      { message: `the entries of ${selection}`, timeout: SHOWN_MS },
    )
    .toEqual(sortedNames(offered));
}

/**
 * Opens the selection behind `button` (StyledDropdown of @dfx.swiss/react-components), compares its entries and closes it
 * by the same button, because an open one covers what is below it. Opening and closing only changes the page; choosing an
 * entry could save it (/settings), so none is chosen. With a single entry the app disables the button and shows the entry
 * on it.
 */
async function expectOffered(button: Locator, offered: Fields[], selection: string): Promise<void> {
  expectSomethingToOffer(offered);
  await expect(button, selection).toBeVisible({ timeout: SHOWN_MS });
  if (offered.length === 1) {
    await expect(button, selection).toBeDisabled({ timeout: SHOWN_MS });
    await expect(button, selection).toContainText(sortedNames(offered)[0], { timeout: SHOWN_MS });
    return;
  }
  await expect(button, selection).toBeEnabled({ timeout: SHOWN_MS });
  await button.click();
  await expectEntriesShown(button.locator('xpath=following-sibling::div[1]').getByRole('button'), offered, selection);
  await button.click();
}

// ---------------------------------------------------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------------------------------------------------

const TRANSACTION_PATHS = ['/v1/transaction/detail', '/v1/transaction/unassigned'];
const TRANSACTION_FIELDS = ['uid', 'type', 'state', 'date'];
const REFERRAL_NUMBERS = ['commission', 'volume', 'credit', 'paidCredit', 'userCount', 'activeUserCount'];

/**
 * /account shows the customer's address, trading volume and KYC status as the DFX API answers them. The page itself
 * swallows a failed read of the referral data, the profile, the transactions, the PDF's blockchains and the KYC status
 * (account.screen.tsx, kyc-status.tsx), so those are demanded at the answer. An account without personal data has an
 * empty profile, so of the profile only status and form can be demanded.
 */
export async function checkAccount(page: Page, customer: TestCustomer): Promise<void> {
  const opened = await openSignedIn(page, customer, '/account?lang=en', [
    '/v2/user',
    '/v2/user/ref',
    '/v2/user/profile',
    PDF_BLOCKCHAINS,
    '/v2/kyc',
    ...TRANSACTION_PATHS,
  ]);
  const { totalVolume } = await readCustomer(opened, customer);
  const referral = await readFields(opened, '/v2/user/ref');
  expect(
    REFERRAL_NUMBERS.filter((name) => typeof referral[name] !== 'number'),
    'GET /v2/user/ref, fields that are no number',
  ).toEqual([]);
  await readFields(opened, '/v2/user/profile');
  expectPdfBlockchains(await opened.read(PDF_BLOCKCHAINS));
  for (const path of TRANSACTION_PATHS) await readList(opened, path, TRANSACTION_FIELDS);
  const kyc = await readKyc(opened);

  await expectAddressShown(page, customer);
  await expect(rowValue(page, 'Total trading volume'), 'the trading volume on the page').toHaveText(
    `${amount(totalVolume, 2)} CHF`,
    { timeout: SHOWN_MS },
  );
  await expectKycShown(page, kyc);
  // Only the page that has the KYC answer shows this button; its fallback from GET /v2/user has none.
  const button = page.getByRole('button', { name: /^(Start|Continue)$/i });
  if (kyc.button === undefined) await expect(button, 'no KYC step left to do').toHaveCount(0);
  else await expect(button, 'the button into the KYC flow').toHaveText(new RegExp(`^${kyc.button}$`, 'i'));
  await opened.onlyReads();
}

/** /tx lists the transactions the DFX API answers, by month, or says that there are none. */
export async function checkTransactions(page: Page, customer: TestCustomer): Promise<void> {
  const opened = await openSignedIn(page, customer, '/tx?lang=en', ['/v2/user', ...TRANSACTION_PATHS]);
  await readCustomer(opened, customer);
  const transactions: Fields[] = [];
  for (const path of TRANSACTION_PATHS) transactions.push(...(await readList(opened, path, TRANSACTION_FIELDS)));

  const none = page.getByText('No transactions found', { exact: true });
  if (transactions.length === 0) {
    await expect(none, 'the page says that there are no transactions').toBeVisible({ timeout: SHOWN_MS });
  } else {
    // The months as the page forms them, in its own time zone (transaction.screen.tsx).
    const months = await page.evaluate(
      (dates) => dates.map((text) => new Date(text)).map((date) => `${date.getFullYear()} - ${date.getMonth() + 1}`),
      transactions.map((transaction) => String(transaction.date)),
    );
    for (const month of new Set(months)) {
      await expect(page.getByText(month, { exact: true }), 'a month with transactions').toBeVisible({
        timeout: SHOWN_MS,
      });
    }
    await expect(none, 'the page lists the transactions').toHaveCount(0);
  }
  await opened.onlyReads();
}

/**
 * /kyc shows level, limit and the way into the flow as GET /v2/kyc answers them. Always with `lang=`: without it the
 * page may save the account's language (PUT /v2/user). Never with `step=` or `autoStart`: they open a KYC step.
 */
export async function checkKyc(page: Page, customer: TestCustomer): Promise<void> {
  const opened = await openSignedIn(page, customer, '/kyc?lang=en', ['/v2/user', '/v2/kyc']);
  await readCustomer(opened, customer);
  const kyc = await readKyc(opened);
  await expectKycShown(page, kyc);
  if (kyc.button !== undefined) {
    await expect(
      page.getByRole('button', { name: new RegExp(`^${kyc.button}$`, 'i') }),
      'the button into the KYC flow',
    ).toBeVisible({ timeout: SHOWN_MS });
  }
  await opened.onlyReads();
}

/**
 * /settings shows the account's currency, bank accounts and addresses, and offers the app's languages out of the answered
 * list. No value is changed, so nothing is saved.
 */
export async function checkSettings(page: Page, customer: TestCustomer): Promise<void> {
  // The page asks for the mail preference only where the switch builds its section in (settings.screen.tsx): on, the
  // answer is checked; off, the page must not ask.
  const mails = featureSwitch('optionalMails');
  const opened = await openSignedIn(page, customer, '/settings?lang=en', [
    '/v2/user',
    '/v1/language',
    '/v1/bankAccount',
    ...(mails ? ['/v1/mailPreference'] : []),
  ]);
  const { currency } = await readCustomer(opened, customer);
  const languages = await readFilledList(opened, '/v1/language', ['id', 'symbol', 'name']);
  const accounts = await readList(opened, '/v1/bankAccount', ['id', 'iban']);
  if (mails) {
    const preference = await readFields(opened, '/v1/mailPreference');
    expect(typeof preference.optionalMails, 'GET /v1/mailPreference, the choice').toBe('boolean');
  }

  await expectAddressShown(page, customer);
  await expect(
    page.getByText('Currency', { exact: true }).first().locator('xpath=following::button[1]'),
    'the currency of the account on the page',
  ).toContainText(currency, { timeout: SHOWN_MS });
  const none = page.getByText('No entries yet', { exact: true });
  if (accounts.length === 0) await expect(none, 'no bank account on the page').toBeVisible({ timeout: SHOWN_MS });
  else await expect(none, 'bank accounts on the page').toHaveCount(0, { timeout: SHOWN_MS });
  await expectOffered(
    page.getByText('Language', { exact: true }).first().locator('xpath=following::button[1]'),
    languages.filter((language) => language.enable === true && APP_LANGUAGES.includes(String(language.symbol))),
    'the language selection',
  );
  await opened.onlyReads(mails ? [] : ['/v1/mailPreference']);
}

/**
 * A signed-in page asks for the countries with the customer's session, and the DFX API answers the list. The app loads
 * the countries at every start (SettingsContextProvider); signed in, the request carries the Authorization header, which
 * decides who answers it: front-api forwards it today. The check follows that request on /settings, the page of the
 * account: that it was sent with the session, its status, and the list with its fields, with Switzerland open for KYC as
 * the app needs it for an IBAN. The page must be the customer's own (GET /v2/user, the address on the page).
 *
 * The answer alone is no proof that a page works with the list. Signed in, the countries are used in forms that lead to
 * a write (a new bank account, the KYC steps), which no test opens; what a page does with the list is checked without a
 * session (checkCountries of master-data.ts), with the same code of the app.
 */
export async function checkSignedInCountries(page: Page, customer: TestCustomer): Promise<void> {
  const path = '/v1/country';
  const opened = await openSignedIn(page, customer, '/settings?lang=en', ['/v2/user', path]);
  await readCustomer(opened, customer);
  await opened.sentWithSession(path);
  const countries = await readFilledList(opened, path, ['id', 'symbol', 'name']);
  const unnamed = countries.filter((country) => !/^[A-Z]{2}$/.test(String(country.symbol)));
  expect(unnamed.length, `GET ${path}, entries without a country code`).toBe(0);
  const open = countries.some((country) => country.symbol === 'CH' && country.kycAllowed === true);
  expect(open, `GET ${path}, Switzerland is open for KYC`).toBe(true);

  await expectAddressShown(page, customer);
  await opened.onlyReads(featureSwitch('optionalMails') ? [] : ['/v1/mailPreference']);
}

// The controls of /buy this file reads. They only read, and buy-form.ts, which also chooses and is no listed module,
// takes them from here.

/** The amount the customer pays. */
export function spendAmountInput(page: Page): Locator {
  return page.getByRole('spinbutton', { name: 'You spend', exact: true });
}

/** What an amount counts, at the right of its field. */
export function amountUnit(amount: Locator): Locator {
  return amount.locator('xpath=ancestor::div[following-sibling::span][1]/following-sibling::span[1]');
}

/** The asset the customer buys. */
export function assetSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Asset', exact: true });
}

/** The two forms of the currency choice: two to four currencies are segments side by side, more of them a list. */
export function currencyControls(page: Page): { segments: Locator; list: Locator } {
  return {
    segments: page.getByRole('radiogroup', { name: 'Currency', exact: true }),
    list: page.getByRole('combobox', { name: 'Currency', exact: true }),
  };
}

/** The choice of the currency, whichever of its two forms the page shows. */
export function currencyChoice(page: Page): Locator {
  const { segments, list } = currencyControls(page);
  return segments.or(list);
}

/** The names a closed list offers: the first line of each entry. The list is closed again, and nothing is chosen. */
async function namesOfList(select: Locator): Promise<string[]> {
  await select.click();
  const options = select.page().getByRole('option');
  await expect(options.first()).toBeVisible();
  const names = await options.evaluateAll((entries) =>
    entries.map((entry) => (entry as HTMLElement).innerText.trim().split('\n')[0].trim()),
  );
  await select.click();
  await expect(options).toHaveCount(0);
  return names;
}

/** The assets the page offers. */
export function offeredAssets(page: Page): Promise<string[]> {
  return namesOfList(assetSelect(page));
}

/** The currencies the page offers. */
export async function offeredCurrencies(page: Page): Promise<string[]> {
  const { segments, list } = currencyControls(page);
  await expect(currencyChoice(page)).toBeVisible();
  if (await list.isVisible()) return namesOfList(list);
  return segments.getByRole('radio').evaluateAll((radios) => radios.map((radio) => (radio as HTMLInputElement).value));
}

/** The blockchain the buy form is opened for: its assets are the ones the asset selection shows. */
const BUY_BLOCKCHAIN = 'Ethereum';

/** Opens the buy form with the amount 0 and a fixed blockchain, following the reads whose answers it shows. */
export function openBuyForm(page: Page, customer: TestCustomer): Promise<OpenedPage> {
  const address = `/buy?amount-in=0&blockchain=${BUY_BLOCKCHAIN}&lang=en`;
  return openSignedIn(page, customer, address, ['/v1/fiat', '/v1/asset', '/v2/user', PERSONAL_IBANS]);
}

/** Demands that a selection of the buy form, which `read` opens and closes again, offers exactly `offered`, by name. */
async function expectNamesOffered(read: () => Promise<string[]>, offered: Fields[], selection: string): Promise<void> {
  await expect
    .poll(async () => (await read()).sort(), { message: `the entries of ${selection}`, timeout: SHOWN_MS })
    .toEqual(sortedNames(offered));
}

/** The currency selection of the buy form offers exactly the sellable currencies of the list (buy-page.hook.ts). */
export async function expectCurrenciesOffered(page: Page, currencies: Fields[]): Promise<void> {
  const selection = 'the currency selection';
  const offered = currencies.filter((currency) => currency.sellable === true);
  expectSomethingToOffer(offered);
  // A single currency is no choice: the amount names it.
  if (offered.length === 1) return;
  await expect(currencyChoice(page), selection).toBeVisible({ timeout: SHOWN_MS });
  await expectNamesOffered(() => offeredCurrencies(page), offered, selection);
}

/**
 * The asset selection of the buy form offers exactly the assets of the list the page lets a customer buy on the form's
 * blockchain: buyable, not announced only, and public (offeredAssets of buy-page.hook.ts). The selection opens with a
 * search field; nothing is typed, so it shows all of them.
 */
export async function expectAssetsOffered(page: Page, assets: Fields[]): Promise<void> {
  const selection = 'the asset selection';
  const offered = assets.filter(
    (asset) =>
      asset.blockchain === BUY_BLOCKCHAIN &&
      asset.buyable === true &&
      asset.comingSoon === false &&
      asset.category === 'Public',
  );
  expectSomethingToOffer(offered);
  await expect(assetSelect(page), selection).toBeVisible({ timeout: SHOWN_MS });
  await expectNamesOffered(() => offeredAssets(page), offered, selection);
}

/**
 * /buy with the amount 0 shows the form for the signed-in customer: the account's currency, the target address, and the
 * answered currencies and assets in its two selections. With an amount above 0 the page requests a quote or payment
 * information (PUT /v1/buy/quote, PUT /v1/buy/paymentInfos), which stores rows; with 0 it sends neither. Opening the
 * selections sends nothing, and none of their entries is chosen; onlyReads proves it for the whole page.
 */
export async function checkBuyForm(page: Page, customer: TestCustomer): Promise<void> {
  const opened = await openBuyForm(page, customer);
  const currencies = await readFilledList(opened, '/v1/fiat', ['id', 'name']);
  const assets = await readFilledList(opened, '/v1/asset', ['id', 'name', 'uniqueName', 'blockchain']);
  const { currency } = await readCustomer(opened, customer);
  expectPersonalIbans(await opened.read(PERSONAL_IBANS));

  const spend = spendAmountInput(page);
  await expect(spend, 'the buy form').toBeVisible({ timeout: SHOWN_MS });
  await expect(amountUnit(spend), 'the currency of the account in the buy form').toHaveText(currency, {
    timeout: SHOWN_MS,
  });
  await expectAddressShown(page, customer);
  await expectCurrenciesOffered(page, currencies);
  await expectAssetsOffered(page, assets);
  await opened.onlyReads();
}
