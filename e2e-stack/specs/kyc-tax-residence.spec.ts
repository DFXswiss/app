/**
 * The KYC step TaxResidence (tax self-certification of the crypto AEOI / CARF), end to end: a customer declares the
 * states of tax residence in the real frontend, the real API checks them against the country settings of its database
 * and stores the self-certification, and staff see it in the review tab Steuerlicher Wohnsitz. A quote of a customer without
 * the self-certification is refused with TaxResidenceRequired, and its hint leads into the step. Staff decide a step in
 * ManualReview on that tab: an acceptance completes it, a rejection with a reason fails it with the reason's code, and
 * the screen writes the clerk's checks into a KYC log entry.
 *
 * Needs an API with the step (DFXswiss/backend#6927) and its switch `kycTaxResidence` on, which its `loc`
 * configuration, the harness's, has. The app has no switch of its own for the feature: it shows the step, the quote
 * hint and the review tab whenever the API hands out the step or sends the error. Starting states written by SQL
 * (docs/test-architecture.md): the open step, the account type and date of birth of the account, the organization row
 * of an organization account, the setting `taxResidenceCutOffDate` of the gate, and for the staff decisions the review
 * job's write (status ManualReview with its reason code) on a step the customer submitted through the API's own route,
 * as the harness runs no KYC job. The country settings are the ones
 * the API's migration SeedCountryTaxSettings writes; the harness runs no migrations, so scripts/up.sh writes the same
 * values for these four countries at boot, before the API restart: Switzerland takes no TIN (NotIssued for both),
 * Austria takes a TIN in the format 99-999/9999 (optional for individuals, required for entities), and the Netherlands
 * requires one of individuals in the format of 9 digits; Germany requires one of individuals, without a format, and the
 * case of an optional TIN sets that level from Required to Optional by SQL and writes it back afterwards. The browser
 * gets the country list from front-api's cache of the API's own GET /v1/country answer (compose.yml: /v1/country is out
 * of FRONT_API_DB_ROUTES), which carries the TIN settings only from an API with DFXswiss/backend#6927: the cases
 * that depend on the levels check the browser's own GET /v1/country answer when they open the step (openStep) and name
 * that cause when the settings are missing.
 *
 * Every control is found by its role and accessible name, and one case completes the form with the keyboard alone.
 * The quote gate is checked on /buy, /buy/info, /sell, /sell/info and /swap; the order forms of the Safe have no case
 * here, because no API mounts the custody routes (see the fixme at the end).
 */

import type { Locator, Page } from '@playwright/test';
import {
  apiGet,
  apiPut,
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

async function chooseCountry(page: Page, row: number, name: string, person?: number): Promise<void> {
  await countryField(page, row, person).click();
  await page.getByRole('button', { name, exact: true }).click();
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

// The values scripts/up.sh writes (the backend's SeedCountryTaxSettings).
const TIN_SETTINGS = {
  CH: { tinIndividual: 'NotIssued', tinEntity: 'NotIssued', tinFormatDescription: null },
  AT: { tinIndividual: 'Optional', tinEntity: 'Required', tinFormatDescription: '9 digits (99-999/9999)' },
  NL: { tinIndividual: 'Required', tinEntity: 'Required', tinFormatDescription: '9 digits' },
} satisfies Record<string, CountryTinSettings>;

const MISSING_TIN_SETTINGS =
  'the country list the browser got carries no or other TIN settings. In the harness it comes from front-api, which ' +
  "answers /v1/country from its cache of the API's own answer (compose.yml: the path is out of FRONT_API_DB_ROUTES), " +
  'and the API names the TIN fields only from DFXswiss/backend#6927 on: run the suite with that pull request ' +
  '(workflow input backend)';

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
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });
}

async function confirmAndSubmit(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: 'Next' });
  await expect(next).toBeDisabled();
  await confirmationBox(page).check();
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

