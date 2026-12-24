/**
 * Measures the load time of single pages for docs/response-times.csv (CONTRIBUTING.md, "Heavy tests and response
 * times"). `node scripts/response-times/measure.js` starts exactly the due pages of fixtures/page-visits.json; without
 * E2E_MEASURE_PAGES every case is skipped, so no other run measures anything.
 *
 * The time is that of an in-app navigation of a signed-in user (docs/100-ms-rule.md, section 2): from the change of the
 * address to the first frame in which the page shows the text of its entry, shows no spinner and waits for no answer
 * any more, and stays so. The page is opened once before, so its code is loaded.
 *
 * A case passes whatever the time is: a slow page is written down as slow. It fails, and writes nothing, when the page
 * does not show its content, leads elsewhere or gets a refused or failed answer.
 *
 * Owns no route: every page belongs to the spec file its registry entry names (registry/).
 */

import type { Page, Request } from '@playwright/test';
import {
  cleanupCreatedData,
  createUser,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  queryRows,
  test,
} from './fixtures';
import pageVisits from './fixtures/page-visits.json';

interface PageVisit {
  /** `customer`: a new customer with KYC level 50, which a bank quote needs; otherwise the staff role. */
  as: 'customer' | 'Admin' | 'Compliance';
  /** The path to open, for a page whose pattern holds a placeholder. */
  path?: string;
  /** The exact text of an element only this page shows once its content is there. */
  text: string;
}

const VISITS = Object.entries(pageVisits as Record<string, PageVisit>);
/** How long the page must stay as it is before the time counts. */
const SETTLED_MS = 1000;
const LIMIT_MS = 30_000;

async function sessionOf(as: PageVisit['as']): Promise<string> {
  if (as !== 'customer') return (await loginAs(as)).jwt;
  const user = await createUser({
    tag: 'response-times',
    kycLevel: 50,
    completePersonalData: true,
    language: 'EN',
  });
  // Without a limit of its own the account may trade nothing at this level, so no quote would be made (buy.spec.ts).
  await queryRows(`UPDATE user_data SET "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
  return user.jwt;
}

/** Opens `path` through the router and gives the milliseconds until its content is there for good. */
function visit(page: Page, path: string, text: string): Promise<number> {
  return page.evaluate(
    ({ path, text, settledMs, limitMs }) =>
      new Promise<number>((resolve, reject) => {
        const originalFetch = window.fetch;
        let waiting = 0;
        window.fetch = async (...args) => {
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
        const isLoading = () =>
          Array.from(document.querySelectorAll('[role="status"]:not(:empty), .animate-spin')).some(isVisible);

        const end = (finish: () => void) => {
          window.fetch = originalFetch;
          finish();
        };
        const start = performance.now();
        let shownAt = 0;
        let wasIdle = false;
        window.history.pushState({}, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));

        const check = () => {
          const now = performance.now();
          // An answer is rendered one frame after it arrived at the earliest, so the frame before had to be idle too.
          const isIdle = waiting === 0;
          const isReady = isIdle && wasIdle && !isLoading() && isShown();
          wasIdle = isIdle;
          if (!isReady) shownAt = 0;
          else if (!shownAt) shownAt = now;

          if (shownAt && now - shownAt >= settledMs) return end(() => resolve(shownAt - start));
          if (now - start > limitMs) return end(() => reject(new Error(`${path} did not show "${text}"`)));
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
    { path, text, settledMs: SETTLED_MS, limitMs: LIMIT_MS },
  );
}

// Both work during the measured time. An option of the worker, so it stands outside the describe block.
test.use({ trace: 'off', video: 'off' });

test.describe('Response times', () => {
  test.skip(!process.env.E2E_MEASURE_PAGES, 'measures only for scripts/response-times/measure.js');

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  for (const [name, { as, path = name, text }] of VISITS) {
    test(`response time of ${name}`, async ({ page }) => {
      test.setTimeout(4 * LIMIT_MS);
      // The measured visit starts on another page, which must not show the text already.
      const [origin, originText] =
        name === '/settings' ? ['/account', 'Annual trading volume'] : ['/settings', 'Your Bank Accounts'];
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

      await gotoWithSession(page, origin, await sessionOf(as));
      await expect(page.getByText(originText, { exact: true }).first()).toBeVisible();
      await expect(content, `${origin} already shows "${text}"`).toHaveCount(0);

      await visit(page, path, text);
      await visit(page, origin, originText);
      await expect(content).toHaveCount(0);

      isMeasuring = true;
      const elapsed = await visit(page, path, text);

      expect(normPath(new URL(page.url()).pathname)).toBe(normPath(path));
      expect(refused, 'a page with a refused or failed answer did not do its work').toEqual([]);
      // The form of a record scripts/response-times/update.js reads, at the start of a line.
      console.log(`response-time ${new Date().toISOString()} ${elapsed.toFixed(3)}ms 200 ${name}`);
    });
  }
});
