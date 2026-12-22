/**
 * The 100 ms rule (docs/100-ms-rule.md) for the support pages of the passkey wallet (switch walletSupport):
 *   /wallet/support, /wallet/support/new, /wallet/support/ticket, and every call these pages make to the DFX API.
 *
 * Measured as section 2 of the rule says: in this full-stack harness (the real frontend, front-api, the DFX API and its
 * Postgres, network time zero), on the desktop profile of the `chromium` project, a signed-in visitor (the wallet's own
 * DFX session, signed in by one warm-up visit) opens each page by an in-app navigation, and a visit lasts from the
 * navigation to the animation frame in which a CSS selector of the page's content is visible: the list's tickets, the
 * form with the note that the message joins a ticket (it needs both the account and the tickets), the messages of the
 * chat. Five visits per page after one warm-up visit, as docs/100-ms-inventory.md measured the other pages.
 *
 * The calls: the browser's Resource Timing duration of every request to the DFX API a visit or an action started, from
 * its start to its last byte (through front-api on the same machine: an upper bound of the server's time, section
 * "How it was measured" of the inventory). The actions beside the page visits: the save of the first address (PUT
 * /v2/user/mail), the send of a ticket (POST /v1/support/issue), a message of the chat (POST
 * /v1/support/issue/:uid/message) and the chat's sync (GET /v1/support/issue/:uid?fromMessageId=…).
 *
 * The volume: the rule asks for the rows of the tables the pages read as production has them. The spec plants them
 * before it measures, from the figures the run is given (no default: the figures are production's, read by the person
 * who runs it):
 *   E2E_SUPPORT_ISSUE_ROWS       rows of support_issue in production
 *   E2E_SUPPORT_MESSAGE_ROWS     rows of support_message in production
 *   E2E_SUPPORT_ACCOUNT_TICKETS  tickets of the production account with the most tickets
 *   E2E_SUPPORT_TICKET_MESSAGES  messages of the production ticket with the most messages
 * Without all four the spec is skipped. The planted rows belong to one account of their own (createUser), except the
 * measuring account's own tickets; they are removed after the run.
 *
 * Results: e2e-stack/test-results/<this test>/wallet-support-timing.json (also attached to the HTML report, and printed),
 * with every visit and every request. The test fails when a visit takes longer than 100 ms, a request a page waits for
 * longer than 50 ms, or any other request longer than 100 ms (each in the browser, an upper bound).
 */

import type { Page, TestInfo } from '@playwright/test';
import { writeFileSync } from 'fs';
import { expect, queryOne, test, testEmail, trackRow, waitForRow, withDb } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import { installPrfAuthenticator, openWallet, registerWallet, walletPage } from './fixtures/passkey-wallet';

const VOLUME_NAMES = [
  'E2E_SUPPORT_ISSUE_ROWS',
  'E2E_SUPPORT_MESSAGE_ROWS',
  'E2E_SUPPORT_ACCOUNT_TICKETS',
  'E2E_SUPPORT_TICKET_MESSAGES',
] as const;
type VolumeName = (typeof VOLUME_NAMES)[number];

function volume(): Record<VolumeName, number> | undefined {
  const values = VOLUME_NAMES.map((name) => Number(process.env[name]));
  if (values.some((value) => !Number.isInteger(value) || value < 1)) return undefined;
  return Object.fromEntries(VOLUME_NAMES.map((name, index) => [name, values[index]])) as Record<VolumeName, number>;
}

const PAGE_BOUND_MS = 100;
const WAITED_BOUND_MS = 50;
const CALL_BOUND_MS = 100;
const VISITS = 5;
// The planted rows carry this name (support_issue) and text (support_message), so the cleanup finds them.
const FILLER = 'E2E 100 ms filler';

// The content of each page, visible once its data is shown.
const CONTENT = {
  list: '[data-testid="wallet-support-tickets"]',
  form: '[data-testid="wallet-support-joins"]',
  chat: '[data-testid="wallet-support-messages"]',
} as const;

type Trigger = { kind: 'history'; path: string } | { kind: 'button'; text: string };

