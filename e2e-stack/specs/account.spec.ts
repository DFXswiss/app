/**
 * Account / profile area e2e — owns:
 *   /account, /account/mail, /settings, /safe, /recommendation
 *
 * Browser drives the real frontend; Postgres proves language and mail writes, and that a
 * mail-only (KycOnly) account, or an account adding a multi-account IBAN, gets no bank account row.
 *
 * Not covered (by design / environment limits):
 * - The Safe with data while the API has its custody routes off: the cases of the order forms ask the API first and are
 *   skipped then (fixtures/custody.ts); the case beside them checks the error hint /safe shows instead.
 * - App/TOTP 2FA: customer mail branch only (see auth.spec.ts).
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FrameLocator, Page } from '@playwright/test';
import { ethers } from 'ethers';
import {
  addSpecialExternalAccount,
  apiGet,
  apiPost,
  completeMailLogin,
  decryptPii,
  expect,
  gotoWithSession,
  headerBackButton,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  required,
  requestMailLogin,
  TEST_IBAN,
  test,
  testEmail,
  testWallet,
  trackRow,
  waitForRow,
} from './fixtures';
import { custodyRoutesMounted, custodyUserId, fundSafe, safeUnavailableReason } from './fixtures/custody';
import { followSwitch } from './fixtures/follow-switch';
import { recordRequests } from './fixtures/switch-off';
import { cleanupCreatedData, createBankAccount, createUser, e2eMail, syntheticSwissIban } from './fixtures/factories';
import { installPrfAuthenticator, registerWallet, signOutWallet } from './fixtures/passkey-wallet';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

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
  timeoutMs = 25000,
): Promise<string> {
  const row = await waitForRow<{ data: string }>(
    `SELECT n.data FROM notification n
     WHERE n."userDataId" = $1 AND n.context = $2
     ORDER BY n.id DESC LIMIT 1`,
    [userDataId, context],
    timeoutMs,
  );
  return codeFromNotificationData(decryptPii(row.data));
}

/** Complete mail 2FA on the already-open /2fa screen (same page/IP for later check2fa). */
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

/**
 * Open a StyledDropdown by its field label, then pick an option by visible label text.
 * The field label is a bare <label> not ARIA-linked to the trigger; the button's accessible
 * name is its own value text (e.g. "English English"), so getByRole/getByLabel on the field
 * name fails. The button is also not a descendant of the label's immediate parent — use
 * following::button[1] (document order after the label), not parent hop or following-sibling.
 */
async function selectStyledDropdown(page: Page, fieldLabel: string, optionLabel: string): Promise<void> {
  // .first() if nav/header also exposes the same literal (e.g. "Language").
  const openBtn = page.getByText(fieldLabel, { exact: true }).first().locator('xpath=following::button[1]');
  await openBtn.click();
  await page.getByRole('button', { name: optionLabel }).click();
}

/**
 * A third-party embedding site: a real server on loopback (another origin than the stack's frontend) whose page
 * frames the URL given in ?src. Chromium's private network checks refuse a frame of the stack's private address
 * inside a page they consider public, so it cannot be a data: or about: page.
 */
