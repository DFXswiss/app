/**
 * Admin bank / SEPA / misc screens:
 *   /sepa, /sepa/manual, /stickers, /blockchain/tx
 *
 * /sepa and /sepa/manual require Admin (useAdminGuard). /blockchain/tx is Admin-only raw EVM
 * contract signing (no live RPC in this stack). /stickers has no guard — reachable unauthenticated.
 */

import type { Page } from '@playwright/test';
import {
  apiGet,
  autofill,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  required,
  test,
  waitForRow,
} from './fixtures';
import {
  cleanupCreatedData,
  createPaymentLink,
  createUser,
  e2eMail,
  openToAnonymousInvoices,
  TEST_COUNTERPARTY_IBAN,
  TEST_IBAN,
} from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';

// Wallet-index isolation: factories.ts's createUser() derives its wallet index from an
// in-process counter starting at FACTORY_WALLET_INDEX_BASE (100) unless `walletIndex` is
// passed explicitly. Playwright resets that counter per spec file (each file gets its own
// module instance even under workers: 1), so two files whose createUser() calls both start
// their local counter at 1 land on the SAME derived wallet address (100 + 1 = 101) and the
// second file's "new" user silently signs back into the first file's already-created account
// (same address -> sign-in, not sign-up). That account already has a mail set, so the mail
// factories.ts tries to set next fails with 403 TFA_REQUIRED (updateUserMail requires 2FA to
// change an already-set mail) — a real, reproducible cross-file bug, not a product bug.
// That has since been fixed in factories.ts: wallet offsets now come from their own counter,
// seeded from the database, so a fresh process continues above what is already there instead of
// restarting at 1. The file-local base below is kept anyway — it costs nothing, it keeps this
// suite's accounts recognisable in the database, and it does not depend on the shared counter
// being right. Remove it if you ever want the suites to share one allocation scheme.
let __sepaMisc_WALLET_SEQ = 0;
function nextWalletIndex(): number {
  __sepaMisc_WALLET_SEQ += 1;
  return 8500000 + __sepaMisc_WALLET_SEQ;
}
/**
 * Minimal camt.053.001.04-shaped XML accepted by BankTxService.storeSepaFile / sepaParser.
 * Shape mirrors the statement the API builds for POST bankTx/manual (DFXswiss/backend camt053-builder.util.ts).
 */