interface Request {
  call: string;
  ms: number;
}

interface Visit {
  page: string;
  ms: number;
  requests: Request[];
}

// The call of a request: its method is not in Resource Timing, so the path names it (with the uid of a ticket and the
// id of a message as placeholders); the spec adds the method from the request the browser sent.
function callOf(method: string, url: string): string {
  const { pathname, search } = new URL(url);
  const path = pathname
    .replace(/^\/v1\/support\/issue\/[^/]+/, '/v1/support/issue/:uid')
    .replace(/\/message\/\d+/, '/message/:id');
  return `${method} ${path}${search.includes('fromMessageId') ? '?fromMessageId' : ''}`;
}

/**
 * One in-app navigation, measured in the page: from the navigation (the router's history, or the click of a button of
 * the page) to the animation frame in which `selector` is visible. Resolves with the milliseconds.
 */
async function measure(page: Page, trigger: Trigger, selector: string): Promise<number> {
  return page.evaluate(
    ({ trigger: given, selector: content }) =>
      new Promise<number>((resolve, reject) => {
        const visible = () => {
          const element = document.querySelector(content);
          return element !== null && element.getClientRects().length > 0;
        };
        const start = performance.now();
        if (given.kind === 'history') {
          window.history.pushState({ usr: null, key: `m${Date.now()}`, idx: window.history.length }, '', given.path);
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        } else {
          const button = Array.from(document.querySelectorAll('button')).find((candidate) =>
            candidate.textContent?.includes(given.text),
          );
          if (!button) return reject(new Error(`no button "${given.text}"`));
          button.click();
        }
        const frame = (time: number) => {
          if (visible()) return resolve(time - start);
          if (performance.now() - start > 30_000) return reject(new Error(`"${content}" not visible after 30 s`));
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    { trigger, selector },
  );
}

/** An in-app navigation through the router's history, unmeasured. */
async function go(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({ usr: null, key: `g${Date.now()}`, idx: window.history.length }, '', target);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, path);
}

/** The requests the browser sent, in order, with their method; requestsSince takes each one once. */
type Sent = { url: string; method: string }[];

function methodOf(sent: Sent, url: string): string {
  const index = sent.findIndex((request) => request.url === url);
  if (index < 0) return 'GET';
  return sent.splice(index, 1)[0].method;
}

/** The requests to the DFX API since the last call, with their duration in the browser. */
async function requestsSince(page: Page, sent: Sent): Promise<Request[]> {
  // Requests that are still open end before they are read.
  await page.waitForTimeout(500);
  const entries = await page.evaluate(() => {
    const list = performance
      .getEntriesByType('resource')
      .map((entry) => ({ name: entry.name, ms: entry.duration }))
      .filter((entry) => /\/v[12]\//.test(new URL(entry.name).pathname));
    performance.clearResourceTimings();
    return list;
  });
  return entries
    .filter((entry) => !new URL(entry.name).pathname.startsWith('/v1/wallet/'))
    .map((entry) => ({ call: callOf(methodOf(sent, entry.name), entry.name), ms: entry.ms }));
}

async function plant(
  given: Record<VolumeName, number>,
  account: { userDataId: number; walletId: number },
): Promise<void> {
  const filler = await createUser({ tag: 'wallet-support-timing-filler' });
  const fillerWallet = await queryOne<{ walletId: number }>(
    `SELECT "walletId" AS "walletId" FROM "user" WHERE "userDataId" = $1 LIMIT 1`,
    [filler.userDataId],
  );
  const own = given.E2E_SUPPORT_ACCOUNT_TICKETS;
  const others = Math.max(given.E2E_SUPPORT_ISSUE_ROWS - own, 0);
  await withDb(async (client) => {
    // The tickets of other accounts, a third of them closed.
    await client.query(
      `INSERT INTO support_issue (uid, state, type, reason, name, "userDataId", "walletId", created, updated)
       SELECT 'e2e-100ms-o-' || g, CASE WHEN g % 3 = 0 THEN 'Completed' ELSE 'Created' END,
              (ARRAY['GenericIssue','BugReport','KycIssue'])[1 + g % 3], 'Other', $1, $2, $3,
              now() - (g || ' minutes')::interval, now()
       FROM generate_series(1, $4::int) g`,
      [FILLER, filler.userDataId, fillerWallet?.walletId, others],
    );
    // The measuring account's own tickets: the newest is a Generic issue without a transaction, which a new message of
    // that kind joins (the note of the form), and the chat opens it.
    await client.query(
      `INSERT INTO support_issue (uid, state, type, reason, name, "userDataId", "walletId", created, updated)
       SELECT 'e2e-100ms-a-' || g, CASE WHEN g % 3 = 0 THEN 'Completed' ELSE 'Created' END,
              (ARRAY['GenericIssue','BugReport','KycIssue'])[1 + g % 3], 'Other', $1, $2, $3,
              now() - (g || ' hours')::interval, now()
       FROM generate_series(0, $4::int - 1) g`,
      [FILLER, account.userDataId, account.walletId, own],
    );
    // The messages of the newest ticket of the account (the chat), then the rest spread over every planted ticket.
    const chat = given.E2E_SUPPORT_TICKET_MESSAGES;
    await client.query(
      `INSERT INTO support_message (author, message, "issueId", created, updated)
       SELECT CASE WHEN g % 2 = 0 THEN 'Customer' ELSE 'Support' END, $1 || ' ' || g,
              (SELECT id FROM support_issue WHERE uid = 'e2e-100ms-a-0'), now() - ((g) || ' minutes')::interval, now()
       FROM generate_series(1, $2::int) g`,
      [FILLER, chat],
    );
    await client.query(
      `WITH ids AS (SELECT array_agg(id) AS a FROM support_issue WHERE name = $1)
       INSERT INTO support_message (author, message, "issueId", created, updated)
       SELECT CASE WHEN g % 2 = 0 THEN 'Customer' ELSE 'Support' END, $1 || ' ' || g,
              (SELECT a[1 + g % array_length(a, 1)] FROM ids), now(), now()
       FROM generate_series(1, $2::int) g`,
      [FILLER, Math.max(given.E2E_SUPPORT_MESSAGE_ROWS - chat, 0)],
    );
    await client.query('ANALYZE support_issue');
    await client.query('ANALYZE support_message');
  });
}

async function removePlanted(): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `DELETE FROM support_message WHERE "issueId" IN (SELECT id FROM support_issue WHERE name = $1 OR uid LIKE 'e2e-100ms-%')`,
      [FILLER],
    );
    await client.query(`DELETE FROM support_issue WHERE name = $1 OR uid LIKE 'e2e-100ms-%'`, [FILLER]);
  });
}

