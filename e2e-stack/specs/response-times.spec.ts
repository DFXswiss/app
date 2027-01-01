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
 * Owns no route: every page belongs to the spec file its registry entry names (registry/).
 */

import type { Page, Request } from '@playwright/test';
import { cleanupCreatedData, expect, gotoWithSession, loginAs, normPath, test, type TestRole } from './fixtures';
import { createCustomer, PAGE_DATA } from './fixtures/page-visit-data';
import { openPageVisitWallet, walletOffers, walletOrigin } from './fixtures/page-visit-wallet';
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
  /**
   * For a wallet page the wallet has only while wallet-api names every feature of `unless` in its config: without them
   * the wallet leads from the page to `lands`, where `text` shows, and that way is what the visit measures.
   */
  closed?: { unless: string[]; lands: string; text: string };
  /** How a status message begins that the loaded page keeps showing; every other one means that it still loads. */
  keeps?: string;
}

const VISITS = Object.entries(pageVisits as Record<string, PageVisit>);

/** The pages a staff role opens that are no staff pages of the switch `internalPages`. */
const OPEN_TO_STAFF = ['/hardware-key/add', '/partner/onboarding-fee'];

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
 * Requests that stay open and no page waits for: wallet-api keeps two for as long as the wallet is open, and an open
 * payment is waited for as long as it takes.
 */
const LONG_LIVED = ['/v1/wallet/events', '/v1/wallet/spark/sign-requests', '/v1/lnurlp/wait/'];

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

// Both work during the measured time. An option of the worker, so it stands outside the describe block.
test.use({ trace: 'off', video: 'off' });

test.describe('Response times', () => {
  test.skip(!process.env.E2E_MEASURE_PAGES, 'measures only for scripts/response-times/measure.js');

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  for (const [name, visited] of VISITS) {
    const { as, data, path: pattern = name, before, found, first, loads, refused: expected, keeps } = visited;
    test(`response time of ${name}`, async ({ page }) => {
      test.setTimeout(4 * LIMIT_MS);
      // A page the wallet-api of the stack does not offer: the wallet leads away from it, and that way is measured.
      const closed = visited.closed && !(await walletOffers(visited.closed.unless)) ? visited.closed : undefined;
      const text = closed?.text ?? visited.text;
      const lands = closed?.lands ?? loads ?? visited.lands;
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
      if (as === 'wallet') [origin, originText, originKeeps] = closed ? walletOrigin(name, true) : walletOrigin(name);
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
});
