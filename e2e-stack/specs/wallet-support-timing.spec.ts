/**
 * The 100 ms rule (docs/100-ms-rule.md) for the support pages of the passkey wallet (switch walletSupport):
 *   /wallet/support, /wallet/support/new, /wallet/support/ticket, and every call these pages make to the DFX API.
 *
 * Measured as section 2 of the rule says: in this full-stack harness (the real frontend, front-api, the DFX API and its
 * Postgres, network time zero), on the desktop profile of the `chromium` project, a visitor opens each page by an
 * in-app navigation, and a visit lasts from the navigation to the animation frame in which a CSS selector of the page's
 * content is visible: the list's tickets, the form with the note that the message joins a ticket (it needs both the
 * account and the tickets), the messages of the chat. Three kinds of visit, five of each per page, the first and the
 * third after one warm-up visit each, as docs/100-ms-inventory.md measured the other pages:
 * - over the wallet's own DFX session (signed in by an earlier support page): the page reads its data only;
 * - the first support page of a fresh page load over the wallet's own DFX session (a reload of the wallet home, then,
 *   only with walletReferral on, /wallet/referral, shown loaded after its reads GET /v2/user and GET /v2/user/ref over
 *   the stored DFX session without a sign-in, then the list or the form): the code of the support pages is not loaded
 *   yet and is requested within the visit, so these visits measure the page with its code still to load (that the slot
 *   of the pages starts their reads beside that code, src/components/home/wallet-support.tsx, is tested in
 *   wallet-support-reads.test.tsx); none of them is a warm-up, and none signs in. Not the chat: its chosen ticket lives
 *   in the memory of the page, which a reload empties;
 * - arriving with the wallet's sign-in: the wallet was just opened with its passkey (Use another passkey ends the
 *   wallet and its DFX session, Log in opens it again, both in the same tab), so the support page first signs in to the
 *   DFX API with the wallet's login address (GET /v1/auth/signMessage, POST /v1/auth) and then reads its data. The rule
 *   binds "a signed-in visitor who opens a page inside the app": the visitor is signed in to the wallet, and the
 *   wallet's sign-in to the DFX API is part of the page's own work, so these visits are held to the same 100 ms, and
 *   the sign-in's two calls to the 50 ms of a request the page waits for.
 *
 * The calls: every request to the DFX API the page sends, from the browser's start of the request to the last byte of
 * its answer (Playwright's request timing of Chromium, read once the answer ended; through front-api on the same
 * machine, an upper bound of the server's time, section "How it was measured" of the inventory). Every visit and every
 * action waits for the answers of the calls it names (page.waitForResponse), checks that each one succeeded, and then
 * takes every request the browser sent since the step before, once each has ended; nothing is read by a fixed wait, and
 * no read is dropped. The calls each step names must be in its list. The actions beside the page visits: the save of
 * the first address (PUT /v2/user/mail), the send of a ticket (POST /v1/support/issue), a message of the chat (POST
 * /v1/support/issue/:uid/message) and the chat's sync (GET /v1/support/issue/:uid?fromMessageId=…, every 5 s while the
 * chat is open, never waited for by a page wherever it lands).
 *
 * The volume: the rule asks for the rows of the tables the pages read as production has them. The spec plants them
 * before it measures, from the figures the run is given (no default: the figures are production's, read by the person
 * who runs it):
 *   E2E_SUPPORT_ISSUE_ROWS       rows of support_issue in production
 *   E2E_SUPPORT_MESSAGE_ROWS     rows of support_message in production
 *   E2E_SUPPORT_ACCOUNT_TICKETS  tickets of the production account with the most tickets
 *   E2E_SUPPORT_TICKET_MESSAGES  messages of the production ticket with the most messages
 *   E2E_SUPPORT_USER_DATA_ROWS   rows of user_data in production (GET /v2/user, PUT /v2/user/mail, the sign-in)
 *   E2E_SUPPORT_USER_ROWS        rows of "user" in production (GET /v2/user, the sign-in)
 * The production queries, read-only:
 *   SELECT COUNT(*) FROM support_issue;
 *   SELECT COUNT(*) FROM support_message;
 *   SELECT COUNT(*) FROM support_issue GROUP BY "userDataId" ORDER BY 1 DESC LIMIT 1;
 *   SELECT COUNT(*) FROM support_message GROUP BY "issueId" ORDER BY 1 DESC LIMIT 1;
 *   SELECT COUNT(*) FROM user_data;
 *   SELECT COUNT(*) FROM "user";
 * Without all six the spec is skipped. The planted support rows belong to one account of their own (createUser),
 * except the measuring account's own tickets; the planted user_data and "user" rows are copies of that account's rows
 * (own kycHash, mail and address, no KYC file, identity document, ref or API key), up to the counts given. Everything
 * planted is removed after the run. The newest ticket of the measuring account, the one the chat opens, is planted
 * Completed, so the chat is measured on a closed ticket in the first kind of visit.
 *
 * Run (the maintainer, with the six figures of production):
 *   E2E_SUPPORT_ISSUE_ROWS=… E2E_SUPPORT_MESSAGE_ROWS=… E2E_SUPPORT_ACCOUNT_TICKETS=… E2E_SUPPORT_TICKET_MESSAGES=… \
 *   E2E_SUPPORT_USER_DATA_ROWS=… E2E_SUPPORT_USER_ROWS=… \
 *   npm run e2e:stack -- specs/wallet-support-timing.spec.ts --project chromium
 *
 * Results: e2e-stack/test-results/<this test>/wallet-support-timing.json in the container (the named volume
 * e2e-test-results, e2e-stack/README.md says how to copy it out; also attached to the HTML report, and printed), with
 * the volume given, the rows planted, every visit with its calls and every other call. Its figures move the support
 * pages and their calls out of the section "Not measured while the heavy runs are held" of docs/100-ms-inventory.md,
 * a value over the bound into its known violations. The test fails when a visit takes longer than 100 ms, a request a page waits
 * for longer than 50 ms (also in a warm-up and an unmeasured arrival at a page), any other request longer than 100 ms (each in the browser, an upper bound), a call fails, or a
 * step lacks a call it names.
 */

