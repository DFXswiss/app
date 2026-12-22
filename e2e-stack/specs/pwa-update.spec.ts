/**
 * The update path of the installable app (switch pwaAppShell): a browser that holds the app shell of one build gets the
 * next deploy.
 *
 * The app is served by frontend-pages (fixtures/pages-host.ts) as Cloudflare Pages serves it in production, and each
 * case deploys there itself: build a, then the next build b (other content hashes, another build ID in the menu, a
 * changed buy chunk), b with a file of its shell missing, or a with the switch off. The browser is a fresh profile per
 * case without request interception, so its HTTP cache and its service worker behave as a customer's do. What the
 * cases check is what the browser itself reports: the document and the main script the page runs, the build ID the
 * menu shows, the state of the worker registration, and the caches of the origin.
 *
 * Owns no route: every page opened here belongs to another suite; these cases open them on another origin.
 */

// The update path needs neither the API nor its database, so this spec takes Playwright's own test and none of the
// shared fixtures (which open the database on import): it runs against frontend-pages alone.
import { expect, test, type Browser, type BrowserContext, type Page, type Response } from '@playwright/test';
import { followSwitch } from './fixtures/feature-switches';
import {
  BUILD_ID,
  BUY_CHUNK_MARK,
  buildFiles,
  deploy,
  ensurePagesHost,
  expectNoWorker,
  followMenuLink,
  keptPaths,
  PAGES_ORIGIN,
  PAGES_WORKER_URL,
  registrations,
  runningMain,
  shellCaches,
  shownBuildId,
  STATIC_CACHE,
  whileOffline,
  workerState,
} from './fixtures/pages-host';

// One frontend-pages serves every case, and each case deploys on it: the cases of this file must never overlap.
test.describe.configure({ mode: 'serial' });

const MENU_BUTTON = 'button[aria-controls="dfx-navigation-menu"]';

/** A fresh browser profile, as a customer's: no request interception, so the HTTP cache works as in a browser. */
async function newProfile(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ serviceWorkers: 'allow' });
}

/** Starts the app at `path` in `page` and waits until it rendered its menu. */
async function startApp(page: Page, path = '/'): Promise<Response | null> {
  const response = await page.goto(`${PAGES_ORIGIN}${path}`);
  await expect(page.locator(MENU_BUTTON)).toBeVisible({ timeout: 30000 });
  return response;
}

/**
 * Opens the app in a fresh page of `context`, waits until the worker of the live build is active, and starts the app
 * again under it. Returns the page, controlled by that worker.
 *
 * Follows the switch pwaAppShell as the switch set of the run holds it (fixtures/feature-switches.ts): the builds a, b
 * and b-broken take that set as it is. While it is off the live build registers no worker and keeps no shell, so there
 * is no update path to follow: this proves that and returns undefined, and the case ends there.
 */
async function installLiveBuild(context: BrowserContext): Promise<Page | undefined> {
  await ensurePagesHost();
  const page = await context.newPage();
  await startApp(page);
  if (!followSwitch('pwaAppShell')) {
    await expectNoWorker(page);
    return undefined;
  }
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? null), {
      timeout: 30000,
    })
    .toBe(PAGES_WORKER_URL);
  await page.reload();
  await expect(page.locator(MENU_BUTTON)).toBeVisible({ timeout: 30000 });
  expect((await workerState(page)).controlled).toBe(true);
  return page;
}

/**
 * Waits, with no page of the origin open, until the registration has no waiting worker any more and the shell cache
 * `gone` was deleted: the new worker took over. It reads the registration in the worker itself, because a page of the
 * origin would be a client and could keep the old worker.
 */
async function waitForTakeOver(context: BrowserContext, gone: string): Promise<void> {
  await expect
    .poll(
      async () => {
        for (const worker of context.serviceWorkers()) {
          if (worker.url() !== PAGES_WORKER_URL) continue;
          try {
            const state = await worker.evaluate(async () => {
              // The worker's global scope; this file's types describe a page.
              const { registration } = self as unknown as { registration: ServiceWorkerRegistration };
              return {
                waiting: registration.waiting !== null,
                active: registration.active?.state ?? null,
                caches: await caches.keys(),
              };
            });
            if (!state.waiting && state.active === 'activated' && !state.caches.includes(gone)) return 'taken over';
          } catch {
            // A worker the browser stopped answers nothing; the next one is asked.
          }
        }
        return 'not yet';
      },
      { timeout: 30000, message: `the new worker takes over and deletes ${gone}` },
    )
    .toBe('taken over');
}