/** The KYC log entry the screen writes after the step update, with the clerk's checks (decrypted). */
async function reviewLog(userDataId: number, status: string, comment: string): Promise<string> {
  const pattern = new RegExp(
    `^Services - TaxResidence; Editor: .+; result: kycStep-status-${status}; comment: ` +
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

test.describe('KYC step TaxResidence', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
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

    // the account has no stored date of birth, so the form asks for it
    await birthdayField(page).fill('1980-01-31');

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
    expect(result.confirmed).toBe(true);
    expect(result.accountType).toBe('Personal');
    expect(result.birthday).toBe('1980-01-31');
    expect(result.taxResidences).toEqual([
      { country: expect.objectContaining({ symbol: 'CH' }) },
      { country: expect.objectContaining({ symbol: 'AT' }), tin: AUSTRIAN_TIN },
    ]);

    // staff review the submitted self-certification
    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByText('Selbstauskunft')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(AUSTRIAN_TIN)).toBeVisible();
  });

  test('staff see no tab Steuerlicher Wohnsitz for an account without the step, also when the URL names it', async ({
    page,
  }) => {
    // the app follows the API: an account the API handed no TaxResidence step has no tab, as with the API switch off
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

    // without the TIN the form does not send, also with the confirmation ticked
    const next = page.getByRole('button', { name: 'Next' });
    await confirmationBox(page).check();
    await expect(next).toBeDisabled();

    await tin.fill(DUTCH_TIN);
    await tin.blur();
    await expect(next).toBeEnabled();
    await next.click();

    const result = await submittedResult(kycStepId);
    expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'NL' }), tin: DUTCH_TIN }]);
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
    await tabTo(page, birthdayField(page));
    await page.keyboard.type('1980-01-31');

    // the confirmation is a checkbox: Tab reaches it and Space ticks it
    const next = page.getByRole('button', { name: 'Next' });
    await tabTo(page, confirmationBox(page));
    await expect(next).toBeDisabled();
    await page.keyboard.press('Space');
    await expect(confirmationBox(page)).toBeChecked();

    await expect(next).toBeEnabled();
    await tabTo(page, next);
    await page.keyboard.press('Enter');

    const result = await submittedResult(kycStepId);
    expect(result.confirmed).toBe(true);
    expect(result.birthday).toBe('1980-01-31');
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

  test('staff find a pending self-certification in the Pending Reviews overview and open it from its row', async ({
    page,
  }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence-pending' });
    await setPersonalAccount(user.userDataId, '1980-01-31');
    await submitForManualReview(
      user.userDataId,
      { taxResidences: [{ country: { id: await countryId('AT') }, tin: AUSTRIAN_TIN }] },
      'TaxResidenceCountryMismatch',
    );

    const staff = await staffSession();
    // the overview's own summary names the step with its count, which shows the row
    const summary = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/support/pending-reviews',
      { timeout: 30000 },
    );
    await gotoWithSession(page, '/compliance', staff.jwt);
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
    const listed = (await answer.json()) as { userDataId: number; accountType?: string }[];
    expect(listed.map((item) => item.userDataId)).toContain(user.userDataId);

    // the item of the account opens its tab Steuerlicher Wohnsitz, where the step can be decided
    const item = page.getByRole('cell', { name: String(user.userDataId), exact: true });
    await expect(item).toBeVisible();
    await item.click();
    await expect
      .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20000 })
      .toBe(`/compliance/user/${user.userDataId}/kyc?tab=taxResidence`);
    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(AUSTRIAN_TIN)).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Die Selbstauskunft wird:', exact: true })).toBeVisible();
  });

  test('staff accept an entity’s self-certification in ManualReview: the step is Completed and the KYC log holds the checks', async ({
    page,
  }) => {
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

  test.describe('an optional TIN', () => {
    let previousLevel: string | null = null;

    // Two readers must serve the level before the case: the API, which checks the submission against its country list
    // (a cache of 5 minutes), and the source of the browser's list, front-api (E2E_LOOPBACK_UPSTREAM, where the
    // browser's localhost:3000 goes), which answers /v1/country from its cache of the API's answer (compose.yml: the
    // path is out of FRONT_API_DB_ROUTES) and fetches that answer again every 60 seconds in the background. front-api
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
      const row = await queryOne<{ level: string }>(
        `SELECT "taxTinIndividual" AS level FROM country WHERE symbol = 'DE'`,
      );
      previousLevel = row?.level ?? null;
      await setGermanyIndividualLevel('Optional');
    });

    test.afterAll(async () => {
      if (previousLevel)
        await queryRows(`UPDATE country SET "taxTinIndividual" = $1 WHERE symbol = 'DE'`, [previousLevel]);
    });

    test('an individual declares "no TIN received" for a country whose TIN is optional, and staff see it', async ({
      page,
    }) => {
      const user = await createUser({ country: 'CH', tag: 'tax-residence-no-tin' });
      await setPersonalAccount(user.userDataId, '1980-01-31');
      const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

      await openStep(page, user.jwt, { DE: { tinIndividual: 'Optional' } });
      await chooseCountry(page, 1, 'Germany');
      await expect(page.getByText('A declaration without a TIN is reviewed by DFX.')).toBeVisible();

      // neither a TIN nor the tick: the form does not send
      const next = page.getByRole('button', { name: 'Next' });
      await confirmationBox(page).check();
      await expect(next).toBeDisabled();

      await noTinBox(page, 1).check();
      await expect(tinField(page, 1)).toBeDisabled();
      await expect(next).toBeEnabled();
      await next.click();

      const result = await submittedResult(kycStepId);
      expect(result.taxResidences).toEqual([{ country: expect.objectContaining({ symbol: 'DE' }), noTin: true }]);

      // the declaration without a TIN goes to staff
      const staff = await loginAs('Compliance');
      await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
      await expect(page.getByText('Selbstauskunft')).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('keine TIN erhalten (erklärt)')).toBeVisible();
    });
  });

  test.describe('the quote gate', () => {
    let previousCutOff: string | null = null;
    let probe: { jwt: string; userDataId: number } | undefined;
    let probeQuote: Record<string, unknown> = {};

    // The API reads the setting through its settings cache of 5 minutes, on every signed-in quote and in the AML check,
    // so the gate waits until a probe account's quote is refused before the case, and until the refusal is gone after
    // the restore: no later case of this shard gets TaxResidenceRequired from a cached cut-off.
    async function probeAnswer(): Promise<string> {
      let status = 0;
      const body = await apiPut<{ error?: string; message?: string } | undefined>('buy/paymentInfos', probeQuote, {
        jwt: (probe as { jwt: string }).jwt,
        expectOk: false,
        onStatus: (s) => (status = s),
      });
      const code = body?.error ?? body?.message;
      return code === TAX_RESIDENCE_REQUIRED ? TAX_RESIDENCE_REQUIRED : `HTTP ${status}: ${String(code)}`;
    }

    test.beforeAll(async () => {
      test.setTimeout(CUT_OFF_SETTING_WAIT_MS + 60000);
      // a customer who may trade in every other respect and has no self-certification, as the case's customer
      probe = await createUser({
        tag: 'tax-residence-gate-probe',
        country: 'CH',
        kycLevel: 50,
        completePersonalData: true,
        language: 'EN',
      });
      await queryRows(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [probe.userDataId]);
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
      probeQuote = { currency: { id: chf.id }, asset: { id: eth.id }, amount: 100 };

      const row = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = $1`, [CUT_OFF_SETTING]);
      previousCutOff = row?.value ?? null;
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
      test.setTimeout(CUT_OFF_SETTING_WAIT_MS + 60000);
      if (previousCutOff === null) await queryRows(`DELETE FROM setting WHERE key = $1`, [CUT_OFF_SETTING]);
      else await queryRows(`UPDATE setting SET value = $1 WHERE key = $2`, [previousCutOff, CUT_OFF_SETTING]);
      if (!probe) return;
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
    // account of the customer before the page asks its quote.
    const GATED_PAGES = [
      {
        name: 'buy',
        path: '/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum',
        quote: '/v1/buy/paymentInfos',
        bankAccount: false,
      },
      {
        name: 'buy info',
        path: '/buy/info?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum',
        quote: '/v1/buy/paymentInfos',
        bankAccount: false,
      },
      {
        name: 'sell',
        path: '/sell?asset-in=ETH&asset-out=CHF&amount-in=0.1&blockchain=Ethereum',
        quote: '/v1/sell/paymentInfos',
        bankAccount: true,
      },
      {
        name: 'sell info',
        path: `/sell/info?asset-in=ETH&asset-out=CHF&amount-in=0.1&bank-account=${encodeURIComponent(TEST_IBAN)}`,
        quote: '/v1/sell/paymentInfos',
        bankAccount: true,
      },
      {
        name: 'swap',
        path: '/swap?asset-in=ETH&asset-out=USDT&blockchain=Ethereum&amount-in=0.1',
        quote: '/v1/swap/paymentInfos',
        bankAccount: false,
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
        await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });
        await expect(countryField(page, 1)).toBeVisible();
        const step = await waitForMatchingRow<{ status: string }>(
          `SELECT status FROM kyc_step WHERE "userDataId" = $1 AND name = 'TaxResidence' ORDER BY id DESC LIMIT 1`,
          [user.userDataId],
          (row) => row.status === 'InProgress',
          30000,
        );
        expect(step.status).toBe('InProgress');
      });
    }

    // The order forms of the Safe (deposit, withdrawal, swap) show the same hint from the same answer (useOrder). No
    // API can give that answer today: the product switch `custody` is off in every environment file of DFXswiss/backend
    // (src/config/environments/loc.ts, dev.ts, stg.ts and prd.ts), so the API mounts no custody route, the Safe shows
    // its error hint instead of its order forms (account.spec.ts, "/safe shows the error hint while the custody routes
    // are not mounted") and no order of the Safe reaches a quote. The switch is compiled into the API image and is no
    // setting scripts/up.sh could change. Until an API with custody on exists, the Safe's hint is covered by
    // src/__tests__/order.hook.test.ts and the cases 25 to 27 of e2e/kyc-tax-residence.spec.ts, which answer the order
    // with a synthetic TaxResidenceRequired.
    test.fixme('an order of the Safe without the self-certification shows the hint, and Declare tax residence opens the step', async () => {
      // needs the custody routes of the API (product switch `custody` of DFXswiss/backend), see above
    });
  });
});
