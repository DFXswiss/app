/**
 * The KYC step TaxResidence (tax self-certification of the crypto AEOI / CARF), end to end: a customer declares the
 * states of tax residence in the real frontend, the real API checks them against the country settings of its database
 * and stores the self-certification, and staff see it in the review tab Steuerlicher Wohnsitz. A quote of a customer without
 * the self-certification is refused with TaxResidenceRequired, and its hint leads into the step. Staff decide a step in
 * ManualReview on that tab: an acceptance completes it, a rejection with a reason fails it with the reason's code, and
 * the screen reads the step back and writes the stored status and the clerk's checks into a KYC log entry; an accepted
 * entity declaration whose organization is missing stays in ManualReview, and the entry and the tab say so. An item of
 * the Pending Reviews overview opens the tab on its own step, also when its account has two declarations in review. A
 * company that answered its onboarding steps finds these answers in the form when the API hands them out, and staff see
 * a classification that differs from the onboarding answer; both cases follow the position the API is in. So does every
 * case with the confirmation, the date of birth of an individual and the country of the address, which the form selects
 * first: an API that requires no confirmation (`confirmationRequired` false in the form info) gets none (openStep).
 *
 * Needs an API with the step (DFXswiss/backend#6927), with `kycTaxResidence` enabled (the API reads that switch from
 * the configuration file of its environment, DFXswiss/backend, src/config/environments/) and with the process
 * KycTaxResidence permitted (`!KycTaxResidence` in DISABLED_PROCESSES of the api service, compose.yml): the request
 * side of the feature (the step in the KYC ladder, its data routes and the quote gate) runs only with both
 * (IsTaxResidenceEnabled, DFXswiss/backend, src/subdomains/generic/kyc/enums/kyc.enum.ts). The harness keeps that
 * process switched off at runtime for every other spec (scripts/up.sh lists it in the setting `disabledProcess`), as
 * a ladder with the step is not what they expect. Before its cases the spec names a database without the TIN columns
 * of that API as the missing prerequisite, then takes the process out of the setting and waits until the API serves
 * the data route of an open step, naming the switched-off request side as the missing prerequisite when it does not;
 * after its cases it writes the setting back. The app has no switch of its own
 * for the feature: it shows the step, the quote
 * hint and the review tab whenever the API hands out the step or sends the error. Starting states written by SQL
 * (docs/test-architecture.md): the open step, the account type and date of birth of the account, the organization row
 * of an organization account, the setting `taxResidenceCutOffDate` of the gate and the creation date of the account that
 * probes it, the outdated first attempt of a renewal, the funded Safe of the withdrawal and
 * the swap (a completed custody order of the type Deposit and its balance row), and for the staff decisions the review
 * job's write (status ManualReview with its reason code) on a step the customer submitted through the API's own route,
 * as the harness runs no KYC job. The country settings are the ones
 * the API's migration SeedCountryTaxSettings writes; the harness runs no migrations, so scripts/up.sh writes the same
 * values for these four countries at boot, before the API restart: Switzerland takes no TIN (NotIssued for both),
 * Austria takes a TIN in the format 99-999/9999 (optional for individuals, required for entities), and the Netherlands
 * requires one of individuals in the format of 9 digits; Germany requires one of individuals, without a format, and the
 * case of an optional TIN sets that level from Required to Optional by SQL and writes it back afterwards. scripts/up.sh
 * also sets the CARF settings (carfEnable, carfReciprocal) of Austria and the Netherlands, for the FAQ case. The browser
 * gets the country list from front-api's database route (compose.yml: FRONT_API_DB_ROUTES lists /v1/country), which
 * reads the TIN columns from the API's database; the schema has them only from an API with DFXswiss/backend#6927, and
 * front-api answers 503 without them: the cases that depend on the levels check the browser's own GET /v1/country
 * answer when they open the step (openStep) and name that cause when the settings are missing.
 *
 * Every control of the tax residence form and of the staff tab is found by its role and accessible name, and one case
 * completes the form with the keyboard alone. Three controls outside them are found otherwise: the heading that opens
 * the Pending Reviews section of the staff overview by its text, and in the Safe cases the amount field of the order
 * form by its placeholder (`0.00`) and the target asset of the swap by the picker's text (`Select...`).
 * The quote gate is checked on /buy, /buy/info, /sell, /sell/info and /swap, on the passkey wallet's own pages
 * /wallet/buy and /wallet/sell (a wallet the case registers with a virtual passkey, as passkey-wallet.spec.ts does; they
 * follow the app switch walletTradePages, and /wallet/buy also walletBuyFlow: the wallet's own purchase names the missing
 * tax residence without a way into the step), and in the order forms of the Safe (deposit, withdrawal, swap). Four of
 * these cases need more than the harness supplies, ask the API first and are skipped with the reason it gave:
 * - /swap needs the swap routes mounted (feature flag `swap`) and the process Swap on (`!Swap` in
 *   DISABLED_PROCESSES): the case asks PUT /v1/swap/paymentInfos and is skipped on the unmounted-route answer (404)
 *   or the paused one (503 TRANSACTIONS_PAUSED), fixtures/paused.ts.
 * - The Safe cases need the custody routes mounted (feature flag `custody`) and a custody token the API accepts
 *   (feature flag `custodyWalletLogin` and `!CustodyWalletLogin`): each case asks GET /v1/custody/account, lets a
 *   probe account create its custody user (POST /v1/custody, as the Safe does) and sends that user's token to
 *   POST /v1/custody/order, the route of the order forms; it is skipped when the routes answer 404 or the token is
 *   refused (401). The swap of the Safe needs the process Swap as well and asks as the /swap case does.
 * The flags are the API's (DFXswiss/backend, src/config/feature-flags.ts and src/config/environments/), and a flag
 * that is off keeps its processes off whatever DISABLED_PROCESSES says (src/config/config.ts, disabledProcesses). A
 * skipped case has checked nothing: until a run with such an API, /swap and the Safe have no executed case here.
 */

import type { Locator, Page } from '@playwright/test';
import {
  apiGet,
  apiPut,
  autofill,
  cleanupCreatedData,
  createBankAccount,
  createKycStep,
  createUser,
  decryptPii,
  expect,
  gotoWithSession,
  loginAs,
  queryOne,
  queryRows,
  required,
  test,
  TEST_IBAN,
  trackRow,
  waitForMatchingRow,
  waitForRow,
  withDb,
} from './fixtures';
import { expectBuyOpen } from './fixtures/business-history';
import { fundSafe, safeUnavailableReason } from './fixtures/custody';
import { ensurePersonalDataComplete } from './fixtures/factories';
import { swapUnavailableResponse } from './fixtures/paused';
import {
  backToDesk,
  installPrfAuthenticator,
  leaveBankPurchase,
  openBankPurchase,
  openReceiveAddress,
  openSellFromDesk,
  openWallet,
  registerWallet,
  walletPage,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import { LOC_WALLET_API_URL, switchOn, walletApiFeatureOn } from './fixtures/password-wallet';
import { followLocChain } from './fixtures/loc-chain';
import { receiverAddress } from './fixtures/regtest';
import { staffPagesOn } from './fixtures/staff-pages';
import { seedStrictTfa } from './fixtures/strict-tfa';
import { testEmail } from './fixtures/test-data';
import { walletBuyFlowOn } from './fixtures/wallet-buy';
import { setWalletApiReachable, waitForAccountSynced, walletAccountOfCredential } from './fixtures/wallet-api';
import { payForSale, pickSaleFlow, SALE_FLOW_TITLES, saleFlows, type SaleFlow } from './fixtures/wallet-sell';

test.describe.configure({ mode: 'serial' });

interface StepRow {
  status: string;
  result: string | null;
}

const CUT_OFF_SETTING = 'taxResidenceCutOffDate';
// the API's settings cache keeps a value up to 5 minutes; a change is waited for at most this long
const CUT_OFF_SETTING_WAIT_MS = 6 * 60 * 1000;
const TAX_RESIDENCE_REQUIRED = 'TaxResidenceRequired';
const AUSTRIAN_TIN = '12-345/6789';
// 9 digits, the format the seed gives the Netherlands
const DUTCH_TIN = '123456782';

// Every control of the form has an accessible name of its own: the row ("Tax residence 2") or the controlling person
// ("Controlling person 1", and "Controlling person 1, Tax residence 2" for a row of that person), then its label. The
// cases find a control by its role and that name, as assistive technology announces it. Rows and persons count from 1.
function rowName(row: number, person?: number): string {
  return `${person ? `Controlling person ${person}, ` : ''}Tax residence ${row}`;
}

function countryField(page: Page, row: number, person?: number): Locator {
  return page.getByRole('textbox', { name: `${rowName(row, person)}: Country of tax residence`, exact: true });
}

function tinField(page: Page, row: number, person?: number): Locator {
  return page.getByRole('textbox', { name: `${rowName(row, person)}: Tax identification number (TIN)`, exact: true });
}

function noTinBox(page: Page, row: number, person?: number): Locator {
  return page.getByRole('checkbox', {
    name: `${rowName(row, person)}: I have not received a TIN from this country`,
    exact: true,
  });
}

// The ticks of the declaration "no tax residence", of an organization and of a controlling person.
function organizationNoneBox(page: Page): Locator {
  return page.getByRole('checkbox', { name: 'The organisation has no tax residence', exact: true });
}

function personNoneBox(page: Page, person: number): Locator {
  return page.getByRole('checkbox', {
    name: `Controlling person ${person}: This person has no tax residence`,
    exact: true,
  });
}

function birthdayField(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Birthday', exact: true });
}

function personField(page: Page, person: number, label: string): Locator {
  return page.getByRole('textbox', { name: `Controlling person ${person}: ${label}`, exact: true });
}

// A list that opens from a button is named by its label and what is chosen ("Classification of the organisation:
// Select...").
function listButton(page: Page, label: string): Locator {
  return page.getByRole('button', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `) });
}

function confirmationBox(page: Page): Locator {
  return page.getByRole('checkbox', { name: /^I confirm that the information in this self-certification/ });
}

// What the API hands the form of the open step (GET data/tax/:id). An API that does not name confirmationRequired
// requires the confirmation; each case follows the position it finds.
interface FormInfo {
  accountType: string;
  birthdayRequired: boolean;
  confirmationRequired?: boolean;
  residenceCountry?: { symbol: string };
  // absent from an API that does not take the declaration "no tax residence"
  noTaxResidenceAllowed?: boolean;
  prefill?: Prefill;
}

const formInfos = new WeakMap<Page, FormInfo>();

/** Whether the API of the open step takes the declaration "no tax residence"; noted as an annotation of the case. */
function takesNoTaxResidence(page: Page): boolean {
  const allowed = required(formInfos.get(page), 'the form info of the open step').noTaxResidenceAllowed === true;
  test.info().annotations.push({ type: 'switch', description: `dfx-api:noTaxResidence=${allowed ? 'on' : 'off'}` });
  return allowed;
}

function asksConfirmation(page: Page): boolean {
  return required(formInfos.get(page), 'the form info of the open step').confirmationRequired !== false;
}

async function chooseCountry(page: Page, row: number, name: string, person?: number): Promise<void> {
  // the field may hold the preselected country: typing the name searches the list for the wanted one
  const field = countryField(page, row, person);
  await field.click();
  await field.fill(name);
  await page.getByRole('button', { name, exact: true }).click();
  await expect(field).toHaveValue(name);
}

// Moves the keyboard focus forward with Tab until it is on the control; fails when Tab does not reach it.
async function tabTo(page: Page, control: Locator): Promise<void> {
  for (let presses = 0; presses < 60; presses++) {
    if (await control.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
}

// The TIN settings of a country as GET /v1/country names them.
interface CountryTinSettings {
  tinIndividual: string;
  tinEntity: string;
  tinFormatDescription: string | null;
}

// The CARF settings of a country as GET /v1/country names them; an API from before them sends neither.
interface CarfCountry {
  name: string;
  carfEnable?: boolean | null;
  carfReciprocal?: boolean | null;
}

// The values scripts/up.sh writes (the backend's SeedCountryTaxSettings).
const TIN_SETTINGS = {
  CH: { tinIndividual: 'NotIssued', tinEntity: 'NotIssued', tinFormatDescription: null },
  AT: { tinIndividual: 'Optional', tinEntity: 'Required', tinFormatDescription: '9 digits (99-999/9999)' },
  NL: { tinIndividual: 'Required', tinEntity: 'Required', tinFormatDescription: '9 digits' },
} satisfies Record<string, CountryTinSettings>;

const MISSING_TIN_SETTINGS =
  'the country list the browser got carries no or other TIN settings. In the harness it comes from front-api, which ' +
  "answers /v1/country from the API's database (compose.yml: FRONT_API_DB_ROUTES lists the path), " +
  'and the database has the TIN columns only from DFXswiss/backend#6927 on: run the suite with an API that has ' +
  'that pull request (workflow input backend)';

/**
 * Opens the step. With `tinSettings` the case depends on the TIN levels: the app loads the country list once at its
 * start, before the session of the link is applied (src/contexts/settings.context.tsx), and the case checks that the
 * browser's own GET /v1/country answer carries these settings for the countries it uses, so a run without them fails
 * here with its cause instead of on a missing TIN field.
 */
async function openStep(
  page: Page,
  jwt: string,
  tinSettings?: Record<string, Partial<CountryTinSettings>>,
): Promise<void> {
  const countryAnswer = tinSettings
    ? page.waitForResponse(
        (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/country',
        { timeout: 30000 },
      )
    : undefined;
  await gotoWithSession(page, '/kyc?step=TaxResidence', jwt);

  if (tinSettings && countryAnswer) {
    const countries = (await (await countryAnswer).json()) as ({ symbol: string } & Partial<CountryTinSettings>)[];
    for (const [symbol, expected] of Object.entries(tinSettings)) {
      const country = countries.find((c) => c.symbol === symbol);
      expect(country, `${symbol} in GET /v1/country`).toBeDefined();
      const received = country as Partial<CountryTinSettings>;
      const compared = Object.fromEntries(
        Object.keys(expected).map((key) => [key, received[key as keyof CountryTinSettings] ?? null]),
      );
      expect(compared, `${symbol}: ${MISSING_TIN_SETTINGS}`).toEqual(expected);
    }
  }

  // a step link of the own account asks before it starts
  const formInfo = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && /^\/v2\/kyc\/data\/tax\/\d+$/.test(new URL(response.url()).pathname),
    { timeout: 60000 },
  );
  await page.getByRole('button', { name: 'Start' }).click();
  const info = (await (await formInfo).json()) as FormInfo;
  formInfos.set(page, info);
  test.info().annotations.push({
    type: 'switch',
    description: `dfx-api:taxResidenceConfirmation=${asksConfirmation(page) ? 'on' : 'off'}`,
  });

  // the account's own first row: the row of a known controlling person is named after the person. An organization whose
  // earlier self-certification declares no tax residence has no row: its tick is set instead
  const isDeclaredNone = info.prefill?.source === 'SelfCertification' && info.prefill.noTaxResidence === true;
  if (isDeclaredNone) await expect(organizationNoneBox(page)).toBeChecked({ timeout: 20000 });
  else await expect(countryField(page, 1)).toBeVisible({ timeout: 20000 });
  // the form asks the confirmation and the date of birth where the API requires them, and selects the country of the
  // address the API names, unless an earlier self-certification names the tax residences
  await expect(confirmationBox(page)).toHaveCount(asksConfirmation(page) ? 1 : 0);
  await expect(birthdayField(page)).toHaveCount(info.accountType === 'Personal' && info.birthdayRequired ? 1 : 0);
  if (!info.prefill || info.prefill.source === 'Onboarding') {
    await expect(countryField(page, 1)).toHaveValue(info.residenceCountry?.symbol === 'CH' ? 'Switzerland' : '');
  }
}

/** Ticks the confirmation where the API requires it. */
async function confirm(page: Page): Promise<void> {
  if (asksConfirmation(page)) await confirmationBox(page).check();
}

async function confirmAndSubmit(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: 'Next' });
  if (asksConfirmation(page)) await expect(next).toBeDisabled();
  await confirm(page);
  await expect(next).toBeEnabled();
  await next.click();
}

async function submittedResult(kycStepId: number): Promise<Record<string, unknown>> {
  const step = await waitForMatchingRow<StepRow>(
    'SELECT status, result FROM kyc_step WHERE id = $1',
    [kycStepId],
    (row) => row.status !== 'InProgress',
    30000,
  );
  return JSON.parse(step.result ?? '{}');
}

/** Starting state of an individual: a personal account, with or without a stored date of birth. */
async function setPersonalAccount(userDataId: number, birthday: string | null): Promise<void> {
  await queryRows(`UPDATE user_data SET "accountType" = 'Personal', birthday = $2 WHERE id = $1`, [
    userDataId,
    birthday,
  ]);
}

/**
 * Starting state of an entity: an organization account with its linked organization row. Customers create both through
 * the KYC contact-data step; that step is not what these tests are about, so the rows are seeded.
 */
async function createOrganizationCustomer(tag: string): Promise<{ userDataId: number; jwt: string }> {
  const customer = await createUser({ tag, country: 'CH', language: 'EN' });
  const organizationId = await withDb(async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO organization (name, street, "houseNumber", zip, location, "countryId")
       SELECT 'E2E Tax Org AG', 'Org Street', '1', '3000', 'Bern', id FROM country WHERE symbol = 'CH'
       RETURNING id`,
    );
    await client.query(`UPDATE user_data SET "accountType" = 'Organization', "organizationId" = $2 WHERE id = $1`, [
      customer.userDataId,
      rows[0].id,
    ]);
    return rows[0].id;
  });
  trackRow('organization', organizationId);
  return { userDataId: customer.userDataId, jwt: customer.jwt };
}

