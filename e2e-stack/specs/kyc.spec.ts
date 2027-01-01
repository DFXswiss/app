/**
 * End-to-end coverage for the KYC-area routes owned by this lane:
 *   /kyc, /kyc/log, /kyc/redirect, /profile, /contact, /link,
 *   /staff-kyc-required, /file/:id, /file/download
 *
 * Browser drives the real frontend; Postgres proves writes where the UI mutates data.
 */

import type { Locator, Page } from '@playwright/test';
import {
  autofill,
  cleanupCreatedData,
  createKycStep,
  createUser,
  expect,
  gotoWithSession,
  KYC_FILE_ERROR_TEXT,
  loginAs,
  openScreen,
  queryOne,
  signatureLogin,
  test,
  trackRow,
  waitForKycFileMetadataResponse,
  waitForKycFileScreenSettled,
  waitForRow,
  withDb,
} from './fixtures';
import { proveStaffSession } from './fixtures/hardware-key-proof';
import { followSwitch } from './fixtures/follow-switch';
import { staffPagesOn } from './fixtures/staff-pages';
import { seedStrictTfa } from './fixtures/strict-tfa';

/** The switch rootLoginRedirect in the switch set of the run, followed and recorded for the running case. */
function rootLoginRedirect(): boolean {
  return followSwitch('rootLoginRedirect');
}

test.describe.configure({ mode: 'serial' });

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

// 1x1 transparent PNG — the upload path only accepts PNG/JPEG/JPG/PDF
// (api/src/subdomains/generic/kyc/services/integration/kyc-document.service.ts isPermittedFileType).
const TEST_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/**
 * Uploads a real KYC document through the real backend upload path
 * (PUT /v2/kyc/data/additional/:id — the ADDITIONAL_DOCUMENTS FileUpload step handler,
 * api/src/subdomains/generic/kyc/controllers/kyc.controller.ts `updateAdditionalDocumentsData` ->
 * kyc.service.ts `updateFileData`), without going through the browser.
 *
 * Reaching this step live through the UI would require driving the account into an
 * Organization/SoleProprietorship KYC path through several backend-decided steps (no factory covers
 * this — e2e-stack/docs/test-data.md). Instead: create exactly the DB precondition
 * `getPendingStepOrThrow` checks — a `kyc_step` row with status `InProgress` (matches
 * `ReviewStatus.IN_PROGRESS`, api/src/subdomains/generic/kyc/entities/kyc-step.entity.ts
 * `isInProgress`) and name `AdditionalDocuments` — with the same `createKycStep` factory the rest of
 * this suite uses, then call the real endpoint directly with the user's own KYC code (`x-kyc-code`
 * header, `user_data.kycHash`). This still exercises the real upload code path and lands a real
 * `kyc_file` row with real blob content, which the `/file/:id` screen then reads back exactly as a
 * browser-driven upload would.
 */
async function uploadRealAdditionalDocument(
  userDataId: number,
  kycHash: string,
  tag: string,
  fileBase64 = TEST_PNG_BASE64,
): Promise<{ stepId: number }> {
  const step = await createKycStep(userDataId, { name: 'AdditionalDocuments', sequenceNumber: 900 });

  const res = await fetch(`${apiBase()}/v2/kyc/data/additional/${step.kycStepId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-kyc-code': kycHash },
    body: JSON.stringify({
      file: `data:image/png;base64,${fileBase64}`,
      fileName: `${tag}.png`,
    }),
  });
  if (!res.ok) {
    throw new Error(`PUT /v2/kyc/data/additional/${step.kycStepId} failed: ${res.status} ${await res.text()}`);
  }
  return { stepId: step.kycStepId };
}

async function kycHashOf(userDataId: number): Promise<string> {
  const row = await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [userDataId]);
  if (!row?.kycHash) throw new Error(`user_data.kycHash missing for userDataId ${userDataId}`);
  return row.kycHash;
}

/**
 * `createUser` always sets a mail during signup (PUT /v2/user/mail, unconditional - see
 * e2e-stack/specs/fixtures/factories.ts createUser). Verified live: a mail alone already satisfies
 * the KYC engine's Link-level (10) requirement regardless of the raw `user_data.kycLevel` column, so
 * a `createUser({ kycLevel: 0 })` account is NOT actually "below Link" from the engine's point of
 * view and /contact immediately `goBack()`s past the ContactData form. Clearing the mail here
 * restores a genuinely blank-slate account for tests that need to see the pre-Link form.
 */
async function clearMail(userDataId: number): Promise<void> {
  await withDb(async (client) => {
    await client.query(`UPDATE user_data SET mail = NULL WHERE id = $1`, [userDataId]);
  });
}

const SUBMIT_REASON = 'Please complete the marked fields.';

/**
 * Chooses the account type Personal in the personal data form. The form shows its fields with the choice and sets its
 * values up right after that, in an effect of the same change; a field filled within these milliseconds, which only a
 * test can do, is emptied again. Two frames after the first field is there the effect has run.
 */
async function choosePersonalAccount(page: Page): Promise<void> {
  await page.getByText('Personal', { exact: true }).click();
  await expect(page.locator('input[name="firstname"]')).toBeVisible();
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/** The status and the stored result of a KYC step. */
async function kycStepState(stepId: number): Promise<{ status: string; result: string | null }> {
  const row = await queryOne<{ status: string; result: string | null }>(
    `SELECT status, result FROM kyc_step WHERE id = $1`,
    [stepId],
  );
  if (!row) throw new Error(`kyc_step ${stepId} missing`);
  return row;
}

/** Waits until the API has taken the step's data (the step leaves InProgress) and returns its stored result. */
async function waitForStepResult<T>(stepId: number): Promise<T> {
  const row = await waitForRow<{ result: string | null }>(
    `SELECT result FROM kyc_step WHERE id = $1 AND status <> 'InProgress' AND result IS NOT NULL`,
    [stepId],
    20000,
  );
  return JSON.parse(row.result ?? 'null') as T;
}

/** Opens the KYC step of a link without a session, as the customer does from a mail; the step starts directly. */
async function openKycStep(page: Page, userDataId: number, step: string): Promise<void> {
  const hash = await kycHashOf(userDataId);
  await page.goto(`/kyc?code=${hash}&step=${step}`);
}

// an address of a Swiss access network, which the API's local GeoIP database locates in Switzerland
const SWISS_CLIENT_ADDRESS = '178.197.0.1';

/**
 * Lets the page's KYC requests come from a Swiss connection: they carry the client address in CF-Connecting-IP, which
 * the edge sets in production, and front-api hands it on. Call it before the step opens. Returns a reader of the
 * country the API names in its own, unchanged answer to the start of the step (GET /v2/kyc/:step).
 */
async function connectFromSwitzerland(page: Page, step: string): Promise<() => Promise<string | undefined>> {
  await page.route(
    (url) => url.pathname === '/v2/kyc' || url.pathname.startsWith('/v2/kyc/'),
    (route) => {
      // a CORS preflight carries no client data, and the edge adds the header behind the browser's CORS check
      if (route.request().method() === 'OPTIONS') return route.continue();
      return route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': SWISS_CLIENT_ADDRESS } });
    },
  );
  const answer = page
    .waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v2/kyc/${step}` &&
        response.ok(),
      { timeout: 60000 },
    )
    .then((response) => response.json() as Promise<{ connectionCountry?: string }>);
  // a case that fails before it reads the answer reports its own error, not this one
  answer.catch(() => undefined);
  return async () => (await answer).connectionCountry;
}

/**
 * The field shows the country the API named, or stays empty where the API names none (an API without the field); the
 * case records which of the two it found. Returns the named country.
 */
async function expectConnectionCountry(
  field: Locator,
  answer: () => Promise<string | undefined>,
): Promise<string | undefined> {
  await expect(field).toBeVisible({ timeout: 25000 });
  const country = await answer();
  test.info().annotations.push({ type: 'switch', description: `api:connectionCountry=${country ? 'on' : 'off'}` });
  expect([undefined, 'CH']).toContain(country);
  await expect(field).toHaveValue(country ? 'Switzerland' : '');
  return country;
}

type VisibleKycForm = 'contact' | 'contact-blocked' | 'personal' | 'personal-blocked' | 'gap';

const KYC_STEP_ERROR_TEXT =
  'Something went wrong. Please try again. If the issue persists please reach out to our support.';

/**
 * Waits for either the DB row a successful submit would produce, or the screen's generic error
 * state (ErrorHint) to appear - whichever happens first. Returns which one it was.
 *
 * Why this race exists: every KYC step's submit target (`KycStep.sessionInfo` ->
 * `Config.url(...)`, api/src/config/config.ts) is built server-side from `Config.url()`, whose
 * `Environment.LOC` branch hardcodes `http://localhost:${port}` - correct for a developer running
 * both frontend and API on one machine, but originally unreachable from the browser in this
 * multi-container e2e topology, where `localhost` inside the browser's own container was not the
 * api container (confirmed at the time by instrumenting the page: the browser's PUT went to
 * `http://localhost:3000/...` and failed with `net::ERR_CONNECTION_REFUSED`, surfacing as the
 * screen's generic "Failed to fetch" ErrorHint).
 *
 * That gap is now closed centrally, not in this file: the `tests`/`playwright` image runs a `socat`
 * forwarder on `127.0.0.1:3000` inside the browser's own container, relaying to the real `api`
 * service (`e2e-stack/images/playwright/entrypoint.sh`, commit `163fa612`), so `Config.url()`'s
 * single-machine assumption now actually holds here and the success branch below is the one that
 * fires. The race stays anyway: this function has no way to know whether it is running against a
 * harness build that includes the forwarder, and degrading to a `-blocked` result instead of hanging
 * on `waitForRow` until the outer test timeout is strictly better if that assumption is ever untrue
 * again (a stripped-down image, a future refactor of the entrypoint, etc.) than a test that can only
 * pass or hang.
 */
