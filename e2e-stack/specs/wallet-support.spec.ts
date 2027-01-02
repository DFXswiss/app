/**
 * The support pages of the passkey wallet (switch walletSupport, in the position of the set of the run; off, every case
 * proves that the pages are unreachable, supportOn):
 *   /wallet/support, /wallet/support/new, /wallet/support/ticket
 *
 * Real tests against the real frontend, wallet-api, front-api, the DFX API and its Postgres: a visitor opens the
 * support from the wallet settings, the wallet signs in to DFX with its own login address on arrival, enters the first
 * e-mail address of its DFX account (a refused address, Change and the back arrow of each step on the way), opens the
 * FAQ on docs.dfx.swiss in a new tab (a page of the test), sends a ticket with a file (its send lost once: text and
 * file stay, Send again), the support answers through its real staff screen (`/support/dashboard/issue/:id`, as
 * support-dashboard.spec.ts does; the screen reader's live region names the answer), the visitor answers in the chat
 * (the way back held while the message is on its way, a refused file and the message without it, a file chosen and
 * removed stays behind, a message whose request is lost is marked Not sent and Try again sends it), also with a file
 * and with a file alone, goes back to a list whose read is lost once (Try again), opens the ticket again from the list
 * (its read lost once, Try again) with its whole conversation and Open in the bar, saves the first file (its download
 * lost once, a second click), and writes into the ticket after the support closed it on its staff screen (Completed in
 * the bar), which opens it again (Open in the bar). Further cases: the
 * account read of a new ticket lost once (Try again), the back arrow of the address step and of the form (each to the
 * list), Back from a list a reload opened (to the wallet home, the settings closed, the newest ticket first), the
 * wallet's sign-in to DFX on the arrival of a support page lost once (DFX could not be reached, Try again), the save of
 * the address lost once, a refused file on the form, a second message of the same kind joins the ticket (the DFX API
 * adds it there), the form's read of the tickets lost once (no note, Send still sends), the chat following its end
 * (the support's answer at the end, kept place while the visitor reads further up, the end again on the visitor's own
 * message), the support on Testnet through Expert mode (on the DEV build against wallet-api-dev, whose profile has
 * Expert mode), the code of the support pages lost once with the shell worker blocked (its failure inside the wallet,
 * Try again),the browser offline while a ticket is sent (the form stays with its failure, the list gives
 * way to the offline view), the kind chosen with the arrow keys, a
 * reload of the chat gives way to the list (the chosen ticket lives only in the memory of the page; the wallet opens
 * again by itself or after the passkey, as walletReload and wallet-api's sessionReloadSecret say), a first address
 * that belongs to another account (the merge mail, its new sign-in lost once, its confirmation on the real merge page,
 * the mail sign-in of a second tab to a third account, whose session I have confirmed asks before it replaces (Cancel
 * keeps it, Continue), I have confirmed with the wallet's new sign-in, the ticket on the other account), a first address of an account the
 * DFX API cannot merge (its sentence, Change, another address), the same merge with Back and Confirm instead (the refused
 * session locks the wallet, the passkey, the form), another account's DFX session open in the browser (the question
 * before it is replaced: Cancel leads home and keeps it, Continue signs the wallet in), and a password wallet (a passkey
 * without PRF; Enter on the address, an address the account got meanwhile from another client, a ticket), and the DFX
 * session of the wallet: the account read once after the first address was saved, after a reload the list, the form and
 * the referral page over the stored session without a sign-in, the code of the support pages requested only on a visit,
 * and after Use another passkey a new sign-in on each of the three pages, the chat with the ticket chosen last. Every
 * outcome is checked in Postgres as well. A lost request is the browser aborting that one request as a lost
 * connection (page.route; for the code of the support pages, every script chunk the page requests while it is lost);
 * no answer of the API is replaced (docs/test-architecture.md, reality declaration).
 *
 * Planted starting state, five of them: the other account of the merge cases (createUser with its address, the way auth.spec.ts sets
 * up a merge), the account that cannot be merged (createUser with its address and KYC level -10), the second tab of the
 * merge case (a mail sign-in through the real API, requestMailLogin and completeMailLogin, whose session a second page of
 * the same browser opens on the wallet's origin with gotoWithSession, so its token is the one stored on the device),
 * the other account's DFX session of the replace case (a mail sign-in through the real API, whose session the wallet's
 * page opens with gotoWithSession before the wallet exists), and in the password
 * case the address the account gets from another client (PUT /v2/user/mail with the wallet's own DFX session) while the
 * page checks a first one; everything else comes from the visitor's own actions. The staff session is the harness's
 * Support login (loginAs). The mails the DFX API sends (the support's answer, the merge mail) are not read: the merge
 * link is taken from its row in account_merge. The FAQ on docs.dfx.swiss is a page the browser context answers (the
 * harness has no route to the internet) (docs/test-architecture.md, reality declaration).
 */

import type { Locator, Page } from '@playwright/test';
import {
  completeMailLogin,
  expect,
  gotoWithSession,
  openScreen,
  queryOne,
  requestMailLogin,
  test,
  testEmail,
  trackRow,
  waitForRow,
} from './fixtures';
import { apiPost, apiPut } from './fixtures/api-client';
import { loginAs } from './fixtures/auth';
import { enterTestnet, switchExpertModeOn, testnetNetworks } from './fixtures/expert-mode';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { followAccountChoice, followSwitch } from './fixtures/follow-switch';
import { allowHostedNames, HOSTED, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { LOC_WALLET_API_URL, passwordWalletOn, switchOn, walletApiFeatureOn } from './fixtures/password-wallet';
import {
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  loginWallet,
  openWallet,
  registerPasswordWallet,
  registerWallet,
  signOutWallet,
  walletPage,
} from './fixtures/passkey-wallet';
import { staffPagesOn } from './fixtures/staff-pages';
import { afterNextPaint, expectUnknownPage } from './fixtures/switch-off';
import { resetWalletLink } from './fixtures/wallet-api';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN, SIGN_IN } from './passkey-virtual-authenticator';

const MINIMAL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FILE_REFUSED = 'This file does not work. Please choose a PDF, JPG or PNG.';
const MAIL_FAILED = 'That did not work. Please try again.';
const MAIL_TAKEN = 'This address belongs to another DFX account. Please use another address.';
const SEND_FAILED = 'That did not work. Your message is still here, please try again.';
// The DFX FAQ in the app language (passkeySupportUrl).
const FAQ_PAGE = /^https:\/\/docs\.dfx\.swiss\/(de|en|fr|it)\/faq\.html$/;

/**
 * Holds the first request of `method` to an address `matches` accepts in the browser until the test releases it; then
 * it goes on to the real API unchanged (no answer is replaced). Every other request passes. `held` resolves once the
 * request was sent, so the page is in its waiting state.
 */
async function holdRequest(
  page: Page,
  method: string,
  matches: (url: URL) => boolean,
): Promise<{ held: Promise<void>; release: () => void }> {
  let release = () => undefined as void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let arrived = () => undefined as void;
  const held = new Promise<void>((resolve) => (arrived = resolve));
  let used = false;
  await page.route(matches, async (route) => {
    if (used || route.request().method() !== method) return route.continue();
    used = true;
    arrived();
    await released;
    await route.continue();
  });
  return { held, release };
}

/**
 * The support answers the ticket on its real staff screen, in the page `staff`. While the switch internalPages is off,
 * that page is proven closed, and the answer goes to the DFX API with the request the screen sends, so the wallet's side
 * of the case runs in both positions.
 */
async function answerAsSupport(staff: Page, jwt: string, issueId: number, text: string): Promise<void> {
  const path = `/support/dashboard/issue/${issueId}`;
  if (await staffPagesOn(staff, 'Support', path)) {
    await openScreen(staff, path, jwt);
    await staff.getByPlaceholder('Type a message... (Enter = neue Zeile, Cmd/Ctrl+Enter = senden)').fill(text);
    await staff.getByRole('button', { name: 'Send', exact: true }).click();
  } else {
    // the author is the verified name loginAs gives the staff account, as the screen sends it
    await apiPost(`support/issue/${issueId}/message`, { author: 'E2E Test Staff', message: text }, { jwt });
  }
}

/**
 * Attaches a file as a visitor does: Attach file (`button`) opens the browser's file chooser, and the file is picked
 * there. The page's hidden file input is never set directly.
 */
async function attachFile(
  page: Page,
  button: Locator,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await button.click();
  await (await chooser).setFiles(file);
}

/** The DFX session of the wallet's tab (its own sign-in), as another client of the same account would hold it. */
async function walletJwt(page: Page): Promise<string> {
  return page.evaluate(() => localStorage.getItem('dfx.authenticationToken') ?? '');
}

test.describe.configure({ mode: 'serial' });