function buildMinimalCamt053(opts: {
  amount: string;
  currency: string;
  accountIban: string;
  accountOwner: string;
  accountBank: string;
  counterpartyName: string;
  counterpartyIban: string;
  remittanceInfo: string;
  bookingDate?: string;
  valueDate?: string;
  direction?: 'CRDT' | 'DBIT';
}): string {
  const bookingDate = opts.bookingDate ?? new Date().toISOString().slice(0, 10);
  const valueDate = opts.valueDate ?? bookingDate;
  const direction = opts.direction ?? 'CRDT';
  const now = new Date();
  const timestamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const isoTimestamp = now.toISOString().replace('Z', '+00:00');
  // Unique accountServiceRef so re-runs do not hit the duplicate-entry path.
  const ref = `e2e-${timestamp}-${e2eMail('sepa').split('@')[0]}`.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 48);
  const accountIban = opts.accountIban.replace(/\s/g, '');
  const cleanIban = opts.counterpartyIban.replace(/\s/g, '');
  const amount = Number(opts.amount).toFixed(2);
  const isCredit = direction === 'CRDT';

  const debtorXml = isCredit
    ? `<Dbtr><Nm>${opts.counterpartyName}</Nm></Dbtr>
                            <DbtrAcct><Id><IBAN>${cleanIban}</IBAN></Id></DbtrAcct>`
    : `<Dbtr><Nm>${opts.accountOwner}</Nm></Dbtr>
                            <DbtrAcct><Id><IBAN>${accountIban}</IBAN></Id></DbtrAcct>`;
  const creditorXml = isCredit
    ? `<Cdtr><Nm>${opts.accountOwner}</Nm></Cdtr>
                            <CdtrAcct><Id><IBAN>${accountIban}</IBAN></Id></CdtrAcct>`
    : `<Cdtr><Nm>${opts.counterpartyName}</Nm></Cdtr>
                            <CdtrAcct><Id><IBAN>${cleanIban}</IBAN></Id></CdtrAcct>`;
  const txCode = isCredit ? '<Cd>RCDT</Cd><SubFmlyCd>XBCT</SubFmlyCd>' : '<Cd>ICDT</Cd><SubFmlyCd>DMCT</SubFmlyCd>';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Document xsi:schemaLocation="urn:iso:std:iso:20022:tech:xsd:camt.053.001.04 camt.053.001.04.xsd" xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.04" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
    <BkToCstmrStmt>
        <GrpHdr>
            <MsgId>MSG-C053-${timestamp}-01</MsgId>
            <CreDtTm>${isoTimestamp}</CreDtTm>
            <AddtlInf>PRODUCTIVE</AddtlInf>
        </GrpHdr>
        <Stmt>
            <Id>STM-C053-${timestamp}-01</Id>
            <ElctrncSeqNb>1</ElctrncSeqNb>
            <CreDtTm>${isoTimestamp}</CreDtTm>
            <FrToDt>
                <FrDtTm>${bookingDate}T00:00:00.000+00:00</FrDtTm>
                <ToDtTm>${bookingDate}T23:59:59.999+00:00</ToDtTm>
            </FrToDt>
            <Acct>
                <Id><IBAN>${accountIban}</IBAN></Id>
                <Ownr><Nm>${opts.accountOwner}</Nm></Ownr>
                <Svcr><FinInstnId><Nm>${opts.accountBank}</Nm></FinInstnId></Svcr>
            </Acct>
            <Bal>
                <Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>
                <Amt Ccy="${opts.currency}">0</Amt>
                <CdtDbtInd>CRDT</CdtDbtInd>
                <Dt><Dt>${bookingDate}</Dt></Dt>
            </Bal>
            <Bal>
                <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>
                <Amt Ccy="${opts.currency}">0</Amt>
                <CdtDbtInd>CRDT</CdtDbtInd>
                <Dt><Dt>${bookingDate}</Dt></Dt>
            </Bal>
            <Ntry>
                <Amt Ccy="${opts.currency}">${amount}</Amt>
                <CdtDbtInd>${direction}</CdtDbtInd>
                <RvslInd>false</RvslInd>
                <Sts>BOOK</Sts>
                <BookgDt><Dt>${bookingDate}</Dt></BookgDt>
                <ValDt><Dt>${valueDate}</Dt></ValDt>
                <AcctSvcrRef>${ref}</AcctSvcrRef>
                <BkTxCd>
                    <Domn>
                        <Cd>PMNT</Cd>
                        <Fmly>${txCode}</Fmly>
                    </Domn>
                    <Prtry><Cd>1000</Cd></Prtry>
                </BkTxCd>
                <AmtDtls>
                    <TxAmt><Amt Ccy="${opts.currency}">${amount}</Amt></TxAmt>
                </AmtDtls>
                <NtryDtls>
                    <TxDtls>
                        <Refs>
                            <AcctSvcrRef>${ref}</AcctSvcrRef>
                            <EndToEndId>NOTPROVIDED</EndToEndId>
                        </Refs>
                        ${debtorXml}
                        ${creditorXml}
                        <RmtInf><Ustrd>${opts.remittanceInfo}</Ustrd></RmtInf>
                    </TxDtls>
                </NtryDtls>
                <AddtlNtryInf>${opts.remittanceInfo}</AddtlNtryInf>
            </Ntry>
        </Stmt>
    </BkToCstmrStmt>