/** The answers of the network for paths under /static/js/, with their status and whether the worker passed them on. */
function recordScripts(page: Page): Array<{ path: string; status: number; fromWorker: boolean }> {
  const seen: Array<{ path: string; status: number; fromWorker: boolean }> = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === PAGES_ORIGIN && url.pathname.startsWith('/static/js/')) {
      seen.push({ path: url.pathname, status: response.status(), fromWorker: response.fromServiceWorker() });
    }
  });
  return seen;
}

test.describe('Installable app: update path', () => {
  // The builds a, b and b-broken take the switch set of the run as it is, and off switches pwaAppShell off itself
  // (images/frontend-pages/switch-off.mjs). Every case starts from the worker of a, so each follows the switch through
  // installLiveBuild and ends with the proof of no worker while the set has it off.
  test.beforeEach(async () => {
    await deploy('a');
  });

  test.afterAll(async () => {
    await deploy('a');
  });

  test('a new deploy reaches a browser that holds the shell of the build before it', async ({ browser }) => {
    test.setTimeout(240000);
    const [a, b] = await Promise.all([buildFiles('a'), buildFiles('b')]);
    const context = await newProfile(browser);
    try {
      const page = await installLiveBuild(context);
      if (!page) return;
      const before = await keptPaths(page);
      expect(shellCaches(before)).toHaveLength(1);
      const shellA = shellCaches(before)[0];
      expect(before[shellA]).toEqual(expect.arrayContaining(['/', '/wallet', a.main]));
      expect(await runningMain(page)).toBe(a.main);
      expect(await shownBuildId(page)).toBe(BUILD_ID.a);

      await deploy('b');

      // The next start, still under the worker of a: the document comes from the network, so the page runs b.
      const next = await startApp(page);
      expect(next?.status()).toBe(200);
      expect(await runningMain(page)).toBe(b.main);
      expect(await shownBuildId(page)).toBe(BUILD_ID.b);
      // The browser found the worker of b on that start; it waits while a page of the worker of a is open (no
      // skipWaiting), and the worker of a keeps controlling that page and its shell.
      await expect.poll(async () => (await workerState(page)).waiting, { timeout: 30000 }).toBe('installed');
      await page.waitForTimeout(3000);
      expect(await workerState(page)).toEqual({
        controlled: true,
        active: 'activated',
        waiting: 'installed',
        installing: null,
      });
      const waiting = await keptPaths(page);
      expect(waiting[shellA]).toEqual(before[shellA]);
      const shellB = shellCaches(waiting).find((name) => name !== shellA);
      expect(shellB, `caches: ${Object.keys(waiting).join(', ')}`).toBeDefined();
      expect(waiting[shellB as string]).toEqual(expect.arrayContaining(['/', '/wallet', b.main]));

      // The customer closes the app; the worker of b takes over and deletes the shell of a.
      await page.close();
      await waitForTakeOver(context, shellA);

      // The start after that runs b under the worker of b, and nothing of a is left in any cache.
      const after = await context.newPage();
      await startApp(after);
      expect(await workerState(after)).toEqual({
        controlled: true,
        active: 'activated',
        waiting: null,
        installing: null,
      });
      expect(await runningMain(after)).toBe(b.main);
      expect(await shownBuildId(after)).toBe(BUILD_ID.b);
      const kept = await keptPaths(after);
      expect(shellCaches(kept)).toEqual([shellB]);
      const onlyA = a.statics.filter((path) => !b.statics.includes(path));
      expect(onlyA.length).toBeGreaterThan(0);
      for (const paths of Object.values(kept)) {
        expect(paths.filter((path) => onlyA.includes(path))).toEqual([]);
      }
      expect((kept[STATIC_CACHE] ?? []).filter((path) => !b.statics.includes(path))).toEqual([]);

      // And it starts offline from the shell of b.
      await whileOffline(context, async () => {
        const offline = await startApp(after);
        expect(offline?.fromServiceWorker()).toBe(true);
        expect(await runningMain(after)).toBe(b.main);
        expect(await shownBuildId(after)).toBe(BUILD_ID.b);
      });
    } finally {
      await context.close();
    }
  });

  test('an open page of the build before loads a screen the new deploy no longer has: it reloads into the new build', async ({
    browser,
  }) => {
    test.setTimeout(240000);
    const [a, b] = await Promise.all([buildFiles('a'), buildFiles('b')]);
    const onlyA = a.statics.filter((path) => path.startsWith('/static/js/') && !b.statics.includes(path));
    const context = await newProfile(browser);
    try {
      const page = await installLiveBuild(context);
      if (!page) return;
      const scripts = recordScripts(page);
      expect(await page.evaluate(() => document.documentElement.dataset.e2eBuyScreen ?? null)).toBeNull();

      await deploy('b');

      // The page of a is still open and opens the buy screen inside the app: its buy chunk is gone from the server.
      await followMenuLink(page, 'Buy');

      // The app reloads once and the buy screen of b runs: not a blank page. The mark is read with a locator, which
      // is resolved again on every retry: a page.evaluate inside expect.poll fails at once when that reload destroys
      // its context (data-e2e-buy-screen is dataset.e2eBuyScreen). Only the buy chunk of b sets the mark, so it also
      // proves that the reload happened before the reads below.
      await expect(page.locator('html')).toHaveAttribute('data-e2e-buy-screen', BUY_CHUNK_MARK, { timeout: 30000 });
      // The buy screen of b sends a visitor without a session on to the login, as it does without the worker.
      expect(['/buy', '/login']).toContain(new URL(page.url()).pathname);
      expect(await runningMain(page)).toBe(b.main);
      await expect(page.locator('#root > *')).not.toHaveCount(0);
      expect(await shownBuildId(page)).toBe(BUILD_ID.b);

      // The chunk of a was asked for and the server answered 404; the worker kept nothing of that answer.
      const missing = scripts.filter((seen) => onlyA.includes(seen.path));
      expect(missing.length).toBeGreaterThan(0);
      expect(missing.every((seen) => seen.status === 404)).toBe(true);
      const kept = await keptPaths(page);
      for (const paths of Object.values(kept)) {
        expect(paths.filter((path) => missing.some((seen) => seen.path === path))).toEqual([]);
      }
    } finally {
      await context.close();
    }
  });

  test('with two pages open, the new worker waits for both and takes over after the last one closed', async ({
    browser,
  }) => {
    test.setTimeout(240000);
    const b = await buildFiles('b');
    const context = await newProfile(browser);
    try {
      const first = await installLiveBuild(context);
      if (!first) return;
      const second = await context.newPage();
      await startApp(second);
      expect((await workerState(second)).controlled).toBe(true);
      const shellA = shellCaches(await keptPaths(first))[0];

      await deploy('b');

      await startApp(first);
      expect(await runningMain(first)).toBe(b.main);
      await expect.poll(async () => (await workerState(first)).waiting, { timeout: 30000 }).toBe('installed');

      // One page closed, the other still open: the worker of b keeps waiting, the shell of a stays.
      await first.close();
      await second.waitForTimeout(3000);
      expect(await workerState(second)).toMatchObject({ controlled: true, waiting: 'installed' });
      expect(shellCaches(await keptPaths(second))).toContain(shellA);
      // The open page of a still works: it moves inside the app to the account screen and renders it.
      await followMenuLink(second, 'Account');
      await expect(second).toHaveURL(/\/account|\/login/);
      await expect(second.locator('#root > *')).not.toHaveCount(0);

      await second.close();
      await waitForTakeOver(context, shellA);
      const third = await context.newPage();
      await startApp(third);
      expect(await workerState(third)).toMatchObject({ controlled: true, waiting: null });
      expect(await runningMain(third)).toBe(b.main);
      expect(shellCaches(await keptPaths(third))).not.toContain(shellA);
    } finally {
      await context.close();
    }
  });

  test('a deploy while the browser is offline reaches it once it is online again', async ({ browser }) => {
    test.setTimeout(240000);
    const [a, b] = await Promise.all([buildFiles('a'), buildFiles('b')]);
    const context = await newProfile(browser);
    try {
      const page = await installLiveBuild(context);
      if (!page) return;
      const shellA = shellCaches(await keptPaths(page))[0];

      await deploy('b');

      // Offline the app starts from the shell it holds, the build before the deploy, and finds no update.
      await whileOffline(context, async () => {
        const offline = await startApp(page);
        expect(offline?.fromServiceWorker()).toBe(true);
        expect(await runningMain(page)).toBe(a.main);
        expect(await shownBuildId(page)).toBe(BUILD_ID.a);
        await page.waitForTimeout(2000);
        expect(await workerState(page)).toMatchObject({ controlled: true, waiting: null, installing: null });
      });

      // Online again, the next start runs b and installs its worker, which takes over once the page closed.
      await startApp(page);
      expect(await runningMain(page)).toBe(b.main);
      await expect.poll(async () => (await workerState(page)).waiting, { timeout: 30000 }).toBe('installed');
      await page.close();
      await waitForTakeOver(context, shellA);
      const after = await context.newPage();
      await startApp(after);
      expect(await runningMain(after)).toBe(b.main);
      expect(await workerState(after)).toMatchObject({ controlled: true, waiting: null });
    } finally {
      await context.close();
    }
  });

  test('a deploy whose worker cannot keep its shell leaves the worker before it working', async ({ browser }) => {
    test.setTimeout(240000);
    const [a, b] = await Promise.all([buildFiles('a'), buildFiles('b')]);
    const context = await newProfile(browser);
    try {
      const page = await installLiveBuild(context);
      if (!page) return;
      const shellA = shellCaches(await keptPaths(page))[0];
      const keptA = (await keptPaths(page))[shellA];

      await deploy('b-broken');

      // Online the page runs the new build, from the network; its worker fails to install, the worker of a stays.
      await startApp(page);
      expect(await runningMain(page)).toBe(b.main);
      await page.waitForTimeout(5000);
      expect(await workerState(page)).toEqual({
        controlled: true,
        active: 'activated',
        waiting: null,
        installing: null,
      });
      expect((await keptPaths(page))[shellA]).toEqual(keptA);

      // Offline the app still starts from the shell of a.
      await whileOffline(context, async () => {
        const offline = await startApp(page);
        expect(offline?.fromServiceWorker()).toBe(true);
        expect(await runningMain(page)).toBe(a.main);
        expect(await shownBuildId(page)).toBe(BUILD_ID.a);
      });

      // The repaired deploy installs and takes over as usual.
      await deploy('b');
      await startApp(page);
      await expect.poll(async () => (await workerState(page)).waiting, { timeout: 30000 }).toBe('installed');
      await page.close();
      await waitForTakeOver(context, shellA);
      const after = await context.newPage();
      await startApp(after);
      expect(await runningMain(after)).toBe(b.main);
      const kept = await keptPaths(after);
      expect(shellCaches(kept)).toHaveLength(1);
      expect(kept[shellCaches(kept)[0]]).toEqual(
        expect.arrayContaining(['/', '/wallet', b.main, '/icons/icon-512.png']),
      );
    } finally {
      await context.close();
    }
  });

  test('a deploy with the switch off removes the worker and its caches, and the app keeps working', async ({
    browser,
  }) => {
    test.setTimeout(240000);
    const off = await buildFiles('off');
    const context = await newProfile(browser);
    try {
      const page = await installLiveBuild(context);
      if (!page) return;
      expect(shellCaches(await keptPaths(page))).toHaveLength(1);

      await deploy('off');

      // The next start runs the build with the switch off; it unregisters the worker and deletes its caches.
      await startApp(page);
      expect(await runningMain(page)).toBe(off.main);
      expect(await shownBuildId(page)).toBe(BUILD_ID.off);
      await expect.poll(() => registrations(page), { timeout: 30000 }).toEqual([]);
      await expect
        .poll(async () => Object.keys(await keptPaths(page)).filter((name) => name.startsWith('dfx-app-')), {
          timeout: 30000,
        })
        .toEqual([]);

      // The start after that has no worker at all, and the app works from the network. A file the worker of a still
      // kept for the open page after its caches were deleted is removed by this start (installable-app.ts).
      await page.close();
      const after = await context.newPage();
      await startApp(after);
      expect(await workerState(after)).toEqual({ controlled: false, active: null, waiting: null, installing: null });
      expect(await registrations(after)).toEqual([]);
      await expect
        .poll(async () => Object.keys(await keptPaths(after)).filter((name) => name.startsWith('dfx-app-')), {
          timeout: 15000,
        })
        .toEqual([]);
      expect(await shownBuildId(after)).toBe(BUILD_ID.off);
      await followMenuLink(after, 'Buy');
      await expect(after).toHaveURL(/\/buy|\/login/);
      await expect(after.locator('#root > *')).not.toHaveCount(0);

      // No worker answers any more: offline, the start fails as it does for an app without the worker.
      await whileOffline(context, async () => {
        await expect(after.goto(`${PAGES_ORIGIN}/`)).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
      });
    } finally {
      await context.close();
    }
  });
});
