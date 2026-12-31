/**
 * Identity verification inside the passkey wallet (/wallet/kyc, switch `walletKyc`) against the real DFX API and
 * wallet-api — owns: /wallet/kyc
 *
 * The page frames the app's KYC flow (src/screens/kyc.screen.tsx) with the wallet's own header and Back; it is opened
 * with the wallet page it returns to (`?return=buy`, the position of the hint "Identity needed" of the wallet's buy
 * page, which links here once this page is merged). Each case runs for a PRF account (the virtual authenticator with
 * PRF) and for a password account (without PRF; CONTRIBUTING.md, "Password wallets are equal to PRF wallets"), both on
 * the loc build against the wallet-api of that build, whose DFX login the harness's `api` accepts (the `loc` login
 * text), as PW-TR-006 of passkey-wallet.spec.ts does for the trade pages.
 *
 * What a case proves, through the browser and Postgres:
 * - the route opens the page in the wallet, under its own title, and signs in to DFX with the wallet's own login
 *   address (one POST /v1/auth with that address);
 * - the flow starts on the page and its contact step sends the page itself (`/wallet/kyc?return=buy` on the app's public
 *   address, which in production is the wallet's own origin) as the return page of the confirmation mail; with the mail of a verified account the API sends the merge mail,
 *   whose `/account-merge` link carries exactly that page as `return-url`;
 * - Back returns to the buy page, and the page opened again continues with the state the API keeps;
 * - after the merge is confirmed (in another browser, as a mail app opens the link) OK on the page ends the merged-away
 *   DFX session (which locks the wallet, as every DFX logout does), the wallet opened again on the page signs in again
 *   with its own address, which now belongs to the verified account, the page
 *   shows that account's completed status, and Continue returns to the buy page — nothing leads into the main app.
 *
 * - after the identification the API asks for a strict two-factor authentication before it goes on with the financial
 *   data: the page shows the app's two-factor screen in place, Back leaves it for the overview, the code of the
 *   verification mail (read from its stored notification) is logged as strict, and the flow goes on with the first
 *   question of the financial data, all without /2fa;
 * - with that log, the financial data as the last open step: its change notice names the support page as text only,
 *   Back inside the step returns to the overview of the page, the API completes the step, and the page returns by
 *   itself to /wallet/buy without the return parameter.
 *
 * Follows the switches it depends on in the switch set of the run (recorded on the case) and never skips: `walletKyc`
 * (off, /wallet/kyc shows what the app shows for a path it does not know, and the case ends there; app-routes.test.tsx,
 * "wallet KYC route", proves both positions of the route as well), and for the password account the password wallet
 * on both sides of the loc build (passwordWalletOn with target `loc`).
 *
 * What the tests plant: the verified account the mail belongs to (createUser, KYC level 50, with personal data), as
 * the merge cases of sell-swap.spec.ts do; for the steps after the identification, on the wallet's own DFX account,
 * a mail, complete personal data, KYC level 30, a trade approval and completed contact, personal, nationality and
 * identification steps, as kyc-continue-race.spec.ts plants them, for the last-step case a strict two-factor log for the
 * IPs the API may see the browser by (the two-factor case enters the mail code instead), and every answer of the financial data but the change notice (through the API's step URL); nothing in
 * wallet-api. The mail is a generated placeholder address (testEmail); the harness sends no mail out, the case reads the
 * stored notification.
 *
 * Not covered here:
 * - the identification itself (Sumsub or IDnow) inside the page: its row is planted as completed;
 * - the return of the mail link itself into a signed-in wallet tab: the link opens /account-merge, whose "My account"
 *   continues to the return page only with an access token of the signed-in browser; the wallet then asks for the
 *   passkey of a new opening, which the virtual authenticator of another tab does not hold;
 * - the authenticator app as second factor: it is the factor of staff accounts only, which are no wallet accounts;
 *   tfa-screen-wallet.test.tsx covers the wallet's hint for it.
 */

