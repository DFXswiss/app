/**
 * Auth / session area e2e — owns:
 *   /, /login, /login/mail, /login/wallet, /wallet, /wallet/receive, /wallet/receive/address,
 *   /wallet/buy, /wallet/send, /wallet/send/address, /wallet/sell, /wallet/tx/:txid,
 *   /connect, /mail-login, /2fa, /account-merge
 *
 * Browser drives the real frontend; Postgres proves login, 2FA, and merge side-effects.
 *
 * Not covered (by design / environment limits):
 * - Staff sessionMode on /2fa (requires support-dashboard elevated sessions).
 * - App/TOTP authenticator branch on /2fa (only staff / non-mail accounts; no authenticator
 *   dependency allowed in this lane). Customer accounts with mail use the mail-code branch.
 */

import type { Page } from '@playwright/test';
import {
  completeMailLogin,
  expect,
  gotoWithSession,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  requestMailLogin,
  required,
  signatureLogin,
  test,
  testEmail,
  testWallet,
  waitForRow,
} from './fixtures';
import { cleanupCreatedData, createUser, e2eMail, trackRow } from './fixtures/factories';
import {
  ensurePasskeyPage,
  ensurePasskeyWallet,
  installVirtualPasskey,
  PASSKEY_PAGE_ORIGIN,
  passkeyRegistrationRoute,
} from './passkey-virtual-authenticator';

/** Parse a 6-digit verification code from a notification row (VerificationMail / EmailVerification). */
function codeFromNotificationData(data: string): string {
  let parsed: { texts?: Array<{ params?: { code?: string } }> };
  try {
    parsed = JSON.parse(data) as typeof parsed;
  } catch (e) {
    throw new Error(`codeFromNotificationData: failed to JSON.parse notification.data: ${e}`);
  }
  const texts = parsed.texts;
  if (!Array.isArray(texts)) {
    throw new Error('codeFromNotificationData: notification.data.texts is not an array');
  }
  for (const entry of texts) {
    const code = entry?.params?.code;
    if (typeof code === 'string' && code.length > 0) return code;
  }
  throw new Error('codeFromNotificationData: no texts[].params.code found');
}

async function waitForVerificationCode(
  userDataId: number,
  context: 'VerificationMail' | 'EmailVerification',
  timeoutMs = 20000,
): Promise<string> {
  const row = await waitForRow<{ data: string }>(
    `SELECT n.data FROM notification n
     WHERE n."userDataId" = $1 AND n.context = $2
     ORDER BY n.id DESC LIMIT 1`,
    [userDataId, context],
    timeoutMs,
  );
  return codeFromNotificationData(row.data);
}