</Document>`;
}

/** The one entry reference (Ntry/AcctSvcrRef) of a camt.053 file, which the API stores as bank_tx.accountServiceRef. */
function acctSvcrRef(xml: string): string {
  const refs = [...new Set([...xml.matchAll(/<AcctSvcrRef>([^<]+)<\/AcctSvcrRef>/g)].map((match) => match[1]))];
  expect(refs, 'the camt.053 file must carry exactly one entry reference').toHaveLength(1);
  return refs[0];
}

async function fillSepaManualRequiredFields(
  page: Page,
  opts: { accountIban: string; counterpartyIban: string },
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);

  // Date / amount inputs (type=date | number) — use labels via nearby text + following input.
  await page.locator('input[type="date"]').nth(0).fill(today);
  await page.locator('input[type="date"]').nth(1).fill(today);
  await page.locator('input[type="number"]').fill('42.50');

  // Account section placeholders from sepa-manual.screen.tsx.
  await page.getByPlaceholder('DFX AG').fill('DFX AG');
  await page.getByPlaceholder('CH78 8080 8002 6086 1409 2').fill(opts.accountIban);
  await page.getByPlaceholder('Raiffeisenbank').fill('Raiffeisenbank');

  // Counterparty — John Doe placeholder is shared; name field uses that placeholder.
  await page.getByPlaceholder('John Doe').fill('E2E Counterparty');
  await page.getByPlaceholder('DE89 3704 0044 0532 0130 00').fill(opts.counterpartyIban);

  // Remittance (required).
  await page.getByPlaceholder('XXXX-XXXX-XXXX').fill(`E2E-SEPA-${e2eMail('rmt').split('@')[0]}`);
}

/** The hint a country field shows for a text that names no country of its list (src/hooks/country-field.hook.ts). */
const COUNTRY_HINT = 'Please select a country from the list';

/**
 * Clicks Upload on a filled /sepa/manual form, expects POST /bankTx/manual to answer 201 and returns the newest
 * bank_tx row with the remittance the browser sent in its JSON body.
 */
async function uploadSepaManual(page: Page): Promise<{ remittanceInfo: string | null; country: string | null }> {
  const responsePromise = page.waitForResponse(
    (r) => r.url().includes('/bankTx/manual') && r.request().method() === 'POST',
    { timeout: 12000 },
  );
  await page.getByRole('button', { name: 'Upload' }).click();

  const bankTxRes = required(await responsePromise.catch(() => null), '/sepa/manual Upload must POST /bankTx/manual');
  const status = bankTxRes.status();
  const body = await bankTxRes.text().catch(() => '');
  expect(status, `POST /bankTx/manual must succeed: HTTP ${status} -- ${body.slice(0, 400)}`).toBe(201);
  await expect(page.getByPlaceholder('XXXX-XXXX-XXXX')).toHaveValue('', { timeout: 15000 });

  // The browser sends the form fields as JSON; the API builds the statement and its reference and answers without a
  // body, so the row is found by the remittance marker of this upload (unique per call of
  // fillSepaManualRequiredFields).
  const sent = JSON.parse(bankTxRes.request().postData() ?? '{}') as { remittanceInfo?: string };
  return waitForRow<{ remittanceInfo: string | null; country: string | null }>(
    `SELECT "remittanceInfo" AS "remittanceInfo", country FROM bank_tx WHERE "remittanceInfo" = $1
     ORDER BY id DESC LIMIT 1`,
    [required(sent.remittanceInfo, 'the JSON body must carry the remittance')],
    20000,
  );
}

test.describe.configure({ mode: 'serial' });

test.describe('SEPA + misc e2e', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // ---------------------------------------------------------------------------
  // Guards
  // ---------------------------------------------------------------------------

  test('plain User is denied /sepa, /sepa/manual, /blockchain/tx', async ({ page }) => {
    const customer = await createUser({
      walletIndex: nextWalletIndex(),
      tag: 'sepa-deny',
      language: 'EN',
    });

    for (const target of ['/sepa', '/sepa/manual', '/blockchain/tx'] as const) {
      await gotoWithSession(page, target, customer.jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `User role must be sent through the root from ${target} (useAdminGuard)`,
          timeout: 15000,
        })
        .toBe(testSwitch('rootLoginRedirect') ? '/account' : '/');
    }
  });

  // Redirect-only coverage (above) proves the FRONTEND guard (useAdminGuard) reacts to the role
  // claim it decodes from the JWT itself; it says nothing about the server. This call proves the
  // server's own RoleGuard(Admin) also rejects a plain User for the same area, independently of
  // whatever the frontend does.
  test('plain User is denied an admin-only API, not just the frontend route', async () => {
    const { jwt } = await loginAs('User');
    let status: number | undefined;
    // Not the endpoint /sepa itself loads: the bankTx controller exposes no GET, so a request
    // there answers 404 and would prove nothing about the role guard. userData is guarded by the
    // same RoleGuard(Admin), which is the claim under test.
    await apiGet('userData', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/userData must reject a plain User role').toBe(403);
  });

  test('unauthenticated /sepa, /sepa/manual, /blockchain/tx redirect away', async ({ page }) => {
    for (const target of ['/sepa', '/sepa/manual', '/blockchain/tx'] as const) {
      await page.goto(target);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `unauthenticated visit must go through the root from ${target}`,
          timeout: 15000,
        })
        .toBe(testSwitch('rootLoginRedirect') ? '/login' : '/');
    }
  });

  // ---------------------------------------------------------------------------
  // /sepa
  // ---------------------------------------------------------------------------

  test('/sepa renders SEPA upload form for Admin', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa', jwt);

    await expect(page.getByText('SEPA XML', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Upload your SEPA file here', { exact: true })).toBeVisible();
    await expect(page.getByText('Drop files here', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Browse' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Manual entry' })).toBeVisible();
    // No file → submit disabled (Validations.Required + xml_file).
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  test('/sepa Manual entry navigates to /sepa/manual', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa', jwt);
    await page.getByRole('button', { name: 'Manual entry' }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/sepa/manual');
  });

  test('/sepa XML upload stores bank_tx', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa', jwt);

    const remittance = `E2E-SEPA-UP-${e2eMail('up').split('@')[0]}`;
    const xml = buildMinimalCamt053({
      amount: '99.00',
      currency: 'CHF',
      accountIban: TEST_IBAN,
      accountOwner: 'DFX AG',
      accountBank: 'Raiffeisenbank',
      counterpartyName: 'E2E Sender',
      counterpartyIban: TEST_COUNTERPARTY_IBAN,
      remittanceInfo: remittance,
    });

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'e2e-sepa.xml',
      mimeType: 'text/xml',
      buffer: Buffer.from(xml, 'utf8'),
    });

    // File name should appear in the dropzone once accepted.
    await expect(page.getByText('e2e-sepa.xml')).toBeVisible({ timeout: 10000 });

    const nextBtn = page.getByRole('button', { name: 'Next' });
    await expect(nextBtn).toBeEnabled({ timeout: 10000 });

    // Capture API response for diagnostics.
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes('/bankTx') && r.request().method() === 'POST',
      { timeout: 30000 },
    );
    await nextBtn.click();

    const res = await responsePromise.catch(() => null);
    const bankTxRes = required(res, '/sepa Upload click must produce a POST /bankTx request');
    const status = bankTxRes.status();
    const body = await bankTxRes.text().catch(() => '');

    // No documented environment limitation applies to this write path (unlike sell/swap pricing,
    // which depends on mocked outbound HTTP under ENVIRONMENT=loc) -- a non-2xx response here is a
    // real failure, not an expected gap.
    expect(status, `POST /bankTx must succeed: HTTP ${status} -- ${body.slice(0, 400)}`).toBeGreaterThanOrEqual(200);
    expect(status, `POST /bankTx must succeed: HTTP ${status} -- ${body.slice(0, 400)}`).toBeLessThan(300);

    // A successful upload clears the chosen file, so the file name goes and Next is disabled again (the "Uploaded"
    // mark next to the title is always in the page and only fades in, so its visibility proves nothing).
    await expect(page.getByText('e2e-sepa.xml')).toHaveCount(0, { timeout: 15000 });
    await expect(nextBtn).toBeDisabled();
    // The row of exactly this file: the API answers 2xx for an already stored reference without storing a row, so
    // the lookup goes by the unique reference this file carries, not by a marker an earlier run may have used.
    // Only the remittance is compared: the API reads amount and currency from TxDtls/Amt, which this minimal file
    // leaves out (the camt.053 builder of /sepa/manual writes it, and that case checks both).
    const row = await waitForRow<{ remittanceInfo: string | null }>(
      `SELECT "remittanceInfo" AS "remittanceInfo" FROM bank_tx WHERE "accountServiceRef" = $1`,
      [acctSvcrRef(xml)],
      20000,
    );
    expect(row.remittanceInfo).toBe(remittance);
  });

  // ---------------------------------------------------------------------------
  // /sepa/manual
  // ---------------------------------------------------------------------------

  test('/sepa/manual renders transaction/account/counterparty form for Admin', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa/manual', jwt);

    await expect(page.getByText('Manual bank transaction', { exact: true }).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('Transaction details', { exact: true })).toBeVisible();
    await expect(page.getByText('Account', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Counterparty', { exact: true })).toBeVisible();
    await expect(page.getByText('Payment details', { exact: true })).toBeVisible();
    await expect(page.getByText('Booking date', { exact: true })).toBeVisible();
    await expect(page.getByText('Account IBAN', { exact: true })).toBeVisible();
    await expect(page.getByText('Remittance info', { exact: true })).toBeVisible();
    // The button stays enabled and focusable; an empty form shows no hint until the first submit attempt.
    await expect(page.getByRole('button', { name: 'Upload' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload' })).toBeEnabled();
    await expect(page.getByText('Please complete the marked fields.', { exact: true })).toHaveCount(0);
  });

  test('/sepa/manual invalid IBAN names the reason on Upload and sends nothing', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa/manual', jwt);

    await fillSepaManualRequiredFields(page, {
      accountIban: 'NOT-A-VALID-IBAN',
      counterpartyIban: 'ALSO-INVALID',
    });

    // Validations.Iban on accountIban + iban: the click validates and names the reason, no POST /bankTx is made.
    const uploads: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/bankTx')) uploads.push(request.url());
    });
    await page.getByRole('button', { name: 'Upload' }).click();
    await expect(page.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
    expect(uploads).toEqual([]);
  });

  test('/sepa/manual valid form upload stores bank_tx', async ({ page }) => {
    // The screen sends the form fields as JSON to POST bankTx/manual; the API validates them and builds the camt.053
    // statement itself, so the browser sends no statement file.
    test.setTimeout(45000);
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa/manual', jwt);

    const remittanceTag = e2eMail('manual').split('@')[0];
    await fillSepaManualRequiredFields(page, {
      accountIban: TEST_IBAN,
      counterpartyIban: TEST_COUNTERPARTY_IBAN,
    });
    // Overwrite remittance with a unique marker for DB lookup.
    const remittanceInput = page.getByPlaceholder('XXXX-XXXX-XXXX');
    await remittanceInput.fill(`E2E-MANUAL-${remittanceTag}`);

    // Country is optional for Validations rules (not in Required list) — leave unset.
    const uploadBtn = page.getByRole('button', { name: 'Upload' });
    await expect(uploadBtn).toBeEnabled({ timeout: 10000 });

    const responsePromise = page.waitForResponse(
      (r) => r.url().includes('/bankTx/manual') && r.request().method() === 'POST',
      { timeout: 12000 },
    );
    await uploadBtn.click();

    const res = await responsePromise.catch(() => null);
    const bankTxRes = required(
      res,
      '/sepa/manual Upload click must produce a POST /bankTx/manual request (button was enabled and all ' +
        'required fields were filled)',
    );
    const status = bankTxRes.status();
    const body = await bankTxRes.text().catch(() => '');

    expect(status, `POST /bankTx/manual must succeed: HTTP ${status} -- ${body.slice(0, 400)}`).toBe(201);

    // The browser sent the form fields, not a statement.
    const sent = JSON.parse(bankTxRes.request().postData() ?? '{}') as Record<string, unknown>;
    expect(sent).toMatchObject({ remittanceInfo: `E2E-MANUAL-${remittanceTag}`, amount: '42.50', currency: 'EUR' });
    expect(bankTxRes.request().postData() ?? '').not.toContain('<Document');

    // A successful upload empties the form (the "Uploaded" mark next to the title is always in the page and only
    // fades in, so its visibility proves nothing).
    await expect(remittanceInput).toHaveValue('', { timeout: 15000 });
    // The row of this upload, found by its marker (unique per run): the reference is now generated by the API, which
    // answers without a body. The newest row with the marker carries the remittance, amount and currency of the form
    // (EUR is the form's default) and a version 4 UUID as its reference.
    const row = await waitForRow<{ remittanceInfo: string | null; amount: string; currency: string; ref: string }>(
      `SELECT "remittanceInfo" AS "remittanceInfo", amount::text AS amount, currency, "accountServiceRef" AS ref
       FROM bank_tx WHERE "remittanceInfo" = $1 ORDER BY id DESC LIMIT 1`,
      [`E2E-MANUAL-${remittanceTag}`],
      20000,
    );
    expect(row.remittanceInfo).toBe(`E2E-MANUAL-${remittanceTag}`);
    expect(Number(row.amount)).toBe(42.5);
    expect(row.currency).toBe('EUR');
    expect(row.ref).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  // The form checks only that the remittance is given; its length is the server's rule (CreateManualBankTxDto of the
  // API: at most 256 characters, the size of the bank_tx column). The API refuses the request, the screen shows the
  // API's message, keeps every input and lets the user try again, and nothing is stored.
  test('/sepa/manual remittance the API refuses shows its message, keeps the form and stores nothing', async ({
    page,
  }) => {
    test.setTimeout(45000);
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa/manual', jwt);

    const marker = `E2E-MANUAL-LONG-${e2eMail('long').split('@')[0]}-`;
    const remittance = marker.padEnd(300, 'X');
    await fillSepaManualRequiredFields(page, { accountIban: TEST_IBAN, counterpartyIban: TEST_COUNTERPARTY_IBAN });
    const remittanceInput = page.getByPlaceholder('XXXX-XXXX-XXXX');
    await remittanceInput.fill(remittance);

    const uploadBtn = page.getByRole('button', { name: 'Upload' });
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes('/bankTx/manual') && r.request().method() === 'POST',
      { timeout: 12000 },
    );
    await uploadBtn.click();

    // The form accepted the input and sent it; the API answers with its validation refusal.
    const bankTxRes = required(await responsePromise.catch(() => null), '/sepa/manual Upload must POST /bankTx/manual');
    const body = await bankTxRes.text().catch(() => '');
    expect(bankTxRes.status(), `POST /bankTx/manual must be refused: ${body.slice(0, 400)}`).toBe(400);
    const sent = JSON.parse(bankTxRes.request().postData() ?? '{}') as { remittanceInfo?: string };
    expect(sent.remittanceInfo).toBe(remittance);
    const refusal = 'remittanceInfo must be shorter than or equal to 256 characters';
    expect((JSON.parse(body) as { message?: unknown }).message).toEqual([refusal]);

    // The screen shows the refusal, keeps the inputs and offers the upload again.
    await expect(page.getByText(refusal, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(remittanceInput).toHaveValue(remittance);
    await expect(page.getByPlaceholder('CH78 8080 8002 6086 1409 2')).toHaveValue(TEST_IBAN);
    await expect(page.getByPlaceholder('DE89 3704 0044 0532 0130 00')).toHaveValue(TEST_COUNTERPARTY_IBAN);
    await expect(page.getByPlaceholder('John Doe')).toHaveValue('E2E Counterparty');
    await expect(page.locator('input[type="number"]')).toHaveValue('42.50');
    await expect(uploadBtn).toBeEnabled();

    // No bank_tx row carries the marker of this upload (the API refused it before the statement import).
    const stored = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM bank_tx WHERE "remittanceInfo" LIKE $1`,
      [`${marker}%`],
    );
    expect(stored?.n).toBe(0);
  });

  // The counterparty country goes into the statement the API builds as <Ctry> of the counterparty's postal address,
  // and the API stores it as text in bank_tx.country (backend sepa-parser.service.ts getRelatedPartyInfo /
  // getAddress: `country: this.toString(address?.Ctry)`). The country is optional on this form.
  test('/sepa/manual stores a counterparty country autofilled in French as its symbol', async ({ page }) => {
    test.setTimeout(45000);
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa/manual', jwt);

    await fillSepaManualRequiredFields(page, { accountIban: TEST_IBAN, counterpartyIban: TEST_COUNTERPARTY_IBAN });
    await autofill(page.locator('input[name="country"]'), 'Allemagne');
    await expect(page.getByText(COUNTRY_HINT, { exact: true })).toHaveCount(0);

    const row = await uploadSepaManual(page);
    expect(row.country).toBe('DE');
  });

  // A text that names no country leaves the optional field empty: the field shows its hint, and the upload goes out
  // without a country, so the API stores none.
  test('/sepa/manual with an unknown counterparty country shows the hint and uploads without a country', async ({
    page,
  }) => {
    test.setTimeout(45000);
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/sepa/manual', jwt);

    await fillSepaManualRequiredFields(page, { accountIban: TEST_IBAN, counterpartyIban: TEST_COUNTERPARTY_IBAN });
    await autofill(page.locator('input[name="country"]'), 'Allemagn');
    await expect(page.getByText(COUNTRY_HINT, { exact: true })).toBeVisible();

    const row = await uploadSepaManual(page);
    expect(row.country).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // /stickers
  // ---------------------------------------------------------------------------

  test('/stickers is reachable without authentication', async ({ page }) => {
    await page.goto('/stickers');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/stickers');
    await expect(page.getByText('Open CryptoPay Stickers', { exact: true }).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('Route', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('External IDs (comma separated)', { exact: true })).toBeVisible();
    await expect(page.getByText('Type', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Mode', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download' })).toBeDisabled();
  });

  test('/stickers invalid route shows recipient-not-recognized error', async ({ page }) => {
    await page.goto('/stickers');
    await page.waitForLoadState('networkidle');

    // Route input: autocomplete="route" becomes HTML name="route".
    const routeInput = page.locator('input[name="route"]');
    await routeInput.fill('e2e-unknown-route-does-not-exist');
    await routeInput.blur();

    // Debounced validation (~500ms) → errorRecipient text with the unknown name.
    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('e2e-unknown-route-does-not-exist')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download' })).toBeDisabled();
  });

  // A shared /stickers?route=… link puts the route into the hint. Tags in it must stay text.
  test('/stickers unknown route with markup from the link is shown as text', async ({ page }) => {
    const route = '<link>Pay here</link> <strong>now</strong>';
    await page.goto(`/stickers?route=${encodeURIComponent(route)}`);

    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 20000 });
    const name = page.getByText(route, { exact: true });
    await expect(name).toBeVisible();
    expect(await name.evaluate((element) => element.tagName)).toBe('STRONG');
    await expect(page.getByRole('link', { name: 'Pay here' })).toHaveCount(0);
  });

  // i18next placeholders and nesting in the route must not be resolved by the hint's translation.
  test('/stickers unknown route with i18next placeholders from the link is shown verbatim', async ({ page }) => {
    const route = '{{supportLink}} $t(general/errors.invoice)';
    await page.goto(`/stickers?route=${encodeURIComponent(route)}`);

    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 20000 });
    const name = page.getByText(route, { exact: true });
    await expect(name).toBeVisible();
    expect(await name.evaluate((element) => element.tagName)).toBe('STRONG');
  });

  // The page clears ?route=… from its URL by a replace: a push left a second /stickers entry, so the first Back stayed
  // on the page (navigation rule, CONTRIBUTING.md "Navigation: the way back"). The first Back leads to the root, which
  // follows rootLoginRedirect: signed out, it goes on to /login, or stays at `/` when the switch is off.
  test('/stickers?route=…: opened directly, the first Back leads to the root', async ({ page }) => {
    await page.goto('/stickers?route=e2e-unknown-route-does-not-exist');
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/stickers');
    await expect.poll(() => new URL(page.url()).search, { timeout: 20000 }).toBe('');

    await page.getByRole('button', { name: 'Back' }).first().click();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 })
      .toBe(testSwitch('rootLoginRedirect') ? '/login' : '/');
  });

  test('/stickers valid Lightning payment route validates and enables Download', async ({ page }) => {
    // createPaymentLink inserts a Lightning deposit_route + payment_link (SQL factory).
    const user = await createUser({
      walletIndex: nextWalletIndex(),
      tag: 'stickers-ok',
      kycLevel: 30,
      completePersonalData: true,
    });
    const pl = await createPaymentLink(user.jwt, { tag: 'stickers-route', amount: 10 });
    expect(pl.routeId, 'createPaymentLink must return routeId').toBeTruthy();
    // /stickers is anonymous: the API shows the route only while its owner is open to anonymous invoices
    // (DFXswiss/backend#6213); see openToAnonymousInvoices.
    await openToAnonymousInvoices(user.userDataId);

    await page.goto('/stickers');
    await page.waitForLoadState('networkidle');

    const routeInput = page.locator('input[name="route"]');
    await routeInput.fill(String(pl.routeId));
    await routeInput.blur();

    // Fill external IDs too -- Download requires BOTH a validated route AND isValid (route +
    // externalIds; see stickers.screen.tsx: disabled={!isValid || !validatedRecipient || ...}), so
    // an enabled Download button is a real, hard success signal. It cannot be true before the
    // debounced validation request has even started, unlike "no spinner and no error visible yet".
    await page.locator('input[name="externalIds"]').fill(pl.uniqueId);
    await page.locator('input[name="externalIds"]').blur();

    const errorText = page.getByText(/DFX does not recognize a recipient with the name/i);
    const downloadBtn = page.getByRole('button', { name: 'Download' });

    await expect(downloadBtn).toBeEnabled({ timeout: 15000 });
    await expect(errorText).toHaveCount(0);
  });

  // ---------------------------------------------------------------------------
  // /blockchain/tx
  // ---------------------------------------------------------------------------

  test('/blockchain/tx renders contract signing form for Admin', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/blockchain/tx', jwt);

    await expect(page.getByText('Transaction signing', { exact: true }).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('Blockchain', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Contract address', { exact: true })).toBeVisible();
    await expect(page.getByText('Transaction (Input data)', { exact: true })).toBeVisible();
    await expect(page.getByText('Drop JSON file here', { exact: true })).toBeVisible();
    await expect(page.getByText('Signer', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign transaction' })).toBeVisible();
    // No JSON file → Custom validation requires application/json → submit disabled.
    await expect(page.getByRole('button', { name: 'Sign transaction' })).toBeDisabled();
  });

  test('/blockchain/tx rejects non-JSON file and stays disabled without valid JSON', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/blockchain/tx', jwt);

    // Fill contract address so only file validation remains.
    const contractInput = page.locator('input[name="contract-address"]');
    await contractInput.fill('0x0000000000000000000000000000000000000001');
    await contractInput.blur();

    // Non-JSON mime type fails Validations.Custom (json_file).
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'not-json.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('{}', 'utf8'),
    });
    await expect(page.getByRole('button', { name: 'Sign transaction' })).toBeDisabled();

    // Valid JSON enables submit (client-side only — we do not require on-chain success).
    await fileInput.setInputFiles({
      name: 'calldata.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ data: '0x' }), 'utf8'),
    });
    await expect(page.getByText('calldata.json')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Sign transaction' })).toBeEnabled({ timeout: 10000 });
  });

  test('/blockchain/tx submit fails on offline RPC (expected — fixme the on-chain step)', async ({ page }) => {
    // The screen's own flow after a successful sign call opens a direct JsonRpcProvider to a real
    // RPC endpoint and awaits the transaction receipt (`provider.waitForTransaction`). The page
    // fixture answers every off-stack request with a fake empty 200 instead of a network error
    // (see fixtures/auth.ts isolateFromExternalHosts), so that provider call can hang indefinitely
    // rather than reject quickly — waiting on any UI signal that depends on it resolving is unsafe.
    // Only assert what resolves promptly: the initial sign-call request/response.
    test.setTimeout(30000);
    const { jwt } = await loginAs('Admin');
    await openScreen(page, '/blockchain/tx', jwt);

    await page.locator('input[name="contract-address"]').fill('0x0000000000000000000000000000000000000001');
    await page.locator('input[type="file"]').setInputFiles({
      name: 'calldata.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ to: '0x0', data: '0x' }), 'utf8'),
    });

    const signBtn = page.getByRole('button', { name: 'Sign transaction' });
    await expect(signBtn).toBeEnabled({ timeout: 10000 });

    const responsePromise = page.waitForResponse(
      (r) => r.url().includes('contractTransaction') || r.url().includes('gs/evm'),
      { timeout: 15000 },
    );
    await signBtn.click();

    const res = await responsePromise.catch(() => null);
    const status = res?.status();
    const body = res ? await res.text().catch(() => '') : '';

    // Deliberately do NOT wait on "Open Explorer" / error-text UI signals here: they depend on
    // the screen's own JsonRpcProvider.waitForTransaction() call settling, which this offline
    // sandbox cannot guarantee within any bounded time (see comment above).
    test.fixme(
      true,
      `/blockchain/tx on-chain signing is not achievable offline (no real RPC reachable): ` +
        `sign-call response HTTP ${status ?? 'no-response'} ${body.slice(0, 300)}`,
    );
  });
});