import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Page, Request } from '@playwright/test';
import {
  decryptPii,
  expect,
  isolateFromExternalHosts,
  queryOne,
  required,
  test,
  testEmail,
  waitForMatchingRow,
  waitForRow,
  withDb,
} from './fixtures';
import { cleanupCreatedData, createKycStep, createUser, ensurePersonalDataComplete } from './fixtures/factories';
import {
  backToDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet,
  registerPasswordWallet,
  registerWallet,
  walletPage,
} from './fixtures/passkey-wallet';
import { passwordWalletOn, switchOn } from './fixtures/password-wallet';
import { expectUnknownPage } from './fixtures/switch-off';
import { setWalletApiReachable } from './fixtures/wallet-api';

const TITLE = 'Verify identity';
const PASSWORD = 'correct horse battery kyc';

type Kind = 'prf' | 'password';

/**
 * The confirmation link (`/account-merge?otp=…`) in a decrypted notification, wherever the mail data carries it; the
 * mail's reject link (`…&action=reject`, account-merge.service.ts `buildRejectUrl`) never carries a return page.
 */
function accountMergeLink(data: string): URL | undefined {
  const links: URL[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      if (!value.includes('/account-merge?')) return;
      try {
        links.push(new URL(value, process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test'));
      } catch {
        // not a URL on its own
      }
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(visit);
    }
  };
  visit(JSON.parse(data));
  return links.find(
    (link) => link.pathname === '/account-merge' && link.searchParams.get('otp') && !link.searchParams.has('action'),
  );
}

/** Records the DFX sign-ins of the page (POST /v1/auth) by the address they sign in with. */
function recordSignIns(page: Page): string[] {
  const signIns: string[] = [];
  page.on('request', (request: Request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
      signIns.push((request.postDataJSON() as { address: string }).address);
  });
  return signIns;
}

/** The passkey (and for a password account its password) of a new opening of the wallet, as a visitor answers them. */
async function reopen(page: Page, kind: Kind): Promise<void> {
  const login = page.getByText('Log in with your passkey');
  const unlock = page.getByRole('heading', { name: 'Unlock your wallet' });
  const kyc = walletPage(page, TITLE);
  await expect(login.or(unlock).or(kyc)).toBeVisible({ timeout: 30_000 });
  if (await login.isVisible()) await page.getByRole('button', { name: 'Log in' }).click();
  if (kind === 'password') {
    await expect(unlock.or(kyc)).toBeVisible({ timeout: 30_000 });
    if (await unlock.isVisible()) {
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: 'Unlock' }).click();
    }
  }
  await expect(kyc).toBeVisible({ timeout: 30_000 });
}