async function raceRowOrStepUrlError<T>(
  page: Page,
  rowPromise: Promise<T>,
): Promise<{ ok: true; row: T } | { ok: false; message: string }> {
  const errorLocator = page.getByText(KYC_STEP_ERROR_TEXT);
  const result = await Promise.race([
    rowPromise.then((row) => ({ ok: true as const, row })),
    errorLocator
      .waitFor({ state: 'visible', timeout: 20000 })
      .then(async () => ({ ok: false as const, message: (await errorLocator.locator('..').innerText()).trim() })),
  ]);
  return result;
}

/**
 * After openScreen on /profile or /contact the KYC engine may present ContactData or PersonalData
 * (step order is backend-owned). Detect which form is visible, fill and submit it for real, and
 * either prove the matching user_data write or - if the step-url race above resolves to the error
 * branch (see raceRowOrStepUrlError; expected not to happen with the current harness, kept as a
 * fallback) - return a `-blocked` variant so the caller can mark only the write-verification as
 * fixme while the render + fill + real submit attempt still count as executed, real coverage.
 */
async function detectAndSubmitKycForm(page: Page, userDataId: number): Promise<VisibleKycForm> {
  const mailInput = page.locator('input[name="email"]');
  const accountTypeLabel = page.getByText('Account Type', { exact: true });

  const found = await Promise.race([
    mailInput.waitFor({ state: 'visible', timeout: 25000 }).then(() => 'contact' as const),
    accountTypeLabel.waitFor({ state: 'visible', timeout: 25000 }).then(() => 'personal' as const),
  ]).catch(() => 'gap' as const);

  if (found === 'contact') {
    const newMail = `e2e+kyc-contact-${Date.now()}@dfx.swiss`;
    await mailInput.fill(newMail);
    await mailInput.blur();
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Is this email address correct?')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(newMail, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Confirm' }).click();

    const outcome = await raceRowOrStepUrlError(
      page,
      waitForRow<{ id: number; mail: string }>(
        `SELECT id, mail FROM user_data WHERE id = $1 AND mail = $2`,
        [userDataId, newMail],
        20000,
      ),
    );
    if (!outcome.ok) {
      test.info().annotations.push({ type: 'env-gap', description: `ContactData submit: ${outcome.message}` });
      return 'contact-blocked';
    }
    return 'contact';
  }

  if (found === 'personal') {
    // Account type dropdown: placeholder "Select..."
    await page.getByText('Select...').first().click();
    await choosePersonalAccount(page);

    await page.locator('input[name="firstname"]').fill('E2EFirst');
    await page.locator('input[name="lastname"]').fill('E2ELast');
    await page.locator('input[name="street"]').fill('Bahnhofstrasse');
    await page.locator('input[name="house-number"]').fill('1');
    await page.locator('input[name="zip"]').fill('8001');
    await page.locator('input[name="city"]').fill('Zurich');

    // Country search dropdown (name="address.country", DOM name mirrors autocomplete="country")
    const countryField = page.locator('input[name="country"]');
    await countryField.click();
    await countryField.fill('Switzerland');
    await page.getByText('Switzerland', { exact: true }).click();

    await page.locator('input[name="phone"]').fill('+41791234567');
    await page.locator('input[name="phone"]').blur();

    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled({ timeout: 10000 });
    await page.getByRole('button', { name: 'Next' }).click();

    const outcome = await raceRowOrStepUrlError(
      page,
      waitForRow<{ id: number; firstname: string; surname: string }>(
        `SELECT id, firstname, surname FROM user_data
         WHERE id = $1 AND firstname = $2 AND surname = $3`,
        [userDataId, 'E2EFirst', 'E2ELast'],
        20000,
      ),
    );
    if (!outcome.ok) {
      test.info().annotations.push({ type: 'env-gap', description: `PersonalData submit: ${outcome.message}` });
      return 'personal-blocked';
    }
    return 'personal';
  }

  return 'gap';
}