function report(testInfo: TestInfo, result: unknown): void {
  const file = testInfo.outputPath('wallet-support-timing.json');
  writeFileSync(file, JSON.stringify(result, null, 2));
  void testInfo.attach('wallet-support-timing.json', { path: file, contentType: 'application/json' });
  console.log(JSON.stringify(result, null, 2));
}

test.describe('Passkey wallet support within 100 ms', () => {
  const given = volume();
  test.skip(!testSwitch('walletSupport'), 'the test switch set has walletSupport off');
  test.skip(!given, `needs the production volume in ${VOLUME_NAMES.join(', ')}`);

  test.afterAll(async () => {
    await removePlanted();
    await cleanupCreatedData();
  });

  test('the three support pages and their calls, at the volume of production', async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    const volumeGiven = given as Record<VolumeName, number>;
    const sent: Sent = [];
    page.on('request', (request) => sent.push({ url: request.url(), method: request.method() }));
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support timing');

    // Warm-up: the arrival signs the wallet in to DFX (its own login address) and loads the code of the pages.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    await expect(walletPage(page, 'Support').getByRole('heading', { name: 'Your tickets' })).toBeVisible({
      timeout: 60_000,
    });
    const arrival = await requestsSince(page, sent);
    const address = await page.evaluate(() => {
      const payload = (localStorage.getItem('dfx.authenticationToken') ?? '').split('.')[1] ?? '';
      return (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { address: string }).address;
    });
    const user = await waitForRow<{ userDataId: number; walletId: number }>(
      `SELECT "userDataId" AS "userDataId", "walletId" AS "walletId" FROM "user" WHERE address = $1`,
      [address],
      30_000,
    );
    trackRow('user_data', user.userDataId);

    // The first address, through the page as a visitor gives it: its save is one of the calls.
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(testEmail('wallet-support-timing'));
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await requestsSince(page, sent);
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await expect(walletPage(page, 'Create ticket').getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({
      timeout: 30_000,
    });
    const mailSave = await requestsSince(page, sent);

    await plant(volumeGiven, user);

    const visits: Visit[] = [];
    async function toList(): Promise<void> {
      await measure(page, { kind: 'history', path: '/wallet/support' }, CONTENT.list);
      await requestsSince(page, sent);
    }
    for (let round = 0; round <= VISITS; round++) {
      // /wallet/support from the wallet home.
      await go(page, '/wallet');
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      await requestsSince(page, sent);
      const list = await measure(page, { kind: 'history', path: '/wallet/support' }, CONTENT.list);
      const listRequests = await requestsSince(page, sent);
      // /wallet/support/new from the list (Create ticket).
      const form = await measure(page, { kind: 'button', text: 'Create ticket' }, CONTENT.form);
      const formRequests = await requestsSince(page, sent);
      // /wallet/support/ticket from the list (the newest ticket).
      await toList();
      const chat = await measure(page, { kind: 'button', text: 'Generic issue' }, CONTENT.chat);
      const chatRequests = await requestsSince(page, sent);
      // Round 0 is the warm-up visit of each page.
      if (round > 0) {
        visits.push({ page: '/wallet/support', ms: list, requests: listRequests });
        visits.push({ page: '/wallet/support/new', ms: form, requests: formRequests });
        visits.push({ page: '/wallet/support/ticket', ms: chat, requests: chatRequests });
      }
    }

    // The chat's sync (every 5 seconds while it is open) and a message of the chat.
    await page.waitForTimeout(6_000);
    const sync = await requestsSince(page, sent);
    const chatPage = walletPage(page, 'Generic issue');
    await chatPage.getByRole('textbox', { name: 'Message' }).fill(`E2E timing message ${Date.now()}`);
    await chatPage.getByRole('button', { name: 'Send' }).click();
    const message = await requestsSince(page, sent);

    // The send of a ticket (a kind the account has no ticket of without a transaction would open a new one; any kind
    // sends the same request).
    await toList();
    await measure(page, { kind: 'button', text: 'Create ticket' }, CONTENT.form);
    await requestsSince(page, sent);
    const form = walletPage(page, 'Create ticket');
    await form.getByRole('textbox', { name: 'Your message' }).fill(`E2E timing ticket ${Date.now()}`);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(page).toHaveURL(/\/wallet\/support\/ticket(\?|$)/, { timeout: 30_000 });
    await expect(page.locator(CONTENT.chat)).toBeVisible({ timeout: 30_000 });
    const send = await requestsSince(page, sent);

    const actions: Request[] = [...arrival, ...mailSave, ...sync, ...message, ...send];
    const result = {
      volume: volumeGiven,
      planted: await queryOne<{ issues: string; messages: string }>(
        `SELECT (SELECT COUNT(*) FROM support_issue) AS issues, (SELECT COUNT(*) FROM support_message) AS messages`,
      ),
      visits,
      actions,
    };
    report(testInfo, result);

    for (const visit of visits) {
      expect(visit.ms, `${visit.page} visible within ${PAGE_BOUND_MS} ms`).toBeLessThanOrEqual(PAGE_BOUND_MS);
      for (const request of visit.requests) {
        expect(request.ms, `${request.call} of ${visit.page} within ${WAITED_BOUND_MS} ms`).toBeLessThanOrEqual(
          WAITED_BOUND_MS,
        );
      }
    }
    for (const request of actions) {
      expect(request.ms, `${request.call} within ${CALL_BOUND_MS} ms`).toBeLessThanOrEqual(CALL_BOUND_MS);
    }
  });
});