import type { Page, Request as PageRequest, Response, TestInfo } from '@playwright/test';
import type { Client } from 'pg';
import { writeFileSync } from 'fs';
import { expect, queryOne, test, testEmail, trackRow, waitForRow, withDb } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { followSwitch } from './fixtures/feature-switches';
import { LOC_WALLET_API_URL, switchOn, walletApiFeatureOn } from './fixtures/password-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openWallet,
  registerWallet,
  signOutWallet,
  walletPage,
} from './fixtures/passkey-wallet';
import { expectUnknownPage } from './fixtures/switch-off';

const VOLUME_NAMES = [
  'E2E_SUPPORT_ISSUE_ROWS',
  'E2E_SUPPORT_MESSAGE_ROWS',
  'E2E_SUPPORT_ACCOUNT_TICKETS',
  'E2E_SUPPORT_TICKET_MESSAGES',
  'E2E_SUPPORT_USER_DATA_ROWS',
  'E2E_SUPPORT_USER_ROWS',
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
// The planted copies of user_data and "user" carry this prefix in kycHash, mail and address.
const COPY = 'e2e-100ms-copy-';

// The content of each page, visible once its data is shown.
const CONTENT = {
  list: '[data-testid="wallet-support-tickets"]',
  form: '[data-testid="wallet-support-joins"]',
  chat: '[data-testid="wallet-support-messages"]',
} as const;

const PATHS = { list: '/wallet/support', form: '/wallet/support/new', chat: '/wallet/support/ticket' } as const;
type SupportPageName = keyof typeof PATHS;

// The calls each page waits for (docs/100-ms-inventory.md), and the wallet's sign-in on an arrival with it.
const LIST = 'GET /v1/support/issue';
const ACCOUNT = 'GET /v2/user';
const TICKET = 'GET /v1/support/issue/:uid';
const SYNC = 'GET /v1/support/issue/:uid?fromMessageId';
const SIGN_IN = ['GET /v1/auth/signMessage', 'POST /v1/auth'];
// The referral page's read of the account's ref data, beside its read of the account (ACCOUNT).
const REF = 'GET /v2/user/ref';
const WAITED: Record<SupportPageName, string[]> = { list: [LIST], form: [LIST, ACCOUNT], chat: [TICKET] };

type Trigger = { kind: 'history'; path: string } | { kind: 'button'; text: string };

interface Call {
  call: string;
  status: number;
  ms: number;
}

interface Visit {
  page: string;
  signIn: boolean;
  // The first support page of a fresh page load: the code of the support pages was not loaded before the visit.
  fresh: boolean;
  ms: number;
  waited: string[];
  calls: Call[];
}

interface Step {
  step: string;
  // The calls of the step a page waits for, held to the bound of such a request.
  waited: string[];
  calls: Call[];
}

// The call of a request, with the uid of a ticket and the id of a message as placeholders.
function callOf(method: string, url: string): string {
  const { pathname, search } = new URL(url);
  const path = pathname
    .replace(/^\/v1\/support\/issue\/[^/]+/, '/v1/support/issue/:uid')
    .replace(/\/message\/\d+/, '/message/:id');
  return `${method} ${path}${search.includes('fromMessageId') ? '?fromMessageId' : ''}`;
}

function toDfxApi(url: string): boolean {
  const { pathname } = new URL(url);
  return /^\/v[12]\//.test(pathname) && !pathname.startsWith('/v1/wallet/');
}

/** A request once it ended: its call, the status of its answer (0 without one) and its time in the browser. */
async function ended(request: PageRequest): Promise<Call> {
  const response = await request.response();
  if (response) await response.finished();
  return {
    call: callOf(request.method(), request.url()),
    status: response?.status() ?? 0,
    ms: request.timing().responseEnd,
  };
}

/**
 * Every request the page sends to the DFX API (wallet-api's /v1/wallet/* aside), in order. take() answers the requests
 * sent since the last take, each once it ended, so none is read before its end and none is read twice or dropped.
 */
function recordCalls(page: Page): { take: () => Promise<Call[]>; idle: () => Promise<void> } {
  let open: Promise<Call>[] = [];
  const inFlight = new Set<PageRequest>();
  page.on('request', (request) => {
    if (!toDfxApi(request.url())) return;
    open.push(ended(request));
    inFlight.add(request);
  });
  page.on('requestfinished', (request) => inFlight.delete(request));
  page.on('requestfailed', (request) => inFlight.delete(request));
  return {
    take: async () => {
      const taken = open;
      open = [];
      return Promise.all(taken);
    },
    // Resolves once none of these requests is on its way (the wallet-api event stream never ends, so it is not counted).
    idle: () => expect.poll(() => inFlight.size, { timeout: 30_000 }).toBe(0),
  };
}

/** Waits for the answer of each named call (started after this) and checks that it succeeded. */
function answers(page: Page, calls: string[]): () => Promise<void> {
  const waits = calls.map((call) =>
    page.waitForResponse((response: Response) => callOf(response.request().method(), response.url()) === call, {
      timeout: 60_000,
    }),
  );
  return async () => {
    for (const [index, response] of (await Promise.all(waits)).entries()) {
      expect(response.status(), `${calls[index]} answered`).toBeLessThan(400);
    }
  };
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
        const frame = () => {
          // The frame in which the content is visible is presented before the next one starts: the time is read then.
          if (visible()) return requestAnimationFrame(() => resolve(performance.now() - start));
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

/** Every call a step names is in its list. */
function expectCalls(step: string, calls: Call[], named: string[]): void {
  const sent = calls.map((call) => call.call);
  for (const call of named) expect(sent, `${step} sent ${call}`).toContain(call);
}

/** Copies the row `sourceId` of `table` `count` times, every column taken over but `id` and the ones in `own`. */
async function copyRows(
  client: Client,
  table: string,
  sourceId: number,
  count: number,
  own: Record<string, string>,
): Promise<void> {
  if (count < 1) return;
  const { rows } = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1 AND column_name <> 'id' AND is_generated = 'NEVER'
     ORDER BY ordinal_position`,
    [table],
  );
  const columns = rows.map((row) => row.column_name);
  for (const column of Object.keys(own)) expect(columns, `${table}.${column} exists`).toContain(column);
  const values = columns.map((column) => own[column] ?? `t."${column}"`);
  await client.query(
    `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
     SELECT ${values.join(', ')} FROM "${table}" t, generate_series(1, $2::int) g WHERE t.id = $1`,
    [sourceId, count],
  );
}

async function plant(
  given: Record<VolumeName, number>,
  account: { userDataId: number; walletId: number },
): Promise<void> {
  const filler = await createUser({ tag: 'wallet-support-timing-filler' });
  const fillerUser = await queryOne<{ id: number; walletId: number }>(
    `SELECT id, "walletId" AS "walletId" FROM "user" WHERE "userDataId" = $1 LIMIT 1`,
    [filler.userDataId],
  );
  expect(fillerUser, 'the filler account has its user').toBeTruthy();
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
      [FILLER, filler.userDataId, fillerUser?.walletId, others],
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
    // The accounts: user_data and "user" up to production's counts, copies of the filler account's rows. Each copy has
    // its own kycHash, mail and address (unique, or looked up by the calls), and none of the KYC file, identity
    // document, ref or API key the unique indexes hold. The planted users belong to the planted accounts in turn.
    const count = async (table: string) =>
      Number((await client.query<{ n: string }>(`SELECT COUNT(*) AS n FROM "${table}"`)).rows[0].n);
    await copyRows(
      client,
      'user_data',
      filler.userDataId,
      given.E2E_SUPPORT_USER_DATA_ROWS - (await count('user_data')),
      {
        kycHash: `'${COPY}' || g`,
        mail: `'${COPY}' || g || '@filler.invalid'`,
        kycFileId: 'NULL',
        identDocumentId: 'NULL',
      },
    );
    const planted = await client.query<{ first: number | null; n: string }>(
      `SELECT MIN(id) AS first, COUNT(*) AS n FROM user_data WHERE "kycHash" LIKE $1`,
      [`${COPY}%`],
    );
    const firstCopy = planted.rows[0].first ?? filler.userDataId;
    const copies = Math.max(Number(planted.rows[0].n), 1);
    await copyRows(client, 'user', fillerUser?.id as number, given.E2E_SUPPORT_USER_ROWS - (await count('user')), {
      address: `'${COPY}' || g`,
      ref: 'NULL',
      apiKeyCT: 'NULL',
      custodyAddressIndex: 'NULL',
      userDataId: `${firstCopy} + (g % ${copies})`,
    });
    for (const table of ['support_issue', 'support_message', 'user_data', 'user']) {
      await client.query(`ANALYZE "${table}"`);
    }
  });
}

async function removePlanted(): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `DELETE FROM support_message WHERE "issueId" IN (SELECT id FROM support_issue WHERE name = $1 OR uid LIKE 'e2e-100ms-%')`,
      [FILLER],
    );
    await client.query(`DELETE FROM support_issue WHERE name = $1 OR uid LIKE 'e2e-100ms-%'`, [FILLER]);
    await client.query(`DELETE FROM "user" WHERE address LIKE $1`, [`${COPY}%`]);
    await client.query(`DELETE FROM user_data WHERE "kycHash" LIKE $1`, [`${COPY}%`]);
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
  // The one skip: a measurement, not a case of a switch (listed in scripts/switch-report.mjs).
  test.skip(!given, 'measures only with the production volume (E2E_SUPPORT_*)');

  test.afterAll(async () => {
    await removePlanted();
    await cleanupCreatedData();
  });

  test('the three support pages and their calls, at the volume of production', async ({ page }, testInfo) => {
    test.setTimeout(1_800_000);
    const volumeGiven = given as Record<VolumeName, number>;
    const calls = recordCalls(page);
    // Every call outside a measured visit, by the step that sent it; each is held to the bound of a call.
    const steps: Step[] = [];
    // The chat's sync, wherever it lands (never waited for by a page).
    const syncs: Call[] = [];
    async function took(step: string, named: string[] = [], waited: string[] = []): Promise<Call[]> {
      const all = await calls.take();
      syncs.push(...all.filter((call) => call.call === SYNC));
      const list = all.filter((call) => call.call !== SYNC);
      expectCalls(step, list, named);
      steps.push({ step, waited, calls: list });
      return list;
    }
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E support timing');
    await took('the wallet opens');
    // With walletSupport off there is no support page to measure: the three pages answer like an unknown path.
    if (!followSwitch('walletSupport')) {
      for (const path of Object.values(PATHS)) await expectUnknownPage(page, new URL(page.url()).origin, path);
      return;
    }
    const referralOn = followSwitch('walletReferral');

    // The first support page signs the wallet in to DFX (its own login address) and loads the code of the pages.
    const firstArrival = answers(page, [...SIGN_IN, LIST]);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    await expect(walletPage(page, 'Support').getByRole('heading', { name: 'Your tickets' })).toBeVisible({
      timeout: 60_000,
    });
    await firstArrival();
    await took('the first support page, with the sign-in', [...SIGN_IN, LIST], [...SIGN_IN, LIST]);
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
    await plant(volumeGiven, user);

    // The first address, through the page as a visitor gives it: its save is one of the calls.
    const formArrival = answers(page, [LIST, ACCOUNT]);
    await walletPage(page, 'Support')
      .getByRole('button', { name: /Create ticket/ })
      .click();
    const mailStep = walletPage(page, 'E-mail address');
    await mailStep.getByRole('textbox', { name: 'E-mail address' }).fill(testEmail('wallet-support-timing'));
    await formArrival();
    await mailStep.getByRole('button', { name: 'Next' }).click();
    await took('the page of a new ticket, without an address', [LIST, ACCOUNT], [LIST, ACCOUNT]);
    const saved = answers(page, ['PUT /v2/user/mail', ACCOUNT]);
    await mailStep.getByRole('button', { name: 'Confirm' }).click();
    await expect(walletPage(page, 'Create ticket').getByRole('radiogroup', { name: 'Issue type' })).toBeVisible({
      timeout: 30_000,
    });
    await saved();
    const save = await took('the save of the first address', ['PUT /v2/user/mail', ACCOUNT], [ACCOUNT]);
    const reads = save.filter((call) => call.call === ACCOUNT);
    expect(reads, 'the account read once after the save').toHaveLength(1);

    const visits: Visit[] = [];
    // The scripts the page requested so far: a visit on a fresh page load requests the code of the support pages.
    let scripts = 0;
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts += 1;
    });
    // One measured visit: the answers of the calls it waits for, then every call it sent. A visit on a fresh page load
    // (`fresh`) is never a warm-up: the code of the support pages is requested within it, and over the wallet's own DFX
    // session it signs in nowhere.
    async function visit(
      name: SupportPageName,
      trigger: Trigger,
      signIn: boolean,
      round: number,
      fresh = false,
    ): Promise<void> {
      const waited = [...(signIn ? SIGN_IN : []), ...WAITED[name]];
      const answered = answers(page, waited);
      const scriptsBefore = scripts;
      const ms = await measure(page, trigger, CONTENT[name]);
      await answered();
      const label = `${PATHS[name]}${signIn ? ' with the sign-in' : ''}${fresh ? ' on a fresh page load' : ''}`;
      if (round === 0 && !fresh) {
        // The warm-up visit: its page time is not measured; the calls it waits for are held to their bound all the same.
        await took(`warm-up ${label}`, waited, waited);
        return;
      }
      const all = await calls.take();
      syncs.push(...all.filter((call) => call.call === SYNC));
      const list = all.filter((call) => call.call !== SYNC);
      expectCalls(label, list, waited);
      if (fresh) {
        // Every page before it (the wallet home, the referral page) showed loaded first, so a script requested within
        // the visit is code the support page asked for. The build names its chunks by number and hash only, so the
        // support pages' own chunk is not told apart from a chunk they import.
        expect(
          scripts - scriptsBefore,
          `${label} requested code of its own after the pages before it loaded`,
        ).toBeGreaterThan(0);
        const sent = list.map((call) => call.call);
        for (const call of SIGN_IN) expect(sent, `${label} signed in`).not.toContain(call);
      }
      visits.push({ page: PATHS[name], signIn, fresh, ms, waited, calls: list });
    }
    async function toList(step: string): Promise<void> {
      const listed = answers(page, [LIST]);
      await go(page, PATHS.list);
      await expect(page.locator(CONTENT.list)).toBeVisible({ timeout: 30_000 });
      await listed();
      await took(step, [LIST], [LIST]);
    }

    // Over the wallet's own DFX session.
    for (let round = 0; round <= VISITS; round++) {
      // /wallet/support from the wallet home.
      await go(page, '/wallet');
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      await took('the wallet home');
      await visit('list', { kind: 'history', path: PATHS.list }, false, round);
      // /wallet/support/new from the list (Create ticket).
      await visit('form', { kind: 'button', text: 'Create ticket' }, false, round);
      // /wallet/support/ticket from the list (the newest ticket).
      await toList('back to the list');
      await visit('chat', { kind: 'button', text: 'Generic issue' }, false, round);
    }

    // The chat's sync (every 5 seconds while it is open) and a message of the chat.
    const synced = answers(page, [SYNC]);
    await synced();
    await took('the open chat');
    expect(syncs.length, 'the chat asked for news').toBeGreaterThan(0);
    const chatPage = walletPage(page, 'Generic issue');
    const messageSent = answers(page, ['POST /v1/support/issue/:uid/message']);
    await chatPage.getByRole('textbox', { name: 'Message' }).fill(`E2E timing message ${Date.now()}`);
    await chatPage.getByRole('button', { name: 'Send' }).click();
    await messageSent();
    await took('a message of the chat', ['POST /v1/support/issue/:uid/message']);

    // The send of a ticket (a kind the account has no ticket of without a transaction would open a new one; any kind
    // sends the same request).
    await toList('back to the list before a new ticket');
    const formShown = answers(page, [LIST, ACCOUNT]);
    await measure(page, { kind: 'button', text: 'Create ticket' }, CONTENT.form);
    await formShown();
    await took('the page of a new ticket', [LIST, ACCOUNT], [LIST, ACCOUNT]);
    const form = walletPage(page, 'Create ticket');
    const ticketSent = answers(page, ['POST /v1/support/issue', TICKET]);
    await form.getByRole('textbox', { name: 'Your message' }).fill(`E2E timing ticket ${Date.now()}`);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(page).toHaveURL(/\/wallet\/support\/ticket(\?|$)/, { timeout: 30_000 });
    await expect(page.locator(CONTENT.chat)).toBeVisible({ timeout: 30_000 });
    await ticketSent();
    await took('the send of a ticket', ['POST /v1/support/issue', TICKET], [TICKET]);

    // The first support page of a fresh page load over the wallet's own DFX session: the wallet home is loaded anew (a
    // reload; the wallet opens again by itself where walletReload and wallet-api's sessionReloadSecret allow it,
    // otherwise with the passkey, and the DFX session stays stored), /wallet/referral then uses that DFX session (where
    // the test switch set has walletReferral on), and the support page opens in-app while the code of the support pages
    // is not loaded in this page load. Each visit is measured with that code still to load, none is a warm-up. The list and the form only: the chat's chosen ticket lives in the memory of the page, which the
    // reload empties (the chat then gives way to the list).
    const kept = switchOn('walletReload') && (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL));
    for (let round = 1; round <= VISITS; round++) {
      for (const name of ['list', 'form'] as const) {
        // From the wallet home, so the reload itself shows no support page.
        await go(page, '/wallet');
        await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
        // A request the reload cut off would end without an answer (status 0).
        await calls.idle();
        await page.reload();
        if (!kept) {
          const login = page.getByRole('button', { name: 'Log in' });
          await expect(login).toBeVisible({ timeout: 60_000 });
          await login.click();
        }
        await expectDesk(page);
        await took('the wallet opens again after a reload');
        if (referralOn) {
          // The page shows only once its two reads over the stored DFX session answered (wallet-referral.tsx), with no
          // sign-in of its own; its code is in before the support page is visited.
          await calls.idle();
          const referred = answers(page, [ACCOUNT, REF]);
          await go(page, '/wallet/referral');
          const referral = walletPage(page, 'Recommendations');
          await expect(referral).toBeVisible({ timeout: 60_000 });
          await expect(referral.getByRole('status', { name: 'Loading…' })).toHaveCount(0, { timeout: 60_000 });
          await referred();
          const read = await took('/wallet/referral after a reload', [ACCOUNT, REF], [ACCOUNT, REF]);
          const sent = read.map((call) => call.call);
          for (const call of SIGN_IN) expect(sent, '/wallet/referral used the stored DFX session').not.toContain(call);
        }
        await visit(name, { kind: 'history', path: PATHS[name] }, false, round, true);
      }
    }
    // The reloads emptied the page memory: the chat's ticket is chosen again, unmeasured, from the list.
    await toList('back to the list after the reloads');
    const chosen = answers(page, [TICKET]);
    await measure(page, { kind: 'button', text: 'Generic issue' }, CONTENT.chat);
    await chosen();
    await took('the chat chosen again', [TICKET], [TICKET]);

    // Arriving with the wallet's sign-in: Use another passkey ends the wallet and its DFX session, Log in opens it again
    // in the same tab, and the support page then signs in before it reads its data. The chat opens the ticket chosen
    // last (the page memory keeps it for the same wallet account, also over the new sign-in): the newest Generic issue,
    // chosen again from the list after the reloads above.
    for (let round = 0; round <= VISITS; round++) {
      for (const name of ['list', 'form', 'chat'] as const) {
        await go(page, '/wallet');
        await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
        await took('the wallet home');
        await signOutWallet(page);
        await loginWallet(page);
        await took('the wallet opens again');
        await visit(name, { kind: 'history', path: PATHS[name] }, true, round);
      }
    }

    // Every call: the ones of the visits, the steps around them and the chat's sync.
    const others = [
      ...steps.flatMap((step) =>
        step.calls.map((call) => ({ call, bound: step.waited.includes(call.call) ? WAITED_BOUND_MS : CALL_BOUND_MS })),
      ),
      ...syncs.map((call) => ({ call, bound: CALL_BOUND_MS })),
    ];
    const result = {
      volume: volumeGiven,
      planted: await queryOne<{ issues: string; messages: string; accounts: string; users: string }>(
        `SELECT (SELECT COUNT(*) FROM support_issue) AS issues, (SELECT COUNT(*) FROM support_message) AS messages,
                (SELECT COUNT(*) FROM user_data) AS accounts, (SELECT COUNT(*) FROM "user") AS users`,
      ),
      visits,
      steps,
      syncs,
    };
    report(testInfo, result);

    expect(visits).toHaveLength(VISITS * 8);
    for (const measured of visits) {
      const label = `${measured.page}${measured.signIn ? ' with the sign-in' : ''}${
        measured.fresh ? ' on a fresh page load' : ''
      }`;
      expect(measured.ms, `${label} visible within ${PAGE_BOUND_MS} ms`).toBeLessThanOrEqual(PAGE_BOUND_MS);
      for (const call of measured.calls) {
        const bound = measured.waited.includes(call.call) ? WAITED_BOUND_MS : CALL_BOUND_MS;
        expect(call.status, `${call.call} of ${label} answered`).toBeGreaterThanOrEqual(200);
        expect(call.status, `${call.call} of ${label} answered`).toBeLessThan(400);
        expect(call.ms, `${call.call} of ${label} timed`).toBeGreaterThanOrEqual(0);
        expect(call.ms, `${call.call} of ${label} within ${bound} ms`).toBeLessThanOrEqual(bound);
      }
    }
    for (const { call, bound } of others) {
      expect(call.status, `${call.call} answered`).toBeGreaterThanOrEqual(200);
      expect(call.status, `${call.call} answered`).toBeLessThan(400);
      expect(call.ms, `${call.call} timed`).toBeGreaterThanOrEqual(0);
      expect(call.ms, `${call.call} within ${bound} ms`).toBeLessThanOrEqual(bound);
    }
  });
});
