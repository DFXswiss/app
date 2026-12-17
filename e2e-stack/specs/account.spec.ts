/**
 * Account / profile area e2e — owns:
 *   /account, /account/mail, /settings, /safe, /recommendation
 *
 * Browser drives the real frontend; Postgres proves language and mail writes, and that a
 * mail-only (KycOnly) account gets no bank account row when it tries to add an IBAN.
 *
 * The recommendations of /account (the logic and links they share with /wallet/referral): a verified recommender is
 * the starting state (KYC level 50, a trade approval and a ref code of this run written by SQL, as in
 * passkey-referral.spec.ts), and a request is made through the DFX API's KYC route. The refusal of an invitation without
 * trade history, Confirm, Reject and a new invitation run on the screen; their outcome is read on the screen and in the
 * recommendation table. Test data: invented names and addresses under example.com.
 *
 * Not covered (by design / environment limits):
 * - Custody account portfolio data on /safe: no factory or seed for custody accounts
 *   (test-data.md has no createCustody*); empty Safe UI is asserted instead.
 * - App/TOTP 2FA: customer mail branch only (see auth.spec.ts).
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FrameLocator, Page } from '@playwright/test';
import {
  apiGet,
  completeMailLogin,
  decryptPii,
  expect,
  gotoWithSession,
  normPath,
  openScreen,
  queryOne,
  required,
  requestMailLogin,
  TEST_IBAN,
  test,
  testEmail,
  waitForRow,
} from './fixtures';
import { withDb } from './fixtures/db';
import { cleanupCreatedData, createBankAccount, createKycStep, createUser, e2eMail } from './fixtures/factories';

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

  test('/account without session redirects away (useUserGuard → /login)', async ({ page }) => {
    await page.goto('/account');
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'unauthenticated /account should leave /account',
        timeout: 15000,
      })
      .not.toBe('/account');
    expect(normPath(new URL(page.url()).pathname)).toMatch(/login/);
  });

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

    // 409 with exists+merge → showLinkHint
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

    await openScreen(page, '/settings', user.jwt);
    const checkbox = page.getByRole('checkbox', {
      name: 'Optional emails (newsletters, marketing, announcements, community invitations)',
    });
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
  // once the user, the bank accounts and the Emails section have loaded, and then removes a=call from the URL. A new
  // account has no phoneCallStatus, so the section is shown. The viewport is short enough that the heading starts
  // below the fold; the last assertion proves it, so without the scroll the heading is never in view.
  test('/settings?a=call scrolls to the Verification Call section after every section has loaded', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'settings-anchor-call', language: 'EN' });
    await createBankAccount(user.jwt, { label: 'E2E anchor bank' });
    await page.setViewportSize({ width: 1280, height: 400 });

    await openScreen(page, '/settings', user.jwt);
    await page.goto('/settings?a=call');

    await expect(
      page.getByRole('checkbox', {
        name: 'Optional emails (newsletters, marketing, announcements, community invitations)',
      }),
    ).toBeVisible({ timeout: 15000 });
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

  test('/settings without session redirects away (useUserGuard → /login)', async ({ page }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'unauthenticated /settings should leave /settings',
        timeout: 15000,
      })
      .not.toBe('/settings');
    expect(normPath(new URL(page.url()).pathname)).toMatch(/login/);
  });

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
  // /safe — custody dashboard empty/setup state (no custody factory)
  // ---------------------------------------------------------------------------

  // The e2e API runs ENVIRONMENT=loc, where the product switch `custody` is off (as on dev, stg and prd), so
  // DFXswiss/backend mounts no custody controller and GET /v1/custody/account answers 404. The screen shows its error
  // hint instead of the portfolio; see the custody entry of docs/test-architecture.md for what a green run does not prove.
  test('/safe shows the error hint while the custody routes are not mounted', async ({ page }) => {
    const user = await createUser({ tag: 'acct-safe', language: 'EN' });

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

  test('/safe without session redirects away (useUserGuard → /login)', async ({ page }) => {
    await page.goto('/safe');
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'unauthenticated /safe should leave /safe',
        timeout: 15000,
      })
      .not.toBe('/safe');
    expect(normPath(new URL(page.url()).pathname)).toMatch(/login/);
  });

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

  test('/recommendation without session ends on /login (account guard)', async ({ page }) => {
    await page.goto('/recommendation');
    await page.waitForLoadState('networkidle');

    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'logged-out /recommendation → /account → /login',
        timeout: 15000,
      })
      .toBe('/login');
  });

  // ---------------------------------------------------------------------------
  // /account — recommendations (the logic it shares with /wallet/referral)
  // ---------------------------------------------------------------------------

  test('/account recommendations: a refused invitation, Confirm, Reject and a new invitation', async ({ page }) => {
    test.setTimeout(240_000);
    // Starting state, as passkey-referral.spec.ts writes it: a verified account with a ref code of this run and a trade
    // approval, without trade history yet.
    const user = await createUser({ tag: 'acct-recommend', language: 'EN', kycLevel: 50, completePersonalData: true });
    const ref = await freeRefCode();
    await withDb(async (client) => {
      await client.query(`UPDATE "user" SET ref = $1 WHERE id = $2`, [ref, user.userId]);
      await client.query(
        `UPDATE user_data SET "tradeApprovalDate" = NOW(), "buyVolume" = 0, "sellVolume" = 0, "cryptoVolume" = 0 WHERE id = $1`,
        [user.userDataId],
      );
    });

    // Create Invitation without trade history: the DFX API refuses it, the refusal shows in the dialog only, nothing is
    // stored.
    await openScreen(page, '/account', user.jwt);
    await expect(page.getByRole('button', { name: 'Create Invitation' })).toBeVisible({ timeout: 20_000 });
    const before = await recommendationRows(user.userDataId);
    await page.getByRole('button', { name: 'Create Invitation' }).click();
    let dialog = page.getByTestId('modal-surface');
    await dialog.getByPlaceholder('John Doe').fill('Erika Example');
    await dialog.getByPlaceholder('John Doe').blur();
    await dialog.getByRole('button', { name: 'Create Invitation' }).click();
    await expect(dialog.getByText('Trade history required', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Trade history required', { exact: true })).toHaveCount(1);
    expect(await recommendationRows(user.userDataId)).toBe(before);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);

    // The account becomes a recommender, and two customers ask it for a recommendation through the DFX API's KYC route.
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET "buyVolume" = 1000 WHERE id = $1`, [user.userDataId]);
    });
    const accepted = await requestRecommendation(ref, 'accept');
    const refused = await requestRecommendation(ref, 'refuse');

    await openScreen(page, '/account', user.jwt);
    // A request is its line "name (address)" with its Confirm and Reject: the innermost element that holds both.
    const requestRow = (mail: string) =>
      page
        .locator('div')
        .filter({ has: page.getByText(`(${mail})`) })
        .filter({ has: page.getByRole('button', { name: 'Confirm' }) })
        .last();
    const acceptedRow = requestRow(accepted.mail);
    const refusedRow = requestRow(refused.mail);
    await expect(acceptedRow).toBeVisible({ timeout: 30_000 });
    await expect(refusedRow).toBeVisible();

    // Confirm one: the DFX API confirms it and the list loads again without it.
    await acceptedRow.getByRole('button', { name: 'Confirm' }).click();
    await expect(acceptedRow).toHaveCount(0, { timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM recommendation WHERE "recommenderId" = $1 AND "recommendedId" = $2 AND "isConfirmed" = true`,
      [user.userDataId, accepted.userDataId],
      20_000,
    );

    // Reject the other one.
    await refusedRow.getByRole('button', { name: 'Reject' }).click();
    await expect(refusedRow).toHaveCount(0, { timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM recommendation WHERE "recommenderId" = $1 AND "recommendedId" = $2 AND "isConfirmed" = false`,
      [user.userDataId, refused.userDataId],
      20_000,
    );

    // A new invitation: the dialog closes and the invitation is in the list and in the table.
    const name = `Erika Example ${Date.now().toString(36)}`;
    await page.getByRole('button', { name: 'Create Invitation' }).click();
    dialog = page.getByTestId('modal-surface');
    await dialog.getByPlaceholder('John Doe').fill(name);
    await dialog.getByPlaceholder('John Doe').blur();
    await dialog.getByRole('button', { name: 'Create Invitation' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText('Your Invitations', { exact: true })).toBeVisible();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await waitForRow(
      `SELECT id FROM recommendation WHERE "recommenderId" = $1 AND type = 'Invitation' AND "recommendedAlias" = $2`,
      [user.userDataId, name],
      20_000,
    );
  });
});

// A ref code of this run that no account has; it exists in the harness database only.
async function freeRefCode(): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `${Math.floor(Math.random() * 46656)
      .toString(36)
      .padStart(3, '0')}-e2e`;
    if (!(await queryOne(`SELECT id FROM "user" WHERE ref = $1`, [candidate]))) return candidate;
  }
  throw new Error('no free ref code for this run');
}

async function recommendationRows(recommenderId: number): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM recommendation WHERE "recommenderId" = $1`,
    [recommenderId],
  );
  return row?.n ?? 0;
}

// Another customer asks the recommender for a recommendation: the KYC step Recommendation with the recommender's ref
// code, through the DFX API's own KYC route (the step is created by SQL, as in passkey-referral.spec.ts).
async function requestRecommendation(ref: string, tag: string): Promise<{ userDataId: number; mail: string }> {
  const mail = `account-${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;
  const customer = await createUser({ tag: `acct-recommend-${tag}`, mail, kycLevel: 30, completePersonalData: true });
  const step = await createKycStep(customer.userDataId, { name: 'Recommendation', status: 'InProgress' });
  const kyc = await queryOne<{ kycHash: string }>(`SELECT "kycHash" FROM user_data WHERE id = $1`, [
    customer.userDataId,
  ]);
  const res = await fetch(
    `${process.env.E2E_API_URL ?? 'http://api:3000'}/v2/kyc/data/recommendation/${step.kycStepId}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-kyc-code': kyc?.kycHash as string },
      body: JSON.stringify({ key: ref }),
    },
  );
  expect(res.ok, `PUT /v2/kyc/data/recommendation: ${res.status} ${await res.text()}`).toBe(true);
  return { userDataId: customer.userDataId, mail };
}