/** /wallet/kyc opened through its route with the buy page as its return target, as the buy page's hint opens it. */
async function openKyc(page: Page, kind: Kind): Promise<void> {
  await page.goto(`${new URL(page.url()).origin}/wallet/kyc?return=buy&lang=en`);
  await reopen(page, kind);
  await expect(walletPage(page, TITLE).getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
}

/**
 * A new wallet of `kind` on the loc build, open on the desk: its DFX login address (index 0) and the page's origin. A
 * password account follows the password wallet on both sides first (passwordWalletOn); undefined ends the case there.
 * The page needs the switch walletKyc, followed in the switch set of the run: while it is off the wallet proves
 * /wallet/kyc unreachable (expectUnknownPage) and answers undefined as well.
 */
async function openNewWallet(
  page: Page,
  kind: Kind,
  name: string,
): Promise<{ address: string; origin: string } | undefined> {
  await setWalletApiReachable(true);
  if (kind === 'password' && !(await passwordWalletOn(page, `${name} password switched off`, 'loc'))) return undefined;
  await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWallet(page);
  if (kind === 'prf') await registerWallet(page, `${name} wallet`);
  else await registerPasswordWallet(page, `${name} password wallet`, PASSWORD);
  const origin = new URL(page.url()).origin;
  // walletKyc in the switch set of the run, recorded on the case: off, /wallet/kyc shows what the app shows for a path
  // it does not know (featureRoute of App.tsx), and the case ends there.
  if (!switchOn('walletKyc')) {
    await expectUnknownPage(page, origin, '/wallet/kyc');
    return undefined;
  }
  // A new wallet receives on index 0, the same address the wallet signs in to DFX with.
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  return { address, origin };
}

/** The DFX account the wallet's first DFX sign-in on /wallet/kyc created, and its KYC code. */
async function walletAccount(
  page: Page,
  kind: Kind,
  address: string,
): Promise<{ userDataId: number; kycHash: string }> {
  const signIns = recordSignIns(page);
  await openKyc(page, kind);
  await expect.poll(() => signIns.length, { timeout: 60_000 }).toBeGreaterThan(0);
  const user = required(
    await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1 LIMIT 1`,
      [address],
      20000,
    ),
    'the DFX account of the wallet address',
  );
  const row = required(
    await queryOne<{ kycHash: string }>(`SELECT "kycHash" AS "kycHash" FROM user_data WHERE id = $1`, [
      user.userDataId,
    ]),
    'the KYC code of the wallet account',
  );
  return { userDataId: user.userDataId, kycHash: row.kycHash };
}

async function completedStep(userDataId: number, name: string, extra: { type?: string; result?: string } = {}) {
  const existing = await queryOne<{ id: number }>(
    `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = $2 ORDER BY id LIMIT 1`,
    [userDataId, name],
  );
  if (existing) {
    await withDb((client) =>
      client.query(`UPDATE kyc_step SET status = 'Completed', result = COALESCE($2, result) WHERE id = $1`, [
        existing.id,
        extra.result ?? null,
      ]),
    );
    return;
  }
  await createKycStep(userDataId, { name, status: 'Completed', sequenceNumber: 0, ...extra });
}

/**
 * The starting state of the steps after the identification, as kyc-continue-race.spec.ts plants it: the wallet account
 * with a mail, complete personal data, KYC level 30, its contact, personal, nationality and identification steps
 * completed and a trade approval (no recommendation step), so the next step the API starts is the financial data.
 */
async function plantIdentDone(userDataId: number): Promise<void> {
  await ensurePersonalDataComplete(userDataId, { country: 'CH' });
  await withDb((client) =>
    client.query(`UPDATE user_data SET mail = $2, "kycLevel" = 30, "tradeApprovalDate" = NOW() WHERE id = $1`, [
      userDataId,
      testEmail('wallet-kyc-financial'),
    ]),
  );
  await completedStep(userDataId, 'ContactData');
  await completedStep(userDataId, 'PersonalData');
  await completedStep(userDataId, 'NationalityData', { result: JSON.stringify({ nationality: { symbol: 'CH' } }) });
  await completedStep(userDataId, 'Ident', { type: 'SumsubAuto' });
}

/**
 * The verified account the mail belongs to, with every step of the API's ladder done (requiredKycSteps of the API for a
 * personal account: contact, personal and nationality data, the recommendation unless a trade approval is set, the tax
 * residence, the identification, the financial data and the DFX approval), so the merged account's status is complete
 * and the page offers Continue back into the wallet instead of starting a step.
 */
async function plantVerified(userDataId: number): Promise<void> {
  await withDb((client) =>
    client.query(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [userDataId]),
  );
  await completedStep(userDataId, 'ContactData');
  await completedStep(userDataId, 'PersonalData');
  await completedStep(userDataId, 'NationalityData', { result: JSON.stringify({ nationality: { symbol: 'CH' } }) });
  await completedStep(userDataId, 'TaxResidence');
  await completedStep(userDataId, 'Ident', { type: 'SumsubAuto' });
  await completedStep(userDataId, 'FinancialData');
  await completedStep(userDataId, 'DfxApproval');
}

/**
 * The IPs the API may know the browser's requests by: the addresses of this container (the browser runs in it; the
 * step URLs reach the API through its local forwarder) and of front-api and the proxy (the API base of the app), in case
 * the API does not take the client address from their forwarding headers.
 */
async function browserIps(): Promise<string[]> {
  const own = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .map((entry) => entry.address);
  const hops: string[] = [];
  for (const host of ['front-api', 'proxy']) {
    const found = await lookup(host, { all: true }).catch(() => []);
    hops.push(...found.map((entry) => entry.address));
  }
  const ips = [...own, ...hops];
  return [...new Set([...ips, ...ips.filter((ip) => isIPv4(ip)).map((ip) => `::ffff:${ip}`)])];
}

/** A strict two-factor log for those IPs, which the API asks for before it continues into the financial data. */
async function markStrictTfa(userDataId: number): Promise<void> {
  const ips = await browserIps();
  await withDb(async (client) => {
    for (const ip of ips) {
      await client.query(
        `INSERT INTO kyc_log (type, comment, "userDataId", "ipAddress", created, updated)
         VALUES ('TfaLog', 'Strict (App)', $1, $2, NOW(), NOW())`,
        [userDataId, ip],
      );
    }
  });
}

/** The verification mails (two-factor codes) the API stored for the account so far. */
async function verificationMailCount(userDataId: number): Promise<number> {
  const row = await queryOne<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM notification WHERE "userDataId" = $1 AND context = 'VerificationMail'`,
    [userDataId],
  );
  return Number(row?.n ?? 0);
}

/**
 * The code of the newest verification mail after `before` mails, read from its stored notification (`texts[].params
 * .code`, as account.spec.ts reads it); the harness sends no mail out.
 */
async function verificationCode(userDataId: number, before: number): Promise<string> {
  await expect.poll(() => verificationMailCount(userDataId), { timeout: 30_000 }).toBeGreaterThan(before);
  const row = required(
    await queryOne<{ data: string }>(
      `SELECT data FROM notification WHERE "userDataId" = $1 AND context = 'VerificationMail' ORDER BY id DESC LIMIT 1`,
      [userDataId],
    ),
    'the verification mail of the two-factor step',
  );
  const texts = (JSON.parse(decryptPii(row.data)) as { texts?: { params?: { code?: unknown } }[] }).texts ?? [];
  const code = texts.map((entry) => entry?.params?.code).find((value) => typeof value === 'string' && value.length > 0);
  return required(code as string | undefined, 'the code in the verification mail');
}

type FinancialQuestion = {
  key: string;
  type: string;
  options?: { key: string }[];
  conditions?: { question: string; response: string }[];
};

/**
 * Starts the financial data step with the API (PUT /v2/kyc with the account's KYC code) and answers every question
 * except the change notice through its step URL, so the page shows that notice as the last open question.
 */
async function answerAllButNotice(kycHash: string): Promise<void> {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json', 'x-kyc-code': kycHash };
  const started = await fetch(`${apiBase()}/v2/kyc`, { method: 'PUT', headers });
  expect(started.ok, `PUT /v2/kyc answered ${started.status}`).toBe(true);
  const session = (await started.json()) as { currentStep?: { name: string; session?: { url: string } } };
  expect(session.currentStep?.name).toBe('FinancialData');
  const stepUrl = new URL(required(session.currentStep?.session?.url, 'the URL of the financial data step'));
  const path = `${apiBase()}${stepUrl.pathname}`;
  const read = await fetch(`${path}?lang=EN`, { headers });
  expect(read.ok, `GET of the financial data answered ${read.status}`).toBe(true);
  const { questions } = (await read.json()) as { questions: FinancialQuestion[] };
  expect(questions.map((question) => question.key)).toContain('notification_of_changes');
  const responses: { key: string; value: string }[] = [];
  for (const question of questions) {
    if (question.key === 'notification_of_changes') continue;
    const shown =
      !question.conditions?.length ||
      question.conditions.some((c) => responses.some((r) => r.key === c.question && r.value === c.response));
    if (!shown) continue;
    responses.push({ key: question.key, value: question.options?.length ? question.options[0].key : 'E2E' });
  }
  const saved = await fetch(path, { method: 'PUT', headers, body: JSON.stringify({ responses }) });
  expect(saved.ok, `PUT of the financial data answered ${saved.status}`).toBe(true);
}

/**
 * Goes on with Next through answered questions of the financial data until the change notice shows. The step opens on
 * the first visible question without an answer of a question list that the app filters with the answers it held before
 * it read the stored ones (FinancialData of kyc.screen.tsx, on /kyc as well); the conditional questions the stored
 * answers show (the descriptions of the occupation and of the risky business) are left out of that count, so the step
 * opens that many answered questions before the notice. Each of them shows its stored answer, and Next keeps it.
 */
async function nextUntilNotice(kyc: ReturnType<typeof walletPage>, notice: ReturnType<Page['getByText']>) {
  const next = kyc.getByRole('button', { name: 'Next' });
  await expect(notice.or(next)).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 4 && !(await notice.isVisible()); i++) {
    const position = await kyc.getByText(/^\d+\/\d+$/).textContent();
    await expect(next).toBeEnabled({ timeout: 10_000 });
    await next.click();
    await expect(kyc.getByText(/^\d+\/\d+$/)).not.toHaveText(position ?? '', { timeout: 30_000 });
  }
  await expect(notice).toBeVisible({ timeout: 30_000 });
}

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