async function startEmbedder(page: Page): Promise<string> {
  const server = createServer((request, response) => {
    const src = new URL(request.url ?? '/', 'http://embedder').searchParams.get('src') ?? '';
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(
      `<!doctype html><html><body><iframe id="app" src="${src.replace(/"/g, '&quot;')}" style="width:480px;height:900px;border:0"></iframe></body></html>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  page.once('close', () => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The kebab button of a settings list row, found from a text inside that row (label or tag). */
function rowMenu(root: Page | FrameLocator, rowText: string) {
  return root.getByText(rowText, { exact: true }).first().locator('xpath=following::button[1]');
}

const SETTINGS_FRAMED_LINK = 'Open settings in their own tab';

test.describe.configure({ mode: 'serial' });

test.describe('Account area e2e', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // ---------------------------------------------------------------------------
  // /account
  // ---------------------------------------------------------------------------

  test('/account renders activity for authenticated user', async ({ page }) => {
    const user = await createUser({ tag: 'acct-view', language: 'EN' });
    await openScreen(page, '/account', user.jwt);

    // Navigation title from useLayoutOptions + always-on Activity table.
    await expect(page.getByText('Account', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Activity', { exact: true })).toBeVisible();
    await expect(page.getByText('Total trading volume', { exact: true })).toBeVisible();
    await expect(page.getByText('Annual trading volume', { exact: true })).toBeVisible();
  });

  // /account without a session: shared/account-signed-out.spec.ts.

  // ---------------------------------------------------------------------------
  // /account/mail — gated by check2fa(BASIC); change mail + merge conflict
  // ---------------------------------------------------------------------------

  test('/account/mail without prior 2FA redirects to /2fa', async ({ page }) => {
    const user = await createUser({ tag: 'acct-mail-gate', language: 'EN' });
    await gotoWithSession(page, '/account/mail', user.jwt);
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'missing recent 2FA should redirect to /2fa',
        timeout: 20000,
      })
      .toBe('/2fa');
  });

  test('/account/mail after 2FA: change mail → verify code → user_data.mail updated', async ({ page }) => {
    test.setTimeout(120000);

    const user = await createUser({ tag: 'acct-mail-chg', language: 'EN' });
    const newMail = e2eMail('acct-mail-new');

    // Same browser context/IP: complete 2FA first, then open edit-mail.
    await openScreen(page, '/2fa', user.jwt);
    await completeMail2faOnPage(page, user.userDataId);

    await page.goto('/account/mail');
    await page.waitForLoadState('networkidle');
    expect(normPath(new URL(page.url()).pathname)).toBe('/account/mail');

    // Step 1: EditOverlay prefilled with current mail.
    const mailInput = page.getByRole('textbox', { name: 'Email address' });
    await expect(mailInput).toBeVisible({ timeout: 20000 });
    await expect(mailInput).toHaveValue(required(user.mail, 'created user must have a mail address'));

    await mailInput.fill(newMail);
    await page.getByRole('button', { name: 'Save' }).click();

    // Step 2: verification code for the NEW address (EmailVerification notification in DB).
    await expect(
      page.getByText('We have sent a 6-digit code to your new email address. Please enter it here.', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByPlaceholder('Email code')).toBeVisible();

    const code = await waitForVerificationCode(user.userDataId, 'EmailVerification', 30000);
    expect(code, 'EmailVerification notification must yield a 6-digit code').toBeTruthy();

    await page.getByPlaceholder('Email code').fill(code);
    await page.getByRole('button', { name: 'Next' }).click();

    await waitForRow<{ id: number; mail: string }>(
      `SELECT id, mail FROM user_data WHERE id = $1 AND mail = $2`,
      [user.userDataId, newMail],
      25000,
    );

    // Successful verify navigates to /account.
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/account');
  });

  test('/account/mail merge conflict when new mail belongs to another account', async ({ page }) => {
    test.setTimeout(120000);

    const mailA = e2eMail('acct-merge-a');
    const mailB = e2eMail('acct-merge-b');
    // The conflict needs mailA to belong to a different account; nothing else here reads it.
    await createUser({ tag: 'acct-merge-a', mail: mailA, language: 'EN' });
    const userB = await createUser({ tag: 'acct-merge-b', mail: mailB, language: 'EN' });

    await openScreen(page, '/2fa', userB.jwt);
    await completeMail2faOnPage(page, userB.userDataId);

    await page.goto('/account/mail');
    await page.waitForLoadState('networkidle');

    const mailInput = page.getByRole('textbox', { name: 'Email address' });
    await expect(mailInput).toBeVisible({ timeout: 20000 });
    await mailInput.fill(mailA);
    await page.getByRole('button', { name: 'Save' }).click();

    // 409 with code ACCOUNT_MERGE_REQUESTED → showLinkHint
    await expect(page.getByText('It looks like you already have an account with DFX.')).toBeVisible({
      timeout: 20000,
    });
    await expect(
      page.getByText(
        /We have just sent you an email\. To continue with your existing account, please confirm your email address/,
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'OK' })).toBeVisible();
  });

  // The verify step checks the address again: when another account took it between save and verify, the API sends
  // the merge mail and answers the code ACCOUNT_MERGE_REQUESTED; the screen shows the link hint and keeps the mail.
  test('/account/mail verify step: an address another account took meanwhile shows the link hint', async ({ page }) => {
    test.setTimeout(150000);

    const user = await createUser({ tag: 'acct-mail-verify-b', language: 'EN' });
    const newMail = e2eMail('acct-mail-verify-new');

    await openScreen(page, '/2fa', user.jwt);
    await completeMail2faOnPage(page, user.userDataId);

    await page.goto('/account/mail');
    await page.waitForLoadState('networkidle');
    const mailInput = page.getByRole('textbox', { name: 'Email address' });
    await expect(mailInput).toBeVisible({ timeout: 20000 });
    await mailInput.fill(newMail);
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByPlaceholder('Email code')).toBeVisible({ timeout: 20000 });
    const code = await waitForVerificationCode(user.userDataId, 'EmailVerification', 30000);

    // Between save and verify another account signs up with the same address (the product's own signup path).
    const other = await createUser({ tag: 'acct-mail-verify-a', mail: newMail, language: 'EN' });

    await page.getByPlaceholder('Email code').fill(code);
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(page.getByText('It looks like you already have an account with DFX.')).toBeVisible({
      timeout: 20000,
    });
    await expect(
      page.getByText(
        /We have just sent you an email\. To continue with your existing account, please confirm your email address/,
      ),
    ).toBeVisible();

    await waitForRow<{ id: number }>(
      `SELECT id FROM account_merge
       WHERE ("masterId" = $1 AND "slaveId" = $2) OR ("masterId" = $2 AND "slaveId" = $1)
       ORDER BY id DESC LIMIT 1`,
      [other.userDataId, user.userDataId],
      20000,
    );
    const kept = await queryOne<{ mail: string }>(`SELECT mail FROM user_data WHERE id = $1`, [user.userDataId]);
    expect(kept?.mail, 'the refused verify keeps the old address').toBe(user.mail);
  });

  // ---------------------------------------------------------------------------
  // /settings — language write → user_data."languageId"
  // ---------------------------------------------------------------------------

  test('/settings changes language and updates user_data.languageId', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'acct-lang', language: 'EN' });

    const enId = await queryOne<{ id: number }>(`SELECT id FROM language WHERE symbol = $1 LIMIT 1`, ['EN']);
    const deId = await queryOne<{ id: number }>(`SELECT id FROM language WHERE symbol = $1 LIMIT 1`, ['DE']);
    expect(enId?.id, 'seed language EN').toBeTruthy();
    expect(deId?.id, 'seed language DE').toBeTruthy();
    const enLanguageId = required(enId, 'seed language EN must exist').id;
    const deLanguageId = required(deId, 'seed language DE must exist').id;
    expect(enLanguageId).not.toBe(deLanguageId);

    // Ensure starting language is EN in DB.
    await waitForRow<{ languageId: number }>(
      `SELECT "languageId" AS "languageId" FROM user_data WHERE id = $1 AND "languageId" = $2`,
      [user.userDataId, enLanguageId],
      15000,
    );

    await openScreen(page, '/settings', user.jwt);

    await expect(page.getByText('Settings', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Language', { exact: true })).toBeVisible();
    await expect(page.getByText('Currency', { exact: true })).toBeVisible();

    // labelFunc uses language.name → "German" for DE (seed language.csv).
    await selectStyledDropdown(page, 'Language', 'German');

    await waitForRow<{ languageId: number }>(
      `SELECT "languageId" AS "languageId" FROM user_data WHERE id = $1 AND "languageId" = $2`,
      [user.userDataId, deLanguageId],
      20000,
    );
  });

  // The newsletter's "Unsubscribe from all emails" page links here: the customer turns optional e-mails off and back
  // on, and the API stores each choice on the account (checked through GET /v1/mailPreference and after a reload).
  test('/settings turns optional e-mails off and back on', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'acct-optional-mails', language: 'EN' });
    const stored = async () =>
      (await apiGet<{ optionalMails: boolean }>('mailPreference', { jwt: user.jwt })).optionalMails;
    expect(await stored(), 'a new account receives optional e-mails').toBe(true);

    // Switch optionalMails off: /settings renders no Emails section and asks /v1/mailPreference nothing; the choice
    // the account has stays as it was.
    const optionalMailsOn = followSwitch('optionalMails');
    const preferenceRequests = recordRequests(page, ['/v1/mailPreference']);
    await openScreen(page, '/settings', user.jwt);
    const checkbox = page.getByRole('checkbox', {
      name: 'Optional emails (newsletters, marketing, announcements, community invitations)',
    });
    if (!optionalMailsOn) {
      await expect(page.getByText('Language', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await page.waitForLoadState('networkidle');
      await expect(checkbox).toHaveCount(0);
      expect(preferenceRequests, 'requests to /v1/mailPreference').toEqual([]);
      expect(await stored()).toBe(true);
      return;
    }
    await expect(checkbox).toBeChecked({ timeout: 15000 });
    await expect(checkbox).toHaveAccessibleDescription(
      'Emails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.',
    );

    await checkbox.click();
    await expect(checkbox).not.toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-busy', 'false');
    await expect.poll(stored, { timeout: 15000 }).toBe(false);

    await openScreen(page, '/settings', user.jwt);
    await expect(checkbox).not.toBeChecked({ timeout: 15000 });

    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-busy', 'false');
    await expect.poll(stored, { timeout: 15000 }).toBe(true);
  });

  // Links to /settings?a=call (KYC phone-call step) land on the Verification Call section: the screen scrolls there
  // once the user, the bank accounts and the Emails section (switch optionalMails) have loaded, then drops a=call. A new
  // account has no phoneCallStatus, so the section is shown. The viewport is short enough that the heading starts
  // below the fold; the last assertion proves it, so without the scroll the heading is never in view.
  test('/settings?a=call scrolls to the Verification Call section after every section has loaded', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'settings-anchor-call', language: 'EN' });
    await createBankAccount(user.jwt, { label: 'E2E anchor bank' });
    await page.setViewportSize({ width: 1280, height: 400 });
    const optionalMailsOn = followSwitch('optionalMails');

    await openScreen(page, '/settings', user.jwt);
    await page.goto('/settings?a=call');

    // Without the switch there is no Emails section to wait for, and the screen scrolls all the same.
    if (optionalMailsOn) {
      await expect(
        page.getByRole('checkbox', {
          name: 'Optional emails (newsletters, marketing, announcements, community invitations)',
        }),
      ).toBeVisible({ timeout: 15000 });
    }
    await expect
      .poll(() => new URL(page.url()).searchParams.get('a'), {
        message: 'the screen removes a=call once it has scrolled',
        timeout: 15000,
      })
      .toBeNull();
    expect(normPath(new URL(page.url()).pathname)).toBe('/settings');

    const heading = page.getByRole('heading', { name: 'Verification Call', exact: true });
    await expect(heading).toBeInViewport({ timeout: 15000 });

    // The heading is in view only because the scroll area moved: its distance from the top of the unscrolled page
    // is larger than the viewport.
    const position = await heading.evaluate((element) => {
      let scrolled = 0;
      for (let node = element.parentElement; node; node = node.parentElement) scrolled += node.scrollTop;
      return { scrolled, top: element.getBoundingClientRect().top + scrolled, height: window.innerHeight };
    });
    expect(position.scrolled, 'the scroll area must have scrolled').toBeGreaterThan(0);
    expect(position.top, 'the heading must start below the fold of the unscrolled page').toBeGreaterThan(
      position.height,
    );
  });

  // The mails of the DFX API that ask for a verification call link to /settings?a=call. A signed-out visitor is sent to
  // the sign-in, and the link of the sign-in mail must lead back to the section: the callback names /settings?a=call and
  // nothing else of the address bar (here a foreign parameter; layout.tsx already removes a KYC `code` from every page
  // outside KYC, so the exclusion of `code` itself is proven by src/__tests__/settings-call-login-return.test.tsx), and
  // the return scrolls there.
  test('/settings?a=call without a session: the sign-in mail leads back to the Verification Call section', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const email = testEmail('settings-call-mail-return');
    await page.setViewportSize({ width: 1280, height: 400 });

    await page.goto('/settings?a=call&foreign=1');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'the guard sends to the sign-in', timeout: 15000 })
      .toBe('/login');

    await page.locator('[data-dfx-tile="login-with-mail"]').first().click();
    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(email);

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);

    const sent: unknown = response.request().postDataJSON();
    if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) {
      throw new Error('POST /v1/auth/mail body is not an object');
    }
    const redirectUri = (sent as { redirectUri?: unknown }).redirectUri;
    if (typeof redirectUri !== 'string') throw new Error('the sign-in should send redirectUri');
    const callback = new URL(redirectUri);
    expect(normPath(callback.pathname)).toBe('/settings');
    expect([...callback.searchParams.entries()]).toEqual([['a', 'call']]);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );
    const parsed = JSON.parse(decryptPii(row.data)) as { texts?: Array<{ params?: { url?: string } }> };
    const loginUrl = (parsed.texts ?? []).map((entry) => entry?.params?.url).find((url) => typeof url === 'string');
    // Every address the page commits to after the link is opened: the return must arrive on /settings with a=call.
    const committed: URL[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) committed.push(new URL(frame.url()));
    });
    await page.goto(required(loginUrl, 'the Login notification should carry the sign-in link'));

    // The return is a new page load with a session on /settings?a=call; the screen scrolls to the section and then
    // removes a=call from the URL.
    await expect
      .poll(
        () => committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
        {
          message: 'the sign-in returns to /settings?a=call',
          timeout: 30000,
        },
      )
      .toBe(true);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('a'), {
        message: 'the screen removes a=call once it has scrolled',
        timeout: 20000,
      })
      .toBeNull();
    expect(normPath(new URL(page.url()).pathname)).toBe('/settings');
    const heading = page.getByRole('heading', { name: 'Verification Call', exact: true });
    await expect(heading).toBeInViewport({ timeout: 15000 });
    // The smooth scroll may still run when the heading enters the viewport: the offset is polled until it has moved.
    await expect
      .poll(
        () =>
          heading.evaluate((element) => {
            let total = 0;
            for (let node = element.parentElement; node; node = node.parentElement) total += node.scrollTop;
            return total;
          }),
        { message: 'the scroll area must have scrolled to the section', timeout: 10000 },
      )
      .toBeGreaterThan(0);
  });

  // A sign-in in place (here the command-line wallet login; the mail code ends the same way) returns from /login to the
  // target the guard of /settings kept, without a page load (start() of home.screen.tsx): it opens /settings?a=call and
  // scrolls to the section. The target is consumed once opened, so a later reader of it - Back of /connect, which goes
  // to the waiting target or else /account - no longer leads to the section.
  test('/settings?a=call without a session: a wallet sign-in in place opens the Verification Call section once', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // an index of its own, away from the role and staff wallets of test-data.ts, the 50-61 of auth.spec.ts, the run of
    // fiat-balance.spec.ts from 9100 and the 9310 of pwa-main-app.spec.ts: a plain customer who signs up here
    const wallet = testWallet(9320);
    await page.setViewportSize({ width: 1280, height: 400 });

    await page.goto('/settings?a=call&blockchain=Ethereum');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'the guard sends to the sign-in', timeout: 15000 })
      .toBe('/login');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();
    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();
    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = required(await messageNode.textContent(), 'command-line sign message');
    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(message));
    await signatureInput.blur();
    await page.evaluate(() => {
      (window as Window & { __e2eSignInDocument?: boolean }).__e2eSignInDocument = true;
    });
    // Every address the page commits to after the click (the screen removes a=call about 100 ms after it scrolled, so a
    // poll of the current address could miss it): the return must arrive on /settings with a=call.
    const committed: URL[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) committed.push(new URL(frame.url()));
    });
    await page.getByRole('button', { name: 'Login' }).click();

    await expect
      .poll(
        () => committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
        {
          message: 'the sign-in returns to /settings?a=call',
          timeout: 20000,
        },
      )
      .toBe(true);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('a'), {
        message: 'the screen removes a=call once it has scrolled',
        timeout: 20000,
      })
      .toBeNull();
    const heading = page.getByRole('heading', { name: 'Verification Call', exact: true });
    await expect(heading).toBeInViewport({ timeout: 15000 });
    await expect
      .poll(
        () =>
          heading.evaluate((element) => {
            let total = 0;
            for (let node = element.parentElement; node; node = node.parentElement) total += node.scrollTop;
            return total;
          }),
        { message: 'the scroll area must have scrolled to the section', timeout: 10000 },
      )
      .toBeGreaterThan(0);
    // in place: the document of the sign-in is still the one that shows the section
    expect(await page.evaluate(() => (window as Window & { __e2eSignInDocument?: boolean }).__e2eSignInDocument)).toBe(
      true,
    );

    // A later reader of the target, without a page load: Back of /connect goes to /account, not to the section.
    await page.evaluate(() => {
      window.history.pushState(null, '', '/connect');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/connect');
    const back = headerBackButton(page);
    await expect(back).toBeVisible({ timeout: 15000 });
    await back.click();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'Back of /connect finds no waiting target any more',
        timeout: 15000,
      })
      .toBe('/account');
  });

  // A wallet sign-in that loads /login again - here a reload of /login before the command-line wallet login; the return
  // of an external wallet is such a page load too - keeps the section: the guard of /settings stored exactly
  // /settings?a=call in this tab (LOGIN_RETURN_KEY of src/util/login-return.ts), the page load restores it, and the
  // sign-in opens it once and removes it from the store, so the next page load of the tab opens it no more.
  test('/settings?a=call without a session: a wallet sign-in after a reload of /login opens the Verification Call section once', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // an index of its own beside the 9320 of the case above: a plain customer who signs up here
    const wallet = testWallet(9321);
    await page.setViewportSize({ width: 1280, height: 400 });
    const storedTarget = () =>
      page.evaluate(() => {
        const raw = window.sessionStorage.getItem('dfx.login.return');
        return raw == null ? null : (JSON.parse(raw) as { path?: unknown }).path;
      });

    await page.goto('/settings?a=call&foreign=1&blockchain=Ethereum');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'the guard sends to the sign-in', timeout: 15000 })
      .toBe('/login');
    // exactly the section, nothing else of the address bar
    expect(await storedTarget()).toBe('/settings?a=call');

    await page.reload();
    await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible({ timeout: 20000 });
    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    expect(await storedTarget(), 'the page load keeps the section').toBe('/settings?a=call');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();
    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();
    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = required(await messageNode.textContent(), 'command-line sign message');
    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(message));
    await signatureInput.blur();
    // Every address the page commits to after the click: the return must arrive on /settings with a=call.
    const committed: URL[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) committed.push(new URL(frame.url()));
    });
    await page.getByRole('button', { name: 'Login' }).click();

    await expect
      .poll(
        () => committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
        { message: 'the sign-in after the reload returns to /settings?a=call', timeout: 20000 },
      )
      .toBe(true);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('a'), {
        message: 'the screen removes a=call once it has scrolled',
        timeout: 20000,
      })
      .toBeNull();
    const heading = page.getByRole('heading', { name: 'Verification Call', exact: true });
    await expect(heading).toBeInViewport({ timeout: 15000 });
    await expect
      .poll(
        () =>
          heading.evaluate((element) => {
            let total = 0;
            for (let node = element.parentElement; node; node = node.parentElement) total += node.scrollTop;
            return total;
          }),
        { message: 'the scroll area must have scrolled to the section', timeout: 10000 },
      )
      .toBeGreaterThan(0);
    expect(await storedTarget(), 'opening the section removes it from the store').toBeNull();

    // used once: a later page load of the tab opens the section no more
    committed.length = 0;
    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    expect(
      committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
      'no later page load returns to the section',
    ).toBe(false);
  });

  // The passkey sign-in of /login/passkey (the Passkey tile of /login) returns to the section the guard of /settings kept
  // and consumes the target when it reads it (passkeyLoginGoesOn of home.screen.tsx): the screen scrolls to the section,
  // and a later browser Back opens it no more. The case follows the switch walletEntryPoints in the set of the run: on,
  // /login shows the Passkey tile by itself; off, only the URL flag ?feature=Passkey shows it (feature-flag.hook.ts), so
  // the link then carries the flag. The guard and the tile keep the query of the address bar on their way to /login and
  // /login/passkey, while the stored target stays exactly /settings?a=call (anchoredReturnPath reads only `a`). /wallet
  // needs neither. The customer is a returning one of the passkey wallet on the loc relying party
  // (fixtures/passkey-wallet.ts): the wallet is created on /wallet and closed again, and the tab holds no DFX session
  // when it opens the link.
  test('/settings?a=call without a session: the passkey sign-in of /login/passkey opens the Verification Call section once', async ({
    page,
  }) => {
    test.setTimeout(240000);

    const entryPointsOn = followSwitch('walletEntryPoints');
    const passkeyFlag = entryPointsOn ? '' : '&feature=Passkey';
    const storedTarget = () =>
      page.evaluate(() => {
        const raw = window.sessionStorage.getItem('dfx.login.return');
        return raw == null ? null : (JSON.parse(raw) as { path?: unknown }).path;
      });

    await ensurePasskeyPage();
    await installPrfAuthenticator(page, { promptByItself: true });
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await registerWallet(page);
    await signOutWallet(page);
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await page.setViewportSize({ width: 1280, height: 400 });

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/settings?a=call&lang=en${passkeyFlag}`);
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'the guard sends to the sign-in', timeout: 20000 })
      .toBe('/login');
    // exactly the section, also beside the flag
    expect(await storedTarget()).toBe('/settings?a=call');
    if (!entryPointsOn) {
      expect(new URL(page.url()).searchParams.get('feature'), 'the guard keeps the flag on /login').toBe('Passkey');
    }
    const tile = page.locator('[data-dfx-tile="login-with-passkey"]');
    await expect(tile).toBeVisible({ timeout: 20000 });

    // Every address the page commits to after the click: the passkey page, then the return to /settings with a=call.
    const committed: URL[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) committed.push(new URL(frame.url()));
    });
    await tile.click();

    await expect
      .poll(
        () => committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
        { message: 'the passkey sign-in returns to /settings?a=call', timeout: 60000 },
      )
      .toBe(true);
    expect(
      committed.some((url) => normPath(url.pathname) === '/login/passkey'),
      'the sign-in ran on /login/passkey',
    ).toBe(true);
    if (!entryPointsOn) {
      expect(
        committed.some(
          (url) => normPath(url.pathname) === '/login/passkey' && url.searchParams.get('feature') === 'Passkey',
        ),
        'the tile keeps the flag on /login/passkey',
      ).toBe(true);
    }
    await expect
      .poll(() => new URL(page.url()).searchParams.get('a'), {
        message: 'the screen removes a=call once it has scrolled',
        timeout: 20000,
      })
      .toBeNull();
    const heading = page.getByRole('heading', { name: 'Verification Call', exact: true });
    await expect(heading).toBeInViewport({ timeout: 15000 });
    await expect
      .poll(
        () =>
          heading.evaluate((element) => {
            let total = 0;
            for (let node = element.parentElement; node; node = node.parentElement) total += node.scrollTop;
            return total;
          }),
        { message: 'the scroll area must have scrolled to the section', timeout: 10000 },
      )
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() => window.sessionStorage.getItem('dfx.login.return')),
      'the sign-in consumed the target',
    ).toBeNull();

    // The browser's Back leaves the section; nothing leads back into it. Back may reach /login with the query the guard
    // kept (a=call included): only a return to /settings with a=call reopens the section.
    committed.length = 0;
    await page.goBack();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'Back leaves the settings page', timeout: 15000 })
      .not.toBe('/settings');
    await page.waitForTimeout(3000);
    expect(
      committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
      'Back opens the Verification Call section no more',
    ).toBe(false);
    expect(normPath(new URL(page.url()).pathname)).not.toBe('/settings');
  });

  // /settings without a session: shared/account-signed-out.spec.ts.

  test('/settings add bank account on a mail-only account shows the wallet hint and links to /connect', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // Mail login without a wallet address creates the account as KycOnly.
    const email = testEmail('acct-kyc-only-iban');
    await requestMailLogin(email);
    const jwt = await completeMailLogin(email);
    const userData = await waitForRow<{ id: number; status: string }>(
      `SELECT id, status FROM user_data WHERE mail = $1`,
      [email],
      20000,
    );
    expect(userData.status).toBe('KycOnly');

    await openScreen(page, '/settings', jwt);
    await page.getByRole('heading', { name: 'Your Bank Accounts' }).getByRole('button').click();
    await page.getByPlaceholder('XX XXXX XXXX XXXX XXXX X').fill(TEST_IBAN);
    await page.getByRole('button', { name: 'Add bank account' }).click();

    await expect(
      page.getByText('A bank account can only be added once a wallet is linked to this account.'),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    const bankData = await queryOne<{ count: string }>(
      `SELECT COUNT(*) AS count FROM bank_data WHERE "userDataId" = $1`,
      [userData.id],
    );
    expect(Number(required(bankData, 'bank_data count').count)).toBe(0);

    await page.getByText('Connect your wallet', { exact: true }).click();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'hint link should open /connect', timeout: 15000 })
      .toBe('/connect');
  });

  test('/settings add bank account with a multi-account IBAN shows the support hint and stores no bank data', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // Starting state: a fresh IBAN listed as MultiAccountIban, written through the admin endpoint, which also clears
    // the API's cache of the list. The API answers such an IBAN with code MULTI_ACCOUNT_IBAN (DFXswiss/backend#7039).
    const iban = syntheticSwissIban();
    await addSpecialExternalAccount('MultiAccountIban', iban);

    const user = await createUser({ tag: 'acct-multi-iban', language: 'EN' });
    await openScreen(page, '/settings', user.jwt);
    await page.getByRole('heading', { name: 'Your Bank Accounts' }).getByRole('button').click();
    await page.getByPlaceholder('XX XXXX XXXX XXXX XXXX X').fill(iban);
    await page.getByRole('button', { name: 'Add bank account' }).click();

    await expect(
      page.getByText('This is a multi-account IBAN and cannot be added as a personal account.', { exact: false }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    const bankData = await queryOne<{ count: string }>(`SELECT COUNT(*) AS count FROM bank_data WHERE iban = $1`, [
      iban,
    ]);
    expect(Number(required(bankData, 'bank_data count').count)).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // /settings — irreversible account actions: top-level they run, framed they are not offered (SEC-090)
  // ---------------------------------------------------------------------------

  test('/settings deletes a bank account and then the account through their confirmations', async ({ page }) => {
    test.setTimeout(120000);

    const user = await createUser({ tag: 'settings-del-acct', language: 'EN' });
    const bank = await createBankAccount(user.jwt, { label: 'E2E delete bank' });

    await openScreen(page, '/settings', user.jwt);

    await rowMenu(page, 'E2E delete bank').click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    // The confirmation replaces the screen; its confirm button carries the same label.
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await waitForRow<{ id: number }>(
      `SELECT id FROM bank_data WHERE id = $1 AND active = false`,
      [bank.bankAccountId],
      20000,
    );

    await page.getByRole('button', { name: /Danger Zone/ }).click();
    await expect(page.getByRole('link', { name: SETTINGS_FRAMED_LINK })).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await waitForRow<{ id: number }>(
      `SELECT id FROM user_data WHERE id = $1 AND status = 'Deactivated'`,
      [user.userDataId],
      20000,
    );
  });

  test('/settings deletes an address through its confirmation', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'settings-del-addr', language: 'EN' });
    await openScreen(page, '/settings', user.jwt);

    // The logged-in address carries the ACTIVE tag.
    await rowMenu(page, 'ACTIVE').click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await waitForRow<{ id: number }>(
      `SELECT id FROM "user" WHERE id = $1 AND status = 'Deleted'`,
      [user.userId],
      20000,
    );
  });

  test('/settings in a third-party frame offers no account, address or bank account deletion, also after in-app navigation', async ({
    page,
  }) => {
    test.setTimeout(150000);
    const frontend = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';
    const origin = new URL(frontend).origin;
    const user = await createUser({ tag: 'settings-frame', language: 'EN' });
    const bank = await createBankAccount(user.jwt, { label: 'E2E frame bank' });
    const accountBefore = required(
      await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [user.userDataId]),
      'user_data row',
    );
    const addressBefore = required(
      await queryOne<{ status: string }>(`SELECT status FROM "user" WHERE id = $1`, [user.userId]),
      'user row',
    );

    const embedder = await startEmbedder(page);
    const framed = async (src: string): Promise<FrameLocator> => {
      await page.goto(`${embedder}/embed?src=${encodeURIComponent(src)}`);
      return page.frameLocator('#app');
    };
    const appFrame = () => required(page.frame({ url: (url) => url.origin === origin }), 'app frame');

    const expectNoDestructiveActions = async (app: FrameLocator) => {
      // Bank account: the reversible entries stay, Delete is gone.
      await rowMenu(app, 'E2E frame bank').click();
      await expect(app.getByRole('button', { name: 'Copy', exact: true })).toBeVisible({ timeout: 20000 });
      await expect(app.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
      await expect(app.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
      await app.getByText('Language', { exact: true }).first().click();

      // Address: Rename stays, Delete is gone.
      await rowMenu(app, 'ACTIVE').click();
      await expect(app.getByRole('button', { name: 'Rename', exact: true })).toBeVisible({ timeout: 20000 });
      await expect(app.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
      await app.getByText('Language', { exact: true }).first().click();

      // Danger Zone: no Delete account, only the note with the link to the settings in their own tab.
      await app.getByRole('button', { name: /Danger Zone/ }).click();
      const link = app.getByRole('link', { name: SETTINGS_FRAMED_LINK });
      await expect(link).toBeVisible({ timeout: 20000 });
      await expect(link).toHaveAttribute('href', `${origin}/settings`);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener');
      await expect(app.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);
      return link;
    };

    // In-app navigation: a URL session with ?redirect=/settings moves the framed app to /settings without a new
    // document load.
    let app = await framed(`${frontend}/?session=${encodeURIComponent(user.jwt)}&redirect=/settings&lang=en`);
    await expect.poll(() => normPath(new URL(appFrame().url()).pathname), { timeout: 20000 }).toBe('/settings');
    await expectNoDestructiveActions(app);

    // /settings loaded straight into the frame behaves the same. Production sends no framing header for /settings
    // either (public/_headers), so this direct load, like any reload of a framed app standing on /settings, is
    // closed by the screen alone.
    app = await framed(`${frontend}/settings?session=${encodeURIComponent(user.jwt)}&lang=en`);
    const link = await expectNoDestructiveActions(app);

    // Nothing was deleted.
    const accountAfter = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [
      user.userDataId,
    ]);
    const addressAfter = await queryOne<{ status: string }>(`SELECT status FROM "user" WHERE id = $1`, [user.userId]);
    const bankAfter = await queryOne<{ active: boolean }>(`SELECT active FROM bank_data WHERE id = $1`, [
      bank.bankAccountId,
    ]);
    expect(accountAfter?.status).toBe(accountBefore.status);
    expect(addressAfter?.status).toBe(addressBefore.status);
    expect(bankAfter?.active).toBe(true);

    // The link opens the app in its own top-level tab, without a handle back to the embedding page. Whether
    // that tab is logged in depends on the browser's storage partitioning of the frame; the top-level actions
    // themselves are covered by the two tests above.
    const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
    await tab.waitForLoadState('domcontentloaded');
    expect(new URL(tab.url()).origin).toBe(origin);
    expect(await tab.evaluate(() => window.top === window && window.opener === null)).toBe(true);
    await tab.close();
  });

  // ---------------------------------------------------------------------------
  // /safe — the error hint without the custody routes, the order forms with them
  // ---------------------------------------------------------------------------

  // While the API's product switch `custody` is off, DFXswiss/backend mounts no custody controller and
  // GET /v1/custody/account answers 404. The screen shows its error hint instead of the portfolio; see the custody entry
  // of docs/test-architecture.md for what a green run does not prove.
  test('/safe shows the error hint while the custody routes are not mounted', async ({ page }) => {
    const user = await createUser({ tag: 'acct-safe', language: 'EN' });
    test.skip(await custodyRoutesMounted(user.jwt), 'the API mounts the custody routes: the cases of the orders run');

    let custodyAccount404 = 0;
    page.on('response', (response) => {
      if (response.status() === 404 && new URL(response.url()).pathname === '/v1/custody/account') {
        custodyAccount404 += 1;
      }
    });

    await openScreen(page, '/safe', user.jwt);

    await expect(page.getByText('My DFX Safe', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText('Total portfolio value', { exact: true })).toHaveCount(0);
    expect(custodyAccount404, 'GET /v1/custody/account answered 404').toBeGreaterThan(0);
  });

  // Two Safes for one customer: the own one, and the one of another customer who gave this customer the right to act
  // on it. The grant is written by SQL, as the accepted invitation leaves it; the balance of the other Safe is a starting
  // state as well (fundSafe), and so is its new amount later on, as the harness runs no custody job. Opens the deposit
  // form of the own Safe, which is selected at first; skips the case with the API's reason while it has no order forms.
  async function openDepositWithTwoSafes(page: Page, tag: string) {
    const newCustomer = async (customerTag: string) => {
      const user = await createUser({
        tag: customerTag,
        country: 'CH',
        kycLevel: 50,
        completePersonalData: true,
        language: 'EN',
      });
      await queryRows(`UPDATE user_data SET "tradeApprovalDate" = NOW() WHERE id = $1`, [user.userDataId]);
      return user;
    };
    const newSafe = async (jwt: string, title: string): Promise<number> => {
      const { id } = await apiPost<{ id: number }>('custody/account', { title }, { jwt });
      trackRow('custody_account', id);
      return id;
    };

    const customer = await newCustomer(tag);
    const unavailable = await safeUnavailableReason(customer.jwt, `${tag}-probe`);
    test.skip(unavailable !== undefined, unavailable);

    const owner = await newCustomer(`${tag}-owner`);
    await apiPost('custody', { addressType: 'EVM' }, { jwt: owner.jwt });
    const ownSafe = await newSafe(customer.jwt, 'E2E own Safe');
    const otherSafe = await newSafe(owner.jwt, 'E2E other Safe');
    const [grant] = await queryRows<{ id: number }>(
      `INSERT INTO custody_account_access ("accountId", "userDataId", "accessLevel", active, created, updated)
       VALUES ($1, $2, 'Write', true, NOW(), NOW()) RETURNING id`,
      [otherSafe, customer.userDataId],
    );
    trackRow('custody_account_access', grant.id);
    await fundSafe(owner.userDataId);

    await gotoWithSession(page, '/safe', customer.jwt);
    await expect(page.getByText('Total portfolio value', { exact: true })).toBeVisible({ timeout: 30000 });
    await page.getByRole('button', { name: 'Deposit', exact: true }).click();

    const amount = page.getByPlaceholder('0.00').first();
    const confirm = page.getByRole('button', { name: 'Click here once you have issued the transfer', exact: true });
    const balanceRow = (balance: string) => page.locator('div').filter({ hasText: new RegExp(`^${balance}`) });
    return {
      customer,
      owner,
      ownSafe,
      otherSafe,
      amount,
      confirm,
      balanceRow,
      /** Enters the amount and waits for the order the API books for it. */
      async order(value: string): Promise<{ path: string; orderId: number }> {
        const answer = page.waitForResponse(
          (r) => r.request().method() === 'POST' && /^\/v1\/custody\/.*order$/.test(new URL(r.url()).pathname),
        );
        await amount.fill(value);
        const response = await answer;
        const body = (await response.json()) as { orderId: number };
        expect(response.status(), JSON.stringify(body)).toBe(201);
        await expect(confirm).toBeVisible({ timeout: 20000 });
        return { path: new URL(response.url()).pathname, orderId: body.orderId };
      },
      /** Changes from the own Safe to the other one, whose form is a new one. */
      async selectOtherSafe(): Promise<void> {
        await page.getByRole('button', { name: /^E2E own Safe/ }).click();
        await page.getByRole('button', { name: /^E2E other Safe/ }).click();
        await expect(balanceRow('500').first()).toBeVisible({ timeout: 20000 });
        await expect(amount).toHaveValue('');
        await expect(confirm).toHaveCount(0);
      },
      /** The new balance of the other Safe, as a completed order would leave it. */
      async setOtherBalance(balance: number): Promise<void> {
        const userId = await custodyUserId(owner.userDataId);
        await queryRows(`UPDATE custody_balance SET balance = $1 WHERE "userId" = $2`, [balance, userId]);
      },
    };
  }

  const BOOKED_ORDER = `SELECT status, "accountId", "initiatedById", "userId" FROM custody_order WHERE id = $1`;

  test('/safe books an order on the selected Safe, opens a new form for another one and loads its balance after the order', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const safes = await openDepositWithTwoSafes(page, 'acct-safe-orders');
    const { customer, owner, ownSafe, otherSafe, confirm, balanceRow, order } = safes;

    const first = await order('100');
    expect(first.path).toBe(`/v1/custody/account/${ownSafe}/order`);

    await safes.selectOtherSafe();

    const second = await order('200');
    expect(second.path).toBe(`/v1/custody/account/${otherSafe}/order`);
    const onOtherSafe = {
      accountId: otherSafe,
      initiatedById: customer.userDataId,
      userId: await custodyUserId(owner.userDataId),
    };
    expect(await queryOne(BOOKED_ORDER, [second.orderId])).toEqual({ status: 'Created', ...onOtherSafe });

    await confirm.click();
    await expect(page.getByText('Deposit Complete', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    expect(await queryOne(BOOKED_ORDER, [second.orderId])).toEqual({ status: 'Confirmed', ...onOtherSafe });
    expect(await queryOne(BOOKED_ORDER, [first.orderId])).toMatchObject({ status: 'Created', accountId: ownSafe });

    await safes.setOtherBalance(700);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(balanceRow('700').first()).toBeVisible({ timeout: 20000 });
  });

  // The confirmation of the first Safe's order is held back until the customer has opened the other Safe, and then goes
  // to the real API unchanged.
  test('/safe shows no completion for a confirmation that ends after another Safe was selected, and loads that Safe again', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const safes = await openDepositWithTwoSafes(page, 'acct-safe-late');
    const { ownSafe, otherSafe, amount, confirm, balanceRow, order } = safes;
    const { orderId } = await order('100');

    const isConfirmation = (url: URL) => url.pathname === `/v1/custody/order/${orderId}/confirm`;
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(isConfirmation, async (route) => {
      if (route.request().method() === 'POST') await released;
      return route.fallback();
    });
    const sent = page.waitForRequest((r) => r.method() === 'POST' && isConfirmation(new URL(r.url())));
    await confirm.click();
    await sent;

    await safes.selectOtherSafe();
    await safes.setOtherBalance(700);
    const answered = page.waitForResponse((r) => r.request().method() === 'POST' && isConfirmation(new URL(r.url())));
    // The first load of the other Safe is over (its 500 is on the page), so this is the one after the confirmation.
    const ordersLoaded = page.waitForRequest(
      (r) => r.method() === 'GET' && new URL(r.url()).pathname === `/v1/custody/account/${otherSafe}/order`,
      { timeout: 20000 },
    );
    release();
    expect((await answered).ok()).toBe(true);

    await expect(balanceRow('700').first()).toBeVisible({ timeout: 20000 });
    expect((await (await ordersLoaded).response())?.status(), 'the orders of the other Safe load again').toBe(200);
    await expect(page.getByText('Deposit Complete', { exact: true })).toHaveCount(0);
    await expect(amount).toBeVisible();
    await expect(amount).toHaveValue('');
    expect(await queryOne(BOOKED_ORDER, [orderId])).toMatchObject({ status: 'Confirmed', accountId: ownSafe });
  });

  // /safe without a session: shared/account-signed-out.spec.ts.

  // ---------------------------------------------------------------------------
  // /recommendation — pure loader → /account (+ guard chain when logged out)
  // ---------------------------------------------------------------------------

  test('/recommendation with session ends on /account', async ({ page }) => {
    const user = await createUser({ tag: 'acct-reco', language: 'EN' });
    await gotoWithSession(page, '/recommendation', user.jwt);
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'loader should redirect /recommendation → /account',
        timeout: 15000,
      })
      .toBe('/account');
  });

  // /recommendation without a session: shared/account-signed-out.spec.ts.
});