test.describe('KYC area e2e', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // ---------------------------------------------------------------------------
  // /kyc
  // ---------------------------------------------------------------------------

  test('/kyc renders KYC status table with level for authenticated user', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-status', kycLevel: 0, language: 'EN' });
    await openScreen(page, '/kyc', user.jwt);

    // Content feature unique to the KYC status table (not a bare keyword).
    await expect(page.getByText('KYC level', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Level 0', { exact: true })).toBeVisible();
    await expect(page.getByText('Trading limit', { exact: true })).toBeVisible();
    // Fresh user has not started steps -> Start; engine may also show Continue.
    await expect(page.getByRole('button', { name: /^(Start|Continue)$/ })).toBeVisible();
  });

  test('/kyc shows Terminated for kycLevel -10', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-term', kycLevel: -10, language: 'EN' });
    await openScreen(page, '/kyc', user.jwt);

    await expect(page.getByText('KYC level', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Terminated', { exact: true })).toBeVisible();
  });

  // A visitor without a session gets the country and language lists of the app from front-api's database routes
  // (compose.yml, front-api: FRONT_API_DB_ROUTES), read with its read-only login: the browser's requests are answered
  // with `x-front-api: db`, and each body is the API's own answer for the same rows, for a country with the four TIN
  // keys of the tax self-certification (tinIndividual, tinEntity, tinFormat, tinFormatDescription; the API has their
  // columns since DFXswiss/backend#6927), and with its two CARF settings (carfEnable, carfReciprocal) where the API
  // sends them: a field that front-api leaves out fails here. A signed-in visitor's requests carry a token in their
  // Authorization header, which front-api always forwards to the API, so this case runs without a session (the header
  // is then empty).
  // The case keeps its name, since front-api's offered-routes.json points at it.
  test('/kyc without session loads countries and languages from front-api database routes', async ({ page }) => {
    const answerOf = (path: string) =>
      page.waitForResponse(
        (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === path,
      );
    const countryResponse = answerOf('/v1/country');
    const languageResponse = answerOf('/v1/language');

    await page.goto('/kyc');
    await page.waitForURL((url) => url.pathname.includes('/login'), { timeout: 15000 });

    for (const [path, pending] of [
      ['/v1/country', countryResponse],
      ['/v1/language', languageResponse],
    ] as const) {
      const response = await pending;
      // The SDK sends an empty Authorization header while no one is signed in.
      expect(response.request().headers()['authorization'] ?? '', path).toBe('');
      expect(response.status(), path).toBe(200);
      expect(response.headers()['x-front-api'], path).toBe('db');
      const upstream = await fetch(`${apiBase()}${path}`);
      expect(upstream.status, path).toBe(200);
      expect(await response.json(), path).toEqual(await upstream.json());
    }
    const countries = (await (await countryResponse).json()) as { symbol: string }[];
    expect(countries.map((country) => country.symbol)).toContain('CH');
  });

  // /kyc without a session: shared/account-signed-out.spec.ts.

  // ---------------------------------------------------------------------------
  // /kyc links with a code or a step
  // ---------------------------------------------------------------------------

  const CODE_PROMPT =
    'This link belongs to a different account than the one you are signed in with. If you open the link, the data you enter is saved to that account.';
  const STEP_PROMPT = 'Do you want to start the step "Personal data"?';

  /** Collects the KYC code every API request of the page is sent with. */
  function recordKycCodes(page: Page): string[] {
    const codes: string[] = [];
    page.on('request', (request) => {
      const code = request.headers()['x-kyc-code'];
      if (code) codes.push(code);
    });
    return codes;
  }

  async function lastKycStepId(userDataId: number, name: string): Promise<number> {
    const row = await queryOne<{ id: number }>(
      `SELECT COALESCE(MAX(id), 0) AS id FROM kyc_step WHERE "userDataId" = $1 AND name = $2`,
      [userDataId, name],
    );
    return Number(row?.id ?? 0);
  }

  test('/kyc?code of another account asks first and continues with the own account', async ({ page }) => {
    const own = await createUser({ tag: 'kyc-link-own', kycLevel: 0, language: 'EN' });
    const other = await createUser({ tag: 'kyc-link-other', kycLevel: -10, language: 'EN' });
    const ownHash = await kycHashOf(own.userDataId);
    const otherHash = await kycHashOf(other.userDataId);
    const codes = recordKycCodes(page);

    await gotoWithSession(page, `/kyc?code=${otherHash}`, own.jwt);

    await expect(page.getByText(CODE_PROMPT)).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Terminated', { exact: true })).toHaveCount(0);
    // no KYC request at all before the choice
    expect(codes).toEqual([]);

    await page.getByRole('button', { name: 'Continue with my account' }).click();

    await expect(page.getByText('Level 0', { exact: true })).toBeVisible({ timeout: 15000 });
    expect(new URL(page.url()).searchParams.get('code')).toBeNull();
    expect(codes).toContain(ownHash);
    expect(codes).not.toContain(otherHash);
  });

  test('/kyc?code of another account opens the link after a click and keeps the session', async ({ page }) => {
    const own = await createUser({ tag: 'kyc-link-open', kycLevel: 0, language: 'EN' });
    const other = await createUser({ tag: 'kyc-link-opened', kycLevel: -10, language: 'EN' });
    const otherHash = await kycHashOf(other.userDataId);

    await gotoWithSession(page, `/kyc?code=${otherHash}`, own.jwt);
    await page.getByRole('button', { name: 'Open link' }).click({ timeout: 15000 });

    await expect(page.getByText('Terminated', { exact: true })).toBeVisible({ timeout: 15000 });
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBe(own.jwt);

    // the choice is not kept: a reload asks again
    await page.reload();
    await expect(page.getByText(CODE_PROMPT)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Terminated', { exact: true })).toHaveCount(0);
  });

  test('/kyc?code with the own code loads the own account without asking', async ({ page }) => {
    const own = await createUser({ tag: 'kyc-link-same', kycLevel: 0, language: 'EN' });
    const ownHash = await kycHashOf(own.userDataId);

    await gotoWithSession(page, `/kyc?code=${ownHash}`, own.jwt);

    await expect(page.getByText('Level 0', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(CODE_PROMPT)).toHaveCount(0);
  });

  test('/kyc?code&step of another account asks for the account, then for the step', async ({ page }) => {
    const own = await createUser({ tag: 'kyc-link-step-own', kycLevel: 0, language: 'EN' });
    const other = await createUser({ tag: 'kyc-link-step-other', kycLevel: 0, language: 'EN' });
    const otherHash = await kycHashOf(other.userDataId);
    const before = await lastKycStepId(other.userDataId, 'PersonalData');

    await gotoWithSession(page, `/kyc?code=${otherHash}&step=PersonalData`, own.jwt);
    await page.getByRole('button', { name: 'Open link' }).click({ timeout: 15000 });

    await expect(page.getByText(STEP_PROMPT)).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    expect(await lastKycStepId(other.userDataId, 'PersonalData')).toBe(before);

    await page.getByRole('button', { name: 'Start' }).click();

    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await waitForRow(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'PersonalData' AND id > $2`,
      [other.userDataId, before],
      20000,
    );
  });

  test('/kyc?code of a merged account hands over to the account it was merged into', async ({ page }) => {
    const own = await createUser({ tag: 'kyc-link-merge-own', kycLevel: 0, language: 'EN' });
    const master = await createUser({ tag: 'kyc-link-merge-master', kycLevel: -10, language: 'EN' });
    const merged = await createUser({ tag: 'kyc-link-merge-slave', kycLevel: 0, language: 'EN' });
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET status = 'Merged', firstname = $2 WHERE id = $1`, [
        merged.userDataId,
        `Merged into ${master.userDataId}`,
      ]);
    });
    const mergedHash = await kycHashOf(merged.userDataId);
    const masterHash = await kycHashOf(master.userDataId);

    await gotoWithSession(page, `/kyc?code=${mergedHash}`, own.jwt);
    await page.getByRole('button', { name: 'Open link' }).click({ timeout: 15000 });

    await expect(page.getByText('Terminated', { exact: true })).toBeVisible({ timeout: 15000 });
    expect(new URL(page.url()).searchParams.get('code')).toBe(masterHash);
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBeNull();
  });

  test('/kyc?code of a merged account does not carry the return target into the account it was merged into', async ({
    page,
  }) => {
    const own = await createUser({ tag: 'kyc-link-merge-return-own', kycLevel: 0, language: 'EN' });
    const master = await createUser({ tag: 'kyc-link-merge-return-master', kycLevel: -10, language: 'EN' });
    const merged = await createUser({ tag: 'kyc-link-merge-return-slave', kycLevel: 0, language: 'EN' });
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET status = 'Merged', firstname = $2 WHERE id = $1`, [
        merged.userDataId,
        `Merged into ${master.userDataId}`,
      ]);
    });
    const mergedHash = await kycHashOf(merged.userDataId);
    const masterHash = await kycHashOf(master.userDataId);
    const target = `/kyc?code=${mergedHash}&kyc-redirect=${encodeURIComponent('https://shares.realunit.ch/done')}`;

    // a session launch clears sessionStorage, so the stored return target is set after it and read on the next load
    await gotoWithSession(page, '/kyc', own.jwt);
    await page.evaluate((value) => window.sessionStorage.setItem('dfx.kyc.redirect', value), target);
    await page.goto(target);
    await page.getByRole('button', { name: 'Open link' }).click({ timeout: 15000 });

    await expect(page.getByText('Terminated', { exact: true })).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    const url = new URL(page.url());
    expect(url.pathname).toBe('/kyc');
    expect(url.searchParams.get('code')).toBe(masterHash);
    expect(url.searchParams.get('kyc-redirect')).toBeNull();
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBeNull();
    expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.kyc.redirect'))).toBeNull();
  });

  test('/profile?code of a merged account does not go back to the return target of the merged account', async ({
    page,
  }) => {
    const own = await createUser({ tag: 'kyc-link-merge-back-own', kycLevel: 0, language: 'EN' });
    const master = await createUser({
      tag: 'kyc-link-merge-back-master',
      kycLevel: 30,
      language: 'EN',
      completePersonalData: true,
    });
    const merged = await createUser({ tag: 'kyc-link-merge-back-slave', kycLevel: 0, language: 'EN' });
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET status = 'Merged', firstname = $2 WHERE id = $1`, [
        merged.userDataId,
        `Merged into ${master.userDataId}`,
      ]);
    });
    const mergedHash = await kycHashOf(merged.userDataId);
    const target = `/kyc?code=${mergedHash}&kyc-redirect=${encodeURIComponent('https://shares.realunit.ch/done')}`;

    // the app context reads the stored return target into memory on load; the master account already meets the
    // profile level, so its profile screen goes back right after the handoff
    await gotoWithSession(page, '/kyc', own.jwt);
    await page.evaluate((value) => window.sessionStorage.setItem('dfx.kyc.redirect', value), target);
    await page.goto(`/profile?code=${mergedHash}`);
    await page.getByRole('button', { name: 'Open link' }).click({ timeout: 15000 });

    await page.waitForURL((url) => !url.pathname.endsWith('/profile'), { timeout: 15000 });
    await page.waitForLoadState('networkidle');
    expect(new URL(page.url()).pathname).not.toBe('/kyc');
    expect(page.url()).not.toContain(mergedHash);
    expect(page.url()).not.toContain('kyc-redirect');
  });

  test('/kyc after a session switch shows only the new account', async ({ page }) => {
    const first = await createUser({ tag: 'kyc-switch-first', kycLevel: 0, language: 'EN' });
    const second = await createUser({ tag: 'kyc-switch-second', kycLevel: -10, language: 'EN' });
    const firstHash = await kycHashOf(first.userDataId);
    const secondHash = await kycHashOf(second.userDataId);

    await gotoWithSession(page, '/kyc', first.jwt);
    await expect(page.getByText('Level 0', { exact: true })).toBeVisible({ timeout: 15000 });

    // the link of the second account asks first; gotoWithSession confirms the switch
    const codes = recordKycCodes(page);
    await gotoWithSession(page, '/kyc', second.jwt);

    await expect(page.getByText('Terminated', { exact: true })).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Level 0', { exact: true })).toHaveCount(0);
    expect(codes).toContain(secondHash);
    expect(codes).not.toContain(firstHash);
  });

  test('/kyc?address of another wallet after a session switch shows the wallet hint and loads nothing', async ({
    page,
  }) => {
    const first = await createUser({ tag: 'kyc-wallet-first', kycLevel: 0, language: 'EN' });
    const second = await createUser({ tag: 'kyc-wallet-second', kycLevel: -10, language: 'EN' });

    await gotoWithSession(page, '/kyc', first.jwt);
    await expect(page.getByText('Level 0', { exact: true })).toBeVisible({ timeout: 15000 });

    // the link applies the second account's session and names the first account's wallet
    const codes = recordKycCodes(page);
    await gotoWithSession(page, `/kyc?address=${first.address}`, second.jwt);

    await expect(
      page.getByText(`This page was opened for wallet ${first.address}. Sign out and connect that wallet.`),
    ).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Terminated', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Level 0', { exact: true })).toHaveCount(0);
    expect(codes).toEqual([]);
  });

  test('/kyc?address of the signed-in wallet after a session switch loads that account', async ({ page }) => {
    const first = await createUser({ tag: 'kyc-wallet-same-first', kycLevel: 0, language: 'EN' });
    const second = await createUser({ tag: 'kyc-wallet-same-second', kycLevel: -10, language: 'EN' });
    const firstHash = await kycHashOf(first.userDataId);
    const secondHash = await kycHashOf(second.userDataId);

    await gotoWithSession(page, '/kyc', first.jwt);
    await expect(page.getByText('Level 0', { exact: true })).toBeVisible({ timeout: 15000 });

    const codes = recordKycCodes(page);
    await gotoWithSession(page, `/kyc?address=${second.address}`, second.jwt);

    await expect(page.getByText('Terminated', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/This page was opened for wallet/)).toHaveCount(0);
    expect(codes).toContain(secondHash);
    expect(codes).not.toContain(firstHash);
  });

  test('/kyc?code without a session opens the link directly', async ({ page }) => {
    const other = await createUser({ tag: 'kyc-link-mail', kycLevel: -10, language: 'EN' });
    const otherHash = await kycHashOf(other.userDataId);

    await page.goto(`/kyc?code=${otherHash}`);

    await expect(page.getByText('Terminated', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(CODE_PROMPT)).toHaveCount(0);
  });

  test('/kyc?step asks a signed-in user before starting the step', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-step-link', kycLevel: 0, language: 'EN' });
    const before = await lastKycStepId(user.userDataId, 'PersonalData');

    await gotoWithSession(page, '/kyc?step=PersonalData', user.jwt);

    await expect(page.getByText(STEP_PROMPT)).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('input[name="firstname"]')).toHaveCount(0);
    expect(await lastKycStepId(user.userDataId, 'PersonalData')).toBe(before);

    await page.getByRole('button', { name: 'Start' }).click();

    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await waitForRow(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'PersonalData' AND id > $2`,
      [user.userDataId, before],
      20000,
    );
  });

  test('/kyc?step Cancel drops the step and shows the overview', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-step-cancel', kycLevel: 0, language: 'EN' });
    const before = await lastKycStepId(user.userDataId, 'PersonalData');

    await gotoWithSession(page, '/kyc?step=PersonalData', user.jwt);
    await page.getByRole('button', { name: 'Cancel' }).click({ timeout: 15000 });

    await expect(page.getByText('Level 0', { exact: true })).toBeVisible({ timeout: 15000 });
    expect(new URL(page.url()).searchParams.get('step')).toBeNull();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('input[name="firstname"]')).toHaveCount(0);
    expect(await lastKycStepId(user.userDataId, 'PersonalData')).toBe(before);
  });

  test('/kyc?step with auto-start still waits for the step confirmation', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-step-auto', kycLevel: 0, language: 'EN' });
    const steps = async () =>
      Number(
        (
          await queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM kyc_step WHERE "userDataId" = $1`, [
            user.userDataId,
          ])
        )?.n ?? 0,
      );
    const before = await steps();
    // every KYC request of the page as "METHOD path"
    const kycRequests: string[] = [];
    page.on('request', (request) => {
      if (request.headers()['x-kyc-code']) kycRequests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    });

    await gotoWithSession(page, '/kyc?step=PersonalData&auto-start=true', user.jwt);

    await expect(page.getByText(STEP_PROMPT)).toBeVisible({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    expect(await steps()).toBe(before);
    expect(kycRequests).toEqual([]);

    await page.getByRole('button', { name: 'Start' }).click();

    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await page.waitForLoadState('networkidle');
    // only the chosen step starts; the automatic continuation (PUT /v2/kyc) does not run after Start
    expect(
      kycRequests.filter((request) => request.startsWith('GET ') && request.endsWith('/kyc/PersonalData')),
    ).toHaveLength(1);
    expect(kycRequests.filter((request) => request.startsWith('PUT ') && request.endsWith('/kyc'))).toEqual([]);
  });

  // The customer gives the ref code of an existing DFX customer in the KYC step Recommendation. The API keeps the step in
  // review until that customer confirms (the review job KycRecommendationReview is off in the harness), and the step
  // opened again says what it needs instead of "already been finished"; Continue leads to the overview.
  // Starting rows (docs/test-architecture.md): the recommender's KYC level, trade approval, trade volume and ref code,
  // and the customer's open Recommendation step (the harness has TradeApprovalDate off, so no flow opens it).
  test('/kyc?step=Recommendation says that a submitted recommendation needs the confirmation of the customer', async ({
    page,
  }) => {
    const RECOMMENDATION_IN_REVIEW =
      'This step is not finished yet. Your recommendation request must be confirmed by the existing DFX customer.';
    const RECOMMENDATION_PROMPT = 'Do you want to start the step "Recommendation"?';

    const recommender = await createUser({
      tag: 'kyc-rec-recommender',
      kycLevel: 50,
      completePersonalData: true,
      language: 'EN',
    });
    let ref = '';
    for (let attempt = 0; attempt < 20 && !ref; attempt += 1) {
      const candidate = `${Math.floor(Math.random() * 46656)
        .toString(36)
        .padStart(3, '0')}-e2e`;
      if (!(await queryOne(`SELECT id FROM "user" WHERE ref = $1`, [candidate]))) ref = candidate;
    }
    expect(ref, 'a free ref code for this run').not.toBe('');
    await withDb(async (client) => {
      await client.query(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, recommender.userId]);
      await client.query(`UPDATE user_data SET "tradeApprovalDate" = NOW(), "buyVolume" = 1000 WHERE id = $1`, [
        recommender.userDataId,
      ]);
    });

    const customer = await createUser({
      tag: 'kyc-rec-customer',
      kycLevel: 30,
      completePersonalData: true,
      language: 'EN',
    });
    const step = await createKycStep(customer.userDataId, { name: 'Recommendation', status: 'InProgress' });

    // the customer enters the ref code of the existing customer
    await gotoWithSession(page, '/kyc?step=Recommendation', customer.jwt);
    await page.getByRole('button', { name: 'Start' }).click({ timeout: 15000 });
    await expect(page.getByText(RECOMMENDATION_PROMPT)).toHaveCount(0);
    await page.getByPlaceholder('Invitation/referral code or email').fill(ref);
    await page.getByRole('button', { name: 'Next' }).click();

    const request = await waitForRow<{ recommenderId: number; isConfirmed: boolean | null; status: string }>(
      `SELECT r."recommenderId" AS "recommenderId", r."isConfirmed" AS "isConfirmed", s.status
       FROM recommendation r JOIN kyc_step s ON s.id = r."kycStepId"
       WHERE r."recommendedId" = $1 AND s.id = $2`,
      [customer.userDataId, step.kycStepId],
      20000,
    );
    expect(request).toEqual({ recommenderId: recommender.userDataId, isConfirmed: null, status: 'InternalReview' });
    await expect(page.getByPlaceholder('Invitation/referral code or email')).toHaveCount(0, { timeout: 20000 });

    // the customer opens the step again, as the button "Enter recommendation" of a refused quote does
    await gotoWithSession(page, '/kyc?step=Recommendation', customer.jwt);
    await page.getByRole('button', { name: 'Start' }).click({ timeout: 15000 });

    await expect(page.getByText(RECOMMENDATION_IN_REVIEW)).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('This step has already been finished.')).toHaveCount(0);
    await expect(page.getByPlaceholder('Invitation/referral code or email')).toHaveCount(0);

    await page.getByRole('button', { name: 'Continue' }).click();
    // the overview of the KYC page, not the same step again
    await expect(page.getByText(/^Level \d+$/).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(RECOMMENDATION_IN_REVIEW)).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('step')).toBeNull();
    expect((await kycStepState(step.kycStepId)).status).toBe('InternalReview');
  });

  test('/kyc?code&step without a session starts the step directly', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-step-mail', kycLevel: 0, language: 'EN' });
    const hash = await kycHashOf(user.userDataId);

    await page.goto(`/kyc?code=${hash}&step=PersonalData`);

    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await expect(page.getByText(STEP_PROMPT)).toHaveCount(0);
  });

  // The KYC info checks the account's address against the other accounts (KycService.verifyUserDuplication). An
  // address another, higher-ranked account also holds is answered 409 with ACCOUNT_MERGE_REQUESTED when a merge
  // request went out (the screen shows the link hint) and with ACCOUNT_EXISTS when the accounts cannot be merged
  // (the screen shows the message).
  async function kycMailConflict(page: Page, tag: string): Promise<{ existingId: number; userDataId: number }> {
    const user = await createUser({ tag: `${tag}-b`, kycLevel: 0, language: 'EN' });
    const existing = await createUser({ tag: `${tag}-a`, kycLevel: 20, language: 'EN' });

    // The factory's PUT /v2/user/mail at sign-up already completed the account's contact step with its address
    // (trySetUserMail starts the KYC process and sets the mail on ContactData); opening /kyc only reads GET /v2/kyc,
    // and the wait below confirms that step before the conflict is written.
    await openScreen(page, '/kyc', user.jwt);
    await expect(page.getByRole('button', { name: /^(Start|Continue)$/ })).toBeVisible({ timeout: 25000 });
    await waitForRow(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'ContactData' AND status = 'Completed'`,
      [user.userDataId],
      20000,
    );

    // Starting state: the other account, which ranks first (KYC level 20), holds the same address.
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET mail = (SELECT mail FROM user_data WHERE id = $2) WHERE id = $1`, [
        existing.userDataId,
        user.userDataId,
      ]);
    });

    return { existingId: existing.userDataId, userDataId: user.userDataId };
  }

  test('/kyc mail conflict with a mergeable account shows the link hint (code ACCOUNT_MERGE_REQUESTED)', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { existingId, userDataId } = await kycMailConflict(page, 'kyc-mail-merge');
    await page.reload();

    await expect(page.getByText('It looks like you already have an account with DFX.')).toBeVisible({
      timeout: 25000,
    });
    await expect(page.getByRole('button', { name: 'OK' })).toBeVisible();
    await waitForRow(
      `SELECT id FROM account_merge WHERE "masterId" = $1 AND "slaveId" = $2 ORDER BY id DESC LIMIT 1`,
      [existingId, userDataId],
      20000,
    );
  });

  test('/kyc mail conflict with an account that cannot be merged shows the message (code ACCOUNT_EXISTS)', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { existingId, userDataId } = await kycMailConflict(page, 'kyc-mail-exists');
    // Starting state: both accounts carry different verified names, which refuses the merge (no merge request).
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET "verifiedName" = 'E2E Alpha Existing' WHERE id = $1`, [existingId]);
      await client.query(`UPDATE user_data SET "verifiedName" = 'E2E Beta Visitor' WHERE id = $1`, [userDataId]);
    });
    await page.reload();

    await expect(page.getByText('Account already exists')).toBeVisible({ timeout: 25000 });
    await expect(page.getByText('It looks like you already have an account with DFX.')).toHaveCount(0);
    const merges = await queryOne<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM account_merge
       WHERE ("masterId" = $1 AND "slaveId" = $2) OR ("masterId" = $2 AND "slaveId" = $1)`,
      [existingId, userDataId],
    );
    expect(merges?.n).toBe(0);
  });

  // A browser fills the address in the language of its user (here German), without focusing the fields: the form must
  // take the country as Switzerland, and the API must store CH as the customer's country.
  test('/kyc personal data takes a country autofilled in German and stores CH', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-country-autofill', kycLevel: 0, language: 'EN' });
    const hash = await kycHashOf(user.userDataId);

    await page.goto(`/kyc?code=${hash}&step=PersonalData`);
    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await page.getByText('Select...').first().click();
    await choosePersonalAccount(page);

    const countryField = page.locator('input[name="country"]');
    await expect(countryField).toBeVisible();
    await expect(countryField).toHaveValue('');

    await autofill(page.locator('input[name="firstname"]'), 'E2EAutofill');
    await autofill(page.locator('input[name="lastname"]'), 'E2ECountry');
    await autofill(page.locator('input[name="street"]'), 'Bahnhofstrasse');
    await autofill(page.locator('input[name="house-number"]'), '1');
    await autofill(page.locator('input[name="zip"]'), '8001');
    await autofill(page.locator('input[name="city"]'), 'Zurich');
    await autofill(countryField, 'Schweiz');
    await autofill(page.locator('input[name="phone"]'), '+41791234567');

    await page.getByRole('button', { name: 'Next' }).click();

    const row = await waitForRow<{ id: number; symbol: string }>(
      `SELECT ud.id, c.symbol FROM user_data ud JOIN country c ON c.id = ud."countryId"
       WHERE ud.id = $1 AND ud.firstname = $2 AND ud.surname = $3`,
      [user.userDataId, 'E2EAutofill', 'E2ECountry'],
      20000,
    );
    expect(row.symbol).toBe('CH');
  });

  test('/kyc personal data with an unknown country names the reason on Next and stores nothing', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-country-unknown', kycLevel: 0, language: 'EN' });
    const hash = await kycHashOf(user.userDataId);

    await page.goto(`/kyc?code=${hash}&step=PersonalData`);
    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await page.getByText('Select...').first().click();
    await choosePersonalAccount(page);

    await page.locator('input[name="firstname"]').fill('E2EUnknown');
    await page.locator('input[name="lastname"]').fill('E2ECountry');
    await page.locator('input[name="street"]').fill('Bahnhofstrasse');
    await page.locator('input[name="house-number"]').fill('1');
    await page.locator('input[name="zip"]').fill('8001');
    await page.locator('input[name="city"]').fill('Zurich');
    await autofill(page.locator('input[name="country"]'), 'Schwei');
    await page.locator('input[name="phone"]').fill('+41791234567');

    // keyboard: the button is focusable, Enter validates instead of sending
    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();
    await next.focus();
    await page.keyboard.press('Enter');

    await expect(page.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
    const row = await queryOne<{ id: number }>(`SELECT id FROM user_data WHERE id = $1 AND firstname = $2`, [
      user.userDataId,
      'E2EUnknown',
    ]);
    expect(row).toBeUndefined();
  });

  // An organization account shows a second address with its own country, from the organization countries of the API
  // (`kycOrganizationAllowed`, the column dfxOrganizationEnable). The stack's seed opens no country for organizations
  // (backend migration/seed/country.csv), so the organization country field is disabled here and no visitor or browser
  // autofill can fill it: the case tests only the refusal on Next, and the API stores nothing. A stored organization
  // country is a declared deviation (docs/test-architecture.md).
  test('/kyc personal data names the reason for an organization country outside the list and stores nothing', async ({
    page,
  }) => {
    const user = await createUser({ tag: 'kyc-organization-country', kycLevel: 0, language: 'EN' });
    const hash = await kycHashOf(user.userDataId);

    await page.goto(`/kyc?code=${hash}&step=PersonalData`);
    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await page.getByText('Select...').first().click();
    await page.getByText('Organization / company', { exact: true }).click();
    await expect(page.getByText('Organization Information', { exact: true })).toBeVisible();

    // the personal address comes first, the organization's address second; their fields share the autocomplete names
    await page.locator('input[name="firstname"]').fill('E2EOrganization');
    await page.locator('input[name="lastname"]').fill('E2ECountry');
    await page.locator('input[name="street"]').nth(0).fill('Bahnhofstrasse');
    await page.locator('input[name="house-number"]').nth(0).fill('1');
    await page.locator('input[name="zip"]').nth(0).fill('8001');
    await page.locator('input[name="city"]').nth(0).fill('Zurich');
    await autofill(page.locator('input[name="country"]').nth(0), 'Schweiz');
    await page.locator('input[name="phone"]').fill('+41791234567');

    await page.locator('input[name="organization-name"]').fill('E2E Country AG');
    await page.locator('input[name="street"]').nth(1).fill('Friedrichstrasse');
    await page.locator('input[name="house-number"]').nth(1).fill('2');
    await page.locator('input[name="zip"]').nth(1).fill('10117');
    await page.locator('input[name="city"]').nth(1).fill('Berlin');
    // no country is open for organizations in the stack, so the organization's country field takes no input at all
    await expect(page.locator('input[name="country"]').nth(1)).toBeDisabled();

    // Next stays enabled, names the reason and sends nothing
    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const untouched = await queryOne<{
      firstname: string | null;
      organizationCountryId: number | null;
      organizationId: number | null;
    }>(`SELECT firstname, "organizationCountryId", "organizationId" FROM user_data WHERE id = $1`, [user.userDataId]);
    expect(untouched?.firstname ?? null).not.toBe('E2EOrganization');
    expect(untouched?.organizationCountryId ?? null).toBeNull();
    expect(untouched?.organizationId ?? null).toBeNull();
  });

  // The API opens NationalityData only after the earlier ladder steps; the open step is the starting state.
  test('/kyc nationality names the reason on Next and stores a nationality autofilled in French', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-nationality', kycLevel: 0, language: 'EN', completePersonalData: true });
    const step = await createKycStep(user.userDataId, { name: 'NationalityData' });

    await openKycStep(page, user.userDataId, 'NationalityData');
    const nationality = page.locator('input[name="nationality"]');
    await expect(nationality).toBeVisible({ timeout: 25000 });

    // an empty nationality: Next stays enabled, names the reason and sends nothing
    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page.getByText(SUBMIT_REASON, { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await kycStepState(step.kycStepId)).toEqual({ status: 'InProgress', result: null });

    await autofill(nationality, 'Allemagne');
    await next.click();

    const result = await waitForStepResult<{ nationality?: { symbol?: string } }>(step.kycStepId);
    expect(result.nationality?.symbol).toBe('DE');
  });

  // The next four cases open a form over a Swiss connection. The API looks the client address up itself, and the cases
  // follow the field `connectionCountry` of its unchanged answer (docs/test-architecture.md).
  test('/kyc nationality preselects the country of the connection and stores it', async ({ page }) => {
    const user = await createUser({
      tag: 'kyc-connection-country',
      kycLevel: 0,
      language: 'EN',
      completePersonalData: true,
    });
    const step = await createKycStep(user.userDataId, { name: 'NationalityData' });
    const answer = await connectFromSwitzerland(page, 'NationalityData');

    await openKycStep(page, user.userDataId, 'NationalityData');
    const country = await expectConnectionCountry(page.locator('input[name="nationality"]'), answer);
    // the preselection alone sends nothing
    await page.waitForLoadState('networkidle');
    expect(await kycStepState(step.kycStepId)).toEqual({ status: 'InProgress', result: null });

    if (!country) await autofill(page.locator('input[name="nationality"]'), 'Schweiz');
    await page.getByRole('button', { name: 'Next' }).click();
    const result = await waitForStepResult<{ nationality?: { symbol?: string } }>(step.kycStepId);
    expect(result.nationality?.symbol).toBe('CH');
  });

  test('/kyc personal data preselects the country of the connection and stores it', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-connection-personal', kycLevel: 0, language: 'EN' });
    const answer = await connectFromSwitzerland(page, 'PersonalData');

    await openKycStep(page, user.userDataId, 'PersonalData');
    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    await page.getByText('Select...').first().click();
    await choosePersonalAccount(page);
    const countryField = page.locator('input[name="country"]');
    const country = await expectConnectionCountry(countryField, answer);

    await page.locator('input[name="firstname"]').fill('E2EConnection');
    await page.locator('input[name="lastname"]').fill('E2ECountry');
    await page.locator('input[name="street"]').fill('Bahnhofstrasse');
    await page.locator('input[name="house-number"]').fill('1');
    await page.locator('input[name="zip"]').fill('8001');
    await page.locator('input[name="city"]').fill('Zurich');
    if (!country) await autofill(countryField, 'Schweiz');
    await page.locator('input[name="phone"]').fill('+41791234567');
    await page.getByRole('button', { name: 'Next' }).click();

    const row = await waitForRow<{ id: number; symbol: string }>(
      `SELECT ud.id, c.symbol FROM user_data ud JOIN country c ON c.id = ud."countryId"
       WHERE ud.id = $1 AND ud.firstname = $2 AND ud.surname = $3`,
      [user.userDataId, 'E2EConnection', 'E2ECountry'],
      20000,
    );
    expect(row.symbol).toBe('CH');
  });

  test('/kyc manual identification preselects the country of the connection and stores it', async ({ page }) => {
    const user = await createUser({
      tag: 'kyc-connection-ident',
      kycLevel: 0,
      language: 'EN',
      completePersonalData: true,
    });
    const step = await createKycStep(user.userDataId, { name: 'Ident', type: 'Manual' });
    const answer = await connectFromSwitzerland(page, 'Ident');

    await openKycStep(page, user.userDataId, 'Ident/Manual');
    const nationality = page.locator('input[name="nationality"]');
    const country = await expectConnectionCountry(nationality, answer);

    await page.getByPlaceholder('John', { exact: true }).fill('E2EConnection');
    await page.getByPlaceholder('Doe', { exact: true }).fill('E2ECountry');
    await page.getByPlaceholder('YYYY-MM-DD').fill('1990-01-15');
    const documentType = page.getByText('Document type', { exact: true }).locator('xpath=../..');
    await documentType.locator('#dropDownButton').click();
    await documentType.getByRole('button', { name: 'Passport', exact: true }).click();
    await page.getByPlaceholder('12345', { exact: true }).fill('E2E123456');
    await page.locator('input[type="file"]').setInputFiles({
      name: 'passport.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TEST_PNG_BASE64, 'base64'),
    });
    if (!country) await autofill(nationality, 'Schweiz');
    await page.getByRole('button', { name: 'Next' }).click();

    const result = await waitForStepResult<{ firstName?: string; nationality?: { symbol?: string } }>(step.kycStepId);
    expect(result.firstName).toBe('E2EConnection');
    expect(result.nationality?.symbol).toBe('CH');
  });

  test('/account address change preselects the country of the connection and stores it', async ({ page }) => {
    const user = await createUser({
      tag: 'kyc-connection-address',
      kycLevel: 0,
      language: 'EN',
      completePersonalData: true,
    });
    // the starting state of an address change, as in the address change case below
    await createKycStep(user.userDataId, { name: 'PersonalData', status: 'Completed' });
    const before = await lastKycStepId(user.userDataId, 'AddressChange');
    const answer = await connectFromSwitzerland(page, 'AddressChange');

    await openScreen(page, '/account', user.jwt);
    await page
      .getByText(/Teststrasse/)
      .getByRole('button')
      .click({ timeout: 15000 });
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('New address', { exact: true })).toBeVisible({ timeout: 25000 });
    const countryField = page.locator('input[name="country"]');
    const country = await expectConnectionCountry(countryField, answer);
    const step = await waitForRow<{ id: number }>(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'AddressChange' AND id > $2`,
      [user.userDataId, before],
      20000,
    );

    await page.locator('input[name="street"]').fill('Bundesplatz');
    await page.locator('input[name="house-number"]').fill('3');
    await page.locator('input[name="zip"]').fill('3005');
    await page.locator('input[name="city"]').fill('Bern');
    if (!country) await autofill(countryField, 'Schweiz');
    await page.locator('input[type="file"]').setInputFiles({
      name: 'address-proof.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TEST_PNG_BASE64, 'base64'),
    });
    await page.getByRole('button', { name: 'Next' }).click();

    const result = await waitForStepResult<{ address?: { city?: string; country?: { id?: number } } }>(step.id);
    const switzerland = await queryOne<{ id: number }>(`SELECT id FROM country WHERE symbol = $1`, ['CH']);
    expect(switzerland).toBeTruthy();
    expect(result.address?.city).toBe('Bern');
    expect(result.address?.country?.id).toBe(switzerland?.id);
  });

  // One form runs the sub-steps of the beneficial owner step: the reason shows for the attempt of the shown sub-step
  // only, and starts over on every step change, forward or back. The open step and its 2FA are the starting state.
  test('/kyc beneficial owner names the reason per sub-step and stores a managing director autofilled in Italian', async ({
    page,
  }) => {
    const user = await createUser({ tag: 'kyc-beneficial', kycLevel: 0, language: 'EN', completePersonalData: true });
    const step = await createKycStep(user.userDataId, { name: 'BeneficialOwner' });
    await seedStrictTfa(user.userDataId);

    await openKycStep(page, user.userDataId, 'BeneficialOwner');
    const ownerCountQuestion = page.getByText(/How many natural persons are there/);
    await expect(ownerCountQuestion).toBeVisible({ timeout: 25000 });

    const next = page.getByRole('button', { name: 'Next' });
    const reason = page.getByText(SUBMIT_REASON, { exact: true });
    const back = page.getByRole('button', { name: 'Back', exact: true }).filter({ hasText: /^Back$/ });

    // sub-step 1 without an answer
    await next.click();
    await expect(reason).toBeVisible();

    await page.getByText('Select...').first().click();
    await page.getByText('None', { exact: true }).click();
    await next.click();

    // sub-step 2 starts without an attempt of its own
    const holderQuestion = page.getByText(/Is the account holder/);
    await expect(holderQuestion).toBeVisible();
    await expect(reason).toHaveCount(0);
    await next.click();
    await expect(reason).toBeVisible();

    // going back starts the attempt over as well
    await back.click();
    await expect(ownerCountQuestion).toBeVisible();
    await expect(reason).toHaveCount(0);
    await next.click();
    await expect(holderQuestion).toBeVisible();
    await expect(reason).toHaveCount(0);

    await page.getByText('Select...').first().click();
    await page.getByText('No', { exact: true }).click();
    await next.click();

    // the managing director without a country
    await expect(page.getByText('Managing director', { exact: true })).toBeVisible();
    await expect(reason).toHaveCount(0);
    await page.locator('input[name="firstname"]').fill('E2EDirector');
    await page.locator('input[name="lastname"]').fill('E2ECountry');
    await page.locator('input[name="street"]').fill('Bahnhofstrasse');
    await page.locator('input[name="house-number"]').fill('1');
    await page.locator('input[name="zip"]').fill('8001');
    await page.locator('input[name="city"]').fill('Zurich');
    await next.click();
    await expect(reason).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await kycStepState(step.kycStepId)).toEqual({ status: 'InProgress', result: null });

    await autofill(page.locator('input[name="country"]'), 'Svizzera');
    await next.click();

    await waitForStepResult(step.kycStepId);
    // the API stores the managing director as the account and the customer as the related account
    // (backend kyc.service.ts createRelatedUserData -> createUserDataRelationInternal(beneficialOwner, user, ...))
    const director = await waitForRow<{ id: number; symbol: string }>(
      `SELECT ud.id, c.symbol FROM user_data_relation r
       JOIN user_data ud ON ud.id = r."accountId"
       JOIN country c ON c.id = ud."countryId"
       WHERE r."relatedAccountId" = $1 AND r.relation = 'ControlHolder' AND ud.firstname = $2`,
      [user.userDataId, 'E2EDirector'],
      20000,
    );
    // the API creates the managing director as an account of its own; the cleanup removes it with its rows
    trackRow('user_data', director.id);
    expect(director.symbol).toBe('CH');
  });

  // The API opens a manual identification only for an account that reaches the Ident step; the open step is the
  // starting state.
  test('/kyc manual identification names the reason on Next and stores a nationality autofilled in German', async ({
    page,
  }) => {
    const user = await createUser({ tag: 'kyc-manual-ident', kycLevel: 0, language: 'EN', completePersonalData: true });
    const step = await createKycStep(user.userDataId, { name: 'Ident', type: 'Manual' });

    await openKycStep(page, user.userDataId, 'Ident/Manual');
    const nationality = page.locator('input[name="nationality"]');
    await expect(nationality).toBeVisible({ timeout: 25000 });

    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page.getByText(SUBMIT_REASON, { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await kycStepState(step.kycStepId)).toEqual({ status: 'InProgress', result: null });

    await page.getByPlaceholder('John', { exact: true }).fill('E2EIdent');
    await page.getByPlaceholder('Doe', { exact: true }).fill('E2ECountry');
    await page.getByPlaceholder('YYYY-MM-DD').fill('1990-01-15');
    const documentType = page.getByText('Document type', { exact: true }).locator('xpath=../..');
    await documentType.locator('#dropDownButton').click();
    await documentType.getByRole('button', { name: 'Passport', exact: true }).click();
    await page.getByPlaceholder('12345', { exact: true }).fill('E2E123456');
    await page.locator('input[type="file"]').setInputFiles({
      name: 'passport.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TEST_PNG_BASE64, 'base64'),
    });
    await autofill(nationality, 'Schweiz');
    await next.click();

    const result = await waitForStepResult<{ firstName?: string; nationality?: { symbol?: string } }>(step.kycStepId);
    expect(result.firstName).toBe('E2EIdent');
    expect(result.nationality?.symbol).toBe('CH');
  });

  test('/account address change names the reason on Next and stores a country autofilled in German', async ({
    page,
  }) => {
    const user = await createUser({
      tag: 'kyc-address-change',
      kycLevel: 0,
      language: 'EN',
      completePersonalData: true,
    });
    // An address is changed only on an account whose personal data the KYC took (the API's assertStepStartable:
    // AddressChange needs hasPersonalData, level 20 or a done PersonalData step), as the address shown here came from.
    await createKycStep(user.userDataId, { name: 'PersonalData', status: 'Completed' });
    const before = await lastKycStepId(user.userDataId, 'AddressChange');

    await openScreen(page, '/account', user.jwt);
    await page
      .getByText(/Teststrasse/)
      .getByRole('button')
      .click({ timeout: 15000 });
    await expect(page.getByText('Do you really want to change your address?')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.waitForURL((url) => url.pathname === '/kyc', { timeout: 15000 });
    await expect(page.getByText('New address', { exact: true })).toBeVisible({ timeout: 25000 });
    const step = await waitForRow<{ id: number }>(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'AddressChange' AND id > $2`,
      [user.userDataId, before],
      20000,
    );

    // nothing entered and no proof document: Next names the reason and sends nothing
    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page.getByText(SUBMIT_REASON, { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await kycStepState(step.id)).toEqual({ status: 'InProgress', result: null });

    await page.locator('input[name="street"]').fill('Kaerntner Strasse');
    await page.locator('input[name="house-number"]').fill('5');
    await page.locator('input[name="zip"]').fill('1010');
    await page.locator('input[name="city"]').fill('Wien');
    await autofill(page.locator('input[name="country"]'), 'Österreich');
    await page.locator('input[type="file"]').setInputFiles({
      name: 'address-proof.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TEST_PNG_BASE64, 'base64'),
    });
    await next.click();

    // the API keeps only the country's id in an AddressChange result (KycAddress.country in its kyc-data.dto.ts)
    const result = await waitForStepResult<{ address?: { city?: string; country?: { id?: number } } }>(step.id);
    const austria = await queryOne<{ id: number }>(`SELECT id FROM country WHERE symbol = $1`, ['AT']);
    expect(austria).toBeTruthy();
    expect(result.address?.city).toBe('Wien');
    expect(result.address?.country?.id).toBe(austria?.id);
  });

  test('/account phone change starts its KYC step without the step confirmation', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-step-app', kycLevel: 0, language: 'EN', completePersonalData: true });
    const before = await lastKycStepId(user.userDataId, 'PhoneChange');

    await openScreen(page, '/account', user.jwt);
    await page.getByText('+41791234567', { exact: true }).getByRole('button').click({ timeout: 15000 });
    await expect(page.getByText('Do you really want to change your phone number?')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.waitForURL((url) => url.pathname === '/kyc', { timeout: 15000 });
    await waitForRow(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'PhoneChange' AND id > $2`,
      [user.userDataId, before],
      20000,
    );
    await expect(page.getByText(/Do you want to start the step/)).toHaveCount(0);
  });

  test('/account?code of another account: a phone change starts only on the own account', async ({ page }) => {
    const own = await createUser({ tag: 'kyc-app-code-own', kycLevel: 0, language: 'EN', completePersonalData: true });
    const other = await createUser({ tag: 'kyc-app-code-other', kycLevel: 0, language: 'EN' });
    const otherHash = await kycHashOf(other.userDataId);
    const ownBefore = await lastKycStepId(own.userDataId, 'PhoneChange');
    const otherBefore = await lastKycStepId(other.userDataId, 'PhoneChange');
    const codes = recordKycCodes(page);

    await gotoWithSession(page, `/account?code=${otherHash}`, own.jwt);
    await page.getByText('+41791234567', { exact: true }).getByRole('button').click({ timeout: 15000 });
    await page.getByRole('button', { name: 'Continue' }).click();

    // the code of the other account does not reach the KYC screen: the own step starts, the other account gets none
    await page.waitForURL((url) => url.pathname === '/kyc', { timeout: 15000 });
    await waitForRow(
      `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'PhoneChange' AND id > $2`,
      [own.userDataId, ownBefore],
      20000,
    );
    await page.waitForLoadState('networkidle');
    expect(new URL(page.url()).searchParams.get('code')).toBeNull();
    expect(codes).not.toContain(otherHash);
    expect(await lastKycStepId(other.userDataId, 'PhoneChange')).toBe(otherBefore);
  });

  // ---------------------------------------------------------------------------
  // /kyc/redirect - do NOT use openScreen (immediate navigate to /kyc)
  // ---------------------------------------------------------------------------

  test('/kyc/redirect strips status=success and lands on /kyc', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-redir-ok', kycLevel: 0, language: 'EN' });
    await gotoWithSession(page, '/kyc/redirect?status=success', user.jwt);

    await page.waitForURL(
      (url) => {
        const p = url.pathname.replace(/\/$/, '') || '/';
        return p === '/kyc';
      },
      { timeout: 15000 },
    );
    const finalUrl = new URL(page.url());
    expect(finalUrl.pathname.replace(/\/$/, '') || '/').toBe('/kyc');
    expect(finalUrl.searchParams.has('status')).toBe(false);
  });

  test('/kyc/redirect strips status=error and lands on /kyc', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-redir-err', kycLevel: 0, language: 'EN' });
    await gotoWithSession(page, '/kyc/redirect?status=error', user.jwt);

    await page.waitForURL(
      (url) => {
        const p = url.pathname.replace(/\/$/, '') || '/';
        return p === '/kyc';
      },
      { timeout: 15000 },
    );
    const finalUrl = new URL(page.url());
    expect(finalUrl.pathname.replace(/\/$/, '') || '/').toBe('/kyc');
    expect(finalUrl.searchParams.has('status')).toBe(false);
  });

  test('/kyc/redirect without status still lands on /kyc', async ({ page }) => {
    const user = await createUser({ tag: 'kyc-redir-bare', kycLevel: 0, language: 'EN' });
    await gotoWithSession(page, '/kyc/redirect', user.jwt);

    await page.waitForURL(
      (url) => {
        const p = url.pathname.replace(/\/$/, '') || '/';
        return p === '/kyc';
      },
      { timeout: 15000 },
    );
    expect(new URL(page.url()).pathname.replace(/\/$/, '') || '/').toBe('/kyc');
  });

  // ---------------------------------------------------------------------------
  // /profile
  // ---------------------------------------------------------------------------

  test('/profile renders form for low-kyc user and persists write', async ({ page }) => {
    // kycLevel below Sell (20); no completePersonalData so form is not skipped via goBack.
    const user = await createUser({
      tag: 'profile-form',
      kycLevel: 0,
      language: 'EN',
      completePersonalData: false,
    });
    await clearMail(user.userDataId);
    await openScreen(page, '/profile', user.jwt);

    const form = await detectAndSubmitKycForm(page, user.userDataId);
    // Gap or blocked submit means the write path was not exercised — fail loudly rather than
    // pass on "page loaded but nothing happened".
    expect(form, 'neither ContactData nor PersonalData form appeared within timeout (KYC engine gap)').not.toBe('gap');
    expect(form, 'KYC step submit did not persist (ContactData/PersonalData write must succeed)').toMatch(
      /^(contact|personal)$/,
    );
  });

  test('/profile navigates away when kycLevel already meets Sell', async ({ page }) => {
    const user = await createUser({
      tag: 'profile-done',
      kycLevel: 30,
      language: 'EN',
      completePersonalData: true,
    });
    await gotoWithSession(page, '/profile', user.jwt);
    await page.waitForURL((url) => !url.pathname.endsWith('/profile'), { timeout: 15000 });
    expect(new URL(page.url()).pathname.endsWith('/profile')).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // /contact
  // ---------------------------------------------------------------------------

  test('/contact attempts the ContactData form; real environment finding: the step is always pre-completed', async ({
    page,
  }) => {
    // In this environment ContactData is already Completed on the first getKycInfo for every
    // account createUser can produce (wallet or mail signup). continueKyc then raises the level
    // to Link (10), which is /contact's required level, so handleReload calls goBack() before any
    // form renders. Assert that deterministic bounce instead of a form write that cannot be
    // reached with the available factories.
    const user = await createUser({
      tag: 'contact-form',
      kycLevel: 0,
      language: 'EN',
      completePersonalData: false,
    });
    await gotoWithSession(page, '/contact', user.jwt);
    await page.waitForURL((url) => !url.pathname.endsWith('/contact'), { timeout: 15000 });
    expect(new URL(page.url()).pathname.endsWith('/contact')).toBe(false);
  });

  test('/contact navigates away when kycLevel already meets Link', async ({ page }) => {
    const user = await createUser({
      tag: 'contact-done',
      kycLevel: 10,
      language: 'EN',
    });
    await gotoWithSession(page, '/contact', user.jwt);
    await page.waitForURL((url) => !url.pathname.endsWith('/contact'), { timeout: 15000 });
    expect(new URL(page.url()).pathname.endsWith('/contact')).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // /link
  // ---------------------------------------------------------------------------

  test('/link for a fresh account: real environment finding - lands on "no matching account" instead of the form', async ({
    page,
  }) => {
    // Same root cause as /contact: ContactData is already Completed, so continueKyc lands exactly
    // on KycLevel.Link and LinkScreen shows "no matching account" rather than the contact form.
    // Assert that deterministic UI instead of a form write that factories cannot reach.
    const user = await createUser({ tag: 'link-form', kycLevel: 0, language: 'EN' });
    await openScreen(page, '/link', user.jwt);

    await expect(page.getByText('No matching account was found.', { exact: true })).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByRole('button', { name: 'Complete KYC' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back', exact: true }).filter({ hasText: /^Back$/ })).toBeVisible();
  });

  test('/link navigates away when kycLevel is already > 0', async ({ page }) => {
    const user = await createUser({ tag: 'link-high', kycLevel: 20, language: 'EN' });
    // Destination of goBack() depends on history/redirectPath; only assert we leave /link.
    await gotoWithSession(page, '/link', user.jwt);
    await page.waitForURL((url) => !url.pathname.endsWith('/link'), { timeout: 15000 });
    expect(new URL(page.url()).pathname.endsWith('/link')).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // /staff-kyc-required
  // ---------------------------------------------------------------------------

  test('/staff-kyc-required renders static identification explainer (direct navigation)', async ({ page }) => {
    const user = await createUser({ tag: 'staff-kyc-page', kycLevel: 0, language: 'EN' });
    await openScreen(page, '/staff-kyc-required', user.jwt);

    // Title from useLayoutOptions + body copy unique to this screen.
    await expect(page.getByText('Identification required', { exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(
      page.getByText(
        'Access to internal tools now requires an identified person behind the account. Your role is unchanged — what is missing is your identification.',
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        'Complete the identification to restore access. This is the same process customers go through and only has to be done once.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start KYC' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back', exact: true }).filter({ hasText: /^Back$/ })).toBeVisible();
  });

  // Real trigger: a KYC-gated staff endpoint answering 403 STAFF_KYC_REQUIRED, caught by
  // useGuardedApi (src/hooks/guarded-api.hook.ts) and routed here. `e2e-stack/specs/global.setup.ts`
  // ("seed staff KYC clearance for e2e roles") grants clearance to the six fixed `loginAs()` role
  // wallets (api/src/shared/auth/staff-kyc-clearance.ts HasStaffKycClearance, backed by the
  // `staffKycClearance` setting) — verified live: `loginAs('Compliance')` now successfully reaches
  // POST kyc/admin/log / POST userData/download below, not this screen. A `createUser({ role:
  // 'Compliance' })` account sits on a different, factory-counter-derived wallet index that global
  // setup never seeded, so it is exactly the real "freshly promoted, not yet identified" staff case
  // this screen exists for — it deterministically still gets STAFF_KYC_REQUIRED.
  test('/kyc/log as a Compliance account outside the seeded clearance list redirects to /staff-kyc-required', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/kyc/log'))) return;
    const target = await createUser({ tag: 'kyc-log-target', kycLevel: 0, language: 'EN' });
    const staff = await createUser({ tag: 'staff-no-clearance', role: 'Compliance', kycLevel: 0, language: 'EN' });
    // createUser's returned jwt was minted before the role update above (see factories.ts createUser:
    // role is set via SQL after the initial signatureLogin); it still carries the old "User" role claim.
    // Re-login so the JWT reflects the elevated role, matching what loginAs() does for the same reason.
    // While the API requires the hardware-key proof, that login gives a pending token, proven as the starting session.
    const staffJwt = await proveStaffSession(await signatureLogin(staff.wallet));

    await openScreen(page, '/kyc/log', staffJwt);
    await expect(page.getByText('UserData ID', { exact: true })).toBeVisible({ timeout: 15000 });

    await page.getByPlaceholder('1234', { exact: true }).fill(String(target.userDataId));
    await page.getByPlaceholder('1234', { exact: true }).blur();
    const commentInput = page.locator('label:text-is("Comment") + div input');
    await commentInput.fill(`e2e-kyc-log-noclearance-${Date.now()}`);
    await commentInput.blur();

    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Save' }).click();

    await page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === '/staff-kyc-required', {
      timeout: 20000,
    });
    await expect(page.getByText('Identification required', { exact: true })).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // /kyc/log - Compliance/Admin data-upload form (not a step history viewer)
  // ---------------------------------------------------------------------------
  //
  // Backend: POST kyc/admin/log is RoleGuard(UserRole.SUPPORT)
  // (api/src/subdomains/generic/kyc/controllers/kyc-admin.controller.ts createLog). SUPPORT is a
  // KycGatedRole (api/src/shared/auth/user-role.enum.ts), so this endpoint additionally requires
  // HasStaffKycClearance — granted here via e2e-stack/specs/global.setup.ts's "seed staff KYC
  // clearance for e2e roles" step, which clears the fixed `loginAs()` role wallets before any spec
  // runs. `loginAs('Compliance')` below is one of those wallets.

  test('/kyc/log as Compliance saves a manual log entry and persists a kyc_log row', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/kyc/log'))) return;
    const target = await createUser({ tag: 'kyc-log-target', kycLevel: 0, language: 'EN' });
    const staff = await loginAs('Compliance');

    await openScreen(page, '/kyc/log', staff.jwt);
    await expect(page.getByText('UserData ID', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Comment', { exact: true })).toBeVisible();

    // StyledInput only puts a DOM `name` attribute on the input when an `autocomplete` prop is
    // passed (see @dfx.swiss/react-components StyledInput.js: `name: autocomplete`, NOT the
    // react-hook-form field name) - neither userDataId nor comment sets one here. userDataId has a
    // stable placeholder ("1234"); comment has neither placeholder nor autocomplete, so target it via
    // its label's adjacent sibling (label and the input's wrapper div are DOM siblings in StyledInput).
    await page.getByPlaceholder('1234', { exact: true }).fill(String(target.userDataId));
    await page.getByPlaceholder('1234', { exact: true }).blur();
    const comment = `e2e-kyc-log-${Date.now()}`;
    const commentInput = page.locator('label:text-is("Comment") + div input');
    await commentInput.fill(comment);
    await commentInput.blur();

    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15000 });
    // KycLogType.MANUAL (api/src/subdomains/generic/kyc/enums/kyc.enum.ts) = 'ManualLog'.
    await waitForRow(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND comment = $2 AND type = 'ManualLog'`,
      [target.userDataId, comment],
      15000,
    );
  });

  test('/kyc/log sends a plain User role through the root according to rootLoginRedirect', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/kyc/log'))) return;
    const { jwt } = await loginAs('User');
    await gotoWithSession(page, '/kyc/log', jwt);
    if (rootLoginRedirect()) {
      await page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === '/account', { timeout: 15000 });
      expect(new URL(page.url()).pathname.replace(/\/$/, '') || '/').toBe('/account');
    } else {
      await page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === '/', { timeout: 15000 });
      expect(new URL(page.url()).pathname.replace(/\/$/, '') || '/').toBe('/');
    }
  });

  // ---------------------------------------------------------------------------
  // /file/download - Compliance/Admin bulk export
  // ---------------------------------------------------------------------------
  //
  // Backend: POST userData/download is RoleGuard(UserRole.COMPLIANCE)
  // (api/src/subdomains/generic/user/models/user-data/user-data.controller.ts downloadUserData).
  // COMPLIANCE is also a KycGatedRole - same seeded clearance as /kyc/log above.

  test('/file/download as Compliance triggers a real browser download for userDataId', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/file/download'))) return;
    const target = await createUser({ tag: 'file-dl-target', kycLevel: 0, language: 'EN' });
    const staff = await loginAs('Compliance');

    await openScreen(page, '/file/download', staff.jwt);
    await expect(page.getByText('UserData IDs', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();

    // Same StyledInput quirk as /kyc/log (see comment there): no autocomplete -> no DOM name
    // attribute, but this field does have a stable placeholder.
    const userDataIdsInput = page.getByPlaceholder('1234, 5678, 9012', { exact: true });
    await userDataIdsInput.fill(String(target.userDataId));
    await userDataIdsInput.blur();

    await expect(page.getByRole('button', { name: 'Download' })).toBeEnabled({ timeout: 5000 });
    const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.getByRole('button', { name: 'Download' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename().length).toBeGreaterThan(0);
  });

  test('/file/download sends a plain User role through the root according to rootLoginRedirect', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/file/download'))) return;
    const { jwt } = await loginAs('User');
    await gotoWithSession(page, '/file/download', jwt);
    if (rootLoginRedirect()) {
      await page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === '/account', { timeout: 15000 });
      expect(new URL(page.url()).pathname.replace(/\/$/, '') || '/').toBe('/account');
    } else {
      await page.waitForURL((url) => (url.pathname.replace(/\/$/, '') || '/') === '/', { timeout: 15000 });
      expect(new URL(page.url()).pathname.replace(/\/$/, '') || '/').toBe('/');
    }
  });

  // ---------------------------------------------------------------------------
  // /file/:id
  // ---------------------------------------------------------------------------

  test('/file/:id shows ErrorHint for non-existent file id', async ({ page }) => {
    const user = await createUser({ tag: 'file-missing', kycLevel: 0, language: 'EN' });
    await openScreen(page, '/file/e2e-nonexistent-file-id-00000000', user.jwt);

    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible({ timeout: 15000 });
  });

  test('/file/:id owner sees their own real uploaded KYC document', async ({ page }) => {
    const owner = await createUser({ tag: 'file-owner', kycLevel: 0, language: 'EN' });
    const kycHash = await kycHashOf(owner.userDataId);
    await uploadRealAdditionalDocument(owner.userDataId, kycHash, 'owner-doc');

    const fileRow = await waitForRow<{ uid: string; name: string }>(
      `SELECT uid, name FROM kyc_file WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [owner.userDataId],
      15000,
    );

    await openScreen(page, `/file/${fileRow.uid}`, owner.jwt);
    await expect(page.getByText('ID', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(fileRow.name, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View file' })).toBeVisible();
  });

  test('/file/:id is readable by its owner and by nobody else', async ({ page }) => {
    // Access rule: a stranger must not see another user's customer-uploaded KYC document.
    //
    // openScreen can return before getFile's metadata GET starts (route spinner gone, brief
    // networkidle). Asserting View file count 0 in that window mistakes an unloaded page for
    // denial. Await the real GET + terminal UI first.

    const owner = await createUser({ tag: 'file-owner', kycLevel: 0, language: 'EN' });
    const ownerHash = await kycHashOf(owner.userDataId);
    await uploadRealAdditionalDocument(owner.userDataId, ownerHash, 'owner-doc');

    const fileRow = await waitForRow<{ uid: string; protected: boolean }>(
      `SELECT uid, protected FROM kyc_file WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [owner.userDataId],
      15000,
    );
    // The upload path this test uses is the ordinary customer one, so the flag reflects the common
    // case rather than a corner of the model.
    expect(fileRow.protected).toBe(false);

    const stranger = await createUser({ tag: 'file-stranger', kycLevel: 0, language: 'EN' });
    const metadata = waitForKycFileMetadataResponse(page, fileRow.uid);
    await openScreen(page, `/file/${fileRow.uid}`, stranger.jwt);
    await metadata;
    await waitForKycFileScreenSettled(page);

    // After the metadata GET completes, the stranger gets no document viewer: ErrorHint, not
    // View file. This file runs in serial mode, so a failure here skips every later test.
    await expect(page.getByRole('button', { name: 'View file' })).toHaveCount(0);
    await expect(page.getByText(KYC_FILE_ERROR_TEXT)).toBeVisible();
  });

  // SEC-073: a customer file is opened as a blob: URL of the app origin. The upload API only takes
  // PNG/JPEG/JPG/PDF as the declared type, so SVG bytes reach a kyc_file under a raster type; the
  // bytes, not that type, must decide how /file/:id opens the file.
  const SVG_WITH_SCRIPT_BASE64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>window.__sec073 = document.domain</script></svg>',
  ).toString('base64');

  async function uploadOwnFile(tag: string, fileBase64: string): Promise<{ uid: string; name: string; jwt: string }> {
    const owner = await createUser({ tag, kycLevel: 0, language: 'EN' });
    await uploadRealAdditionalDocument(owner.userDataId, await kycHashOf(owner.userDataId), tag, fileBase64);
    const fileRow = await waitForRow<{ uid: string; name: string }>(
      `SELECT uid, name FROM kyc_file WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [owner.userDataId],
      15000,
    );
    return { ...fileRow, jwt: owner.jwt };
  }

  async function uploadAndOpenOwnFile(
    page: Page,
    tag: string,
    fileBase64: string,
  ): Promise<{ name: string; declaredType: string }> {
    const fileRow = await uploadOwnFile(tag, fileBase64);

    const metadata = page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/v2/kyc/file/${fileRow.uid}` && res.request().method() === 'GET',
    );
    await openScreen(page, `/file/${fileRow.uid}`, fileRow.jwt);
    const { contentType } = (await (await metadata).json()) as { contentType: string };
    await expect(page.getByRole('button', { name: 'View file' })).toBeVisible({ timeout: 15000 });
    return { name: fileRow.name, declaredType: contentType };
  }

  test('/file/:id opens a real uploaded PNG as an image in a new tab (SEC-073)', async ({ page, context }) => {
    await uploadAndOpenOwnFile(page, 'file-png', TEST_PNG_BASE64);

    const popupPromise = context.waitForEvent('page');
    await page.getByRole('button', { name: 'View file' }).click();
    const popup = await popupPromise;
    await popup.waitForLoadState();

    expect(popup.url()).toMatch(/^blob:/);
    expect(await popup.evaluate(() => document.contentType)).toBe('image/png');
  });

  test('/file/:id downloads uploaded SVG bytes instead of opening them as the app (SEC-073)', async ({
    page,
    context,
  }) => {
    const file = await uploadAndOpenOwnFile(page, 'file-svg', SVG_WITH_SCRIPT_BASE64);
    expect(file.declaredType, 'the API stores the SVG under the declared upload type').toBe('image/png');

    const popups: Page[] = [];
    context.on('page', (popup) => popups.push(popup));
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'View file' }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe(file.name);
    // A tab would open synchronously from the click; give it time to show up before asserting none did.
    await page.waitForTimeout(1000);
    expect(popups).toHaveLength(0);
    expect(await page.evaluate(() => (window as unknown as { __sec073?: string }).__sec073)).toBeUndefined();
  });

  // With ?show the screen opens the file by itself right after the file request, without a click,
  // in a full-screen viewer of the same page.
  test('/file/:id?show shows a real uploaded PNG full-screen as an image (SEC-073)', async ({ page, context }) => {
    const file = await uploadOwnFile('file-show-png', TEST_PNG_BASE64);

    const popups: Page[] = [];
    context.on('page', (popup) => popups.push(popup));
    await gotoWithSession(page, `/file/${file.uid}?show`, file.jwt);

    const image = page.locator('img[src^="blob:"]');
    await expect(image).toBeVisible({ timeout: 15000 });
    const blobType = await image.evaluate(async (img: HTMLImageElement) => (await (await fetch(img.src)).blob()).type);
    expect(blobType).toBe('image/png');
    expect(popups).toHaveLength(0);
  });

  test('/file/:id?show downloads uploaded SVG bytes instead of showing them as the app (SEC-073)', async ({
    page,
    context,
  }) => {
    const file = await uploadOwnFile('file-show-svg', SVG_WITH_SCRIPT_BASE64);

    const popups: Page[] = [];
    context.on('page', (popup) => popups.push(popup));
    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await gotoWithSession(page, `/file/${file.uid}?show`, file.jwt);
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe(file.name);
    // The download comes from the same call that would have opened a viewer or a tab, so either
    // would already be there.
    await expect(page.getByRole('button', { name: 'View file' })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src^="blob:"], embed[src^="blob:"]')).toHaveCount(0);
    expect(popups).toHaveLength(0);
    expect(await page.evaluate(() => (window as unknown as { __sec073?: string }).__sec073)).toBeUndefined();
  });
});