// The Testnet case runs on the DEV build, which calls dev.api.dfx.swiss and is served on dev-app.dfx.swiss; only this
// browser resolves them, to tls-edge. A launch option holds for the whole file; every other name resolves as before.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The DFX account the wallet's own sign-in opened: the user of its login address. */
async function walletAccount(page: Page): Promise<{ userDataId: number; address: string }> {
  const address = await page.evaluate(() => {
    const token = localStorage.getItem('dfx.authenticationToken') ?? '';
    const payload = token.split('.')[1] ?? '';
    return (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { address: string }).address;
  });
  const user = await waitForRow<{ userDataId: number }>(
    `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [address],
    30000,
  );
  trackRow('user_data', user.userDataId);
  return { userDataId: user.userDataId, address };
}

/** Settings › Support › Contact support: the list, after the wallet's sign-in to DFX. */
async function openSupport(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Contact support/ }).click();
  await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
  await expect(walletPage(page, 'Support').getByRole('heading', { name: 'Your tickets' })).toBeVisible({
    timeout: 60_000,
  });
}

/**
 * Settings of a build with walletExpertMode off, or of a wallet-api that offers no network of Testnet: no Expert mode, so
 * no choice of Testnet.
 */
async function expectNoExpertMode(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('passkey-settings-expert')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
}

/** The page's requests to the ticket routes of the DFX API from now on: method and path. */
function recordSupportRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/v1\/support\/issue(\/|$)/.test(path)) sent.push(`${request.method()} ${path}`);
  });
  return sent;
}

// The calls of the wallet's sign-in to DFX, and the read of its DFX account.
const DFX_SIGN_IN = ['GET /v1/auth/signMessage', 'POST /v1/auth'];
const DFX_ACCOUNT = 'GET /v2/user';

/**
 * The page's requests from now on, method and path. `take` answers those since the last take, once the DFX API answered
 * each of them, and checks that it did so with success (wallet-api's /v1/wallet/* aside; without an answer: status 0).
 */
function recordRequests(page: Page): { take: () => Promise<string[]> } {
  let sent: string[] = [];
  let answers: Promise<{ call: string; status: number }>[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    const call = request.resourceType() === 'script' ? `script ${pathname}` : `${request.method()} ${pathname}`;
    sent.push(call);
    if (/^\/v[12]\//.test(pathname) && !pathname.startsWith('/v1/wallet/')) {
      const ended = (status: number) => ({ call, status });
      // A page that closes rejects the open ones: without a handler that would fail a case that ended.
      answers.push(
        request.response().then(
          (response) => ended(response?.status() ?? 0),
          () => ended(0),
        ),
      );
    }
  });
  return {
    take: async () => {
      const [taken, open] = [sent, answers];
      [sent, answers] = [[], []];
      for (const { call, status } of await Promise.all(open)) {
        expect(status, `${call} answered`).toBeGreaterThanOrEqual(200);
        expect(status, `${call} answered`).toBeLessThan(400);
      }
      return taken;
    },
  };
}

/** An in-app navigation through the router's history: no page load. */
async function goInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({ usr: null, key: `g${Date.now()}`, idx: window.history.length }, '', target);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, path);
}

/**
 * The switch walletSupport in the set of the run (followSwitch, recorded on the case), for a wallet open on `origin`. Off, the
 * support is unreachable: Settings has no Contact support row, /wallet/support and its two pages show what the app shows
 * for a path it does not know, and the page sent no request to the ticket routes of the DFX API. Returns whether the
 * case goes on with the function.
 */
async function supportOn(page: Page, sent: readonly string[], origin = PASSKEY_PAGE_ORIGIN): Promise<boolean> {
  if (followSwitch('walletSupport')) return true;
  await expectNoSettingsEntry(page, [/Contact support/]);
  for (const path of ['/wallet/support', '/wallet/support/new', '/wallet/support/ticket']) {
    await expectUnknownPage(page, origin, path);
  }
  expect(sent, 'no request to the ticket routes /v1/support/issue').toEqual([]);
  return false;
}

test.describe('Passkey wallet support', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('from the settings: first e-mail, a ticket with a file, the support answers, the visitor answers, the list', async ({
    page,
    browser,
    context,
  }) => {
    test.setTimeout(300_000);
    // The FAQ's page, answered in this browser: the harness has no route to docs.dfx.swiss.
    await context.route(FAQ_PAGE, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>DFX FAQ</title><h1>FAQ</h1>' }),
    );
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support wallet');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId } = await walletAccount(page);
    const support = walletPage(page, 'Support');
    await expect(support.getByText(/No tickets yet/)).toBeVisible();
    // Frequently asked questions opens the FAQ on docs.dfx.swiss in a new tab that cannot reach the wallet's tab; the
    // wallet's tab stays on the list.
    const faq = support.getByRole('link', { name: /Frequently asked questions/ });
    const faqAddress = (await faq.getAttribute('href')) ?? '';
    expect(faqAddress).toMatch(FAQ_PAGE);
    await expect(faq).toHaveAttribute('target', '_blank');
    const faqOpened = context.waitForEvent('page');
    await faq.click();
    const faqTab = await faqOpened;
    await faqTab.waitForLoadState();
    expect(faqTab.url()).toBe(faqAddress);
    await expect(faqTab.getByRole('heading', { name: 'FAQ' })).toBeVisible();
    expect(await faqTab.evaluate(() => window.opener)).toBeNull();
    await faqTab.close();
    expect(new URL(page.url()).pathname).toBe('/wallet/support');
    await expect(support.getByText(/No tickets yet/)).toBeVisible();

    // The account has no address: the page asks for it first, checks it and saves it.
    await support.getByRole('button', { name: /Create ticket/ }).click();
    await expect(page).toHaveURL(/\/wallet\/support\/new(\?|$)/);
    const mailStep = walletPage(page, 'E-mail address');
    const mail = testEmail('wallet-support');
    const field = mailStep.getByRole('textbox', { name: 'E-mail address' });
    // An address that is no e-mail address is refused on the field.
    await field.fill('name@example');
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await expect(mailStep.getByRole('alert')).toHaveText('Please enter a valid e-mail address.');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await field.fill(mail);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await expect(mailStep.getByText(mail)).toBeVisible();
    // Change, and the back arrow of the check step, both return to the address (not to the list).
    await mailStep.getByRole('button', { name: 'Change' }).click();
    await expect(field).toHaveValue(mail);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await expect(mailStep.getByText(mail)).toBeVisible();
    await mailStep.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/support\/new(\?|$)/);
    await expect(field).toHaveValue(mail);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await expect(mailStep.getByText(mail)).toBeVisible();
    // While the address is saved, the page holds its way back and both buttons of the step; the answer then shows.
    const save = await holdRequest(page, 'PUT', (url) => url.pathname.endsWith('/v2/user/mail'));
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await save.held;
    await expect(mailStep.getByRole('button', { name: 'Back' })).toBeDisabled();
    await expect(mailStep.getByRole('button', { name: 'Change' })).toBeDisabled();
    await expect(mailStep.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    save.release();
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    await expect(form.getByRole('button', { name: 'Back' })).toBeEnabled();
    const saved = await waitForRow<{ mail: string }>(`SELECT mail FROM user_data WHERE id = $1 AND mail IS NOT NULL`, [
      userDataId,
    ]);
    expect(saved.mail.toLowerCase()).toBe(mail.toLowerCase());

    // A bug report with a screenshot.
    const message = `E2E wallet support message ${Date.now()}`;
    await form.getByRole('radio', { name: /Bug report/ }).click();
    await form.getByRole('textbox', { name: 'Your message' }).fill(message);
    // Attach file opens the browser's file chooser, as for a visitor.
    await attachFile(page, form.getByRole('button', { name: /Attach file/ }), {
      name: 'screenshot.png',
      mimeType: 'image/png',
      buffer: Buffer.from(MINIMAL_PNG_BASE64, 'base64'),
    });
    await expect(form.getByText('screenshot.png')).toBeVisible();
    // The send of the ticket is lost once (the browser aborts the one POST of the new ticket as a lost connection): the
    // form says so, keeps the text and the file, and the DFX API stores no ticket. Send then sends them again.
    const createRequest = (url: URL) => url.pathname.endsWith('/v1/support/issue');
    await page.route(createRequest, (route) =>
      route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue(),
    );
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('alert').filter({ hasText: SEND_FAILED })).toBeVisible({ timeout: 30_000 });
    await expect(form.getByRole('textbox', { name: 'Your message' })).toHaveValue(message);
    await expect(form.getByText('screenshot.png')).toBeVisible();
    await expect(form.getByRole('radio', { name: /Bug report/ })).toBeChecked();
    const unsent = await queryOne<{ n: string }>(`SELECT COUNT(*) AS n FROM support_issue WHERE "userDataId" = $1`, [
      userDataId,
    ]);
    expect(Number(unsent?.n)).toBe(0);
    await page.unroute(createRequest);
    await form.getByRole('button', { name: 'Send' }).click();

    // The chat takes the place of the form, named after the ticket's kind.
    await expect(page).toHaveURL(/\/wallet\/support\/ticket(\?|$)/, { timeout: 30_000 });
    const chat = walletPage(page, 'Bug report');
    await expect(chat.getByText(message)).toBeVisible({ timeout: 30_000 });
    await expect(chat.getByText(/Your message has arrived/)).toContainText(mail);
    // No ticket uid in the address.
    expect(new URL(page.url()).search).toBe('');
    const issue = await waitForRow<{ id: number; uid: string; type: string; reason: string; name: string }>(
      `SELECT id, uid, type, reason, name FROM support_issue WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [userDataId],
      20000,
    );
    trackRow('support_issue', issue.id);
    expect(issue).toMatchObject({ type: 'BugReport', reason: 'Other', name: 'Bug report' });
    // The second Send stored exactly one ticket.
    const tickets = await queryOne<{ n: string }>(`SELECT COUNT(*) AS n FROM support_issue WHERE "userDataId" = $1`, [
      userDataId,
    ]);
    expect(Number(tickets?.n)).toBe(1);
    expect(new URL(page.url()).pathname).not.toContain(issue.uid);
    const first = await waitForRow<{ fileUrl: string | null }>(
      `SELECT "fileUrl" AS "fileUrl" FROM support_message WHERE "issueId" = $1 AND message = $2`,
      [issue.id, message],
    );
    expect(first.fileUrl).toBeTruthy();

    // The support answers through its real staff screen.
    const staff = await browser.newPage();
    const { jwt } = await loginAs('Support');
    const reply = `E2E staff answer ${Date.now()}`;
    await answerAsSupport(staff, jwt, issue.id, reply);
    await waitForRow(`SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2`, [issue.id, reply], 20000);
    await staff.close();

    // The open chat asks for news by itself and shows the answer in the messages; a screen reader hears it through the
    // page's polite live region (visible only to assistive technology).
    await expect(chat.getByTestId('wallet-support-messages').getByText(reply)).toBeVisible({ timeout: 30_000 });
    await expect(chat.getByText('Support', { exact: true })).toBeVisible();
    await expect(chat.locator('[aria-live="polite"].sr-only')).toHaveText(`New message from support: ${reply}`);

    // The visitor answers in the chat. While the message is on its way, the page holds its way back; once the DFX API
    // took it, the way back is free again.
    const answer = `E2E customer answer ${Date.now()}`;
    await chat.getByRole('textbox', { name: 'Message' }).fill(answer);
    const answerSent = await holdRequest(page, 'POST', (url) =>
      /\/v1\/support\/issue\/[^/]+\/message$/.test(url.pathname),
    );
    await chat.getByRole('button', { name: 'Send' }).click();
    await answerSent.held;
    await expect(chat.getByRole('button', { name: 'Back' })).toBeDisabled();
    answerSent.release();
    await expect(chat.getByText(answer)).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Back' })).toBeEnabled({ timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2 AND author = 'Customer'`,
      [issue.id, answer],
      20000,
    );

    // A file that is no PDF, JPG or PNG is refused in the chat; the next message goes without it.
    await attachFile(page, chat.getByRole('button', { name: 'Attach file' }), {
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('plain text, no image'),
    });
    await expect(chat.getByRole('alert').filter({ hasText: FILE_REFUSED })).toBeVisible();
    await expect(chat.getByText('notes.txt')).toHaveCount(0);
    const afterRefused = `E2E customer after a refused file ${Date.now()}`;
    await chat.getByRole('textbox', { name: 'Message' }).fill(afterRefused);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByTestId('wallet-support-messages').getByText(afterRefused)).toBeVisible({ timeout: 30_000 });
    await expect(chat.getByRole('alert').filter({ hasText: FILE_REFUSED })).toHaveCount(0);
    const refusedRow = await waitForRow<{ fileUrl: string | null }>(
      `SELECT "fileUrl" AS "fileUrl" FROM support_message WHERE "issueId" = $1 AND message = $2 AND author = 'Customer'`,
      [issue.id, afterRefused],
      20000,
    );
    expect(refusedRow.fileUrl).toBeNull();

    // A file chosen and removed again does not go with the message.
    await attachFile(page, chat.getByRole('button', { name: 'Attach file' }), {
      name: 'draft.png',
      mimeType: 'image/png',
      buffer: Buffer.from(MINIMAL_PNG_BASE64, 'base64'),
    });
    await expect(chat.getByText('draft.png')).toBeVisible();
    await chat.getByRole('button', { name: 'Remove attachment' }).click();
    await expect(chat.getByText('draft.png')).toHaveCount(0);
    const withoutFile = `E2E customer without file ${Date.now()}`;
    await chat.getByRole('textbox', { name: 'Message' }).fill(withoutFile);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByTestId('wallet-support-messages').getByText(withoutFile)).toBeVisible({ timeout: 30_000 });
    const plain = await waitForRow<{ fileUrl: string | null }>(
      `SELECT "fileUrl" AS "fileUrl" FROM support_message WHERE "issueId" = $1 AND message = $2 AND author = 'Customer'`,
      [issue.id, withoutFile],
      20000,
    );
    expect(plain.fileUrl).toBeNull();

    // A message whose request does not get through is marked Not sent; Try again sends it to the real API. Only the
    // request of the new message fails, aborted in the browser as a lost connection (no answer is replaced); taking the
    // whole browser offline would swap the wallet for its offline view.
    const messageRequest = '**/v1/support/issue/*/message';
    await page.route(messageRequest, (route) => route.abort('internetdisconnected'));
    const retried = `E2E customer retried ${Date.now()}`;
    await chat.getByRole('textbox', { name: 'Message' }).fill(retried);
    await chat.getByRole('button', { name: 'Send' }).click();
    const notSent = chat.getByRole('alert').filter({ hasText: 'Not sent' });
    await expect(notSent).toBeVisible({ timeout: 30_000 });
    const before = await queryOne<{ n: string }>(
      `SELECT COUNT(*) AS n FROM support_message WHERE "issueId" = $1 AND message = $2`,
      [issue.id, retried],
    );
    expect(Number(before?.n)).toBe(0);
    await page.unroute(messageRequest);
    await notSent.getByRole('button', { name: 'Try again' }).click();
    await expect(notSent).toHaveCount(0, { timeout: 30_000 });
    await expect(chat.getByTestId('wallet-support-messages').getByText(retried)).toBeVisible();
    await waitForRow(
      `SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2 AND author = 'Customer'`,
      [issue.id, retried],
      20000,
    );

    // The visitor attaches a file to the next message in the chat, through Attach file and the browser's file chooser.
    const withFile = `E2E customer file ${Date.now()}`;
    await attachFile(page, chat.getByRole('button', { name: 'Attach file' }), {
      name: 'receipt.png',
      mimeType: 'image/png',
      buffer: Buffer.from(MINIMAL_PNG_BASE64, 'base64'),
    });
    await expect(chat.getByText('receipt.png')).toBeVisible();
    await chat.getByRole('textbox', { name: 'Message' }).fill(withFile);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByText(withFile)).toBeVisible({ timeout: 30_000 });
    const attached = await waitForRow<{ fileUrl: string | null }>(
      `SELECT "fileUrl" AS "fileUrl" FROM support_message WHERE "issueId" = $1 AND message = $2 AND author = 'Customer'`,
      [issue.id, withFile],
      20000,
    );
    expect(attached.fileUrl).toBeTruthy();

    // A picture without text: the field stays empty, Send sends the file alone. The chat shows the attachment, and the
    // DFX API stores the message with its file and without text.
    const fileOnly = 'photo-only.png';
    const fileOnlyBefore = await queryOne<{ n: string }>(
      `SELECT COUNT(*) AS n FROM support_message
       WHERE "issueId" = $1 AND author = 'Customer' AND COALESCE(message, '') = '' AND "fileUrl" IS NOT NULL`,
      [issue.id],
    );
    expect(Number(fileOnlyBefore?.n)).toBe(0);
    await attachFile(page, chat.getByRole('button', { name: 'Attach file' }), {
      name: fileOnly,
      mimeType: 'image/png',
      buffer: Buffer.from(MINIMAL_PNG_BASE64, 'base64'),
    });
    await expect(chat.getByText(fileOnly)).toBeVisible();
    await expect(chat.getByRole('textbox', { name: 'Message' })).toHaveValue('');
    await chat.getByRole('button', { name: 'Send' }).click();
    // The attachment's name (the DFX API may answer its stored name, which ends with the uploaded one).
    await expect(chat.getByTestId('wallet-support-messages').getByText(/photo-only\.png/)).toHaveCount(1, {
      timeout: 30_000,
    });
    // The input line keeps nothing: the file went with the message.
    await expect(chat.getByRole('button', { name: 'Remove attachment' })).toHaveCount(0);
    const fileOnlyRow = await waitForRow<{ fileUrl: string | null; message: string | null }>(
      `SELECT "fileUrl" AS "fileUrl", message FROM support_message
       WHERE "issueId" = $1 AND author = 'Customer' AND COALESCE(message, '') = '' AND "fileUrl" IS NOT NULL`,
      [issue.id],
      20000,
    );
    expect(fileOnlyRow.fileUrl).toBeTruthy();
    expect(fileOnlyRow.message ?? '').toBe('');

    // Back returns to the list (not to the form). Its read is lost once (the browser aborts the one GET of the list as
    // a lost connection): the list says so, and Try again reads it from the real API, where the ticket shows as open.
    const listRequest = (url: URL) => url.pathname.endsWith('/v1/support/issue');
    await page.route(listRequest, (route) =>
      route.request().method() === 'GET' ? route.abort('internetdisconnected') : route.continue(),
    );
    await chat.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
    const list = walletPage(page, 'Support');
    await expect(list.getByRole('alert')).toHaveText('Your tickets could not be loaded.', { timeout: 30_000 });
    await page.unroute(listRequest);
    await list.getByRole('button', { name: 'Try again' }).click();
    await expect(list.getByRole('button', { name: /Bug report/ })).toContainText('Open', { timeout: 30_000 });

    // The browser's Forward opens the chat that showed the note that the message arrived again, from the page memory
    // (no choice in the list, which never carries the note): the note showed once and shows no more.
    await page.goForward();
    const again = walletPage(page, 'Bug report');
    await expect(again.getByTestId('wallet-support-messages').getByText(withFile)).toBeVisible({ timeout: 30_000 });
    await expect(again.getByText(/Your message has arrived/)).toHaveCount(0);
    await again.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);

    // Opening the ticket from the list: its read is lost once (the one GET of the ticket, without the sync's
    // fromMessageId), the chat says so, and Try again shows the whole conversation from the real API.
    const ticketRequest = (url: URL) => url.pathname.endsWith(`/v1/support/issue/${issue.uid}`) && url.search === '';
    await page.route(ticketRequest, (route) =>
      route.request().method() === 'GET' ? route.abort('internetdisconnected') : route.continue(),
    );
    await list.getByRole('button', { name: /Bug report/ }).click();
    await expect(page).toHaveURL(/\/wallet\/support\/ticket(\?|$)/);
    // Without a loaded ticket the chat keeps the route's title; it is named after the ticket's kind once loaded.
    const failed = walletPage(page, 'Support ticket');
    await expect(failed.getByRole('alert')).toHaveText('The ticket could not be loaded.', { timeout: 30_000 });
    await page.unroute(ticketRequest);
    await failed.getByRole('button', { name: 'Try again' }).click();
    const opened = walletPage(page, 'Bug report');
    for (const text of [message, reply, answer, withFile]) {
      await expect(opened.getByTestId('wallet-support-messages').getByText(text)).toBeVisible({ timeout: 30_000 });
    }
    // The bar names the ticket's state beside its name.
    const barState = page.locator('#passkey-wallet-page-title + span');
    await expect(barState).toHaveText('Open');

    // Its first file is saved from the page's memory. Its download is lost once (the browser aborts the one GET of the
    // file): the attachment says Download failed, a second click loads it from the real API, and a click on the loaded
    // attachment saves it under its name.
    const fileRequest = '**/v1/support/issue/*/message/*/file';
    await page.route(fileRequest, (route) => route.abort('internetdisconnected'));
    await opened.getByRole('button', { name: /screenshot\.png/ }).click();
    await expect(opened.getByRole('button', { name: /screenshot\.png/ })).toContainText('Download failed', {
      timeout: 30_000,
    });
    await page.unroute(fileRequest);
    await opened.getByRole('button', { name: /screenshot\.png/ }).click();
    const file = opened.getByRole('link', { name: /screenshot\.png/ });
    await expect(file).toBeVisible({ timeout: 30_000 });
    expect(await file.getAttribute('href')).toMatch(/^blob:/);
    // The DFX API answers the stored name of the file, which ends with the uploaded one (as support-dashboard.spec.ts
    // reads it); the link saves the file under that name (the browser may only replace characters a file name cannot
    // hold, so the end is what is checked).
    expect(await file.getAttribute('download')).toMatch(/screenshot\.png$/);
    const [download] = await Promise.all([page.waitForEvent('download'), file.click()]);
    expect(download.suggestedFilename()).toMatch(/screenshot\.png$/);

    // The support closes the ticket on its real staff screen; the list and the chat show it as closed.
    const closer = await browser.newPage();
    if (await staffPagesOn(closer, 'Support', `/support/dashboard/issue/${issue.id}`)) {
      await openScreen(closer, `/support/dashboard/issue/${issue.id}`, jwt);
      await closer
        .locator('label')
        .filter({ hasText: /^State$/ })
        .locator('xpath=following-sibling::select')
        .selectOption('Completed');
      await closer.getByRole('button', { name: 'Update', exact: true }).click();
    } else {
      // the switch internalPages off: the page is proven closed, and the ticket is closed with the request of that page
      await apiPut(`support/issue/${issue.id}`, { state: 'Completed' }, { jwt });
    }
    await waitForRow(`SELECT id FROM support_issue WHERE id = $1 AND state = 'Completed'`, [issue.id], 20000);
    await closer.close();
    await opened.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
    await expect(list.getByRole('button', { name: /Bug report/ })).toContainText('Completed', { timeout: 30_000 });
    await list.getByRole('button', { name: /Bug report/ }).click();
    const closed = walletPage(page, 'Bug report');
    await expect(closed.getByText(/This ticket is closed\. Just keep writing and it will open again\./)).toBeVisible({
      timeout: 30_000,
    });
    await expect(barState).toHaveText('Completed');

    // Writing into the closed ticket opens it again.
    const reopen = `E2E customer after close ${Date.now()}`;
    await closed.getByRole('textbox', { name: 'Message' }).fill(reopen);
    await closed.getByRole('button', { name: 'Send' }).click();
    await expect(closed.getByText(reopen)).toBeVisible({ timeout: 30_000 });
    await waitForRow(
      `SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2 AND author = 'Customer'`,
      [issue.id, reopen],
      20000,
    );
    await waitForRow(
      `SELECT id FROM support_issue WHERE id = $1 AND state NOT IN ('Completed', 'Canceled')`,
      [issue.id],
      20000,
    );
    // The chat itself no longer calls the ticket closed, and its bar says Open again.
    await expect(closed.getByText(/This ticket is closed/)).toHaveCount(0, { timeout: 30_000 });
    await expect(barState).toHaveText('Open', { timeout: 30_000 });
    await closed.getByRole('button', { name: 'Back' }).click();
    await expect(list.getByRole('button', { name: /Bug report/ })).toContainText('Open', { timeout: 30_000 });

    // And Back from the list opens the settings again.
    await list.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });

  test('a second message of the same kind joins the ticket, and a reload of the chat gives way to the list', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support join');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId } = await walletAccount(page);
    // The page of a new ticket reads the account first. That read is lost once (the browser aborts the GET of the
    // account as a lost connection): the page says so, and Try again reads it from the real API.
    const accountRequest = (url: URL) => url.pathname.endsWith('/v2/user');
    await page.route(accountRequest, (route) =>
      route.request().method() === 'GET' ? route.abort('internetdisconnected') : route.continue(),
    );
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const loading = walletPage(page, 'Create ticket');
    await expect(loading.getByRole('alert')).toHaveText('Your account could not be loaded.', { timeout: 30_000 });
    await page.unroute(accountRequest);
    await loading.getByRole('button', { name: 'Try again' }).click();
    const mailStep = walletPage(page, 'E-mail address');
    // The back arrow of the address step leads to the list (the step's way back is the page's own); Create ticket then
    // reads the account again and asks for the address again.
    await expect(mailStep.getByRole('textbox', { name: 'E-mail address' })).toBeVisible({ timeout: 30_000 });
    await mailStep.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
    await expect(walletPage(page, 'Support').getByRole('heading', { name: 'Your tickets' })).toBeVisible({
      timeout: 30_000,
    });
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    await expect(page).toHaveURL(/\/wallet\/support\/new(\?|$)/);
    const joinMail = testEmail('wallet-support-join');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(joinMail);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    // Saving the address is lost once (the browser aborts the PUT of the address): the check step says so and stays,
    // and Confirm saves it with the real API.
    const mailRequest = '**/v2/user/mail';
    await page.route(mailRequest, (route) => route.abort('internetdisconnected'));
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await expect(mailStep.getByRole('alert')).toHaveText(MAIL_FAILED, { timeout: 30_000 });
    await expect(mailStep.getByText(joinMail)).toBeVisible();
    const unsaved = await queryOne<{ mail: string | null }>(`SELECT mail FROM user_data WHERE id = $1`, [userDataId]);
    expect(unsaved?.mail).toBeNull();
    await page.unroute(mailRequest);
    await mailStep.getByRole('button', { name: 'Confirm' }).click();

    const first = `E2E first generic ${Date.now()}`;
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    // The back arrow of the form leads to the list; Create ticket opens the form again, now without the address step
    // (the DFX API has the address).
    await form.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
    await expect(walletPage(page, 'Support').getByRole('heading', { name: 'Your tickets' })).toBeVisible({
      timeout: 30_000,
    });
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('textbox', { name: 'E-mail address' })).toHaveCount(0);
    // A file that is no PDF, JPG or PNG is refused on the form, and nothing is attached.
    await attachFile(page, form.getByRole('button', { name: /Attach file/ }), {
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('plain text, no image'),
    });
    await expect(form.getByRole('alert').filter({ hasText: FILE_REFUSED })).toBeVisible();
    await expect(form.getByText('notes.txt')).toHaveCount(0);
    // A file chosen and removed again on the form does not go with the ticket.
    await attachFile(page, form.getByRole('button', { name: /Attach file/ }), {
      name: 'draft.png',
      mimeType: 'image/png',
      buffer: Buffer.from(MINIMAL_PNG_BASE64, 'base64'),
    });
    await expect(form.getByText('draft.png')).toBeVisible();
    await form.getByRole('button', { name: 'Remove attachment' }).click();
    await expect(form.getByText('draft.png')).toHaveCount(0);
    await form.getByRole('textbox', { name: 'Your message' }).fill(first);
    // While the ticket is sent, the page holds its way back and the form; the chat of the ticket then takes its place.
    const create = await holdRequest(page, 'POST', (url) => url.pathname.endsWith('/v1/support/issue'));
    await form.getByRole('button', { name: 'Send' }).click();
    await create.held;
    await expect(form.getByRole('button', { name: 'Back' })).toBeDisabled();
    await expect(form.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await expect(form.getByRole('radio', { name: /Generic issue/ })).toBeDisabled();
    await expect(form.getByRole('textbox', { name: 'Your message' })).toBeDisabled();
    await expect(form.getByRole('button', { name: /Attach file/ })).toBeDisabled();
    create.release();
    await expect(walletPage(page, 'Generic issue').getByText(first)).toBeVisible({ timeout: 30_000 });
    await expect(walletPage(page, 'Generic issue').getByRole('button', { name: 'Back' })).toBeEnabled();
    const issue = await waitForRow<{ id: number }>(
      `SELECT id FROM support_issue WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [userDataId],
    );
    trackRow('support_issue', issue.id);
    const firstRow = await waitForRow<{ fileUrl: string | null }>(
      `SELECT "fileUrl" AS "fileUrl" FROM support_message WHERE "issueId" = $1 AND message = $2`,
      [issue.id, first],
    );
    expect(firstRow.fileUrl).toBeNull();

    // The same kind again: the form says the message joins the ticket, and the DFX API adds it there.
    await walletPage(page, 'Generic issue').getByRole('button', { name: 'Back' }).click();
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const again = walletPage(page, 'Create ticket');
    await expect(again.getByText(/You already have a ticket about this/)).toBeVisible({ timeout: 30_000 });
    const second = `E2E second generic ${Date.now()}`;
    await again.getByRole('textbox', { name: 'Your message' }).fill(second);
    await again.getByRole('button', { name: 'Send' }).click();
    const chat = walletPage(page, 'Generic issue');
    await expect(chat.getByText(second)).toBeVisible({ timeout: 30_000 });
    await expect(chat.getByText(first)).toBeVisible();
    await waitForRow(`SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2`, [issue.id, second]);
    const count = await queryOne<{ n: string }>(`SELECT COUNT(*) AS n FROM support_issue WHERE "userDataId" = $1`, [
      userDataId,
    ]);
    expect(Number(count?.n)).toBe(1);

    // The page's own read of the tickets is lost (the browser aborts its one GET of the list as a lost connection): the
    // form shows without the note, and Send still sends; the DFX API adds the message to the ticket of the same kind.
    await chat.getByRole('button', { name: 'Back' }).click();
    await expect(walletPage(page, 'Support').getByRole('button', { name: /Generic issue/ })).toBeVisible({
      timeout: 30_000,
    });
    const ticketsRequest = (url: URL) => url.pathname.endsWith('/v1/support/issue');
    let ticketsLost = 0;
    let ticketsRead = 0;
    await page.route(ticketsRequest, (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      ticketsRead += 1;
      if (ticketsLost > 0) return route.continue();
      ticketsLost += 1;
      return route.abort('internetdisconnected');
    });
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const withoutList = walletPage(page, 'Create ticket');
    await expect(withoutList.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => ticketsLost, { timeout: 30_000 }).toBe(1);
    await expect(withoutList.getByText(/You already have a ticket about this/)).toHaveCount(0);
    // The form read the list once, and that read was lost: no answer of the list reached it, so no note can show.
    expect(ticketsRead, 'the form read the list once').toBe(1);
    await page.unroute(ticketsRequest);
    const withoutNote = `E2E generic without the note ${Date.now()}`;
    await withoutList.getByRole('textbox', { name: 'Your message' }).fill(withoutNote);
    await withoutList.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByText(withoutNote)).toBeVisible({ timeout: 30_000 });
    await waitForRow(`SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2`, [issue.id, withoutNote]);
    const stillOne = await queryOne<{ n: string }>(`SELECT COUNT(*) AS n FROM support_issue WHERE "userDataId" = $1`, [
      userDataId,
    ]);
    expect(Number(stillOne?.n)).toBe(1);

    // Another kind opens a ticket of its own: the chat shows only that one.
    await chat.getByRole('button', { name: 'Back' }).click();
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const kyc = walletPage(page, 'Create ticket');
    // The list is loaded once the note shows for the kind of the existing ticket; only then does its absence count.
    await expect(kyc.getByText(/You already have a ticket about this/)).toBeVisible({ timeout: 30_000 });
    // The kinds are one radio group: the arrow keys move the choice (Generic issue, Bug report, KYC issue).
    await kyc.getByRole('radio', { name: /Generic issue/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(kyc.getByRole('radio', { name: /Bug report/ })).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(kyc.getByRole('radio', { name: /KYC issue/ })).toBeChecked();
    await expect(kyc.getByRole('radio', { name: /KYC issue/ })).toBeFocused();
    await expect(kyc.getByText(/You already have a ticket about this/)).toHaveCount(0);
    const third = `E2E kyc ${Date.now()}`;
    await kyc.getByRole('textbox', { name: 'Your message' }).fill(third);
    await kyc.getByRole('button', { name: 'Send' }).click();
    const kycChat = walletPage(page, 'KYC issue');
    await expect(kycChat.getByText(third)).toBeVisible({ timeout: 30_000 });
    await expect(kycChat.getByText(first)).toHaveCount(0);

    // A reload of the chat never keeps the chosen ticket: it lives only in the memory of the page. Whether the reload
    // keeps the wallet follows the app switch walletReload and the loc wallet-api's sessionReloadSecret
    // (CONTRIBUTING.md, "Reload of the DFX Web Wallet"): with both on it opens again by itself, otherwise the visitor
    // signs in with the passkey. Either way the list takes the chat's place.
    const kept = switchOn('walletReload') && (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL));
    await page.reload();
    if (!kept) {
      const login = page.getByRole('button', { name: 'Log in' });
      await expect(login).toBeVisible({ timeout: 60_000 });
      await login.click();
    }
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/, { timeout: 60_000 });
    await expect(walletPage(page, 'Support').getByRole('button', { name: /KYC issue/ })).toBeVisible({
      timeout: 60_000,
    });
    // The list shows the newest ticket first: the KYC issue, then the Generic issue sent before it.
    const rows = walletPage(page, 'Support').getByTestId('wallet-support-tickets').getByRole('button');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('KYC issue');
    await expect(rows.nth(1)).toContainText('Generic issue');

    // This list was not opened from the settings (the reload forgot that): Back leads to the wallet home, and the
    // settings stay closed.
    await walletPage(page, 'Support').getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  });

  // The support pages read over the wallet's own DFX session. It is signed in once, stays stored over a reload, and ends
  // with the wallet (Use another passkey); the next support page then signs in anew.
  test('the DFX session of the wallet: one account read after the address, no sign-in after a reload, a new one after another passkey', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const sent = recordSupportRequests(page);
    const requests = recordRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support session');
    await requests.take();
    if (!(await supportOn(page, sent))) return;
    const referralOn = followSwitch('walletReferral');
    await openSupport(page);
    expect(await requests.take(), 'the first support page signs in').toEqual(expect.arrayContaining(DFX_SIGN_IN));
    const { userDataId } = await walletAccount(page);

    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(testEmail('wallet-support-session'));
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await requests.take();
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    const form = walletPage(page, 'Create ticket');
    const kinds = form.getByRole('radiogroup', { name: 'Issue type' });
    await expect(kinds).toBeVisible({ timeout: 30_000 });
    const reads = (await requests.take()).filter((call) => call === DFX_ACCOUNT);
    expect(reads, 'the account read once after the save').toHaveLength(1);

    // A ticket; its chat asks for news by itself.
    const message = `E2E support session ${Date.now()}`;
    await form.getByRole('textbox', { name: 'Your message' }).fill(message);
    const news = page.waitForResponse((response) => new URL(response.url()).searchParams.has('fromMessageId'));
    await form.getByRole('button', { name: 'Send' }).click();
    const chatMessage = walletPage(page, 'Generic issue').getByTestId('wallet-support-messages').getByText(message);
    await expect(chatMessage).toBeVisible({ timeout: 30_000 });
    const issue = await waitForRow<{ id: number }>(
      `SELECT id FROM support_issue WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [userDataId],
    );
    trackRow('support_issue', issue.id);
    expect((await news).status()).toBe(200);

    const ticket = walletPage(page, 'Support').getByRole('button', { name: /Generic issue/ });
    const pages = [
      { path: '/wallet/support', content: ticket },
      { path: '/wallet/support/new', content: kinds },
    ];
    const settings = page.getByRole('button', { name: 'Settings' });

    // A reload of the wallet home keeps the DFX session: the referral page and the support page after it sign in nowhere,
    // and the code of the support pages comes only with the visit.
    const kept = switchOn('walletReload') && (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL));
    for (const { path, content } of pages) {
      await goInApp(page, '/wallet');
      await expect(settings).toBeVisible();
      // A request the reload cuts off would end without an answer.
      await requests.take();
      await page.reload();
      if (!kept) {
        const login = page.getByRole('button', { name: 'Log in' });
        await expect(login).toBeVisible({ timeout: 60_000 });
        await login.click();
      }
      await expectDesk(page);
      await requests.take();
      if (referralOn) {
        await goInApp(page, '/wallet/referral');
        const referral = walletPage(page, 'Recommendations');
        await expect(referral).toBeVisible({ timeout: 60_000 });
        await expect(referral.getByRole('status', { name: 'Loading…' })).toHaveCount(0, { timeout: 60_000 });
        const calls = await requests.take();
        expect(calls).toEqual(expect.arrayContaining([DFX_ACCOUNT, 'GET /v2/user/ref']));
        for (const call of DFX_SIGN_IN) expect(calls, '/wallet/referral after a reload').not.toContain(call);
      }
      await goInApp(page, path);
      await expect(content).toBeVisible({ timeout: 60_000 });
      const calls = await requests.take();
      expect(calls).toContain('GET /v1/support/issue');
      expect(calls.filter((call) => call.startsWith('script ')).length, `${path} loads its code`).toBeGreaterThan(0);
      for (const call of DFX_SIGN_IN) expect(calls, `${path} after a reload`).not.toContain(call);
    }

    // The reload emptied the memory of the page: the ticket is chosen again from the list.
    await goInApp(page, '/wallet/support');
    await ticket.click();
    await expect(chatMessage).toBeVisible({ timeout: 30_000 });

    // Use another passkey ends the wallet and its DFX session, Log in opens the wallet again in the same tab: each page
    // signs in on its arrival, and the chat opens the ticket chosen last.
    for (const { path, content } of [...pages, { path: '/wallet/support/ticket', content: chatMessage }]) {
      await goInApp(page, '/wallet');
      await expect(settings).toBeVisible();
      await signOutWallet(page);
      await loginWallet(page);
      await requests.take();
      await goInApp(page, path);
      await expect(content).toBeVisible({ timeout: 60_000 });
      expect(await requests.take(), `${path} signs in`).toEqual(expect.arrayContaining(DFX_SIGN_IN));
      expect(new URL(page.url()).pathname).toBe(path);
    }
  });

  // The wallet's sign-in to DFX on the arrival of a support page fails (the browser aborts its POST /v1/auth as a lost
  // connection): the page says that DFX could not be reached, with Try again; Try again signs in with the real API and
  // the list follows.
  test('the sign-in of a support page on arrival fails: DFX could not be reached, Try again, the list', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support sign-in lost');
    if (!(await supportOn(page, sent))) return;
    const authRequest = (url: URL) => url.pathname.endsWith('/v1/auth');
    let aborted = 0;
    await page.route(authRequest, (route) => {
      if (route.request().method() !== 'POST' || aborted > 0) return route.continue();
      aborted += 1;
      return route.abort('internetdisconnected');
    });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
    const support = walletPage(page, 'Support');
    await expect(support.getByRole('alert')).toContainText('DFX could not be reached', { timeout: 60_000 });
    expect(aborted).toBe(1);
    await expect(support.getByRole('heading', { name: 'Your tickets' })).toHaveCount(0);
    await page.unroute(authRequest);
    await support.getByRole('button', { name: 'Try again' }).click();
    await expect(support.getByRole('heading', { name: 'Your tickets' })).toBeVisible({ timeout: 60_000 });
    await expect(support.getByText(/No tickets yet/)).toBeVisible();
    // The list belongs to the wallet's own DFX account: its login address signed in.
    await walletAccount(page);
  });

  // The code of the support pages does not load (the browser aborts the requests of the app's script chunks from the
  // click on Contact support on, as a lost connection would): the page says so inside the wallet, whose bar and Back
  // stay; Try again requests the code again and the list follows.
  test.describe('without the shell worker', () => {
    // The app's shell worker (src/service-worker.ts, switch pwaAppShell) fetches the chunks itself, and page.route()
    // does not see what a service worker serves (Playwright's docs): with the worker blocked, the page requests them.
    test.use({ serviceWorkers: 'block' });

    test('the code of the support pages does not load: its failure in the wallet, Try again, the list', async ({
      page,
    }) => {
      test.setTimeout(240_000);
      const sent = recordSupportRequests(page);
      await installPrfAuthenticator(page);
      await openWallet(page);
      await registerWallet(page, 'E2E support code lost');
      if (!(await supportOn(page, sent))) return;
      await page.getByRole('button', { name: 'Settings' }).click();
      const chunks = /\.chunk\.js(\?|$)/;
      let lost = 0;
      await page.route(chunks, (route) => {
        lost += 1;
        return route.abort('internetdisconnected');
      });
      await page.getByRole('button', { name: /Contact support/ }).click();
      await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
      const support = walletPage(page, 'Support');
      await expect(support.getByRole('alert')).toHaveText('The support could not be loaded.', { timeout: 60_000 });
      expect(lost).toBeGreaterThan(0);
      await expect(support.getByRole('button', { name: 'Back' })).toBeEnabled();
      await expect(support.getByRole('heading', { name: 'Your tickets' })).toHaveCount(0);
      await page.unroute(chunks);
      await support.getByRole('button', { name: 'Try again' }).click();
      await expect(support.getByRole('heading', { name: 'Your tickets' })).toBeVisible({ timeout: 60_000 });
      await expect(support.getByText(/No tickets yet/)).toBeVisible();
    });
  });

  // The browser goes offline (Playwright's setOffline, as passkey-offline.spec.ts does) while a new ticket is sent: the
  // form holds its way back and stays instead of the offline view, and shows its failure while still offline; the list,
  // which holds nothing, gives way to the offline view.
  test('offline while a ticket is sent: the form stays with its failure, the list gives way to the offline view', async ({
    page,
    context,
  }) => {
    test.setTimeout(240_000);
    try {
      const sent = recordSupportRequests(page);
      await installPrfAuthenticator(page);
      await openWallet(page);
      await registerWallet(page, 'E2E support offline');
      if (!(await supportOn(page, sent))) return;
      await openSupport(page);
      await walletPage(page, 'Support')
        .getByRole('button', { name: /Create ticket/ })
        .click();
      const mailStep = walletPage(page, 'E-mail address');
      await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(testEmail('wallet-support-offline'));
      await mailStep.getByRole('button', { name: 'Next' }).click();
      await mailStep.getByRole('button', { name: 'Confirm' }).click();
      const form = walletPage(page, 'Create ticket');
      await form.getByRole('textbox', { name: 'Your message' }).fill(`E2E offline ${Date.now()}`);
      // The create request is held until the test lets it fail as a lost connection.
      let fail = () => undefined as void;
      const failed = new Promise<void>((resolve) => (fail = resolve));
      let arrived = () => undefined as void;
      const held = new Promise<void>((resolve) => (arrived = resolve));
      const createRequest = (url: URL) => url.pathname.endsWith('/v1/support/issue');
      await page.route(createRequest, async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        arrived();
        await failed;
        await route.abort('internetdisconnected');
      });
      await form.getByRole('button', { name: 'Send' }).click();
      await held;
      await context.setOffline(true);
      const offlineView = page.getByTestId('passkey-offline');
      await expect(form.getByRole('button', { name: 'Sending…' })).toBeDisabled();
      await expect(offlineView).toHaveCount(0);
      fail();
      await expect(form.getByRole('alert')).toHaveText(SEND_FAILED, { timeout: 30_000 });
      await expect(offlineView).toHaveCount(0);
      await page.unroute(createRequest);
      await form.getByRole('button', { name: 'Back' }).click();
      await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
      if (followSwitch('walletOfflineView')) {
        await expect(offlineView).toBeVisible({ timeout: 30_000 });
      } else {
        // Without the offline view the support list stays on the page while the browser is offline.
        await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
        await expect(walletPage(page, 'Support')).toBeVisible();
        await afterNextPaint(page);
        await expect(offlineView).toHaveCount(0);
        await expect(walletPage(page, 'Support')).toBeVisible();
      }
    } finally {
      await context.setOffline(false);
    }
  });

  // The first address belongs to another DFX account already: the DFX API sends the merge mail, the visitor confirms it
  // on the real merge page, presses I have confirmed, the wallet signs in again with its login address (the address
  // now belongs to the other account) and the form follows; the ticket is that account's. Before that last I have
  // confirmed a second tab signs in to a third account by mail: the wallet asks before its new sign-in replaces that
  // session (Cancel keeps it, Continue signs the wallet in).
  test('the first e-mail address of another account: the merge mail, I have confirmed, the form', async ({ page }) => {
    test.setTimeout(300_000);
    const mail = testEmail('wallet-support-merge');
    const master = await createUser({ tag: 'wallet-support-master', mail, language: 'EN' });
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support merge');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId: walletAccountId, address: walletAddress } = await walletAccount(page);
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(mail);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    const merge = walletPage(page, 'Confirm e-mail');
    await expect(merge.getByRole('button', { name: 'I have confirmed' })).toBeVisible({ timeout: 30_000 });
    // The back arrow of the merge step returns to the check of the address; Confirm leads to the merge step again.
    await merge.getByRole('button', { name: 'Back' }).click();
    const check = walletPage(page, 'E-mail address');
    await expect(check.getByText(mail)).toBeVisible();
    await check.getByRole('button', { name: 'Confirm' }).click();
    await expect(merge.getByRole('button', { name: 'I have confirmed' })).toBeVisible({ timeout: 30_000 });
    const request = await waitForRow<{ id: number; code: string }>(
      `SELECT id, code FROM account_merge WHERE "masterId" = $1 AND "slaveId" = $2 ORDER BY id DESC LIMIT 1`,
      [master.userDataId, walletAccountId],
      20000,
    );
    trackRow('account_merge', request.id);

    // The new sign-in of I have confirmed is lost once (the browser aborts the one POST /v1/auth as a lost connection):
    // the step says so and stays, and the next I have confirmed signs in with the real API.
    const authRequest = (url: URL) => url.pathname.endsWith('/v1/auth');
    let authAborted = 0;
    await page.route(authRequest, (route) => {
      if (route.request().method() !== 'POST' || authAborted > 0) return route.continue();
      authAborted += 1;
      return route.abort('internetdisconnected');
    });
    await merge.getByRole('button', { name: 'I have confirmed' }).click();
    await expect(walletPage(page, 'Confirm e-mail').getByRole('alert')).toHaveText(MAIL_FAILED, { timeout: 60_000 });
    expect(authAborted).toBe(1);
    await expect(walletPage(page, 'Confirm e-mail').getByRole('button', { name: 'I have confirmed' })).toBeEnabled();
    await expect(walletPage(page, 'Confirm e-mail').getByText(mail)).toBeVisible();
    await page.unroute(authRequest);

    // Before the confirmation: I have confirmed says that the address is not confirmed yet, and the step stays. While
    // the check signs in again (POST /v1/auth of the wallet's login address), the page holds its way back and the button.
    const check2 = await holdRequest(page, 'POST', (url) => url.pathname.endsWith('/v1/auth'));
    await merge.getByRole('button', { name: 'I have confirmed' }).click();
    await check2.held;
    await expect(walletPage(page, 'Confirm e-mail').getByRole('button', { name: 'Back' })).toBeDisabled();
    await expect(walletPage(page, 'Confirm e-mail').getByRole('button', { name: 'I have confirmed' })).toBeDisabled();
    check2.release();
    await expect(walletPage(page, 'Confirm e-mail').getByRole('alert')).toHaveText(
      'Your e-mail address is not confirmed yet. Please click the link in our e-mail.',
      { timeout: 60_000 },
    );

    // The link of the merge mail, opened in another tab: Add wallet address.
    const link = await page.context().newPage();
    await link.goto(`/account-merge?otp=${encodeURIComponent(request.code)}`);
    await link.getByRole('button', { name: 'Add wallet address', exact: true }).click();
    await expect(link.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30_000 });
    await link.close();
    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND status = 'Merged'`, [walletAccountId], 20000);

    // Meanwhile a second tab of this browser signs in to another DFX account by mail: its token is now the session stored
    // on this device, which the wallet's tab does not see (SEC-275). The second tab opens the app on the wallet's origin
    // with that session (gotoWithSession), as a mail link would.
    const otherEmail = testEmail('wallet-support-other-tab');
    await requestMailLogin(otherEmail);
    const otherSession = await completeMailLogin(otherEmail);
    const otherAccount = await waitForRow<{ id: number }>(
      `SELECT id FROM user_data WHERE mail = $1`,
      [otherEmail],
      20000,
    );
    trackRow('user_data', otherAccount.id);
    const otherTab = await page.context().newPage();
    await gotoWithSession(otherTab, `${PASSKEY_PAGE_ORIGIN}/?lang=en`, otherSession);
    await otherTab.close();
    const storedToken = () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    expect(await storedToken()).toBe(otherSession);
    const signIns: string[] = [];
    page.on('request', (sent) => {
      if (sent.method() === 'POST' && new URL(sent.url()).pathname.endsWith('/v1/auth')) signIns.push(sent.url());
    });

    // I have confirmed asks before its new sign-in replaces that session. Cancel signs nothing in: the step shows its
    // failure text, and the other account's session stays stored on the device.
    const replace = page.getByRole('dialog', { name: 'Switch your DFX login?' });
    await walletPage(page, 'Confirm e-mail').getByRole('button', { name: 'I have confirmed' }).click();
    await expect(replace).toBeVisible({ timeout: 30_000 });
    await replace.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(replace).toHaveCount(0);
    await expect(walletPage(page, 'Confirm e-mail').getByRole('alert')).toHaveText(MAIL_FAILED, { timeout: 30_000 });
    await expect(walletPage(page, 'Confirm e-mail').getByRole('button', { name: 'I have confirmed' })).toBeEnabled();
    expect(signIns).toEqual([]);
    expect(await storedToken()).toBe(otherSession);

    // I have confirmed again, and Continue: the wallet signs in again with its login address (replacing the other
    // session), reads the account, and the form follows. The DFX API answers a sign-in from its userCache, which it
    // keeps for 10 s (auth.service.ts of DFXswiss/backend): within that time after the merge it still gives the
    // merged account's session, which GET /v2/user refuses, and the wallet locks (the path of the case after this one).
    // So the case lets that window pass first; the test cannot sign the wallet's login address itself to poll for it.
    await page.waitForTimeout(11_000);
    await walletPage(page, 'Confirm e-mail').getByRole('button', { name: 'I have confirmed' }).click();
    await expect(replace).toBeVisible({ timeout: 30_000 });
    await replace.getByRole('button', { name: 'Continue', exact: true }).click();
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 60_000 });
    expect(signIns.length).toBeGreaterThan(0);
    expect(await storedToken()).not.toBe(otherSession);
    // The stored session is the wallet's own again: its login address, now an address of the account it was added to.
    const signedIn = await page.evaluate(() => {
      const payload = (localStorage.getItem('dfx.authenticationToken') ?? '').split('.')[1] ?? '';
      return (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { address: string }).address;
    });
    expect(signedIn).toBe(walletAddress);
    const owner = await queryOne<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [walletAddress],
    );
    expect(owner?.userDataId).toBe(master.userDataId);
    const message = `E2E support after merge ${Date.now()}`;
    await form.getByRole('textbox', { name: 'Your message' }).fill(message);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(walletPage(page, 'Generic issue').getByText(message)).toBeVisible({ timeout: 30_000 });
    // The ticket belongs to the account the address was added to.
    const issue = await waitForRow<{ id: number; userDataId: number }>(
      `SELECT i.id, i."userDataId" AS "userDataId" FROM support_issue i
       JOIN support_message m ON m."issueId" = i.id WHERE m.message = $1 LIMIT 1`,
      [message],
      20000,
    );
    trackRow('support_issue', issue.id);
    expect(issue.userDataId).toBe(master.userDataId);
  });

  // The same merge, but after confirming the merge mail the visitor goes Back and presses Confirm instead of I have
  // confirmed: the account of the wallet's session is merged, so the DFX API refuses the session (HTTP 401). The SDK
  // drops the DFX session and, as develop's rule says, the passkey wallet of this tab locks; after the passkey the page
  // signs in again with the wallet's login address and the form of the account the address was added to follows.
  test('the first e-mail address of another account: confirmed, then Back and Confirm, the passkey, the form', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const mail = testEmail('wallet-support-merged');
    const master = await createUser({ tag: 'wallet-support-merged-master', mail, language: 'EN' });
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support merged');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId: walletAccountId } = await walletAccount(page);
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(mail);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    const merge = walletPage(page, 'Confirm e-mail');
    await expect(merge.getByRole('button', { name: 'I have confirmed' })).toBeVisible({ timeout: 30_000 });
    const request = await waitForRow<{ id: number; code: string }>(
      `SELECT id, code FROM account_merge WHERE "masterId" = $1 AND "slaveId" = $2 ORDER BY id DESC LIMIT 1`,
      [master.userDataId, walletAccountId],
      20000,
    );
    trackRow('account_merge', request.id);
    const link = await page.context().newPage();
    await link.goto(`/account-merge?otp=${encodeURIComponent(request.code)}`);
    await link.getByRole('button', { name: 'Add wallet address', exact: true }).click();
    await expect(link.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30_000 });
    await link.close();
    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND status = 'Merged'`, [walletAccountId], 20000);
    const mergedAt = Date.now();

    // Back to the check of the address, and Confirm: the refused session locks the wallet.
    await merge.getByRole('button', { name: 'Back' }).click();
    const check = walletPage(page, 'E-mail address');
    await expect(check.getByText(mail)).toBeVisible();
    await check.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(MAIL_FAILED)).toHaveCount(0);

    // The passkey opens the wallet again on the same page, which signs in and shows the form. Its sign-in waits out the
    // rest of the DFX API's sign-in cache after the merge, as the case before this one does (its comment says why).
    await page.waitForTimeout(Math.max(0, 11_000 - (Date.now() - mergedAt)));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/wallet\/support\/new(\?|$)/, { timeout: 60_000 });
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 60_000 });
    const message = `E2E support after a refused session ${Date.now()}`;
    await form.getByRole('textbox', { name: 'Your message' }).fill(message);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(walletPage(page, 'Generic issue').getByText(message)).toBeVisible({ timeout: 30_000 });
    const issue = await waitForRow<{ id: number; userDataId: number }>(
      `SELECT i.id, i."userDataId" AS "userDataId" FROM support_issue i
       JOIN support_message m ON m."issueId" = i.id WHERE m.message = $1 LIMIT 1`,
      [message],
      20000,
    );
    trackRow('support_issue', issue.id);
    expect(issue.userDataId).toBe(master.userDataId);
  });

  // The first address belongs to another DFX account that the DFX API refuses to merge with this one: a terminated
  // account (KYC level -10; isMergePossibleWith refuses a blocked master), planted with createUser as the merge cases
  // plant theirs. The DFX API sends no merge mail and answers ACCOUNT_EXISTS: the step says so, the address is not
  // stored, Confirm again fails the same way, and Change leads to another address, which the DFX API stores.
  test('the first e-mail address of an account that cannot be merged: its sentence, Change, another address', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const taken = testEmail('wallet-support-taken');
    const other = await createUser({ tag: 'wallet-support-taken', mail: taken, language: 'EN', kycLevel: -10 });
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support taken');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId } = await walletAccount(page);
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    const field = mailStep.getByRole('textbox', { name: 'E-mail address' });
    await field.fill(taken);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await expect(mailStep.getByRole('alert')).toHaveText(MAIL_TAKEN, { timeout: 30_000 });
    await expect(mailStep.getByText(taken)).toBeVisible();
    await expect(page.getByText(MAIL_FAILED)).toHaveCount(0);
    await expect(page.getByText(/There is already a DFX account for this address/)).toHaveCount(0);
    // Confirm again: the same answer, still no merge mail.
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await expect(mailStep.getByRole('alert')).toHaveText(MAIL_TAKEN, { timeout: 30_000 });
    const merges = await queryOne<{ n: string }>(
      `SELECT COUNT(*) AS n FROM account_merge WHERE "masterId" = $1 AND "slaveId" = $2`,
      [other.userDataId, userDataId],
    );
    expect(Number(merges?.n)).toBe(0);
    const unsaved = await queryOne<{ mail: string | null }>(`SELECT mail FROM user_data WHERE id = $1`, [userDataId]);
    expect(unsaved?.mail).toBeNull();

    // Change leads back to the address; another one is stored and the form follows.
    await mailStep.getByRole('button', { name: 'Change' }).click();
    await expect(field).toHaveValue(taken);
    await expect(mailStep.getByRole('alert')).toHaveCount(0);
    const own = testEmail('wallet-support-own');
    await field.fill(own);
    await mailStep.getByRole('button', { name: 'Next' }).click();
    // The check of the other address starts without the sentence of the one before.
    await expect(mailStep.getByText(own)).toBeVisible();
    await expect(mailStep.getByText('Is this email address correct?')).toBeVisible();
    await expect(mailStep.getByRole('alert')).toHaveCount(0);
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    const saved = await waitForRow<{ mail: string }>(`SELECT mail FROM user_data WHERE id = $1 AND mail IS NOT NULL`, [
      userDataId,
    ]);
    expect(saved.mail.toLowerCase()).toBe(own.toLowerCase());
  });

  // A mail sign-in has opened another account's DFX session in this browser: the support page asks before it replaces
  // it. Cancel leads to the wallet home and keeps that session; Continue signs the wallet in with its own login address
  // and shows the list of its own account.
  test("another account's DFX session: Cancel leads home and keeps it, Continue opens the list", async ({ page }) => {
    test.setTimeout(240_000);
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    const signIns: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/v1/auth'))
        signIns.push((request.postDataJSON() as { address: string }).address);
    });
    const email = testEmail('wallet-support-replace');
    await requestMailLogin(email);
    const mailSession = await completeMailLogin(email);
    const mailAccount = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', mailAccount.id);
    await ensurePasskeyPage();
    await gotoWithSession(page, `${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`, mailSession);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await registerWallet(page, 'E2E support replace');
    if (!(await supportOn(page, sent))) return;

    // DFX does not know this wallet yet, so the question follows what the DFX API allows the mail account.
    const { question, own } = await followAccountChoice(mailSession);
    const replace = page.getByRole('dialog', { name: question });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    await expect(replace).toBeVisible({ timeout: 30_000 });
    await replace.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(replace).toHaveCount(0);
    await expect(page).toHaveURL(/\/wallet(\?|$)/, { timeout: 30_000 });
    expect(signIns).toEqual([]);
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBe(mailSession);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    await expect(replace).toBeVisible({ timeout: 30_000 });
    await replace.getByRole('button', { name: own, exact: true }).click();
    await expect(walletPage(page, 'Support').getByRole('heading', { name: 'Your tickets' })).toBeVisible({
      timeout: 60_000,
    });
    expect(signIns.length).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).not.toBe(mailSession);
    const { userDataId } = await walletAccount(page);
    expect(userDataId).not.toBe(mailAccount.id);
  });

  // A password wallet gets the same support. Its account gets an address on another device while the visitor checks a
  // first one: the DFX API refuses a second address without 2FA (TFA_REQUIRED), the page reads the account again and
  // the form follows with the address the account has; the chat names that one.
  test('a password wallet (a passkey without PRF): Enter on the address, an address set meanwhile, a ticket', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // Off on one side, a passkey without PRF holds no wallet: proven here, and the case ends.
    if (!(await passwordWalletOn(page, 'E2E support password', 'loc'))) return;
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page, { prf: false });
    await openWallet(page);
    await registerPasswordWallet(page, 'E2E support password', 'correct horse battery support');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId } = await walletAccount(page);
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    const field = mailStep.getByRole('textbox', { name: 'E-mail address' });
    await field.fill(testEmail('wallet-support-password'));
    // Enter in the field goes on to the check, as Next does.
    await field.press('Enter');
    await expect(mailStep.getByText('Is this email address correct?')).toBeVisible();

    // Meanwhile the account gets its first address from another client of the same account (its own DFX session).
    const elsewhere = testEmail('wallet-support-elsewhere');
    await apiPut<unknown>(
      'user/mail',
      { mail: elsewhere },
      { jwt: await walletJwt(page), version: 'v2', expectOk: true },
    );
    await waitForRow(`SELECT id FROM user_data WHERE id = $1 AND mail IS NOT NULL`, [userDataId], 20000);
    // While the refused address is on its way, a password wallet holds the way back and the step's buttons as well.
    const save = await holdRequest(page, 'PUT', (url) => url.pathname.endsWith('/v2/user/mail'));
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await save.held;
    await expect(mailStep.getByRole('button', { name: 'Back' })).toBeDisabled();
    await expect(mailStep.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    save.release();
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    const kept = await queryOne<{ mail: string }>(`SELECT mail FROM user_data WHERE id = $1`, [userDataId]);
    expect(kept?.mail.toLowerCase()).toBe(elsewhere.toLowerCase());

    const message = `E2E password wallet ticket ${Date.now()}`;
    await form.getByRole('textbox', { name: 'Your message' }).fill(message);
    await form.getByRole('button', { name: 'Send' }).click();
    const chat = walletPage(page, 'Generic issue');
    await expect(chat.getByTestId('wallet-support-messages').getByText(message)).toBeVisible({ timeout: 30_000 });
    await expect(chat.getByText(/Your message has arrived/)).toContainText(elsewhere);
    const issue = await waitForRow<{ id: number }>(
      `SELECT i.id FROM support_issue i JOIN support_message m ON m."issueId" = i.id
       WHERE i."userDataId" = $1 AND m.message = $2 LIMIT 1`,
      [userDataId, message],
      20000,
    );
    trackRow('support_issue', issue.id);
  });

  // The chat follows a new message to its end while the visitor is there; while the visitor reads further up, a new
  // message of the support leaves the place as it is; the visitor's own message moves the chat to its end. The messages
  // are tall (many lines each), so the chat scrolls on the desktop profile.
  test('the chat follows the end, keeps the place of a visitor reading further up, and moves to the end on a send', async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support scroll');
    if (!(await supportOn(page, sent))) return;
    await openSupport(page);
    const { userDataId } = await walletAccount(page);
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(testEmail('wallet-support-scroll'));
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    const form = walletPage(page, 'Create ticket');
    await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({ timeout: 30_000 });
    const tall = (label: string) =>
      [`${label} ${Date.now()}`, ...Array.from({ length: 24 }, (_, index) => `line ${index + 1}`)].join('\n');
    const first = tall('E2E scroll first');
    await form.getByRole('textbox', { name: 'Your message' }).fill(first);
    await form.getByRole('button', { name: 'Send' }).click();
    const chat = walletPage(page, 'Generic issue');
    const messages = chat.getByTestId('wallet-support-messages');
    await expect(messages.getByText(first.split('\n')[0])).toBeVisible({ timeout: 30_000 });
    const issue = await waitForRow<{ id: number }>(
      `SELECT id FROM support_issue WHERE "userDataId" = $1 ORDER BY id DESC LIMIT 1`,
      [userDataId],
      20000,
    );
    trackRow('support_issue', issue.id);
    for (const label of ['E2E scroll second', 'E2E scroll third']) {
      const text = tall(label);
      await chat.getByRole('textbox', { name: 'Message' }).fill(text);
      await chat.getByRole('button', { name: 'Send' }).click();
      await waitForRow(`SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2`, [issue.id, text], 20000);
    }
    // The scrolling part of the chat: the parent of its messages.
    const scroller = messages.locator('xpath=..');
    const place = () =>
      scroller.evaluate((box) => ({
        top: box.scrollTop,
        fromEnd: box.scrollHeight - box.scrollTop - box.clientHeight,
        scrolls: box.scrollHeight > box.clientHeight,
      }));
    await expect.poll(async () => (await place()).scrolls, { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => (await place()).fromEnd, { timeout: 30_000 }).toBeLessThan(2);

    const { jwt } = await loginAs('Support');
    async function supportAnswers(text: string): Promise<void> {
      const staff = await browser.newPage();
      await answerAsSupport(staff, jwt, issue.id, text);
      await waitForRow(`SELECT id FROM support_message WHERE "issueId" = $1 AND message = $2`, [issue.id, text], 20000);
      await staff.close();
    }

    // At the end: the answer of the support arrives with the next sync, and the chat follows it to the end.
    const followed = tall('E2E scroll support at the end');
    await supportAnswers(followed);
    await expect(messages.getByText(followed.split('\n')[0])).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await place()).fromEnd, { timeout: 30_000 }).toBeLessThan(2);

    // Reading further up (the wheel, as a visitor scrolls): the next answer arrives and the place stays.
    await scroller.hover();
    await page.mouse.wheel(0, -100_000);
    await expect.poll(async () => (await place()).top, { timeout: 30_000 }).toBe(0);
    const kept = tall('E2E scroll support while reading up');
    await supportAnswers(kept);
    await expect(messages.getByText(kept.split('\n')[0])).toHaveCount(1, { timeout: 30_000 });
    await expect(chat.locator('[aria-live="polite"].sr-only')).toContainText(kept.split('\n')[0]);
    expect((await place()).top).toBe(0);
    expect((await place()).fromEnd).toBeGreaterThan(100);

    // The visitor's own message, still reading further up: the chat moves to its end.
    const own = `E2E scroll own message ${Date.now()}`;
    await chat.getByRole('textbox', { name: 'Message' }).fill(own);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(messages.getByText(own)).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await place()).fromEnd, { timeout: 30_000 }).toBeLessThan(2);
  });

  // The support pages hold DFX account data, not the wallet's chain, so they show in every mode of the wallet: with Expert
  // mode on Testnet (the switch walletExpertMode and a network of Testnet in `networks` of wallet-api's config answer;
  // without either the settings offer no Expert mode), the support of the settings signs in
  // with the wallet's login address and shows the list. It runs on the DEV build (https://dev-app.dfx.swiss) against
  // wallet-api-dev, as passkey-wallet-networks-dev.spec.ts does: the loc wallet-api refuses Expert mode (403
  // WalletFeatureDisabled). The DEV build's DFX API is api-dev-login behind front-api-dev, on the database of the api
  // service (compose.yml), so walletAccount reads the account its sign-in opened.
  test('outside Mainnet: in Testnet (Expert mode) the support signs in and shows the list', async ({ page }) => {
    test.setTimeout(240_000);
    await resetWalletLink('dev');
    await switchExpertModeOn(page);
    await allowHostedNames(page);
    const sent = recordSupportRequests(page);
    await installPrfAuthenticator(page);
    await openWalletAt(page, `https://${HOSTED.dev.appHost}`);
    await registerWallet(page, 'E2E support testnet');
    // With walletExpertMode off, or while wallet-api offers no network of Testnet, the settings offer no Expert mode, so
    // no wallet is on Testnet and the case ends with the proofs of the switches that are off.
    const testnetOffered = (await testnetNetworks()).length > 0;
    test.info().annotations.push({
      type: 'wallet-api network',
      description: `Testnet=${testnetOffered ? 'offered' : 'not offered'}`,
    });
    const expertMode = followSwitch('walletExpertMode') && testnetOffered;
    if (!expertMode) await expectNoExpertMode(page);
    if (!(await supportOn(page, sent, `https://${HOSTED.dev.appHost}`)) || !expertMode) return;
    // Settings › Expert mode › On, Network › Testnet, as a visitor chooses them (each shows once wallet-api stored it).
    await enterTestnet(page);

    await openSupport(page);
    const support = walletPage(page, 'Support');
    await expect(support.getByText(/No tickets yet/)).toBeVisible();
    // The list belongs to the wallet's own DFX account: its login address signed in.
    await walletAccount(page);
    // The page of a new ticket reads the account there as well: it asks for the first address.
    await support.getByRole('button', { name: /Create ticket/ }).click();
    await expect(walletPage(page, 'E-mail address').getByRole('textbox', { name: 'E-mail address' })).toBeVisible({
      timeout: 30_000,
    });
  });
});