/** Complete the mail-based /2fa screen for a customer account (same browser IP for later check2fa). */
async function completeMail2faOnPage(page: Page, userDataId: number): Promise<void> {
  await expect(
    page.getByText('We have emailed you a 6-digit code. Please enter it here.', { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByPlaceholder('Email code')).toBeVisible();

  const code = await waitForVerificationCode(userDataId, 'VerificationMail');
  await page.getByPlaceholder('Email code').fill(code);
  await page.getByRole('button', { name: 'Next' }).click();

  await waitForRow<{ id: number }>(
    `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog' ORDER BY id DESC LIMIT 1`,
    [userDataId],
    20000,
  );
}

test.describe.configure({ mode: 'serial' });

test.describe('Auth area e2e', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // ---------------------------------------------------------------------------
  // / — HomeScreen root (feature-tree page id falls back to FeatureTree[0] = 'home')
  // ---------------------------------------------------------------------------

  test('/ renders home service tiles (buy/sell/swap) when logged out', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/');
    // Root page uses dfxStyle hero copy + home tiles (img fragments from feature-tree).
    await expect(page.getByText(/Access all/i)).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
    await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
    await expect(page.locator('img[src*="swap"]')).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // /login — HomeScreen special mode Login → page id 'login'
  // ---------------------------------------------------------------------------

  test('/login shows login description and crypto/mail tiles', async ({ page }) => {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src*="cryptowallet"]')).toBeVisible();
    await expect(page.locator('img[src*="mail"]')).toBeVisible();
    await expect(page.locator('img[src$="login-passkey.jpg"]')).toHaveCount(0);
  });

  test('/login?feature=Passkey shows the passkey tile beside crypto and mail', async ({ page }) => {
    await page.goto('/login?feature=Passkey');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src*="cryptowallet"]')).toBeVisible();
    await expect(page.locator('img[src*="mail"]')).toBeVisible();
    await expect(page.locator('img[src$="login-passkey.jpg"]')).toBeVisible();
  });

  test('/wallet opens the passkey login form without the feature flag', async ({ page }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);

    expect(normPath(new URL(page.url()).pathname)).toBe('/wallet');
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page.getByText('Login to DFX Services', { exact: true })).toHaveCount(0);
  });

  test('/wallet/tx/:txid opened directly asks for the passkey and stays on the transaction URL', async ({ page }) => {
    // A reload drops the in-tab key ring, so a direct visit runs the unlock flow on this same URL.
    const txid = 'a'.repeat(64);
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet/tx/${txid}?lang=en`);

    expect(normPath(new URL(page.url()).pathname)).toBe(`/wallet/tx/${txid}`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByText('Login to DFX Services', { exact: true })).toHaveCount(0);
  });

  // ---------------------------------------------------------------------------
  // /wallet/* — passkey wallet subpages. Without an open passkey (a reload ends it, keys live in tab
  // memory only) each one shows the unlock form and keeps its own route and query string, so the
  // desk opens that same page after the unlock. The unlocked pages are covered by the Jest desk tests
  // and the e2e/passkey-login.spec.ts visual spec; this stack does not start wallet-api.
  // ---------------------------------------------------------------------------

  for (const subpage of [
    '/wallet/receive',
    '/wallet/receive/address',
    '/wallet/buy',
    '/wallet/send',
    '/wallet/send/address',
    '/wallet/sell',
  ]) {
    test(`${subpage} opens the passkey unlock form and keeps the route`, async ({ page }) => {
      await ensurePasskeyPage();
      await installVirtualPasskey(page);
      await page.goto(`${PASSKEY_PAGE_ORIGIN}${subpage}?lang=en`);

      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
      const url = new URL(page.url());
      expect(normPath(url.pathname)).toBe(subpage);
      expect(url.searchParams.get('lang')).toBe('en');
    });
  }

  // ---------------------------------------------------------------------------
  // /login/wallet — page id 'wallets' (icon grid, no description text)
  // ---------------------------------------------------------------------------

  test('/login/wallet shows wallet selection tiles', async ({ page }) => {
    await page.goto('/login/wallet');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/login/wallet');
    // Distinct from /login: no "Login to DFX Services", wallets page tiles instead.
    await expect(page.getByText('Login to DFX Services', { exact: true })).toHaveCount(0);
    await expect(page.locator('img[src*="metamask"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src*="walletconnect"]')).toBeVisible();
    // Neither the DFX Bitcoin app nor Alby is offered any more.
    await expect(page.locator('img[src*="bitcoinapp"]')).toHaveCount(0);
    await expect(page.locator('img[src*="alby"]')).toHaveCount(0);
    // The DFX Wallet tile is gated like on PRD unless the page host is a DEV/STG/local host.
    const testHost = ['localhost', '127.0.0.1', 'dev.app.dfx.swiss', 'stg.app.dfx.swiss'].includes(
      new URL(page.url()).hostname,
    );
    await expect(page.getByAltText('DFX Wallet')).toHaveCount(testHost ? 1 : 0);
  });

  test('/login/wallet?feature=Passkey offers the DFX Wallet tile, which opens /wallet', async ({ page }) => {
    await page.goto('/login/wallet?feature=Passkey');
    await page.waitForLoadState('networkidle');

    const dfxWallet = page.getByAltText('DFX Wallet');
    await expect(dfxWallet).toBeVisible({ timeout: 15000 });
    await expect(dfxWallet).toHaveAttribute('src', '/images/wallet.jpg');

    await dfxWallet.click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
  });

  // ---------------------------------------------------------------------------
  // /connect — same wallets page id when logged out; address widget only when
  // logged in without session.address
  // ---------------------------------------------------------------------------

  test('/connect when logged out shows the wallets tile grid', async ({ page }) => {
    await page.goto('/connect');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/connect');
    await expect(page.locator('img[src*="metamask"]')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Please select an address or add a new one to continue.', { exact: true })).toHaveCount(
      0,
    );
  });

  test('/connect with signature session (session.address set) keeps wallets grid', async ({ page }) => {
    const wallet = testWallet(50);
    const jwt = await signatureLogin(wallet);
    await gotoWithSession(page, '/connect', jwt);
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/connect');
    // Auto-open of ConnectAddress requires isLoggedIn && !session.address — signature JWT has address.
    await expect(page.locator('img[src*="metamask"]')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Please select an address or add a new one to continue.', { exact: true })).toHaveCount(
      0,
    );
  });

  test('/connect with a mail session sends a rejected address switch once and shows the rejection', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-switch' });
    const mail = required(user.mail, 'created user must have a mail address');
    await requestMailLogin(mail);
    const jwt = await completeMailLogin(mail);

    // SQL: no customer API puts an account into this state while keeping a valid session.
    await queryRows(`UPDATE user_data SET status = 'Deactivated' WHERE id = $1`, [user.userDataId]);

    let switchCalls = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/user/change') switchCalls++;
    });

    await gotoWithSession(page, '/connect', jwt);

    await expect(page.getByText('Please select an address or add a new one to continue.', { exact: true })).toBeVisible(
      {
        timeout: 20000,
      },
    );
    await expect(
      page.getByText('This address could not be selected. Please use another address or contact our support.', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('User is deactivated or blocked')).toHaveCount(0);

    // A retrying screen would keep sending during the wait.
    await page.waitForTimeout(3000);
    expect(switchCalls).toBe(1);
    expect(normPath(new URL(page.url()).pathname)).toBe('/connect');
  });

  // ---------------------------------------------------------------------------
  // /login/mail — ConnectMail form + real mail-login sequence
  // ---------------------------------------------------------------------------

  test('/login/mail mail form → sent confirmation → OTP session → user_data.mail', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail');

    await page.goto('/login/mail');
    await page.waitForLoadState('networkidle');
    expect(normPath(new URL(page.url()).pathname)).toBe('/login/mail');

    // ConnectMail auto-selected: email field + Next.
    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(email);
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(
      page.getByText('We have sent an email with further instructions to the address provided.', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();

    // OTP lives in notification; completeMailLogin exchanges it for a session JWT.
    const jwt = await completeMailLogin(email);
    expect(jwt).toBeTruthy();

    await waitForRow<{ id: number; mail: string }>(`SELECT id, mail FROM user_data WHERE mail = $1`, [email], 20000);

    await gotoWithSession(page, '/', jwt);
    await page.waitForLoadState('networkidle');
    const token = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    expect(token, 'mail session should land in localStorage').toBeTruthy();
  });

  // ---------------------------------------------------------------------------
  // /mail-login
  // ---------------------------------------------------------------------------

  test('/mail-login without otp redirects to /login', async ({ page }) => {
    await page.goto('/mail-login');
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'missing otp should redirect to /login',
        timeout: 15000,
      })
      .toBe('/login');
  });

  test('/mail-login?otp=… completes browser redirect into a session', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail-otp');
    // Trigger login mail via API so we can read the raw OTP before the redirect exchange consumes it.
    await requestMailLogin(email);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );

    let otp: string | null = null;
    const parsed = JSON.parse(row.data) as { texts?: Array<{ params?: { url?: string } }> };
    for (const entry of parsed.texts ?? []) {
      const url = entry?.params?.url;
      if (typeof url === 'string') {
        try {
          otp = new URL(url, process.env.E2E_FRONTEND_URL ?? 'http://frontend').searchParams.get('otp');
          if (otp) break;
        } catch {
          /* next */
        }
      }
    }
    expect(otp, 'OTP should be extractable from Login notification').toBeTruthy();

    await page.goto(
      `/mail-login?otp=${encodeURIComponent(required(otp, 'OTP must be extractable from the Login notification'))}`,
    );
    // Full window.location navigation after GET /auth/mail/redirect — land on /account (default).
    await page.waitForURL((url) => normPath(url.pathname) === '/account' || url.searchParams.has('session'), {
      timeout: 30000,
    });
    await page.waitForLoadState('networkidle');

    // Session must be established (either via redirect query handling or already applied).
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), {
        timeout: 20000,
      })
      .toBeTruthy();

    await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 15000);
  });

  // ---------------------------------------------------------------------------
  // /2fa — kyc-code / mail branch for customer accounts
  // ---------------------------------------------------------------------------

  test('/2fa mail branch: enter emailed code and create TfaLog', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-2fa-ok', language: 'EN' });

    await openScreen(page, '/2fa', user.jwt);

    await expect(page.getByText('2FA', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByText('We have emailed you a 6-digit code. Please enter it here.', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    // Mail branch: no authenticator QR / "Authenticator code" path.
    await expect(page.getByPlaceholder('Authenticator code')).toHaveCount(0);
    await expect(page.getByPlaceholder('Email code')).toBeVisible();

    const code = await waitForVerificationCode(user.userDataId, 'VerificationMail');
    await page.getByPlaceholder('Email code').fill(code);
    await page.getByRole('button', { name: 'Next' }).click();

    await waitForRow<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog' ORDER BY id DESC LIMIT 1`,
      [user.userDataId],
      20000,
    );
  });

  test('/2fa wrong code shows invalid error and does not create TfaLog', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-2fa-bad', language: 'EN' });
    await openScreen(page, '/2fa', user.jwt);

    await expect(page.getByPlaceholder('Email code')).toBeVisible({ timeout: 20000 });
    const realCode = await waitForVerificationCode(user.userDataId, 'VerificationMail');
    // Guaranteed wrong: flip last digit of the real 6-digit code.
    const wrong = realCode.slice(0, 5) + (realCode[5] === '0' ? '1' : '0');

    const before = await queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog'`,
      [user.userDataId],
    );
    expect(Number(before?.c ?? 0)).toBe(0);

    await page.getByPlaceholder('Email code').fill(wrong);
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(page.getByText('Invalid or expired code', { exact: true })).toBeVisible({ timeout: 15000 });

    const after = await queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog'`,
      [user.userDataId],
    );
    expect(Number(after?.c ?? 0)).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // /account-merge
  // ---------------------------------------------------------------------------

  test('/account-merge garbage otp lands on /error', async ({ page }) => {
    await page.goto('/account-merge?otp=not-a-real-merge-code-0000');
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'invalid merge otp should navigate to /error',
        timeout: 20000,
      })
      .toBe('/error');

    await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible();
    // API NotFoundException message for unknown code.
    await expect(page.getByText(/Account merge information not found|Invalid link/i)).toBeVisible();
  });

  test('/account-merge?otp=… adds wallet address (UI + Postgres)', async ({ page }) => {
    test.setTimeout(120000);

    const mailA = e2eMail('merge-master');
    const mailB = e2eMail('merge-slave');
    const userA = await createUser({ tag: 'merge-a', mail: mailA, language: 'EN' });
    const userB = await createUser({ tag: 'merge-b', mail: mailB, language: 'EN' });

    // Trigger merge the same way the product does: B requests A's mail after 2FA.
    await openScreen(page, '/2fa', userB.jwt);
    await completeMail2faOnPage(page, userB.userDataId);

    await page.goto('/account/mail');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible({
      timeout: 20000,
    });

    const mailInput = page.getByRole('textbox', { name: 'Email address' });
    await mailInput.fill(mailA);
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('It looks like you already have an account with DFX.')).toBeVisible({
      timeout: 20000,
    });

    const mergeRow = await waitForRow<{ code: string }>(
      `SELECT code FROM account_merge
       WHERE "masterId" = $1 AND "slaveId" = $2
       ORDER BY id DESC LIMIT 1`,
      [userA.userDataId, userB.userDataId],
      20000,
    );
    expect(mergeRow.code).toBeTruthy();

    // Confirm merge unauthenticated (OptionalJwtAuthGuard).
    await page.goto(`/account-merge?otp=${encodeURIComponent(mergeRow.code)}`);
    await expect(page.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('You can now access your account.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'My account' })).toBeVisible();

    const completed = await waitForRow<{ isCompleted: boolean }>(
      `SELECT "isCompleted" AS "isCompleted" FROM account_merge
       WHERE "masterId" = $1 AND "slaveId" = $2
       ORDER BY id DESC LIMIT 1`,
      [userA.userDataId, userB.userDataId],
      20000,
    );
    expect(completed.isCompleted).toBe(true);

    const slave = await waitForRow<{ status: string }>(
      `SELECT status FROM user_data WHERE id = $1 AND status = 'Merged'`,
      [userB.userDataId],
      20000,
    );
    expect(slave.status).toBe('Merged');
  });

  test('/login?feature=Passkey registers, lists the wallet, and logs in to the desk', async ({ page }) => {
    // The passkey wallet now runs against DFXswiss/wallet-api (/v1/wallet/*), not the DFX API passkey
    // routes this test drives, and the stack starts no wallet-api. A green run therefore does not prove
    // passkey registration, login or the desk (see docs/test-architecture.md, declared in the PR).
    test.skip(true, 'The passkey wallet runs on wallet-api, which this stack does not start');
    test.setTimeout(120000);
    const route = await passkeyRegistrationRoute();
    if (process.env.E2E_REQUIRE_PASSKEY === '1') {
      expect(route).toBe('present');
    } else {
      test.skip(route === 'absent', 'This API image has no passkey registration route');
    }

    const walletId = await ensurePasskeyWallet();
    if (walletId !== undefined) trackRow('wallet', walletId);
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    const mail = testEmail('passkey');

    // The relying party is localhost. The stack hostname is not that host, so the page opens through the forwarder.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?feature=Passkey&lang=en`);
    await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByLabel('Email address')).toBeVisible({ timeout: 20000 });
    await page.getByLabel('Email address').fill(mail);
    await page.getByRole('button', { name: 'Continue' }).click();

    let trackedUser = false;
    const trackPasskeyUser = async (): Promise<void> => {
      if (trackedUser) return;
      const row = await queryOne<{ id: number }>(
        `SELECT u.id FROM passkey_credential c
         JOIN user_data u ON u.id = c."userDataId"
         WHERE u.mail = $1`,
        [mail],
      );
      if (row === undefined) return;
      trackRow('user_data', row.id);
      trackedUser = true;
    };

    try {
      const stored = await waitForRow<{ id: number; status: string }>(
        `SELECT u.id, c.status FROM passkey_credential c
         JOIN user_data u ON u.id = c."userDataId"
         WHERE u.mail = $1`,
        [mail],
        30000,
      );
      await trackPasskeyUser();
      expect(stored.status).toBe('Active');

      await expect(page.getByRole('button', { name: 'Show wallet' }).first()).toBeVisible({ timeout: 30000 });
      await page.getByRole('button', { name: 'Show wallet' }).first().click();
      const path = "m/84'/0'/0'/0/0";
      const bitcoinRow = page.locator('li', { has: page.getByText('Bitcoin', { exact: true }) });
      await expect(bitcoinRow).toHaveCount(1, { timeout: 30000 });
      const address = await bitcoinRow.locator('[title]').getAttribute('title');
      if (address === null || !/^tb1q/.test(address)) throw new Error('Missing Bitcoin receive address');

      const bitcoinAddressSql = `SELECT u.address AS address, a.family AS family, a.path AS path
        FROM passkey_address a
        JOIN "user" u ON u.id = a."userId"
        JOIN passkey_credential c ON c.id = a."credentialId"
        JOIN user_data d ON d.id = c."userDataId"
        WHERE d.mail = $1 AND a.family = 'Bitcoin' AND a.path = $2`;
      const row = await waitForRow<{ address: string; family: string; path: string }>(
        bitcoinAddressSql,
        [mail, path],
        30000,
      );
      expect(row.family).toBe('Bitcoin');
      expect(row.path).toBe(path);
      expect(row.address).toMatch(/^bc1q/);
      expect(address).not.toBe(row.address);
      const rows = await queryRows<{ address: string; family: string; path: string }>(bitcoinAddressSql, [mail, path]);
      expect(rows.length).toBe(1);
      await expect(page.locator(`[title="${row.address}"]`)).toHaveCount(0);

      // Receive and Send open their choice page first; the first option is the own address or the send form.
      // Each is its own page under /wallet, and Back returns to the parent page.
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await page
        .getByRole('region', { name: 'Receive' })
        .getByRole('button', { name: /Receive Bitcoin to my address/ })
        .click();
      const receive = page.getByRole('region', { name: 'Receive Bitcoin to my address' });
      await receive.getByRole('button', { name: 'Bitcoin', exact: true }).click();
      const shownReceive = receive.getByTestId('passkey-receive-address');
      await expect(shownReceive).toHaveText(address);
      await expect(shownReceive).not.toHaveText(row.address);
      await receive.getByRole('button', { name: 'Back' }).click();
      await page.getByRole('region', { name: 'Receive' }).getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await page
        .getByRole('region', { name: 'Send' })
        .getByRole('button', { name: /Send Bitcoin to an address/ })
        .click();
      const send = page.getByRole('region', { name: 'Send Bitcoin to an address' });
      await expect(send.getByRole('button', { name: 'Enter' })).toBeVisible();
      await send.getByRole('button', { name: 'Enter' }).click();
      const recipient = page.getByRole('dialog', { name: 'Enter recipient' });
      await expect(recipient.getByLabel('Address or payment request')).toBeVisible();
      await recipient.getByRole('button', { name: 'Close' }).click();
      await send.getByRole('button', { name: 'Back' }).click();
      await page.getByRole('region', { name: 'Send' }).getByRole('button', { name: 'Back' }).click();

      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('button', { name: 'Check passkey status' }).click();
      await expect(page.getByText(/: Active/)).toBeVisible({ timeout: 20000 });
      await page.getByRole('button', { name: 'Reload data' }).click();
      await expect(page.getByText('Wallets on this account: 1.', { exact: true })).toBeVisible({ timeout: 20000 });
      await page.getByRole('button', { name: 'Close' }).first().click();
      await expect(bitcoinRow.locator('[title]')).toHaveAttribute('title', address);
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('button', { name: 'Use another passkey' }).click();
      await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
      const authentication = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/v1/auth/passkey/authenticate/finish',
        { timeout: 30000 },
      );
      await page.getByRole('button', { name: 'Log in' }).click();
      const authenticationResponse = await authentication;
      expect(authenticationResponse.ok()).toBe(true);
      const { accessToken: ceremonyToken } = (await authenticationResponse.json()) as { accessToken?: string };
      if (!ceremonyToken) throw new Error('Missing passkey ceremony token');
      await expect(page.getByRole('button', { name: 'Show wallet' }).first()).toBeVisible({ timeout: 30000 });
      await page.getByRole('button', { name: 'Show wallet' }).first().click();
      await expect(bitcoinRow.locator('[title]')).toHaveAttribute('title', address);
      await expect(page.locator(`[title="${row.address}"]`)).toHaveCount(0);

      const evmRow = page.locator('li', { has: page.getByText('Ethereum & EVM', { exact: true }) });
      await expect(evmRow).toHaveCount(1, { timeout: 30000 });
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await page
        .getByRole('region', { name: 'Receive' })
        .getByRole('button', { name: /Receive Bitcoin to my address/ })
        .click();
      await receive.getByRole('button', { name: 'EVM', exact: true }).click();
      const receiveAddress = receive.getByTestId('passkey-receive-address');
      await expect(receiveAddress).toHaveText(/^0x[0-9a-fA-F]{40}$/, { timeout: 30000 });
      const evmAddress = await receiveAddress.textContent();
      if (evmAddress === null || !/^0x[0-9a-fA-F]{40}$/.test(evmAddress)) throw new Error('Missing EVM address');
      const listEvmAddress = await evmRow.locator('[title]').getAttribute('title');
      expect(listEvmAddress?.toLowerCase()).toBe(evmAddress.toLowerCase());
      await receive.getByRole('button', { name: 'Back' }).click();
    } finally {
      await trackPasskeyUser();
    }
  });
});
