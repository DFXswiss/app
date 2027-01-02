/**
 * Measures the load time of single pages for docs/response-times.csv (CONTRIBUTING.md, "Heavy tests and response
 * times"). `node scripts/response-times/measure.js` starts exactly the due pages of fixtures/page-visits.json; without
 * E2E_MEASURE_PAGES every case is skipped, so no other run measures anything.
 *
 * The time is that of an in-app navigation (docs/response-time-rule.md, section 2), signed in or, for a page before the
 * sign-in, signed out: from the change of the address to the first frame in which the page shows the text of its entry,
 * shows no spinner, has no chart in the window still to be drawn (`data-drawing`, src/components/dashboard/lazy-chart.tsx)
 * and waits for no answer any more, and stays so. The page is opened once before, so its code is
 * loaded. For an entry with `loads` the time also holds the full load of the app at the page it leads to, whose code was
 * not loaded before.
 *
 * A case passes whatever the time is: scripts/response-times/check.js holds it against the maximum of the page's row.
 * It fails, and writes nothing, when the page does not show its content, leads elsewhere or gets a refused or failed
 * answer, unless its entry names that.
 *
 * The last case times what no page visit reaches: the calls of /hardware-key/approve and the way of a new registration to
 * the open page. Its figures are no rows of the list, which holds pages only; they belong into
 * docs/response-time-inventory.md.
 *
 * Owns no route: every page belongs to the spec file its registry entry names (registry/).
 */

import type { Page, Request, Response as PageResponse } from '@playwright/test';
import { cleanupCreatedData, expect, gotoWithSession, loginAs, normPath, test, type TestRole } from './fixtures';
import { deterministicHardwareKey, serveFakeHelper } from './fixtures/hardware-key';
import { registerOnDashboard } from './fixtures/hardware-key-dashboard';
import { FakeYubiKey } from './fixtures/hardware-key-webauthn';
import { adminWithDashboardKeys, createCustomer, PAGE_DATA, WAITING_DASHBOARD_KEYS } from './fixtures/page-visit-data';
import { openPageVisitWallet, walletOrigin } from './fixtures/page-visit-wallet';
import pageVisits from './fixtures/page-visits.json';
import { staffPagesOn } from './fixtures/staff-pages';

interface PageVisit {
  /**
   * `customer`: a new customer with KYC level 50; `guest`: signed out; `wallet`: a new open passkey wallet
   * (fixtures/page-visit-wallet.ts); otherwise the staff role.
   */
  as: 'customer' | 'guest' | 'wallet' | TestRole;
  /** The function of PAGE_DATA that makes the starting state and gives the values of the placeholders. */
  data?: keyof typeof PAGE_DATA;
  /** The path to open, for a page that needs more than its pattern with the values of `data`. */
  path?: string;
  /** An address the customer comes from, for a page that shows what another one left. */
  before?: string;
  /** The key in the session storage where the page finds what the page before it left, `found` of the data. */
  found?: string;
  /** The visit before the measured one, for a page whose work can be done only once: another path with its own text. */
  first?: { path: string; text: string };
  /** The path at the end, for a page that always leads on to another one. */
  lands?: string;
  /** The same for a page that leads on by loading the app again: the time counts until that one shows `text`. */
  loads?: string;
  /**
   * The status of the one request that is always refused there, such as that of a payment link nobody took yet, or the
   * error of the one that always fails, such as that to the program for the hardware key on the desk.
   */
  refused?: number | string;
  /** The exact text of an element that shows once the content of this page is there, and not on the page before. */
  text: string;
  /** How a status message begins that the loaded page keeps showing; every other one means that it still loads. */
  keeps?: string;
}

const VISITS = Object.entries(pageVisits as Record<string, PageVisit>);

/** The pages a staff role opens that are no staff pages of the switch `internalPages`. */
const OPEN_TO_STAFF = ['/hardware-key/add', '/hardware-key/approve', '/partner/onboarding-fee'];

/**
 * Whether the visit needs a staff page: as the page itself or, for `/hardware-key`, as the page it lands on. While the
 * switch `internalPages` is off, such a case proves that page closed and writes no time.
 */