async function countryId(symbol: string): Promise<number> {
  return required(
    await queryOne<{ id: number }>(`SELECT id FROM country WHERE symbol = $1`, [symbol]),
    `country ${symbol}`,
  ).id;
}

/**
 * Starting state of a staff decision: a TaxResidence step in ManualReview with a stored self-certification. The customer
 * submits it through the API's own route (PUT /v2/kyc/data/tax/:id with the KYC code), which stores it and leaves the
 * step InternalReview. The harness runs no KYC job (DISABLED_PROCESSES), so the review job's write is done by SQL: the
 * status ManualReview with the reason code the job gives this declaration (`reason`).
 */
async function submitForManualReview(
  userDataId: number,
  declaration: Record<string, unknown>,
  reason: string,
): Promise<number> {
  const { kycStepId } = await createKycStep(userDataId, { name: 'TaxResidence', status: 'InProgress' });
  const kycHash = required(
    await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [userDataId]),
    'KYC code',
  ).kycHash;
  const res = await fetch(`${process.env.E2E_API_URL ?? 'http://api:3000'}/v2/kyc/data/tax/${kycStepId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-kyc-code': kycHash },
    body: JSON.stringify({ ...declaration, confirmed: true }),
  });
  expect(res.ok, `submission: ${res.status} ${await res.text()}`).toBe(true);
  expect(await queryOne<StepRow>('SELECT status, result FROM kyc_step WHERE id = $1', [kycStepId])).toEqual(
    expect.objectContaining({ status: 'InternalReview', result: expect.any(String) }),
  );

  await queryRows(
    `UPDATE kyc_step SET status = 'ManualReview', comment = $2 WHERE id = $1 AND status = 'InternalReview'`,
    [kycStepId, reason],
  );
  return kycStepId;
}

/** A staff session that may decide a TaxResidence step. */
async function staffSession(): Promise<{ jwt: string }> {
  const staff = await loginAs('Compliance');
  // as the decision cases of compliance-cases.spec.ts: a staff account at KYC level 50 with a name; loginAs has set
  // its verified name, without which the API refuses the decision of a TaxResidence step
  await queryRows(
    `UPDATE user_data SET "kycLevel" = 50, firstname = 'E2E', surname = 'Compliance'
     WHERE id = (SELECT "userDataId" FROM "user" WHERE id = $1)`,
    [staff.userId],
  );
  return { jwt: staff.jwt };
}

/** Answers the check items of the open tab Steuerlicher Wohnsitz: each select is named by its check. */
async function answerChecks(page: Page, answers: [string, 'Ja' | 'Nein'][]): Promise<string> {
  // the decision row shows only for a step in ManualReview
  await expect(page.getByText('Die Selbstauskunft wird:', { exact: true })).toBeVisible({ timeout: 20000 });

  for (const [label, answer] of answers) {
    await page.getByRole('combobox', { name: label, exact: true }).selectOption(answer);
  }
  return answers.map(([label, answer]) => `${label}: ${answer}`).join(' | ');
}

/** Staff open the tab Steuerlicher Wohnsitz of the account and answer its check items. */
async function openReview(page: Page, userDataId: number, answers: [string, 'Ja' | 'Nein'][]): Promise<string> {
  const staff = await staffSession();
  await gotoWithSession(page, `/compliance/user/${userDataId}/kyc?tab=taxResidence`, staff.jwt);
  return answerChecks(page, answers);
}

/**
 * Staff open the Pending Reviews overview and expand its row TaxResidence. Returns the items the API listed for the
 * row: each is one step in ManualReview (`id`) of an account (`userDataId`).
 */
async function openPendingTaxResidence(page: Page, staffJwt: string): Promise<{ id: number; userDataId: number }[]> {
  // the overview's own summary names the step with its count, which shows the row
  const summary = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/support/pending-reviews',
    { timeout: 30000 },
  );
  await gotoWithSession(page, '/compliance', staffJwt);
  const entries = (await (await summary).json()) as { type: string; name: string; manualReview: number }[];
  const entry = required(
    entries.find((e) => e.name === 'TaxResidence'),
    'the TaxResidence entry of GET /v1/support/pending-reviews',
  );
  expect(entry.manualReview).toBeGreaterThan(0);

  await page.getByText(/^Pending Reviews \(\d+\)$/).click();
  const row = page.getByRole('cell', { name: 'TaxResidence', exact: true });
  await expect(row).toBeVisible({ timeout: 20000 });

  // a click on the row asks the items of the step
  const items = page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === 'GET' &&
        url.pathname === '/v1/support/pending-reviews/items' &&
        url.search.includes('TaxResidence')
      );
    },
    { timeout: 30000 },
  );
  await row.click();
  const answer = await items;
  expect(answer.status()).toBe(200);
  return (await answer.json()) as { id: number; userDataId: number }[];
}

/** The review screen of the account is open on the tab Steuerlicher Wohnsitz, on the step the item named. */
async function expectReviewOpenOn(page: Page, userDataId: number, kycStepId: number): Promise<void> {
  await expect
    .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20000 })
    .toBe(`/compliance/user/${userDataId}/kyc?tab=taxResidence&step=${kycStepId}`);
}

async function decide(page: Page, decision: 'Akzeptiert' | 'Abgelehnt', reasonLabel?: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Die Selbstauskunft wird:', exact: true }).selectOption(decision);
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  if (reasonLabel) {
    // a rejection needs its reason: Save stays disabled until one is chosen
    await expect(save).toBeDisabled();
    await page.getByRole('combobox', { name: 'Kommentar', exact: true }).selectOption(reasonLabel);
  }
  await expect(save).toBeEnabled({ timeout: 10000 });
  await save.click();
}

/**
 * The KYC log entry the screen writes after it read the step back, with the clerk's checks (decrypted): `status` is the
 * stored status, and `requested` the status the decision asked for where the API stored another one.
 */
async function reviewLog(userDataId: number, status: string, comment: string, requested?: string): Promise<string> {
  const result = `kycStep-status-${status}${requested ? `, kycStep-requestedStatus-${requested}` : ''}`;
  const pattern = new RegExp(
    `^Services - TaxResidence; Editor: .+; result: ${result}; comment: ` +
      comment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
      '$',
  );
  const row = await waitForMatchingRow<{ id: number; comment: string | null }>(
    `SELECT id, comment FROM kyc_log WHERE "userDataId" = $1`,
    [userDataId],
    (r) => pattern.test(decryptPii(r.comment) ?? ''),
    20000,
  );
  return decryptPii(row.comment) ?? '';
}

interface PersonEntry {
  firstName: string;
  lastName: string;
  street: string;
  houseNumber: string;
  zip: string;
  city: string;
  country: string;
  birthday: string;
}

const ERIKA: PersonEntry = {
  firstName: 'Erika',
  lastName: 'Muster',
  street: 'Hauptstrasse',
  houseNumber: '5',
  zip: '1010',
  city: 'Wien',
  country: 'Austria',
  birthday: '1975-06-15',
};

const MAX: PersonEntry = {
  firstName: 'Max',
  lastName: 'Beispiel',
  street: 'Bahnhofstrasse',
  houseNumber: '7',
  zip: '8001',
  city: 'Zürich',
  country: 'Switzerland',
  birthday: '1969-02-28',
};

/** Fills the name, address, date of birth and the role "ownership" of a controlling person; not its tax residences. */
async function fillControllingPerson(page: Page, person: number, entry: PersonEntry): Promise<void> {
  await personField(page, person, 'First name').fill(entry.firstName);
  await personField(page, person, 'Last name').fill(entry.lastName);
  await personField(page, person, 'Street').fill(entry.street);
  await personField(page, person, 'House nr.').fill(entry.houseNumber);
  await personField(page, person, 'ZIP code').fill(entry.zip);
  await personField(page, person, 'City').fill(entry.city);
  await personField(page, person, 'Country').click();
  await page.getByRole('button', { name: entry.country, exact: true }).click();
  await personField(page, person, 'Birthday').fill(entry.birthday);
  const roles = listButton(page, `Controlling person ${person}: Role`);
  await roles.click();
  await page.getByRole('button', { name: 'Controls the legal person by ownership', exact: true }).click();
  await roles.click(); // closes the list
  await expect(
    page.getByRole('button', {
      name: `Controlling person ${person}: Role: Controls the legal person by ownership`,
      exact: true,
    }),
  ).toBeVisible();
}

const PREFILL_HINT = /^Selected based on the answer in the onboarding/;

// the managing director the company names in its onboarding (without the date of birth, which it does not ask) and
// declares in the tax step
const DIRECTOR: PersonEntry = { ...MAX, firstName: 'E2EDirector' };
const STORED_DIRECTOR = {
  firstName: DIRECTOR.firstName,
  lastName: DIRECTOR.lastName,
  address: {
    street: DIRECTOR.street,
    houseNumber: DIRECTOR.houseNumber,
    zip: DIRECTOR.zip,
    city: DIRECTOR.city,
    country: expect.objectContaining({ symbol: 'CH' }),
  },
  birthday: DIRECTOR.birthday,
  roles: [expect.any(String)],
  taxResidences: [{ country: expect.objectContaining({ symbol: 'CH' }) }],
};

interface Prefill {
  source?: string;
  entityType?: string;
  noTaxResidence?: boolean;
  controllingPersons?: { roles?: string[]; noTaxResidence?: boolean }[];
}

/**
 * The company answers its two onboarding steps in the real app: whether it is operationally active, and that nobody
 * holds 25% or more, with a managing director who is not the account holder. The open steps and the 2FA the API asks
 * for the second one are the starting state (createKycStep, seedStrictTfa).
 */
async function completeCompanyOnboarding(page: Page, userDataId: number, isOperational: boolean): Promise<void> {
  const { kycHash } = required(
    await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [userDataId]),
    'KYC code',
  );
  const next = page.getByRole('button', { name: 'Next' });
  const choose = async (option: string) => {
    await page.getByText('Select...').first().click();
    await page.getByText(option, { exact: true }).click();
  };
  const stored = (stepId: number) =>
    waitForRow<{ id: number }>(
      `SELECT id FROM kyc_step WHERE id = $1 AND status <> 'InProgress' AND result IS NOT NULL`,
      [stepId],
      20000,
    );

  const activity = await createKycStep(userDataId, { name: 'OperationalActivity' });
  await page.goto(`/kyc?code=${kycHash}&step=OperationalActivity`);
  await expect(page.getByText('Is the organization operationally active?')).toBeVisible({ timeout: 25000 });
  await choose(isOperational ? 'Yes' : 'No');
  await next.click();
  await stored(activity.kycStepId);

  const owners = await createKycStep(userDataId, { name: 'BeneficialOwner' });
  await seedStrictTfa(userDataId);
  await page.goto(`/kyc?code=${kycHash}&step=BeneficialOwner`);
  await expect(page.getByText(/How many natural persons are there/)).toBeVisible({ timeout: 25000 });
  await choose('None');
  await next.click();
  await expect(page.getByText(/Is the account holder/)).toBeVisible();
  await choose('No');
  await next.click();
  await expect(page.getByText('Managing director', { exact: true })).toBeVisible();
  await page.locator('input[name="firstname"]').fill(DIRECTOR.firstName);
  await page.locator('input[name="lastname"]').fill(DIRECTOR.lastName);
  await page.locator('input[name="street"]').fill(DIRECTOR.street);
  await page.locator('input[name="house-number"]').fill(DIRECTOR.houseNumber);
  await page.locator('input[name="zip"]').fill(DIRECTOR.zip);
  await page.locator('input[name="city"]').fill(DIRECTOR.city);
  await autofill(page.locator('input[name="country"]'), DIRECTOR.country);
  await next.click();
  await stored(owners.kycStepId);

  // the API creates the managing director as an account of its own; the cleanup removes it with its rows
  const director = await waitForRow<{ id: number }>(
    `SELECT ud.id FROM user_data_relation r JOIN user_data ud ON ud.id = r."accountId"
     WHERE r."relatedAccountId" = $1 AND ud.firstname = $2`,
    [userDataId, DIRECTOR.firstName],
    20000,
  );
  trackRow('user_data', director.id);
}

/** Opens a new tax step and returns the known answers the API handed the form, recorded as the position of the case. */
async function openStepWithPrefill(
  page: Page,
  customer: { userDataId: number; jwt: string },
): Promise<{ kycStepId: number; prefill?: Prefill }> {
  const { kycStepId } = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });
  await openStep(page, customer.jwt);
  const { prefill } = required(formInfos.get(page), 'the form info of the open step');
  test
    .info()
    .annotations.push({ type: 'switch', description: `dfx-api:taxResidencePrefill=${prefill ? 'on' : 'off'}` });
  return { kycStepId, prefill };
}

async function chooseClassification(page: Page, option: RegExp): Promise<void> {
  await listButton(page, 'Classification of the organisation').click();
  await page.getByRole('button', { name: option }).click();
}

/** Completes the managing director in the tax step: with the known answers only what they lack, else everything. */
async function completeDirector(page: Page, prefill: Prefill | undefined): Promise<void> {
  await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Controlling person 2', { exact: true })).toHaveCount(0);

  if (prefill) {
    for (const [label, value] of [
      ['First name', DIRECTOR.firstName],
      ['Last name', DIRECTOR.lastName],
      ['Street', DIRECTOR.street],
      ['House nr.', DIRECTOR.houseNumber],
      ['ZIP code', DIRECTOR.zip],
      ['City', DIRECTOR.city],
      ['Country', DIRECTOR.country],
    ]) {
      await expect(personField(page, 1, label)).toHaveValue(value);
    }
    await personField(page, 1, 'Birthday').fill(DIRECTOR.birthday);
    if (!prefill.controllingPersons?.[0]?.roles?.length) {
      const roles = listButton(page, 'Controlling person 1: Role');
      await roles.click();
      await page.getByRole('button', { name: 'Senior managing official of the legal person', exact: true }).click();
      await roles.click(); // closes the list
    }
  } else {
    await expect(personField(page, 1, 'First name')).toHaveValue('');
    await fillControllingPerson(page, 1, DIRECTOR);
  }
  await chooseCountry(page, 1, 'Switzerland', 1);
}

// the columns of the table country an API with the step has (DFXswiss/backend#6927); scripts/up.sh writes them
const TIN_COLUMNS = ['taxTinEntity', 'taxTinFormat', 'taxTinFormatDescription', 'taxTinIndividual'];

// The API's runtime list of switched-off processes (a JSON array of process names in the table setting), which it
// reads again every 30 seconds, and the process of the request side of the tax self-certification.
const DISABLED_PROCESS_SETTING = 'disabledProcess';
const TAX_RESIDENCE_PROCESS = 'KycTaxResidence';
// one change of the setting to reach the API: its 30-second read plus room for the request that observes it
const PROCESS_SWITCH_WAIT_MS = 120000;

const API_URL = process.env.E2E_API_URL ?? 'http://api:3000';

/** The answer of the API to a request of the spec itself: the HTTP status and the parsed body (the text when no JSON). */
async function apiAnswer(
  method: string,
  path: string,
  options: { jwt?: string; kycCode?: string; body?: unknown } = {},
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.jwt ? { Authorization: `Bearer ${options.jwt}` } : {}),
      ...(options.kycCode ? { 'x-kyc-code': options.kycCode } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

/**
 * The reason the API serves no swap quote, or undefined when it does: the answer to the quote a signed-in customer
 * asks (PUT /v1/swap/paymentInfos, 0.1 ETH to USDT) is the unmounted-route answer (the feature flag `swap` is off) or
 * the paused one (the process Swap is off), as fixtures/paused.ts tells them apart. Any other answer, a quote or a
 * refusal of the quote, comes from the swap service itself.
 */
async function swapUnavailableReason(jwt: string): Promise<string | undefined> {
  const assets = await apiGet<{ id: number; name: string; blockchain: string }[]>('/asset');
  const asset = (name: string): { id: number } => ({
    id: required(
      assets.find((a) => a.name === name && a.blockchain === 'Ethereum'),
      `${name} on Ethereum`,
    ).id,
  });
  const { status, body } = await apiAnswer('PUT', '/v1/swap/paymentInfos', {
    jwt,
    body: { sourceAsset: asset('ETH'), targetAsset: asset('USDT'), amount: 0.1 },
  });
  const unavailable = swapUnavailableResponse(status, body);
  if (!unavailable) return undefined;
  return unavailable.kind === 'not-mounted'
    ? `the API mounts no swap routes (PUT /v1/swap/paymentInfos answers 404 "${unavailable.message}"): its feature ` +
        'flag `swap` is off (DFXswiss/backend, src/config/environments/), which also keeps the process Swap off'
    : `the API has paused swaps (PUT /v1/swap/paymentInfos answers 503 TRANSACTIONS_PAUSED): the process Swap is ` +
        'off (`!Swap` is missing in DISABLED_PROCESSES of the api service, e2e-stack/compose.yml)';
}

test.describe('KYC step TaxResidence', () => {
  // Set once the setup has read the setting and prepared its probe, directly before it changes the setting. Without it
  // the teardown leaves the setting alone: the setup changed nothing then. `previous` is the value read; null says
  // that there was no row.
  let requestSide: { previous: string | null; probe: { kycStepId: number; kycHash: string } } | undefined;

  // What the API answers the data route of the probe's open step: `on` when it serves the step, `off` when it answers
  // as for a switched-off request side (404 "KYC step not found" for a step that is open), otherwise the answer.
  async function requestSideAnswer(): Promise<string> {
    const { probe } = required(requestSide, 'the probe of the request side');
    const { status, body } = await apiAnswer('GET', `/v2/kyc/data/tax/${probe.kycStepId}`, { kycCode: probe.kycHash });
    if (status === 200) return 'on';
    const message = (body as { message?: unknown } | null)?.message;
    return status === 404 && message === 'KYC step not found' ? 'off' : `HTTP ${status}: ${JSON.stringify(body)}`;
  }

  // The prerequisites of every case, each named when it is missing. First the schema of an API with the step: against
  // another API scripts/up.sh skips the TIN settings, and the cases fail here with the cause instead of on a missing
  // field. Then the request side of the feature, which the harness keeps switched off at runtime: the setup takes the
  // process out of the setting and waits until the API serves the data route of an open step.
  test.beforeAll(async () => {
    test.setTimeout(PROCESS_SWITCH_WAIT_MS + 60000);
    const columns = await queryRows<{ name: string }>(
      `SELECT column_name AS name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'country' AND column_name = ANY($1::text[])`,
      [TIN_COLUMNS],
    );
    expect(
      columns.map((column) => column.name).sort(),
      'the table country of the harness database has no TIN columns: the API image has no tax self-certification. ' +
        'Run the suite with an API that has DFXswiss/backend#6927 (workflow input backend) and `kycTaxResidence` enabled',
    ).toEqual(TIN_COLUMNS);

    const probeUser = await createUser({ tag: 'tax-residence-request-side-probe', country: 'CH', language: 'EN' });
    const { kycStepId } = await createKycStep(probeUser.userDataId, { name: 'TaxResidence', status: 'InProgress' });
    const { kycHash } = required(
      await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [probeUser.userDataId]),
      'KYC code of the probe',
    );
    const row = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = $1`, [
      DISABLED_PROCESS_SETTING,
    ]);
    const listed: unknown = row ? JSON.parse(row.value) : [];
    expect(Array.isArray(listed), `setting ${DISABLED_PROCESS_SETTING} is a JSON array: ${row?.value}`).toBe(true);
    requestSide = { previous: row ? row.value : null, probe: { kycStepId, kycHash } };
    if ((listed as unknown[]).includes(TAX_RESIDENCE_PROCESS)) {
      await queryRows(`UPDATE setting SET value = $1 WHERE key = $2`, [
        JSON.stringify((listed as unknown[]).filter((name) => name !== TAX_RESIDENCE_PROCESS)),
        DISABLED_PROCESS_SETTING,
      ]);
    }
    await expect
      .poll(requestSideAnswer, {
        timeout: PROCESS_SWITCH_WAIT_MS,
        intervals: [2500],
        message:
          'the request side of the tax self-certification is switched off in the API: the schema has the TIN ' +
          `columns and the setting ${DISABLED_PROCESS_SETTING} does not list ${TAX_RESIDENCE_PROCESS}, yet ` +
          'GET /v2/kyc/data/tax/:id of an open step does not answer 200 (`off`: 404 "KYC step not found"). The API ' +
          'needs the switch `kycTaxResidence` of its configuration file (DFXswiss/backend, src/config/environments/) ' +
          `and \`!${TAX_RESIDENCE_PROCESS}\` in DISABLED_PROCESSES of the api service (e2e-stack/compose.yml)`,
      })
      .toBe('on');
  });

  test.afterAll(async () => {
    test.setTimeout(PROCESS_SWITCH_WAIT_MS + 60000);
    try {
      // the setup failed before it read the setting: it changed nothing, so there is nothing to write back
      if (!requestSide) return;
      const { previous } = requestSide;
      if (previous === null || !(JSON.parse(previous) as unknown[]).includes(TAX_RESIDENCE_PROCESS)) return;
      await queryRows(`UPDATE setting SET value = $1 WHERE key = $2`, [previous, DISABLED_PROCESS_SETTING]);
      // no later spec of this shard meets the step in the KYC ladder
      await expect
        .poll(requestSideAnswer, {
          timeout: PROCESS_SWITCH_WAIT_MS,
          intervals: [2500],
          message: `the API must switch the request side off again once the setting lists ${TAX_RESIDENCE_PROCESS}`,
        })
        .toBe('off');
    } finally {
      await cleanupCreatedData();
    }
  });

  test('an individual without a stored date of birth declares Switzerland and Austria with its TIN, and staff see it', async ({
    page,
  }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence' });
    await setPersonalAccount(user.userDataId, null);
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, user.jwt, { CH: TIN_SETTINGS.CH, AT: TIN_SETTINGS.AT });

    // Switzerland takes no TIN
    await chooseCountry(page, 1, 'Switzerland');
    await expect(tinField(page, 1)).toHaveCount(0);

    // Austria takes a TIN in its format (optional for individuals, so the form also offers "no TIN received"); the form
    // shows the format as a hint and checks no format itself
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 2, 'Austria');
    const tin = tinField(page, 2);
    await expect(noTinBox(page, 2)).not.toBeChecked();
    await tin.fill('12345');
    await tin.blur();

    // the account has no stored date of birth: an API that requires one makes the form ask for it
    const { birthdayRequired } = required(formInfos.get(page), 'the form info of the open step');
    const isConfirmed = asksConfirmation(page);
    if (birthdayRequired) await birthdayField(page).fill('1980-01-31');

    // the API refuses the TIN out of Austria's format with its finding, which the form names with the row
    await confirmAndSubmit(page);
    await expect(page.getByText('Please correct the following:')).toBeVisible();
    await expect(page.getByText(/^Tax residence 2: tin\b/)).toBeVisible();
    expect(await queryOne<StepRow>('SELECT status, result FROM kyc_step WHERE id = $1', [kycStepId])).toEqual(
      expect.objectContaining({ status: 'InProgress' }),
    );

    await tin.fill(AUSTRIAN_TIN);
    await tin.blur();
    await page.getByRole('button', { name: 'Next' }).click();

    const result = await submittedResult(kycStepId);
    expect(result.confirmed).toBe(isConfirmed ? true : undefined);
    // the time of the submission is stored either way
    expect(result.submittedAt ?? result.confirmedAt).toEqual(expect.any(String));
    expect(result.accountType).toBe('Personal');
    expect(result.birthday).toBe(birthdayRequired ? '1980-01-31' : undefined);
    expect(result.taxResidences).toEqual([
      { country: expect.objectContaining({ symbol: 'CH' }) },
      { country: expect.objectContaining({ symbol: 'AT' }), tin: AUSTRIAN_TIN },
    ]);

    // staff review the submitted self-certification
    if (!(await staffPagesOn(page, 'Compliance', `/compliance/user/${user.userDataId}/kyc`))) return;
    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByText('Selbstauskunft')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(AUSTRIAN_TIN)).toBeVisible();
    // countries by name and code; a confirmation shows its time in the format of the compliance screens
    await expect(page.getByRole('cell', { name: 'Schweiz (CH)', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Österreich (AT)', exact: true })).toBeVisible();
    const confirmation = page.getByRole('row', { name: /^Bestätigt / });
    await expect(confirmation).toHaveText(
      isConfirmed ? /^BestätigtJa \(\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}\)$/ : 'Bestätigtnicht abgefragt',
    );
    // the submission time has a row of its own, also where the API asks no confirmation
    await expect(page.getByRole('row', { name: /^Eingereicht am \d{2}\.\d{2}\.\d{4}, [\d:]{8}$/ })).toHaveCount(
      result.submittedAt ? 1 : 0,
    );
  });

  test('a customer whose country list did not load tries again and gets the form with the known country', async ({
    page,
  }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-countries' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    // the country list does not reach the browser until the customer tries again; everything else is the real stack
    let isReachable = false;
    await page.route(
      (url) => url.pathname === '/v1/country',
      (route) => (isReachable ? route.continue() : route.abort('connectionfailed')),
    );
    await gotoWithSession(page, '/kyc?step=TaxResidence', user.jwt);
    const formInfo = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' && /^\/v2\/kyc\/data\/tax\/\d+$/.test(new URL(response.url()).pathname),
      { timeout: 60000 },
    );
    await page.getByRole('button', { name: 'Start' }).click();
    const info = (await (await formInfo).json()) as FormInfo;
    test.skip(!info.residenceCountry, 'the API names no residence country, so the form does not wait for the list');

    await expect(page.getByText('The countries could not be loaded.', { exact: true })).toBeVisible({ timeout: 20000 });
    isReachable = true;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(countryField(page, 1)).toHaveValue('Switzerland', { timeout: 20000 });
  });

  test('staff see no tab Steuerlicher Wohnsitz for an account without the step, also when the URL names it', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance/user/1/kyc'))) return;
    // the staff tab shows when the account's data hold a TaxResidence step, whatever the position of the customer
    // switch: an account without the step has no tab
    const user = await createUser({ country: 'CH', tag: 'tax-residence-none' });
    await setPersonalAccount(user.userDataId, null);

    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByRole('button', { name: /^Stammdaten/ })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: /^Steuerlicher Wohnsitz/ })).toHaveCount(0);
    await expect(page.getByText('Selbstauskunft')).toHaveCount(0);
  });

  test('an individual with a stored date of birth is not asked for it', async ({ page }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-birthday' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, user.jwt);
    await chooseCountry(page, 1, 'Switzerland');
    await expect(birthdayField(page)).toHaveCount(0);

    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.birthday).toBeUndefined();
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'CH' }) }]);
  });

  test('an individual declares the Netherlands, whose TIN is required: the form asks the TIN before it sends', async ({
    page,
  }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-required-tin' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, user.jwt, { NL: TIN_SETTINGS.NL });
    await chooseCountry(page, 1, 'Netherlands');

    // the level Required: the TIN field with the format of the country as its hint, and no "no TIN received"
    const tin = tinField(page, 1);
    await expect(tin).toBeEnabled();
    await expect(page.getByText('Format: 9 digits', { exact: true })).toBeVisible();
    await expect(noTinBox(page, 1)).toHaveCount(0);

    // without the TIN the form does not send, also with the confirmation ticked where the API requires it
    const next = page.getByRole('button', { name: 'Next' });
    await confirm(page);
    await expect(next).toBeDisabled();

    await tin.fill(DUTCH_TIN);
    await tin.blur();
    await expect(next).toBeEnabled();
    await next.click();

    const result = await submittedResult(kycStepId);
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'NL' }), tin: DUTCH_TIN }]);
  });

  // These follow the position the API is in: the tick shows only where the form info says that the API takes the
  // declaration (`noTaxResidenceAllowed`), and the FAQ only where the country list names states that receive data.
  test('an individual declares no tax residence in the place of the preselected country', async ({ page }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-individual-none' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });
    await openStep(page, user.jwt);
    const none = page.getByRole('checkbox', { name: 'I have no tax residence', exact: true });
    if (!takesNoTaxResidence(page)) {
      await expect(none).toHaveCount(0);
      return;
    }

    // the country of the address the API names stands in the first row; the tick takes the row away
    await expect(countryField(page, 1)).toHaveValue('Switzerland');
    await none.check();
    await expect(countryField(page, 1)).toHaveCount(0);
    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result).toEqual(
      expect.objectContaining({ accountType: 'Personal', taxResidences: [], noTaxResidence: true }),
    );
  });

  test('a passive entity and its controlling person declare no tax residence, and staff see it', async ({ page }) => {
    const customer = await createOrganizationCustomer('tax-residence-declared-none');
    const { kycStepId } = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });
    await openStep(page, customer.jwt);
    const none = organizationNoneBox(page);
    if (!takesNoTaxResidence(page)) {
      await expect(none).toHaveCount(0);
      return;
    }

    await none.check();
    await expect(countryField(page, 1)).toHaveCount(0);
    await chooseClassification(page, /^Passive entity/);
    await fillControllingPerson(page, 1, ERIKA);
    await personNoneBox(page, 1).check();
    await expect(countryField(page, 1, 1)).toHaveCount(0);
    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result).toEqual(expect.objectContaining({ taxResidences: [], noTaxResidence: true }));
    expect(result.controllingPersons).toEqual([
      expect.objectContaining({ lastName: ERIKA.lastName, taxResidences: [], noTaxResidence: true }),
    ]);

    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${customer.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByText('kein steuerlicher Wohnsitz (erklärt)')).toHaveCount(2, { timeout: 20000 });
  });

  // The renewal: the form of the next attempt opens with the last self-certification, which the API hands it (`prefill`).
  // An API that loses the declaration of the organization on the way would let the form suggest the country of the
  // address, and one that loses the declaration of the person would leave an empty country row for that person.
  test('a passive entity renews its declaration of no tax residence, which the form already holds', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await createOrganizationCustomer('tax-residence-renewed-none');
    const first = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });
    await openStep(page, customer.jwt);
    if (!takesNoTaxResidence(page)) {
      await expect(organizationNoneBox(page)).toHaveCount(0);
      return;
    }

    await organizationNoneBox(page).check();
    await chooseClassification(page, /^Passive entity/);
    await fillControllingPerson(page, 1, ERIKA);
    await personNoneBox(page, 1).check();
    await confirmAndSubmit(page);
    const declared = await submittedResult(first.kycStepId);

    // what the API's job writes at a change of circumstances, which does not run here: the last attempt is outdated and
    // a new one is open
    await queryRows(`UPDATE kyc_step SET status = 'Outdated', comment = 'ChangeOfCircumstances' WHERE id = $1`, [
      first.kycStepId,
    ]);
    const renewed = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });
    await openStep(page, customer.jwt);

    const { prefill } = required(formInfos.get(page), 'the form info of the renewed step');
    expect(prefill).toEqual(
      expect.objectContaining({ source: 'SelfCertification', entityType: 'PassiveEntity', noTaxResidence: true }),
    );
    expect(prefill?.controllingPersons).toEqual([expect.objectContaining({ noTaxResidence: true })]);

    // both ticks are set and no country is suggested, neither for the organization nor for the person
    await expect(organizationNoneBox(page)).toBeChecked();
    await expect(countryField(page, 1)).toHaveCount(0);
    await expect(personField(page, 1, 'Last name')).toHaveValue(ERIKA.lastName);
    await expect(personNoneBox(page, 1)).toBeChecked();
    await expect(countryField(page, 1, 1)).toHaveCount(0);

    // the customer sends it as it opened, and the API stores the same declaration for the new attempt
    await confirmAndSubmit(page);
    const result = await submittedResult(renewed.kycStepId);
    expect(result).toEqual(
      expect.objectContaining({ entityType: 'PassiveEntity', taxResidences: [], noTaxResidence: true }),
    );
    expect(result.controllingPersons).toEqual(declared.controllingPersons);
    expect(result.controllingPersons).toEqual([
      expect.objectContaining({ lastName: ERIKA.lastName, taxResidences: [], noTaxResidence: true }),
    ]);
  });

  test('the FAQ below the form lists the states that receive data from the country list', async ({ page }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-faq' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });
    const countryAnswer = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/country',
      { timeout: 30000 },
    );
    await openStep(page, user.jwt);

    const receiving = (countries: CarfCountry[]): string[] =>
      countries.filter((c) => c.carfEnable === true && c.carfReciprocal === true).map((c) => c.name);
    const served = receiving((await (await countryAnswer).json()) as CarfCountry[]);
    const apiCountries = await apiGet<CarfCountry[]>('/country');
    const states = receiving(apiCountries);
    const question = page.getByRole('button', { name: 'Which states receive transaction data?', exact: true });
    const sendsSettings = apiCountries.some((c) => 'carfEnable' in c);
    test.info().annotations.push({ type: 'switch', description: `dfx-api:carfStates=${sendsSettings ? 'on' : 'off'}` });
    // the browser's own answer, from front-api's database route, names the same states as the API: a front-api that
    // leaves the settings out hides the FAQ from the customer and fails here
    expect(served, 'states that receive data in the country list of the browser').toEqual(states);
    if (!sendsSettings) {
      // an API without the settings: the FAQ stays away, and there is nothing more to check
      await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
      await expect(question).toHaveCount(0);
      return;
    }

    const statement = page.getByText(/^The automatic transmission of transaction data concerns only customers/);
    await expect(statement).toHaveCount(0);
    await question.click();
    await expect(statement).toBeVisible();
    const listed = await statement.locator('xpath=following-sibling::ul[1]').getByRole('listitem').allTextContents();
    expect(listed).toEqual([...states].sort((a, b) => a.localeCompare(b, 'en')));
    // scripts/up.sh sets these two; Germany takes no part
    expect(listed).toEqual(expect.arrayContaining(['Austria', 'Netherlands']));
    expect(listed).not.toContain('Germany');
  });

  test('an active entity declares its classification and criterion', async ({ page }) => {
    const customer = await createOrganizationCustomer('tax-residence-active');
    const { kycStepId } = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, customer.jwt);
    await chooseCountry(page, 1, 'Switzerland');
    // an organization is never asked for a date of birth
    await expect(birthdayField(page)).toHaveCount(0);

    await listButton(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Active entity/ }).click();
    await listButton(page, 'Criterion the organisation meets').click();
    await page.getByRole('button', { name: /^Start-up in its first 24 months/ }).click();
    // the chosen items are part of the names of their lists
    await expect(page.getByRole('button', { name: 'Classification of the organisation: Active entity' })).toBeVisible();
    await expect(page.getByText('Controlling person 1', { exact: true })).toHaveCount(0);

    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.accountType).toBe('Organization');
    expect(result.entityType).toBe('ActiveEntity');
    expect(result.entityCriterion).toBe('StartUp');
    expect(result.controllingPersons).toBeUndefined();
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'CH' }) }]);
  });

  test('a passive entity declares its controlling person with the person’s own tax residences, and staff see it', async ({
    page,
  }) => {
    const customer = await createOrganizationCustomer('tax-residence-passive');
    const { kycStepId } = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    // Switzerland for the entity, Austria for the controlling person (an individual)
    await openStep(page, customer.jwt, { CH: TIN_SETTINGS.CH, AT: TIN_SETTINGS.AT });
    await chooseCountry(page, 1, 'Switzerland');

    await listButton(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();
    await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();
    // a passive entity names no criterion
    await expect(listButton(page, 'Criterion the organisation meets')).toHaveCount(0);

    await fillControllingPerson(page, 1, ERIKA);

    // the person's own tax residence: Austria with its TIN
    await chooseCountry(page, 1, 'Austria', 1);
    const tin = tinField(page, 1, 1);
    await tin.fill(AUSTRIAN_TIN);
    await tin.blur();

    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.entityType).toBe('PassiveEntity');
    expect(result.entityCriterion).toBeUndefined();
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'CH' }) }]);
    expect(result.controllingPersons).toEqual([
      {
        firstName: 'Erika',
        lastName: 'Muster',
        address: {
          street: 'Hauptstrasse',
          houseNumber: '5',
          zip: '1010',
          city: 'Wien',
          country: expect.objectContaining({ symbol: 'AT' }),
        },
        birthday: '1975-06-15',
        roles: ['Ownership'],
        taxResidences: [{ country: expect.objectContaining({ symbol: 'AT' }), tin: AUSTRIAN_TIN }],
      },
    ]);

    if (!(await staffPagesOn(page, 'Compliance', `/compliance/user/${customer.userDataId}/kyc`))) return;
    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${customer.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByText('Beherrschende Person 1')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Erika Muster')).toBeVisible();
    await expect(page.getByText('PassiveEntity')).toBeVisible();
  });

  test('an excluded person declares its classification and criterion and names no controlling person', async ({
    page,
  }) => {
    const customer = await createOrganizationCustomer('tax-residence-excluded');
    const { kycStepId } = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, customer.jwt);
    await chooseCountry(page, 1, 'Switzerland');

    await listButton(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Excluded person/ }).click();
    // an excluded person names one of its own criteria, none of an active entity
    await listButton(page, 'Criterion the organisation meets').click();
    await expect(page.getByRole('button', { name: /^Start-up in its first 24 months/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Central bank', exact: true }).click();
    await expect(page.getByText('Controlling person 1', { exact: true })).toHaveCount(0);

    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.accountType).toBe('Organization');
    expect(result.entityType).toBe('ExcludedPerson');
    expect(result.entityCriterion).toBe('CentralBank');
    expect(result.controllingPersons).toBeUndefined();
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'CH' }) }]);
  });

  test('an individual completes the form with the keyboard alone', async ({ page }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-keyboard' });
    await setPersonalAccount(user.userDataId, null);
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, user.jwt, { NL: TIN_SETTINGS.NL });

    // Tab reaches the country; its name is typed, which chooses the country it names
    await tabTo(page, countryField(page, 1));
    await page.keyboard.type('Netherlands');
    await tabTo(page, tinField(page, 1));
    await expect(countryField(page, 1)).toHaveValue('Netherlands');
    await page.keyboard.type(DUTCH_TIN);
    const { birthdayRequired } = required(formInfos.get(page), 'the form info of the open step');
    const isConfirmed = asksConfirmation(page);
    if (birthdayRequired) {
      await tabTo(page, birthdayField(page));
      await page.keyboard.type('1980-01-31');
    }

    // the confirmation, where the API requires it, is a checkbox: Tab reaches it and Space ticks it
    const next = page.getByRole('button', { name: 'Next' });
    if (isConfirmed) {
      await tabTo(page, confirmationBox(page));
      await expect(next).toBeDisabled();
      await page.keyboard.press('Space');
      await expect(confirmationBox(page)).toBeChecked();
    }

    await expect(next).toBeEnabled();
    await tabTo(page, next);
    await page.keyboard.press('Enter');

    const result = await submittedResult(kycStepId);
    expect(result.confirmed).toBe(isConfirmed ? true : undefined);
    expect(result.birthday).toBe(birthdayRequired ? '1980-01-31' : undefined);
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'NL' }), tin: DUTCH_TIN }]);
  });

  test('a removed tax residence renumbers the rows after it, and the finding of the old numbering is gone', async ({
    page,
  }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-remove-row' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, user.jwt, { CH: TIN_SETTINGS.CH, AT: TIN_SETTINGS.AT, NL: TIN_SETTINGS.NL });
    await chooseCountry(page, 1, 'Switzerland');
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 2, 'Austria');
    await tinField(page, 2).fill('12345');
    await tinField(page, 2).blur();
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 3, 'Netherlands');
    await tinField(page, 3).fill(DUTCH_TIN);
    await tinField(page, 3).blur();

    // the API refuses Austria's TIN and names the second row
    await confirmAndSubmit(page);
    await expect(page.getByText(/^Tax residence 2: tin\b/)).toBeVisible();

    // Switzerland is removed: Austria is row 1 and the Netherlands row 2 now, each with its own TIN, and the form no
    // longer shows the finding, which named a row by its old number
    await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
    await expect(countryField(page, 3)).toHaveCount(0);
    await expect(countryField(page, 1)).toHaveValue('Austria');
    await expect(tinField(page, 1)).toHaveValue('12345');
    await expect(countryField(page, 2)).toHaveValue('Netherlands');
    await expect(tinField(page, 2)).toHaveValue(DUTCH_TIN);
    await expect(page.getByText('Please correct the following:')).toHaveCount(0);
    await expect(page.getByText(/^Tax residence \d+: tin\b/)).toHaveCount(0);

    // sent again, the API names the row by its new number
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText(/^Tax residence 1: tin\b/)).toBeVisible();
    expect(await queryOne<StepRow>('SELECT status, result FROM kyc_step WHERE id = $1', [kycStepId])).toEqual(
      expect.objectContaining({ status: 'InProgress' }),
    );

    // the corrected TIN takes the finding away before the form is sent again
    await tinField(page, 1).fill(AUSTRIAN_TIN);
    await tinField(page, 1).blur();
    await expect(page.getByText('Please correct the following:')).toHaveCount(0);
    await page.getByRole('button', { name: 'Next' }).click();

    const result = await submittedResult(kycStepId);
    expect(result.taxResidences).toEqual([
      { country: expect.objectContaining({ symbol: 'AT' }), tin: AUSTRIAN_TIN },
      { country: expect.objectContaining({ symbol: 'NL' }), tin: DUTCH_TIN },
    ]);
  });

  test('a removed controlling person renumbers the persons after it, and the remaining one is stored', async ({
    page,
  }) => {
    const customer = await createOrganizationCustomer('tax-residence-remove-person');
    const { kycStepId } = await createKycStep(customer.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await openStep(page, customer.jwt, { CH: TIN_SETTINGS.CH, AT: TIN_SETTINGS.AT });
    await chooseCountry(page, 1, 'Switzerland');
    await listButton(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();
    await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();

    // two persons: Erika with Austria and its TIN, Max with Switzerland, which takes no TIN
    await fillControllingPerson(page, 1, ERIKA);
    await chooseCountry(page, 1, 'Austria', 1);
    await tinField(page, 1, 1).fill(AUSTRIAN_TIN);
    await tinField(page, 1, 1).blur();
    await page.getByRole('button', { name: 'Add another controlling person' }).click();
    await expect(page.getByText('Controlling person 2', { exact: true })).toBeVisible();
    await fillControllingPerson(page, 2, MAX);
    await chooseCountry(page, 1, 'Switzerland', 2);

    // each person offers Remove (a list of one tax residence offers none): the first person is removed, and Max is
    // person 1 now, with everything that was entered for him
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(2);
    await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
    await expect(page.getByText('Controlling person 2', { exact: true })).toHaveCount(0);
    await expect(personField(page, 1, 'First name')).toHaveValue('Max');
    await expect(personField(page, 1, 'City')).toHaveValue('Zürich');
    await expect(countryField(page, 1, 1)).toHaveValue('Switzerland');
    await expect(tinField(page, 1, 1)).toHaveCount(0);

    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.entityType).toBe('PassiveEntity');
    expect(result.controllingPersons).toEqual([
      {
        firstName: 'Max',
        lastName: 'Beispiel',
        address: {
          street: 'Bahnhofstrasse',
          houseNumber: '7',
          zip: '8001',
          city: 'Zürich',
          country: expect.objectContaining({ symbol: 'CH' }),
        },
        birthday: '1969-02-28',
        roles: ['Ownership'],
        taxResidences: [{ country: expect.objectContaining({ symbol: 'CH' }) }],
      },
    ]);
  });

  // A company answers the two onboarding steps in the real app, whether it is operationally active and who controls it,
  // and then opens the tax step. The API says whether it hands the answers out (`prefill` of GET data/tax/:id): with
  // them the form asks only what is missing, without them (an API that does not know the field) it asks everything.
  // Each case follows the position it finds and completes the step in either.
  test('a company that is not operational completes the step without giving its onboarding answers again', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await createOrganizationCustomer('tax-residence-prefill-passive');
    await completeCompanyOnboarding(page, customer.userDataId, false);
    const { kycStepId, prefill } = await openStepWithPrefill(page, customer);

    await chooseCountry(page, 1, 'Switzerland');
    if (prefill) {
      expect(prefill).toEqual(expect.objectContaining({ source: 'Onboarding', entityType: 'PassiveEntity' }));
      await expect(page.getByText(PREFILL_HINT)).toBeVisible();
    } else {
      await expect(page.getByText(PREFILL_HINT)).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: 'Classification of the organisation: Select...', exact: true }),
      ).toBeVisible();
      await chooseClassification(page, /^Passive entity/);
    }
    await expect(
      page.getByRole('button', { name: 'Classification of the organisation: Passive entity', exact: true }),
    ).toBeVisible();
    await completeDirector(page, prefill);
    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.entityType).toBe('PassiveEntity');
    expect(result.controllingPersons).toEqual([STORED_DIRECTOR]);
  });

  test('an operational company corrects the classification of its onboarding answer, and staff see both', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await createOrganizationCustomer('tax-residence-prefill-corrected');
    await completeCompanyOnboarding(page, customer.userDataId, true);
    const { kycStepId, prefill } = await openStepWithPrefill(page, customer);

    await chooseCountry(page, 1, 'Switzerland');
    if (prefill) {
      expect(prefill).toEqual(expect.objectContaining({ source: 'Onboarding', entityType: 'ActiveEntity' }));
      await expect(
        page.getByRole('button', { name: 'Classification of the organisation: Active entity', exact: true }),
      ).toBeVisible();
      await expect(page.getByText(PREFILL_HINT)).toBeVisible();
      // the criterion is not known: the form asks it
      await expect(
        page.getByRole('button', { name: 'Criterion the organisation meets: Select...', exact: true }),
      ).toBeVisible();
    }

    // the customer decides otherwise: the hint goes, and the persons of the onboarding are there
    await chooseClassification(page, /^Passive entity/);
    await expect(page.getByText(PREFILL_HINT)).toHaveCount(0);
    await completeDirector(page, prefill);
    await confirmAndSubmit(page);

    const result = await submittedResult(kycStepId);
    expect(result.entityType).toBe('PassiveEntity');
    expect(result.controllingPersons).toEqual([STORED_DIRECTOR]);

    if (!(await staffPagesOn(page, 'Compliance', `/compliance/user/${customer.userDataId}/kyc`))) return;
    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${customer.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('row', { name: 'Klassifikation PassiveEntity', exact: true })).toBeVisible();
    // an API that stores the onboarding answer with the self-certification shows staff the contradiction
    const contradiction = page.getByText(
      'Operativ tätig: Ja, entspricht ActiveEntity (weicht von der Klassifikation der Selbstauskunft ab)',
      { exact: true },
    );
    await expect(contradiction).toHaveCount(result.onboardingClassification ? 1 : 0);
  });

  test('staff find a pending self-certification in the Pending Reviews overview and open it from its row', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance', '/compliance/user/1/kyc'))) return;
    const user = await createUser({ country: 'CH', tag: 'tax-residence-pending' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const kycStepId = await submitForManualReview(
      user.userDataId,
      { taxResidences: [{ country: { id: await countryId('AT') }, tin: AUSTRIAN_TIN }] },
      'TaxResidenceCountryMismatch',
    );

    const staff = await staffSession();
    const listed = await openPendingTaxResidence(page, staff.jwt);
    // the API lists the step by its id, with its account
    expect(listed.filter((item) => item.userDataId === user.userDataId).map((item) => item.id)).toEqual([kycStepId]);

    // the item opens the tab Steuerlicher Wohnsitz of its account on its own step, where the step can be decided
    const item = page.getByRole('cell', { name: String(user.userDataId), exact: true });
    await expect(item).toBeVisible();
    await item.click();
    await expectReviewOpenOn(page, user.userDataId, kycStepId);
    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(AUSTRIAN_TIN)).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Die Selbstauskunft wird:', exact: true })).toBeVisible();
  });

  // The API lists every step in review, and one account can have several self-certifications in review at once (a
  // changed date of birth sends every completed attempt that declares another one to review). Each item of the overview
  // opens its own step, a decision acts on that step alone, and the other attempt stays in the overview and opens from
  // its item. Both attempts are submitted through the API's own route; the review job's write is done by SQL.
  test('staff open each of two pending self-certifications of one account from its own overview item, and a decision of one leaves the other in review', async ({
    page,
  }) => {
    test.setTimeout(180000);
    if (!(await staffPagesOn(page, 'Compliance', '/compliance', '/compliance/user/1/kyc'))) return;
    const user = await createUser({ country: 'CH', tag: 'tax-residence-two-pending' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const austrian = await submitForManualReview(
      user.userDataId,
      { taxResidences: [{ country: { id: await countryId('AT') }, tin: AUSTRIAN_TIN }] },
      'TaxResidenceCountryMismatch',
    );
    const dutch = await submitForManualReview(
      user.userDataId,
      { taxResidences: [{ country: { id: await countryId('NL') }, tin: DUTCH_TIN }] },
      'TaxResidenceCountryMismatch',
    );
    expect(dutch).not.toBe(austrian);
    const staff = await staffSession();

    /** The items of the account in the open overview, as the API listed them, and the cell of the item of `stepId`. */
    async function ownItem(stepId: number, expected: number[]): Promise<Locator> {
      const own = (await openPendingTaxResidence(page, staff.jwt)).filter(
        (item) => item.userDataId === user.userDataId,
      );
      expect(own.map((item) => item.id).sort((a, b) => a - b)).toEqual([...expected].sort((a, b) => a - b));
      // the overview shows the items in the order of the answer, each with the id of its account
      const cells = page.getByRole('cell', { name: String(user.userDataId), exact: true });
      await expect(cells).toHaveCount(expected.length);
      return cells.nth(own.findIndex((item) => item.id === stepId));
    }

    // the item of the older attempt opens the Austrian declaration, not the newer Dutch one
    await (await ownItem(austrian, [austrian, dutch])).click();
    await expectReviewOpenOn(page, user.userDataId, austrian);
    await expect(page.getByText(AUSTRIAN_TIN)).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(DUTCH_TIN)).toHaveCount(0);

    // its decision is sent for its own step alone
    const checks = await answerChecks(page, [
      ['Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben', 'Nein'],
      ['Das bei der Identifikation verifizierte Land ist als steuerlicher Wohnsitz angegeben', 'Nein'],
      ['Das angegebene Geburtsdatum stimmt mit dem verifizierten überein', 'Ja'],
      ['Die angegebenen TINs sind plausibel', 'Ja'],
    ]);
    const updates: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() === 'PUT' && pathname.startsWith('/v1/kyc/admin/step/')) updates.push(pathname);
    });
    const reason = 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein';
    await decide(page, 'Abgelehnt', reason);
    await waitForRow<{ status: string }>(
      `SELECT status FROM kyc_step WHERE id = $1 AND status = 'Failed'`,
      [austrian],
      20000,
    );
    await reviewLog(
      user.userDataId,
      'Failed',
      `${checks} | Die Selbstauskunft wird: Abgelehnt | Ablehnungsgrund: ${reason} (TaxResidenceAddressMismatch)`,
    );
    expect(updates).toEqual([`/v1/kyc/admin/step/${austrian}`]);
    expect(await queryOne<{ status: string }>(`SELECT status FROM kyc_step WHERE id = $1`, [dutch])).toEqual({
      status: 'ManualReview',
    });
    // the tab stays on the decided attempt of the link
    await expect(page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(AUSTRIAN_TIN)).toBeVisible();
    await expect(page.getByText(DUTCH_TIN)).toHaveCount(0);

    // the other attempt is still in the overview, alone, and its item opens it with the decision open
    await (await ownItem(dutch, [dutch])).click();
    await expectReviewOpenOn(page, user.userDataId, dutch);
    await expect(page.getByText(DUTCH_TIN)).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(AUSTRIAN_TIN)).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Die Selbstauskunft wird:', exact: true })).toBeVisible();

    // a link that names a step the account does not have says so and shows neither attempt
    const missing = dutch + 1_000_000;
    await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence&step=${missing}`, staff.jwt);
    await expect(
      page.getByRole('alert').filter({ hasText: `Der Step ${missing} ist kein TaxResidence-Step` }),
    ).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByText('Selbstauskunft', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Die Selbstauskunft wird:', exact: true })).toHaveCount(0);
  });

  test('staff accept an entity’s self-certification in ManualReview: the step is Completed and the KYC log holds the checks', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance/user/1/kyc'))) return;
    const customer = await createOrganizationCustomer('tax-residence-accept');
    const kycStepId = await submitForManualReview(
      customer.userDataId,
      {
        taxResidences: [{ country: { id: await countryId('CH') } }],
        entityType: 'ActiveEntity',
        entityCriterion: 'StartUp',
      },
      // the review job sends every entity's self-certification to staff
      'EntitySelfCertification',
    );

    const checks = await openReview(page, customer.userDataId, [
      ['Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben', 'Ja'],
      ['Die angegebenen TINs sind plausibel', 'Ja'],
      ['Die Klassifikation (und das Kriterium) der Organisation ist plausibel', 'Ja'],
      ['Eine passive Organisation nennt alle beherrschenden Personen mit Rollen und steuerlichen Wohnsitzen', 'Ja'],
    ]);
    await decide(page, 'Akzeptiert');

    // the API completes the step and keeps its stored comment: an acceptance sends none
    const step = await waitForRow<{ status: string; comment: string | null }>(
      `SELECT status, comment FROM kyc_step WHERE id = $1 AND status = 'Completed'`,
      [kycStepId],
      20000,
    );
    expect(decryptPii(step.comment)).toBe('EntitySelfCertification');
    // the API keeps the review's checks out of the step: the screen writes them into the KYC log entry
    await reviewLog(customer.userDataId, 'Completed', `${checks} | Die Selbstauskunft wird: Akzeptiert`);

    // the tab shows the step decided and offers no second decision
    await expect(page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
  });

  test('staff reject an individual’s self-certification with a reason: the step is Failed with its code, and the KYC log names it', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance/user/1/kyc'))) return;
    const user = await createUser({ country: 'CH', tag: 'tax-residence-reject' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const kycStepId = await submitForManualReview(
      user.userDataId,
      { taxResidences: [{ country: { id: await countryId('AT') }, tin: AUSTRIAN_TIN }] },
      // the review job sends a declaration without the country of the residence address (Switzerland) to staff
      'TaxResidenceCountryMismatch',
    );

    const checks = await openReview(page, user.userDataId, [
      ['Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben', 'Nein'],
      ['Das bei der Identifikation verifizierte Land ist als steuerlicher Wohnsitz angegeben', 'Nein'],
      ['Das angegebene Geburtsdatum stimmt mit dem verifizierten überein', 'Ja'],
      ['Die angegebenen TINs sind plausibel', 'Ja'],
    ]);
    const reason = 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein';
    await decide(page, 'Abgelehnt', reason);

    // the API adds the code of the reason to the stored comment (and mails the customer that reason alone)
    const step = await waitForRow<{ status: string; comment: string | null }>(
      `SELECT status, comment FROM kyc_step WHERE id = $1 AND status = 'Failed'`,
      [kycStepId],
      20000,
    );
    expect(decryptPii(step.comment)).toBe('TaxResidenceCountryMismatch;TaxResidenceAddressMismatch');
    await reviewLog(
      user.userDataId,
      'Failed',
      `${checks} | Die Selbstauskunft wird: Abgelehnt | Ablehnungsgrund: ${reason} (TaxResidenceAddressMismatch)`,
    );

    await expect(page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
  });

  // The checks of the tab follow the account type the self-certification was made for, also when the account has
  // another type by now; the tab names both types, and the review record starts with them. The account type is changed
  // by SQL after the submission (customers change it through the KYC contact-data step, which these cases are not
  // about).
  const PERSONAL_CHECKS = [
    'Das bei der Identifikation verifizierte Land ist als steuerlicher Wohnsitz angegeben',
    'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein',
  ];
  const ENTITY_CHECKS = [
    'Die Klassifikation (und das Kriterium) der Organisation ist plausibel',
    'Eine passive Organisation nennt alle beherrschenden Personen mit Rollen und steuerlichen Wohnsitzen',
  ];

  /** The tab names the declared and the current account type and offers the checks of the declared one alone. */
  async function expectChecksOf(
    page: Page,
    declared: 'Personal' | 'Organization',
    current: 'Personal' | 'Organization',
  ): Promise<void> {
    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByText(`${current} (weicht vom Kontotyp bei Abgabe ab; die Checks folgen dem Kontotyp bei Abgabe)`, {
        exact: true,
      }),
    ).toBeVisible();
    const [shown, hidden] =
      declared === 'Personal' ? [PERSONAL_CHECKS, ENTITY_CHECKS] : [ENTITY_CHECKS, PERSONAL_CHECKS];
    for (const label of shown) await expect(page.getByRole('combobox', { name: label, exact: true })).toBeVisible();
    for (const label of hidden) await expect(page.getByRole('combobox', { name: label, exact: true })).toHaveCount(0);
  }

  test('staff reject a self-certification made as an individual on an account that is an organization now: the checks are those of an individual, and the KYC log names both account types', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance/user/1/kyc'))) return;
    const user = await createUser({ country: 'CH', tag: 'tax-residence-type-personal' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    const kycStepId = await submitForManualReview(
      user.userDataId,
      { taxResidences: [{ country: { id: await countryId('AT') }, tin: AUSTRIAN_TIN }] },
      'TaxResidenceCountryMismatch',
    );
    // the account becomes an organization account after the submission
    const organizationId = await withDb(async (client) => {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO organization (name, street, "houseNumber", zip, location, "countryId")
         SELECT 'E2E Tax Type AG', 'Org Street', '2', '3000', 'Bern', id FROM country WHERE symbol = 'CH'
         RETURNING id`,
      );
      await client.query(`UPDATE user_data SET "accountType" = 'Organization', "organizationId" = $2 WHERE id = $1`, [
        user.userDataId,
        rows[0].id,
      ]);
      return rows[0].id;
    });
    trackRow('organization', organizationId);

    const staff = await staffSession();
    await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expectChecksOf(page, 'Personal', 'Organization');
    const checks = await answerChecks(page, [
      ['Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben', 'Nein'],
      ['Das bei der Identifikation verifizierte Land ist als steuerlicher Wohnsitz angegeben', 'Nein'],
      ['Das angegebene Geburtsdatum stimmt mit dem verifizierten überein', 'Ja'],
      ['Die angegebenen TINs sind plausibel', 'Ja'],
    ]);
    const reason = 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein';
    await decide(page, 'Abgelehnt', reason);

    const step = await waitForRow<{ status: string; comment: string | null }>(
      `SELECT status, comment FROM kyc_step WHERE id = $1 AND status = 'Failed'`,
      [kycStepId],
      20000,
    );
    expect(decryptPii(step.comment)).toBe('TaxResidenceCountryMismatch;TaxResidenceAddressMismatch');
    await reviewLog(
      user.userDataId,
      'Failed',
      'Kontotyp weicht ab (Kontotyp bei Abgabe: Personal, Aktueller Kontotyp: Organization) | ' +
        `${checks} | Die Selbstauskunft wird: Abgelehnt | Ablehnungsgrund: ${reason} (TaxResidenceAddressMismatch)`,
    );
    await expect(page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.')).toBeVisible({
      timeout: 15000,
    });
  });

  test('staff accept a self-certification made as an organization on an account that is personal now: the checks are those of an organization, and the KYC log names both account types', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance/user/1/kyc'))) return;
    const customer = await createOrganizationCustomer('tax-residence-type-entity');
    const kycStepId = await submitForManualReview(
      customer.userDataId,
      {
        taxResidences: [{ country: { id: await countryId('CH') } }],
        entityType: 'ActiveEntity',
        entityCriterion: 'StartUp',
      },
      'EntitySelfCertification',
    );
    // the account becomes a personal account after the submission and keeps its organization row
    await queryRows(`UPDATE user_data SET "accountType" = 'Personal' WHERE id = $1`, [customer.userDataId]);

    const staff = await staffSession();
    await gotoWithSession(page, `/compliance/user/${customer.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expectChecksOf(page, 'Organization', 'Personal');
    const checks = await answerChecks(page, [
      ['Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben', 'Ja'],
      ['Die angegebenen TINs sind plausibel', 'Ja'],
      ['Die Klassifikation (und das Kriterium) der Organisation ist plausibel', 'Ja'],
      ['Eine passive Organisation nennt alle beherrschenden Personen mit Rollen und steuerlichen Wohnsitzen', 'Ja'],
    ]);
    await decide(page, 'Akzeptiert');

    // the API completes the step: the declaration's organization row is still the account's
    await waitForRow<{ status: string }>(
      `SELECT status FROM kyc_step WHERE id = $1 AND status = 'Completed'`,
      [kycStepId],
      20000,
    );
    await reviewLog(
      customer.userDataId,
      'Completed',
      'Kontotyp weicht ab (Kontotyp bei Abgabe: Organization, Aktueller Kontotyp: Personal) | ' +
        `${checks} | Die Selbstauskunft wird: Akzeptiert`,
    );
    await expect(page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
  });

  // The step update answers without a body, and the API keeps an accepted entity declaration in ManualReview with
  // OrganizationMissing when the account has no organization row at the acceptance: the screen reads the step back, and
  // the KYC log entry and the tab carry the stored status, with the acceptance as the decision asked for. The link to
  // the organization row is removed by SQL after the submission.
  test('staff accept an entity’s self-certification whose organization is missing: the step stays in ManualReview with OrganizationMissing, and the KYC log and the tab say so', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance/user/1/kyc'))) return;
    const customer = await createOrganizationCustomer('tax-residence-no-organization');
    const kycStepId = await submitForManualReview(
      customer.userDataId,
      {
        taxResidences: [{ country: { id: await countryId('CH') } }],
        entityType: 'ActiveEntity',
        entityCriterion: 'StartUp',
      },
      'EntitySelfCertification',
    );
    await queryRows(`UPDATE user_data SET "organizationId" = NULL WHERE id = $1`, [customer.userDataId]);

    const checks = await openReview(page, customer.userDataId, [
      ['Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben', 'Ja'],
      ['Die angegebenen TINs sind plausibel', 'Ja'],
      ['Die Klassifikation (und das Kriterium) der Organisation ist plausibel', 'Ja'],
      ['Eine passive Organisation nennt alle beherrschenden Personen mit Rollen und steuerlichen Wohnsitzen', 'Ja'],
    ]);
    const update = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && new URL(response.url()).pathname === `/v1/kyc/admin/step/${kycStepId}`,
      { timeout: 20000 },
    );
    await decide(page, 'Akzeptiert');
    // the API takes the update and answers it like a completion
    expect((await update).ok()).toBe(true);

    const step = await waitForMatchingRow<{ status: string; comment: string | null }>(
      `SELECT status, comment FROM kyc_step WHERE id = $1`,
      [kycStepId],
      (row) => decryptPii(row.comment) === 'OrganizationMissing',
      20000,
    );
    expect(step.status).toBe('ManualReview');
    await reviewLog(
      customer.userDataId,
      'ManualReview',
      `${checks} | Die Selbstauskunft wird: Akzeptiert (angefragt; gespeicherter Status: ManualReview)`,
      'Completed',
    );

    // the tab shows the stored step: its reason, the message of the save, and the decision still open
    await expect(
      page.getByText('The decision Completed was sent, but the API stored the step as ManualReview', { exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Gründe der manuellen Prüfung', { exact: true })).toBeVisible();
    await expect(page.getByText('OrganizationMissing', { exact: true })).toBeVisible();
    await expect(page.getByText(/The decision was saved/)).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Die Selbstauskunft wird:', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeVisible();
  });

  test.describe('an optional TIN', () => {
    // Set once the setup has read the level of Germany, directly before it writes another one. Without it the teardown
    // writes nothing: the setup changed nothing then. `level` is the value read, which the teardown writes back.
    let captured: { level: string | null } | undefined;

    // Two readers must serve the level before the case: the API, which checks the submission against its country list
    // (a cache of 5 minutes), and the source of the browser's list, front-api (E2E_LOOPBACK_UPSTREAM, where the
    // browser's localhost:3000 goes), which answers /v1/country from the API's database itself (compose.yml:
    // FRONT_API_DB_ROUTES lists the path) and so does not follow the API's cache; it is asked on its own. front-api
    // is asked as the app asks at its start: without a session.
    async function germanyIndividualLevel(base: string): Promise<string | undefined> {
      const response = await fetch(`${base.replace(/\/$/, '')}/v1/country`, {
        headers: { Accept: 'application/json' },
      });
      const countries = (await response.json()) as { symbol: string; tinIndividual?: string }[];
      return countries.find((c) => c.symbol === 'DE')?.tinIndividual;
    }

    async function setGermanyIndividualLevel(level: string): Promise<void> {
      await queryRows(`UPDATE country SET "taxTinIndividual" = $1 WHERE symbol = 'DE'`, [level]);
      await expect
        .poll(
          async () =>
            (await apiGet<{ symbol: string; tinIndividual?: string }[]>('/country')).find((c) => c.symbol === 'DE')
              ?.tinIndividual,
          { timeout: 7 * 60 * 1000, intervals: [5000], message: 'the API serves the TIN level of Germany' },
        )
        .toBe(level);
      await expect
        .poll(() => germanyIndividualLevel(process.env.E2E_LOOPBACK_UPSTREAM ?? 'http://front-api:3000'), {
          timeout: 2 * 60 * 1000,
          intervals: [5000],
          message: `the browser's source of the country list serves the TIN level of Germany: ${MISSING_TIN_SETTINGS}`,
        })
        .toBe(level);
    }

    test.beforeAll(async () => {
      test.setTimeout(10 * 60 * 1000);
      const row = required(
        await queryOne<{ level: string | null }>(`SELECT "taxTinIndividual" AS level FROM country WHERE symbol = 'DE'`),
        'the country DE',
      );
      captured = { level: row.level };
      await setGermanyIndividualLevel('Optional');
    });

    test.afterAll(async () => {
      // nothing to write back when the setup failed before it read the level
      if (!captured) return;
      await queryRows(`UPDATE country SET "taxTinIndividual" = $1 WHERE symbol = 'DE'`, [captured.level]);
    });

    test('an individual declares "no TIN received" for a country whose TIN is optional, and staff see it', async ({
      page,
    }) => {
      const user = await createUser({ country: 'CH', tag: 'tax-residence-no-tin' });
      await setPersonalAccount(user.userDataId, '1980-01-31');
      const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

      await openStep(page, user.jwt, { DE: { tinIndividual: 'Optional' } });
      await chooseCountry(page, 1, 'Germany');

      // neither a TIN nor the tick: the form does not send
      const next = page.getByRole('button', { name: 'Next' });
      await confirm(page);
      await expect(next).toBeDisabled();

      await noTinBox(page, 1).check();
      await expect(tinField(page, 1)).toBeDisabled();
      await expect(next).toBeEnabled();
      await next.click();

      const result = await submittedResult(kycStepId);
      expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'DE' }), noTin: true }]);

      // the declaration without a TIN goes to staff
      if (!(await staffPagesOn(page, 'Compliance', `/compliance/user/${user.userDataId}/kyc`))) return;
      const staff = await loginAs('Compliance');
      await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
      await expect(page.getByText('Selbstauskunft')).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('keine TIN erhalten (erklärt)')).toBeVisible();
    });
  });

  test.describe('the quote gate', () => {
    // Set once the setup has read the setting and prepared the probe, directly before it writes the cut-off. Without it
    // the teardown touches neither the setting nor the probe: the setup changed nothing then, and a setting of the
    // shared harness stays as it is. `previous` is the value read; null says that the setup read that there was no row,
    // which the teardown removes again.
    let captured:
      | { previous: string | null; probe: { jwt: string; userDataId: number }; quote: Record<string, unknown> }
      | undefined;

    // The API reads the setting through its settings cache of 5 minutes, on every signed-in quote and in the AML check,
    // so the gate waits until a probe account's quote is refused before the case, and until the refusal is gone after
    // the restore: no later case of this shard gets TaxResidenceRequired from a cached cut-off.
    async function probeAnswer(): Promise<string> {
      const { probe, quote } = required(captured, 'the probe of the quote gate');
      let status = 0;
      const body = await apiPut<{ error?: string; message?: string } | undefined>('buy/paymentInfos', quote, {
        jwt: probe.jwt,
        expectOk: false,
        onStatus: (s) => (status = s),
      });
      const code = body?.error ?? body?.message;
      return code === TAX_RESIDENCE_REQUIRED ? TAX_RESIDENCE_REQUIRED : `HTTP ${status}: ${String(code)}`;
    }

    test.beforeAll(async () => {
      test.setTimeout(CUT_OFF_SETTING_WAIT_MS + 60000);
      // a customer who may trade in every other respect and has no self-certification, as the case's customer
      const probe = await createUser({
        tag: 'tax-residence-gate-probe',
        country: 'CH',
        kycLevel: 50,
        completePersonalData: true,
        language: 'EN',
      });
      // The probe is an existing customer: older than the cut-off the API seeds (2027-01-01T00:00:00Z), so only the
      // cut-off of this setup gates it. An account created now is a new customer of the seeded cut-off as well, and its
      // refusal would never end after the restore. The seeded deadline (taxResidenceDeadline, 2027-12-31) is the last
      // day without a gate for existing customers: from 2028-01-01T00:00:00Z on the API gates every account, and this
      // probe needs another way to tell the two cut-offs apart.
      await queryRows(
        `UPDATE user_data SET "tradeApprovalDate" = NOW(), created = '2026-01-01T00:00:00Z' WHERE id = $1`,
        [probe.userDataId],
      );
      const chf = required(
        (await apiGet<{ id: number; name: string }[]>('/fiat')).find((f) => f.name === 'CHF'),
        'CHF',
      );
      const eth = required(
        (await apiGet<{ id: number; name: string; blockchain: string }[]>('/asset')).find(
          (a) => a.name === 'ETH' && a.blockchain === 'Ethereum',
        ),
        'ETH on Ethereum',
      );
      const quote = { currency: { id: chf.id }, asset: { id: eth.id }, amount: 100 };

      const row = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = $1`, [CUT_OFF_SETTING]);
      captured = { previous: row ? row.value : null, probe, quote };
      // every account created since 2000 needs the self-certification for a buy, sale or swap
      await queryRows(
        `INSERT INTO setting (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [CUT_OFF_SETTING, '2000-01-01'],
      );
      await expect
        .poll(probeAnswer, {
          timeout: CUT_OFF_SETTING_WAIT_MS,
          intervals: [5000],
          message: `PUT /v1/buy/paymentInfos must answer ${TAX_RESIDENCE_REQUIRED} once the API has read the cut-off`,
        })
        .toBe(TAX_RESIDENCE_REQUIRED);
    });

    test.afterAll(async () => {
      // the setup failed before it read the setting: it wrote nothing, so there is nothing to restore and no cached
      // cut-off to wait out
      if (!captured) return;
      test.setTimeout(CUT_OFF_SETTING_WAIT_MS + 60000);
      if (captured.previous === null) await queryRows(`DELETE FROM setting WHERE key = $1`, [CUT_OFF_SETTING]);
      else await queryRows(`UPDATE setting SET value = $1 WHERE key = $2`, [captured.previous, CUT_OFF_SETTING]);
      await expect
        .poll(probeAnswer, {
          timeout: CUT_OFF_SETTING_WAIT_MS,
          intervals: [5000],
          message: `PUT /v1/buy/paymentInfos must stop answering ${TAX_RESIDENCE_REQUIRED} once the cut-off is restored`,
        })
        .not.toBe(TAX_RESIDENCE_REQUIRED);
    });

    // Every page that asks a quote shows the refusal the same way: the real API answers its quote with
    // TaxResidenceRequired, the page shows the hint, and "Declare tax residence" starts the step. A sale needs a bank
    // account of the customer before the page asks its quote. The swap page has a quote only from an API that serves
    // swaps (`needsSwap`): its case asks the API first and is skipped with the reason otherwise, so it never passes on
    // an unavailable route (what /swap shows then is a case of sell-swap.spec.ts).
    const GATED_PAGES = [
      {
        name: 'buy',
        path: '/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum',
        quote: '/v1/buy/paymentInfos',
        bankAccount: false,
        needsSwap: false,
      },
      {
        name: 'buy info',
        path: '/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum',
        quote: '/v1/buy/paymentInfos',
        bankAccount: false,
        needsSwap: false,
      },
      {
        name: 'sell',
        path: '/sell?asset-in=ETH&asset-out=CHF&amount-in=0.1&blockchain=Ethereum',
        quote: '/v1/sell/paymentInfos',
        bankAccount: true,
        needsSwap: false,
      },
      {
        name: 'sell info',
        path: `/sell/info?asset-in=ETH&asset-out=CHF&amount-in=0.1&bank-account=${encodeURIComponent(TEST_IBAN)}`,
        quote: '/v1/sell/paymentInfos',
        bankAccount: true,
        needsSwap: false,
      },
      {
        name: 'swap',
        path: '/swap?asset-in=ETH&asset-out=USDT&blockchain=Ethereum&amount-in=0.1',
        quote: '/v1/swap/paymentInfos',
        bankAccount: false,
        needsSwap: true,
      },
    ] as const;

    for (const gated of GATED_PAGES) {
      test(`${gated.name} without the self-certification shows the hint, and Declare tax residence opens the step`, async ({
        page,
      }) => {
        test.setTimeout(120000);
        // a customer who may trade in every other respect: verified, with a trade approval, without a TaxResidence step
        const user = await createUser({
          tag: `tax-residence-gate-${gated.name.replace(' ', '-')}`,
          country: 'CH',
          kycLevel: 50,
          completePersonalData: true,
          language: 'EN',
        });
        await queryRows(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [user.userDataId]);
        if (gated.needsSwap) {
          const unavailable = await swapUnavailableReason(user.jwt);
          test.skip(unavailable !== undefined, unavailable);
        }
        if (gated.bankAccount) await createBankAccount(user.jwt, { iban: TEST_IBAN });
        const before = await queryOne<{ n: string }>(
          `SELECT COUNT(*) AS n FROM kyc_step WHERE "userDataId" = $1 AND name = 'TaxResidence'`,
          [user.userDataId],
        );
        expect(Number(before?.n)).toBe(0);

        // what the API answered the page's own quotes: the code of each answer
        const answers: string[] = [];
        page.on('response', (response) => {
          if (response.request().method() !== 'PUT' || new URL(response.url()).pathname !== gated.quote) return;
          void response
            .json()
            .then((body: { error?: string; message?: string }) =>
              answers.push(String(body?.error ?? body?.message ?? `HTTP ${response.status()}`)),
            )
            .catch(() => answers.push(`HTTP ${response.status()} without JSON`));
        });
        await gotoWithSession(page, gated.path, user.jwt);
        await expect
          .poll(() => answers, {
            timeout: 45000,
            message: `PUT ${gated.quote} of the page must be answered with ${TAX_RESIDENCE_REQUIRED}`,
          })
          .toContain(TAX_RESIDENCE_REQUIRED);

        await expect(
          page.getByText(
            'To trade, please declare the countries in which you are resident for tax purposes (tax self-certification).',
          ),
        ).toBeVisible({ timeout: 20000 });
        await page.getByRole('button', { name: 'Declare tax residence' }).click();

        // the hint starts the step: the API opens it and the form shows
        await expect(countryField(page, 1)).toBeVisible({ timeout: 20000 });
        const step = await waitForMatchingRow<{ status: string }>(
          `SELECT status FROM kyc_step WHERE "userDataId" = $1 AND name = 'TaxResidence' ORDER BY id DESC LIMIT 1`,
          [user.userDataId],
          (row) => row.status === 'InProgress',
          30000,
        );
        expect(step.status).toBe('InProgress');
      });
    }

    /** Records the code of every answer the API gives the page's requests of `method` to a path `matches`. */
    function recordAnswers(page: Page, method: string, matches: (pathname: string) => boolean): string[] {
      const answers: string[] = [];
      page.on('response', (response) => {
        if (response.request().method() !== method || !matches(new URL(response.url()).pathname)) return;
        void response
          .text()
          .then((body) => answers.push(body.includes(TAX_RESIDENCE_REQUIRED) ? TAX_RESIDENCE_REQUIRED : body))
          .catch(() => answers.push(`HTTP ${response.status()} without a body`));
      });
      return answers;
    }

    /** The page shows the hint of the refusal, and "Declare tax residence" starts the step of the account. */
    async function expectHintOpensStep(page: Page, userDataId: number): Promise<void> {
      await expect(
        page.getByText(
          'To trade, please declare the countries in which you are resident for tax purposes (tax self-certification).',
        ),
      ).toBeVisible({ timeout: 20000 });
      await page.getByRole('button', { name: 'Declare tax residence' }).click();

      await expect(countryField(page, 1)).toBeVisible({ timeout: 20000 });
      const step = await waitForMatchingRow<{ status: string }>(
        `SELECT status FROM kyc_step WHERE "userDataId" = $1 AND name = 'TaxResidence' ORDER BY id DESC LIMIT 1`,
        [userDataId],
        (row) => row.status === 'InProgress',
        30000,
      );
      expect(step.status).toBe('InProgress');
    }

    // The passkey wallet's own pages /wallet/buy and /wallet/sell hold the same buy and sell forms (wallet-trade.tsx);
    // with the switch walletBuyFlow on, /wallet/buy shows the wallet's own purchase instead (wallet-buy-flow.tsx).
    // The wallet is registered with a virtual passkey and signs in to the DFX API with its own address, as in
    // passkey-wallet.spec.ts; its DFX account is then made ready for trading by SQL, without a TaxResidence step.

    /** Reloads the open passkey wallet and opens it again where the reload asks for the passkey. */
    async function reloadWallet(page: Page): Promise<void> {
      const kept = switchOn('walletReload') && (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL));
      await page.reload();
      if (kept) {
        await expect(page.getByRole('region', { name: 'Receive', exact: true })).toBeVisible({ timeout: 60_000 });
        return;
      }
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Log in' }).click();
    }

    /**
     * A new passkey wallet whose DFX account may trade in every respect but the self-certification. Leaves the wallet on
     * its Receive page and returns the wallet's address, its DFX account and the virtual device. Returns undefined while
     * the app switch walletTradePages is off: the tile then hands off to /buy, whose case is above. It also does where
     * the build of the run refuses the chain of the loc app (followLocChain): no purchase and no sale starts there.
     */
    async function tradeReadyWallet(
      page: Page,
      name: string,
    ): Promise<{ address: string; userDataId: number; device: VirtualPasskeyDevice } | undefined> {
      await setWalletApiReachable(true);
      const ownPages = switchOn('walletTradePages');
      const device = await installPrfAuthenticator(page);
      await openWallet(page);
      await registerWallet(page, name);
      if (!(await followLocChain(page))) return undefined;
      const address = await openReceiveAddress(page);
      // the tile signs in to the DFX API with the wallet's address, which creates the DFX account
      await openBankPurchase(page);
      await expectBuyOpen(page, ownPages);
      if (!ownPages) return undefined;
      await leaveBankPurchase(page, () => walletPage(page, 'Buy').getByRole('button', { name: 'Back' }).click());

      const user = await waitForRow<{ userDataId: number }>(
        `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
        [address],
        30000,
      );
      trackRow('user_data', user.userDataId);
      await queryRows(
        `UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000, "tradeApprovalDate" = NOW(), mail = $2
         WHERE id = $1`,
        [user.userDataId, testEmail(name.replace(/\s+/g, '-').toLowerCase())],
      );
      await ensurePersonalDataComplete(user.userDataId, {});
      const jwt = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
      expect(jwt, 'the DFX session of the wallet').toBeTruthy();
      await createBankAccount(jwt as string, { iban: TEST_IBAN, label: 'Wallet trade BA' });
      const steps = await queryOne<{ n: string }>(
        `SELECT COUNT(*) AS n FROM kyc_step WHERE "userDataId" = $1 AND name = 'TaxResidence'`,
        [user.userDataId],
      );
      expect(Number(steps?.n)).toBe(0);
      // the DFX session reads the account and its IBANs when it starts: the reload starts it again
      await reloadWallet(page);
      await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
      return { address, userDataId: user.userDataId, device };
    }

    // Follows the switch walletBuyFlow of the run. On: the wallet's own purchase has no way into the main app,
    // it names the missing tax residence in a notice without a button and keeps its main button off. Off: the page holds
    // the app's buy form, whose hint opens the KYC step.
    test('/wallet/buy without the self-certification names the missing tax residence, and only the app form opens the step', async ({
      page,
    }) => {
      test.setTimeout(420_000);
      const ownPurchase = walletBuyFlowOn();
      const wallet = await tradeReadyWallet(page, 'E2E tax buy wallet');
      if (!wallet) return;

      const answers = recordAnswers(page, 'PUT', (pathname) => pathname === '/v1/buy/paymentInfos');
      await openBankPurchase(page);
      await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
      await expect
        .poll(() => answers, {
          timeout: 60_000,
          message: `PUT /v1/buy/paymentInfos of /wallet/buy must be answered with ${TAX_RESIDENCE_REQUIRED}`,
        })
        .toContain(TAX_RESIDENCE_REQUIRED);
      const buy = walletPage(page, 'Buy');
      if (ownPurchase) {
        const notice = buy.getByTestId('wallet-buy-kyc');
        await expect(notice).toContainText('This purchase needs your tax residence. The wallet cannot record it yet.', {
          timeout: 30_000,
        });
        await expect(notice.getByRole('button')).toHaveCount(0);
        await expect(notice.getByRole('link')).toHaveCount(0);
        await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
        await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/);
        return;
      }
      await expect(buy.getByRole('heading', { name: 'Payment Information' })).toHaveCount(0);
      await expectHintOpensStep(page, wallet.userDataId);
    });

    // The positions of the switch walletSellFlow the switch set of the run gives (saleFlows). The hint with its way
    // into the KYC step is the app's sell form's ('form', the page as a build with the switch off has it). The wallet's
    // own sale ('own') has no way into the main app: it names the missing tax residence in a notice without a button
    // and keeps its button off.
    for (const flow of saleFlows()) {
      test(`/wallet/sell without the self-certification ${flow === 'own' ? 'names the missing tax residence without a way into the app' : 'shows the hint, and Declare tax residence opens the step'}${SALE_FLOW_TITLES[flow]}`, async ({
        page,
      }) => {
        await sellWithoutSelfCertification(page, flow);
      });
    }

    async function sellWithoutSelfCertification(page: Page, flow: SaleFlow): Promise<void> {
      test.setTimeout(420_000);
      await pickSaleFlow(page, flow);
      const wallet = await tradeReadyWallet(page, 'E2E tax sell wallet');
      if (!wallet) return;

      // Leave Receive before the payment: the open page would show the payment in place of its code, a view without Back.
      await backToDesk(page, 'Receive');
      // the sale lies within the wallet's balance and has a deposit address to quote
      await payForSale(wallet.address, 300_000);
      const account = required(
        await walletAccountOfCredential(await wallet.device.onlyCredentialId()),
        'the wallet account of the passkey',
      );
      await waitForAccountSynced(account.wallet_account_id);
      await queryRows(
        `DELETE FROM deposit d WHERE d.blockchains = 'BitcoinRegtest'
         AND NOT EXISTS (SELECT 1 FROM deposit_route r WHERE r."depositId" = d.id)`,
      );
      const [deposit] = await queryRows<{ id: number }>(
        `INSERT INTO deposit (address, blockchains, created, updated)
         VALUES ($1, 'BitcoinRegtest', NOW(), NOW()) RETURNING id`,
        [await receiverAddress()],
      );
      trackRow('deposit', deposit.id);

      const answers = recordAnswers(page, 'PUT', (pathname) => pathname === '/v1/sell/paymentInfos');
      await openSellFromDesk(page);
      await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
      const sell = walletPage(page, 'Sell');
      // The wallet's own sale asks for an offer once it has an amount; the app's sell form asks with its own.
      if (flow === 'own') await sell.getByRole('textbox', { name: 'You sell' }).fill('0.001');
      await expect
        .poll(() => answers, {
          timeout: 60_000,
          message: `PUT /v1/sell/paymentInfos of /wallet/sell must be answered with ${TAX_RESIDENCE_REQUIRED}`,
        })
        .toContain(TAX_RESIDENCE_REQUIRED);
      if (flow === 'own') {
        const notice = sell.getByTestId('wallet-sell-kyc');
        await expect(notice).toContainText('This sale needs your tax residence. The wallet cannot record it yet.', {
          timeout: 30_000,
        });
        await expect(notice.getByRole('button')).toHaveCount(0);
        await expect(notice.getByRole('link')).toHaveCount(0);
        await expect(sell.getByTestId('wallet-sell-primary')).toBeDisabled();
        await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/);
        return;
      }
      await expect(sell.getByTestId('wallet-sell-info')).toHaveCount(0);
      await expectHintOpensStep(page, wallet.userDataId);
    }

    // The order forms of the Safe (deposit, withdrawal, swap) show the same hint from the answer of the custody order
    // (useOrder). The Safe sends an order with the token of its custody user (POST /v1/custody/order, a route of the
    // role Custody), so the forms need an API that mounts the custody routes (feature flag `custody`) and accepts such
    // a token (feature flag `custodyWalletLogin` with the process CustodyWalletLogin; the API refuses every token of
    // that role otherwise, DFXswiss/backend, src/shared/auth/jwt.strategy.ts). The withdrawal also needs the process
    // Sell, which the harness has on, and the swap the process Swap (CustodyOrderService.checkSellSwapAvailable). Each
    // case asks the API first (safeUnavailableReason) and is skipped with the reason it gave (account.spec.ts checks
    // what /safe shows without the routes). The Safe creates its custody user itself when the page opens. A withdrawal
    // and a swap need funds of that user, and no customer route of the harness completes a custody deposit (it runs no
    // bank import and no custody job), so the funded Safe is a starting state written by SQL (fundSafe).

    interface SafeOrderAnswer {
      status: number;
      orderStatus?: string;
      error?: string;
      isValid?: boolean;
      message?: string;
    }

    /** Records every answer of the API to the custody orders the page asks: the HTTP status and the quote of the order. */
    function recordSafeOrders(page: Page): SafeOrderAnswer[] {
      const answers: SafeOrderAnswer[] = [];
      page.on('response', (response) => {
        const { pathname } = new URL(response.url());
        if (response.request().method() !== 'POST' || !/^\/v1\/custody\/(account\/\d+\/)?order$/.test(pathname)) return;
        void response
          .json()
          .then((body: { status?: string; message?: string; paymentInfo?: { error?: string; isValid?: boolean } }) =>
            answers.push({
              status: response.status(),
              orderStatus: body.status,
              error: body.paymentInfo?.error,
              isValid: body.paymentInfo?.isValid,
              message: body.message,
            }),
          )
          .catch(() => answers.push({ status: response.status(), message: 'no JSON body' }));
      });
      return answers;
    }

    const SAFE_ORDERS = [
      { name: 'deposit', button: 'Deposit', amount: '100', balance: false },
      { name: 'withdrawal', button: 'Withdraw', amount: '50', balance: true },
      { name: 'swap', button: 'Swap', amount: '50', balance: true },
    ] as const;

    for (const order of SAFE_ORDERS) {
      test(`a ${order.name} of the Safe without the self-certification shows the hint, and Declare tax residence opens the step`, async ({
        page,
      }) => {
        test.setTimeout(180000);
        const user = await createUser({
          tag: `tax-residence-gate-safe-${order.name}`,
          country: 'CH',
          kycLevel: 50,
          completePersonalData: true,
          language: 'EN',
        });
        const unavailable =
          (await safeUnavailableReason(user.jwt, 'tax-residence-gate-safe-probe')) ??
          (order.name === 'swap' ? await swapUnavailableReason(user.jwt) : undefined);
        test.skip(unavailable !== undefined, unavailable);
        await queryRows(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [user.userDataId]);
        await createBankAccount(user.jwt, { iban: TEST_IBAN });

        const answers = recordSafeOrders(page);
        await gotoWithSession(page, '/safe', user.jwt);
        await expect(page.getByText('Total portfolio value', { exact: true })).toBeVisible({ timeout: 30000 });

        // the swap's target: another asset of the Safe's chain that can be bought
        const target = required(
          await queryOne<{ name: string }>(
            `SELECT name FROM asset WHERE blockchain = 'Ethereum' AND buyable AND NOT "comingSoon" AND name <> 'ZCHF'
             ORDER BY id LIMIT 1`,
          ),
          'an asset of Ethereum to swap to',
        ).name;
        if (order.balance) {
          await fundSafe(user.userDataId);
          await page.reload();
          await expect(page.getByText('Total portfolio value', { exact: true })).toBeVisible({ timeout: 30000 });
        }

        await page.getByRole('button', { name: order.button, exact: true }).click();
        if (order.balance) {
          // the source asset is the one with the balance
          await expect(page.getByRole('button', { name: 'MAX', exact: true })).toBeVisible({ timeout: 20000 });
        } else {
          await expect(page.getByText('Standard bank transaction')).toBeVisible({ timeout: 20000 });
        }
        if (order.name === 'swap') {
          await page.getByText('Select...', { exact: true }).click();
          await page
            .getByRole('button', { name: new RegExp(`^${target}`) })
            .first()
            .click();
        }
        await page.getByPlaceholder('0.00').first().fill(order.amount);

        // The API takes the order and answers it with the refused quote: created (201), the order itself Created, its
        // quote invalid with TaxResidenceRequired. A refusal before the quote (400, as for funds that do not cover the
        // amount) never carries that error, and the case fails with the answers the API gave.
        let gated: SafeOrderAnswer | undefined;
        await expect(() => {
          gated = answers.find((answer) => answer.error === TAX_RESIDENCE_REQUIRED);
          expect(
            gated,
            `the custody order of the ${order.name} must be answered with ${TAX_RESIDENCE_REQUIRED}; ` +
              `the API answered: ${JSON.stringify(answers)}`,
          ).toBeDefined();
        }).toPass({ timeout: 45000 });
        expect(gated, `the API's answer to the custody order of the ${order.name}`).toEqual({
          status: 201,
          orderStatus: 'Created',
          error: TAX_RESIDENCE_REQUIRED,
          isValid: false,
          message: undefined,
        });
        await expectHintOpensStep(page, user.userDataId);
      });
    }
  });
});