/** The app's public address, as the build bakes it in (REACT_APP_PUBLIC_URL, read by appOrigin of the app). */
function appUrl(): string {
  return (process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test').replace(/\/+$/, '');
}

test.describe('Identity verification inside the passkey wallet', () => {
  test.afterEach(async () => {
    await cleanupCreatedData();
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`${kind}: /wallet/kyc signs in with the wallet address, sends itself as the return page of the merge mail, returns with Back and after the merge to /wallet/buy`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(420_000);
      await setWalletApiReachable(true);
      const opened = await openNewWallet(page, kind, 'E2E kyc');
      if (!opened) return;
      const { address, origin } = opened;

      const signIns = recordSignIns(page);
      await openKyc(page, kind);
      const kyc = walletPage(page, TITLE);
      await expect.poll(() => signIns.length, { timeout: 60_000 }).toBeGreaterThan(0);
      expect(new Set(signIns)).toEqual(new Set([address]));
      const wallet = required(
        await waitForRow<{ userDataId: number }>(
          `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1 LIMIT 1`,
          [address],
          20000,
        ),
        'the DFX account of the wallet address',
      );
      await expect(kyc.getByRole('button', { name: 'Start' })).toBeVisible({ timeout: 30_000 });

      // Back returns to the page that opened the KYC page, inside the wallet.
      await kyc.getByRole('button', { name: 'Back' }).click();
      await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 30_000 });

      // Opened again, the flow starts with the contact step and sends this page as the return page of the mail.
      await openKyc(page, kind);
      const master = await createUser({
        tag: `wallet-kyc-${kind}`,
        kycLevel: 50,
        completePersonalData: true,
        language: 'EN',
      });
      const masterMail = required(master.mail, 'createUser returns the mail it set');
      await plantVerified(master.userDataId);
      await walletPage(page, TITLE).getByRole('button', { name: 'Start' }).click();
      const mailInput = walletPage(page, TITLE).getByPlaceholder('example@mail.com');
      await expect(mailInput).toBeVisible({ timeout: 30_000 });
      await mailInput.fill(masterMail);
      await walletPage(page, TITLE).getByRole('button', { name: 'Next' }).click();
      const contactPut = page.waitForResponse((response) => {
        const request = response.request();
        return request.method() === 'PUT' && (request.postData() ?? '').includes(masterMail);
      });
      await walletPage(page, TITLE).getByRole('button', { name: 'Confirm' }).click();
      const contactResponse = await contactPut;
      expect(contactResponse.ok(), `contact data PUT returned ${contactResponse.status()}`).toBe(true);
      const sent = contactResponse.request().postDataJSON() as { redirectUri?: string };
      // The app's public address (appOrigin, REACT_APP_PUBLIC_URL of the build), which the mail link opens: in production
      // the wallet's own origin; here the wallet runs on localhost:3001 (its relying party), the public address is the
      // frontend's (E2E_FRONTEND_URL).
      expect(sent.redirectUri).toBe(`${appUrl()}/wallet/kyc?return=buy`);
      expect(new URL(page.url()).origin).toBe(origin);

      // The mail of a verified account: the API sends the merge mail; its link returns to this page.
      await expect(
        walletPage(page, TITLE).getByText(/It looks like you already have an account with DFX\./),
      ).toBeVisible({
        timeout: 30_000,
      });
      await expect(page).toHaveURL(/\/wallet\/kyc\?return=buy/);
      const mail = await waitForMatchingRow<{ data: string }>(
        `SELECT n.data FROM notification n WHERE n."userDataId" IN ($1, $2) ORDER BY n.id DESC`,
        [master.userDataId, wallet.userDataId],
        (row) => accountMergeLink(decryptPii(row.data)) !== undefined,
        30000,
      );
      const mergeLink = required(accountMergeLink(decryptPii(mail.data)), 'the /account-merge link in the merge mail');
      expect(mergeLink.searchParams.get('return-url')).toBe(sent.redirectUri);

      // The merge confirmed in another browser, as a mail app opens the link.
      const mailBrowser = await browser.newContext();
      try {
        const mailPage = await mailBrowser.newPage();
        await isolateFromExternalHosts(mailPage);
        await mailPage.goto(mergeLink.href);
        const add = mailPage.getByRole('button', { name: 'Add wallet address', exact: true });
        await expect(add).toBeEnabled({ timeout: 30_000 });
        await add.click();
        await expect(mailPage.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30_000 });
      } finally {
        await mailBrowser.close();
      }
      await waitForRow(
        `SELECT id FROM account_merge WHERE "masterId" = $1 AND "slaveId" = $2 AND "isCompleted" = true LIMIT 1`,
        [master.userDataId, wallet.userDataId],
        20000,
      );

      // OK on the page: the merged-away session ends. A DFX logout locks the passkey wallet as well (passkey-lock.ts,
      // called by the WalletContextProvider on every DFX logout), so the customer opens it again on this page; the wallet
      // then signs in again with its own address (now an address of the verified account) and shows that account's
      // completed status; Continue returns to the buy page.
      const before = signIns.length;
      await walletPage(page, TITLE).getByRole('button', { name: 'OK', exact: true }).click();
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await reopen(page, kind);
      await expect.poll(() => signIns.length, { timeout: 60_000 }).toBeGreaterThan(before);
      expect(new Set(signIns)).toEqual(new Set([address]));
      const merged = walletPage(page, TITLE);
      await expect(merged.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 60_000 });
      await expect(page).toHaveURL(/\/wallet\/kyc\?return=buy/);
      await merged.getByRole('button', { name: 'Continue' }).click();
      await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 30_000 });
      expect(new URL(page.url()).searchParams.has('return')).toBe(false);
    });

    // The API asks for a strict two-factor log before it continues into the financial data (kyc-continue-race.spec.ts).
    // For a wallet account with a mail address that is a mail code (tfa.service.ts `setup`, logged as strict by
    // `verify`): the page shows the app's two-factor screen in place, the code from the mail continues to the financial
    // data, and nothing leads into the main app (no /2fa).
    test(`${kind}: after the identification the mail code of the two-factor step on /wallet/kyc continues to the financial data`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const opened = await openNewWallet(page, kind, 'E2E kyc tfa');
      if (!opened) return;
      const account = await walletAccount(page, kind, opened.address);
      await plantIdentDone(account.userDataId);
      await openKyc(page, kind);
      const kyc = walletPage(page, TITLE);
      await kyc.getByRole('button', { name: 'Continue' }).click({ timeout: 30_000 });
      const tfa = kyc.getByTestId('wallet-kyc-tfa');
      await expect(
        tfa.getByText('We have emailed you a 6-digit code. Please enter it here.', { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(/\/wallet\/kyc\?return=buy/);

      // Back leaves the two-factor step for the overview of the page, not the page
      await kyc.getByRole('button', { name: 'Back' }).click();
      await expect(tfa).toHaveCount(0);
      await expect(page).toHaveURL(/\/wallet\/kyc\?return=buy/);
      // opened again, the screen asks the API for a new code; the newest mail holds it
      const mailsBefore = await verificationMailCount(account.userDataId);
      await kyc.getByRole('button', { name: 'Continue' }).click();
      // its name stands in the field, in the glass design (switch walletGlassDesign) above it
      const field = tfa.getByRole('spinbutton', { name: 'Email code' });
      await expect(field).toBeVisible({ timeout: 30_000 });

      const code = await verificationCode(account.userDataId, mailsBefore);
      await field.fill(code);
      await tfa.getByRole('button', { name: 'Next' }).click();
      await waitForRow(
        `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog' AND comment LIKE 'Strict%' LIMIT 1`,
        [account.userDataId],
        20000,
      );
      // the flow goes on with the step that asked for the code: the first question of the financial data
      await expect(tfa).toHaveCount(0, { timeout: 30_000 });
      await expect(kyc.getByText(/^1\/\d+$/)).toBeVisible({ timeout: 30_000 });
      await waitForRow(
        `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'FinancialData' AND status = 'InProgress' LIMIT 1`,
        [account.userDataId],
        20000,
      );
      await expect(page).toHaveURL(/\/wallet\/kyc\?return=buy/);
      expect(new URL(page.url()).pathname).not.toBe('/2fa');
    });

    // The last open step done on the page: the financial data with its change notice as plain text; the API completes
    // the step, the page returns by itself to the page that opened it.
    test(`${kind}: the last open step done on /wallet/kyc completes it and returns to /wallet/buy by itself`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const opened = await openNewWallet(page, kind, 'E2E kyc last step');
      if (!opened) return;
      const account = await walletAccount(page, kind, opened.address);
      await plantIdentDone(account.userDataId);
      await markStrictTfa(account.userDataId);
      await answerAllButNotice(account.kycHash);

      await openKyc(page, kind);
      const kyc = walletPage(page, TITLE);
      await kyc.getByRole('button', { name: 'Continue' }).click({ timeout: 30_000 });
      const notice = kyc.getByText(/app\.dfx\.swiss\/support\/issue/);
      await nextUntilNotice(kyc, notice);
      // the change notice names the support page as text only: no link into the main app
      await expect(kyc.getByRole('link')).toHaveCount(0);
      await expect(kyc.locator('a[href*="support"]')).toHaveCount(0);

      // Back inside the step returns to the overview of the page, not out of it
      await kyc.getByRole('button', { name: 'Back' }).click();
      await expect(kyc.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(/\/wallet\/kyc\?return=buy/);
      await kyc.getByRole('button', { name: 'Continue' }).click();
      await nextUntilNotice(kyc, notice);

      await notice.click();
      await kyc.getByRole('button', { name: 'Next' }).click();
      await waitForRow(
        // completed, or one of the review states of the API (InReviewStatuses of review-status.enum.ts)
        `SELECT id FROM kyc_step WHERE "userDataId" = $1 AND name = 'FinancialData'
           AND status IN ('Completed', 'Finished', 'ExternalReview', 'InternalReview', 'ManualReview', 'PartiallyApproved', 'DataRequested', 'Paused')
           LIMIT 1`,
        [account.userDataId],
        30000,
      );
      await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
      expect(new URL(page.url()).searchParams.has('return')).toBe(false);
    });
  }
});