function isStaffPage(name: string, { as }: PageVisit): boolean {
  return !['customer', 'guest', 'wallet'].includes(as) && !OPEN_TO_STAFF.includes(name);
}
/** How long the page must stay as it is before the time counts. */
const SETTLED_MS = 1000;
const LIMIT_MS = 30_000;
/**
 * Requests that stay open and no page waits for: wallet-api keeps two for as long as the wallet is open, an open
 * payment is waited for as long as it takes, and the list of the keys to approve is followed after it was read.
 */
const LONG_LIVED = [
  '/v1/wallet/events',
  '/v1/wallet/spark/sign-requests',
  '/v1/lnurlp/wait/',
  '/v1/auth/hardwareKey/selfApproval/wait',
];

interface Watched {
  /** The path to open through the router; without one the document that starts is watched. */
  path?: string;
  text: string;
  keeps?: string;
}

const watched = (values: Watched) => ({ ...values, longLived: LONG_LIVED, settledMs: SETTLED_MS, limitMs: LIMIT_MS });

/** Runs in the page: gives when the visit started and when its content was there for good, in the time of the clock. */
function watch({ path, text, keeps, longLived, settledMs, limitMs }: ReturnType<typeof watched>): Promise<number[]> {
  return new Promise<number[]>((resolve, reject) => {
    const originalFetch = window.fetch;
    let waiting = 0;
    window.fetch = async (...args) => {
      const url = new URL(args[0] instanceof Request ? args[0].url : args[0], window.location.href);
      if (longLived.some((it) => (it.endsWith('/') ? url.pathname.startsWith(it) : url.pathname === it)))
        return originalFetch(...args);
      waiting += 1;
      try {
        const response = await originalFetch(...args);
        // The answer counts as received once its body is there, not with its headers.
        await response.clone().arrayBuffer();
        return response;
      } finally {
        waiting -= 1;
      }
    };

    const isVisible = (element: Element) => element.getClientRects().length > 0;
    // The text of the element itself: a heading may hold a button beside it.
    const ownText = (element: Element) =>
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('')
        .trim();
    const isShown = () =>
      Array.from(document.querySelectorAll('body *')).some(
        (element) => ownText(element) === text && isVisible(element),
      );
    // Inside the window: a chart still to be drawn below the visible area is no part of the visit.
    const isInView = (element: Element) => {
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight && right > 0 && left < window.innerWidth;
    };
    const isLoading = () =>
      Array.from(document.querySelectorAll('[role="status"]:not(:empty), .animate-spin')).some(
        (element) => isVisible(element) && !(keeps && ownText(element).startsWith(keeps)),
      ) || Array.from(document.querySelectorAll('[data-drawing]')).some((element) => isInView(element));

    const end = (finish: () => void) => {
      window.fetch = originalFetch;
      finish();
    };
    const start = performance.now();
    let shownAt = 0;
    let wasIdle = false;
    if (path) {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }

    const check = () => {
      const now = performance.now();
      // An answer is rendered one frame after it arrived at the earliest, so the frame before had to be idle too.
      const isIdle = waiting === 0;
      const isReady = isIdle && wasIdle && !isLoading() && isShown();
      wasIdle = isIdle;
      if (!isReady) shownAt = 0;
      else if (!shownAt) shownAt = now;

      if (shownAt && now - shownAt >= settledMs)
        return end(() => resolve([start, shownAt].map((time) => performance.timeOrigin + time)));
      if (now - start > limitMs)
        return end(() => reject(new Error(`${path ?? window.location.pathname} did not show "${text}"`)));
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

/** Opens `path` through the router and gives the milliseconds until its content is there for good. */
async function visit(page: Page, path: string, text: string, keeps?: string): Promise<number> {
  const [start, shownAt] = await page.evaluate(watch, watched({ path, text, keeps }));
  return shownAt - start;
}

/** The same for a page that ends by loading the app again at `loads`, where `text` shows. */
async function visitAndLoad(page: Page, path: string, loads: string, text: string, keeps?: string): Promise<number> {
  await page.addInitScript(`window.watched = (${watch})(${JSON.stringify(watched({ text, keeps }))})`);
  const start = await page.evaluate((target) => {
    const now = performance.timeOrigin + performance.now();
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
    return now;
  }, path);
  await page.waitForURL((url) => normPath(url.pathname) === normPath(loads), {
    waitUntil: 'commit',
    timeout: LIMIT_MS,
  });
  const [, shownAt] = await page.evaluate(() => (window as unknown as { watched: Promise<number[]> }).watched);
  return shownAt - start;
}

/** front-api, the address the app sends its requests to (page-stack.sh). */
const FRONT_API = 'http://localhost:3000';
const SELF_APPROVAL = '/v1/auth/hardwareKey/selfApproval';
const READS = 20;
const REGISTRATIONS = 10;
/** How long a stream may stay silent, or a registration may stay away from the open page, before it counts as missing. */
const SILENT_MS = 10_000;

/** One line per figure: every single value counts, in the order of the requests, and the highest is named. */
function report(what: string, values: number[]): void {
  if (!values.length) return console.log(`call-time ${what}: no value`);
  const highest = Math.max(...values).toFixed(1);
  const all = values.map((value) => value.toFixed(1)).join(' ');
  console.log(`call-time ${what}: highest ${highest} ms of ${values.length}: ${all}`);
}

/** Reads the list through front-api: from before the request until the last byte of the answer. */
async function listMs(jwt: string): Promise<number> {
  const start = performance.now();
  const response = await fetch(`${FRONT_API}${SELF_APPROVAL}`, { headers: { Authorization: `Bearer ${jwt}` } });
  const body = await response.text();
  const elapsed = performance.now() - start;
  expect(response.status, body).toBe(200);
  expect(JSON.parse(body)).toHaveLength(WAITING_DASHBOARD_KEYS);
  return elapsed;
}

/** Opens the stream of the list at `api`: from before the request until its first event is there whole. */
async function firstEventMs(api: string, jwt: string): Promise<number> {
  const start = performance.now();
  const response = await fetch(`${api}${SELF_APPROVAL}/wait`, {
    headers: { Authorization: `Bearer ${jwt}` },
    signal: AbortSignal.timeout(SILENT_MS),
  });
  if (!response.ok || !response.body) throw new Error(`the stream was refused: ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let event: RegExpExecArray | null = null;
  while (!event) {
    const { done, value } = await reader.read();
    if (done) throw new Error('the stream ended before its first event');
    text += decoder.decode(value, { stream: true });
    event = /^data: (.*)\n\n/m.exec(text);
  }
  const elapsed = performance.now() - start;
  await reader.cancel();
  expect(JSON.parse(event[1])).toHaveLength(WAITING_DASHBOARD_KEYS);
  return elapsed;
}

/** Times the first events at `api`. A silent stream fails the case by name, and the case still times the other calls. */
async function timeStreams(where: string, api: string, jwt: string): Promise<void> {
  const times: number[] = [];
  while (times.length < READS) {
    const elapsed = await firstEventMs(api, jwt).catch((error: Error) => {
      if (error.name === 'TimeoutError') return undefined;
      throw error;
    });
    if (elapsed === undefined) break;
    times.push(elapsed);
  }
  report(`GET ${SELF_APPROVAL}/wait to its first event, ${where}`, times);
  expect.soft(times.length, `streams ${where} with a first event within ${SILENT_MS} ms`).toBe(READS);
}

/** The time of a call of the page as the browser took it: from sending the request until the last byte of the answer. */
async function callMs(response: PageResponse): Promise<number> {
  const error = await response.finished();
  if (error) throw error;
  expect(response.ok(), `${response.status()} ${response.url()}`).toBe(true);
  const { requestStart, responseEnd } = response.request().timing();
  if (requestStart < 0 || responseEnd < 0) throw new Error(`the browser timed no call ${response.url()}`);
  return responseEnd - requestStart;
}

// Both work during the measured time. An option of the worker, so it stands outside the describe block.
test.use({ trace: 'off', video: 'off' });

test.describe('Response times', () => {
  test.skip(!process.env.E2E_MEASURE_PAGES, 'measures only for scripts/response-times/measure.js');

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  for (const [name, visited] of VISITS) {
    const { as, data, path: pattern = name, before, found, first, loads, refused: expected, text, keeps } = visited;
    const lands = loads ?? visited.lands;
    test(`response time of ${name}`, async ({ page }) => {
      test.setTimeout(4 * LIMIT_MS);
      if (isStaffPage(name, visited)) {
        const staffPage = (lands ?? pattern).split('?')[0].replace(/\{\w+\}/g, '1');
        if (!(await staffPagesOn(page, as as TestRole, staffPage))) return;
      }
      const customer = as === 'customer' || data ? await createCustomer() : undefined;
      const values: Record<string, string> = data && customer ? await PAGE_DATA[data](customer) : {};
      const fill = (part: string) =>
        part.replace(/\{(\w+)\}/g, (_, key) => {
          if (values[key] === undefined) throw new Error(`no value for {${key}} of ${name}`);
          return encodeURIComponent(values[key]);
        });
      // The wallet fills in the payment it received itself.
      let path = as === 'wallet' ? pattern : fill(pattern);
      // The measured visit starts on another page, which must not show the text already.
      let [origin, originText, originKeeps]: [string, string, string?] = ['/settings', 'Your Bank Accounts'];
      if (name === '/settings') [origin, originText] = ['/account', 'Annual trading volume'];
      if (as === 'guest') [origin, originText] = ['/support', 'View tickets'];
      // This role may not read bank accounts.
      if (as === 'Debug') originText = 'Danger Zone';
      if (as === 'wallet') [origin, originText, originKeeps] = walletOrigin(name);
      const content = page.getByText(text, { exact: true }).filter({ visible: true });
      const refused: string[] = [];
      // Only the requests of the measured visit count, not a late answer to one of the visits before.
      const measured = new Set<Request>();
      let isMeasuring = false;
      page.on('request', (request) => {
        if (isMeasuring) measured.add(request);
      });
      page.on('response', (response) => {
        const status = response.status();
        if (status >= 400 && measured.has(response.request())) refused.push(`${status} ${response.url()}`);
      });
      page.on('requestfailed', (request) => {
        const reason = request.failure()?.errorText ?? 'failed';
        // A request the page itself cancelled is no failure.
        if (reason !== 'net::ERR_ABORTED' && measured.has(request)) refused.push(`${reason} ${request.url()}`);
      });

      // The app reads the parameters of a link when it starts, so the page before already carries them.
      const start = `${origin}${new URL(path, 'http://app').search}`;
      if (as === 'wallet') path = await openPageVisitWallet(page, origin, pattern);
      else if (as === 'guest') await page.goto(start);
      else {
        const { jwt } = as === 'customer' && customer ? customer : await loginAs(as as TestRole);
        await gotoWithSession(page, start, jwt);
      }
      await expect(page.getByText(originText, { exact: true }).first()).toBeVisible();
      await expect(content, `${origin} already shows "${text}"`).toHaveCount(0);

      if (found) await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [fill(found), values.found]);
      if (before) await visit(page, fill(before), text, keeps);
      await visit(page, first ? fill(first.path) : path, first?.text ?? text, keeps);
      await visit(page, origin, originText, originKeeps);
      await expect(content).toHaveCount(0);

      isMeasuring = true;
      const elapsed = loads ? await visitAndLoad(page, path, loads, text, keeps) : await visit(page, path, text, keeps);

      expect(normPath(new URL(page.url()).pathname)).toBe(normPath(new URL(lands ?? path, page.url()).pathname));
      const unexpected = expected ? refused.filter((answer) => !answer.startsWith(`${expected} `)) : refused;
      expect(unexpected, 'a page with a refused or failed answer did not do its work').toEqual([]);
      // The page may send the same request again.
      if (expected) expect(new Set(refused).size, `${name} is there for one refusal`).toBe(1);
      // The form of a record scripts/response-times/update.js reads, at the start of a line.
      console.log(`response-time ${new Date().toISOString()} ${elapsed.toFixed(3)}ms 200 ${name}`);
    });
  }

  // Not "response time of": measure.js picks the case of a page by that title.
  test('response times of the calls of /hardware-key/approve', async ({ page }) => {
    test.setTimeout(10 * LIMIT_MS);
    const { jwt, account } = await adminWithDashboardKeys(await createCustomer());

    const lists: number[] = [];
    for (let read = 0; read < READS; read++) lists.push(await listMs(jwt));
    report(`GET ${SELF_APPROVAL}`, lists);
    // The DFX API itself as well, so a silent stream shows which of the two holds the events back.
    await timeStreams('at the DFX API', process.env.E2E_API_URL ?? 'http://api:3000', jwt);
    await timeStreams('through front-api', FRONT_API, jwt);

    // The helper signs with the key that proved the session of the admin.
    await serveFakeHelper(page, {
      key: deterministicHardwareKey(`account-${account}`),
      mode: 'ok',
      namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss', 'approval@api.dfx.swiss'],
    });
    const answerOf = (path: string, method: string) =>
      page.waitForResponse(
        (response) =>
          response.request().method() === method && new URL(response.url()).pathname === `${SELF_APPROVAL}${path}`,
      );
    const radios = page.getByRole('radio');
    const registrations: number[] = [];
    const appearances: number[] = [];
    const appearancesAfterAnswer: number[] = [];
    const challenges: number[] = [];
    const verifications: number[] = [];
    // One registration the open page misses is the finding; the rounds after it still time the calls, after a reload.
    let follows = true;

    for (let index = 0; index < REGISTRATIONS; index++) {
      const connected = page
        .waitForResponse((response) => new URL(response.url()).pathname === `${SELF_APPROVAL}/wait`, {
          timeout: SILENT_MS,
        })
        .then(
          (response) => response.status(),
          () => 'no answer',
        );
      if (index) await page.reload();
      else await gotoWithSession(page, '/hardware-key/approve', jwt);
      if (follows) expect.soft(await connected, `the stream of the open page within ${SILENT_MS} ms`).toBe(200);
      // The key of the round before is approved, so the list always starts with the same number.
      await expect(radios).toHaveCount(WAITING_DASHBOARD_KEYS, { timeout: LIMIT_MS });

      // The first frame that holds one more registration, in the time of the clock the test reads too.
      const appeared = follows
        ? page.evaluate(
            ([count, limitMs]) =>
              new Promise<number | undefined>((resolve) => {
                const start = Date.now();
                const check = () => {
                  if (document.querySelectorAll('input[type="radio"]').length > count) return resolve(Date.now());
                  if (Date.now() - start > limitMs) return resolve(undefined);
                  requestAnimationFrame(check);
                };
                check();
              }),
            [WAITING_DASHBOARD_KEYS, SILENT_MS],
          )
        : undefined;
      const [appearedAt, { key, sentAt, answeredAt }] = await Promise.all([
        appeared,
        registerOnDashboard(jwt, new FakeYubiKey(), FRONT_API),
      ]);
      registrations.push(answeredAt - sentAt);
      if (appearedAt === undefined) {
        follows = false;
        await page.reload();
      } else {
        appearances.push(appearedAt - sentAt);
        appearancesAfterAnswer.push(appearedAt - answeredAt);
      }

      const challenge = answerOf('/challenge', 'POST');
      const verification = answerOf('/verify', 'POST');
      await page.getByRole('radio', { name: new RegExp(key.comparisonCode) }).check();
      await page.getByRole('button', { name: 'Approve this YubiKey' }).click();
      challenges.push(await callMs(await challenge));
      verifications.push(await callMs(await verification));
      await expect(page.getByRole('heading', { name: 'Your YubiKey is approved' })).toBeVisible();
    }

    report(`POST ${SELF_APPROVAL}/challenge`, challenges);
    report(`POST ${SELF_APPROVAL}/verify`, verifications);
    report('POST /v1/auth/hardwareKey/webAuthn/registration', registrations);
    report('a registration on the open page, from sending it', appearances);
    report('a registration on the open page, from its answer', appearancesAfterAnswer);
    expect(appearances.length, `registrations on the open page within ${SILENT_MS} ms`).toBe(REGISTRATIONS);
  });
});
