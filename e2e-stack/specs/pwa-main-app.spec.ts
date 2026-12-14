/**
 * The main app under the app-shell worker (switch pwaAppShell): the worker registers with scope / on every top-level
 * page of the origin, so every customer of the main app runs under it, not only the wallet. These cases open the main
 * app as Cloudflare Pages serves it in production (frontend-pages, fixtures/pages-host.ts, build a) in a browser that
 * holds the worker, and check that every page, every API call, the sign-in and the sign-out work as without it, that
 * the worker answers nothing but its shell, and that a frame, the widget path and a hard reload stay outside it. The
 * installed wallet app launches at /wallet under it.
 *
 * Owns no route: every page opened here belongs to another suite; these cases open them on another origin.
 */

import { spawn } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { createServer } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  chromium,
  devices,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
  type Response,
} from '@playwright/test';
import {
  authToken,
  createUser,
  expect,
  isolateContextFromExternalHosts,
  loginSignature,
  PARTNER_RETURN_URI,
  test,
  testWallet,
} from './fixtures';
import {
  deploy,
  ensurePagesHost,
  followMenuLink,
  keptPaths,
  PAGES_ORIGIN,
  PAGES_WORKER_URL,
  registrations,
  shellCaches,
  whileOffline,
  workerState,
} from './fixtures/pages-host';

// One frontend-pages serves every case, and the cases of pwa-update.spec.ts deploy on it: each case here deploys the
// build it opens itself, and the cases never overlap.
test.describe.configure({ mode: 'serial' });

const MENU_BUTTON = 'button[aria-controls="dfx-navigation-menu"]';
const API_ORIGIN = 'http://localhost:3000';
// The partner site of the frame case, served by the test process itself.
const PARTNER_PORT = 3005;
// The debugging port of the Chromium with a profile of its own (the installed-app case).
const PROFILE_DEBUG_PORT = 9333;

interface Answer {
  url: string;
  status: number;
  fromWorker: boolean;
  navigation: boolean;
}

/** Every answer the page got, with whether the worker answered it. */
function recordAnswers(page: Page): Answer[] {
  const answers: Answer[] = [];
  page.on('response', (response: Response) => {
    answers.push({
      url: response.url(),
      status: response.status(),
      fromWorker: response.fromServiceWorker(),
      navigation: response.request().isNavigationRequest(),
    });
  });
  return answers;
}

/** Errors the page threw, which a customer meets as a broken screen. */
function recordPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/** A customer's browser profile: no request interception of the app, only hosts outside the stack answered empty. */
async function newProfile(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  await isolateContextFromExternalHosts(context);
  return context;
}

async function startApp(page: Page, path = '/'): Promise<Response | null> {
  const response = await page.goto(`${PAGES_ORIGIN}${path}`);
  await expect(page.locator(MENU_BUTTON)).toBeVisible({ timeout: 30000 });
  return response;
}

/** Opens the app, waits for its worker and starts it again under it. Returns a page the worker controls. */
async function underWorker(context: BrowserContext): Promise<Page> {
  await ensurePagesHost();
  const page = await context.newPage();
  await startApp(page);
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
 * Starts the full Chromium of Playwright with a profile directory of its own and connects to it over CDP. Its
 * default context is that profile: not incognito, so an installed app launches in it, with its worker and caches.
 */
async function chromiumWithProfile(): Promise<{ browser: Browser; close: () => Promise<void> }> {
  const profile = mkdtempSync(join(tmpdir(), 'pwa-profile-'));
  const child = spawn(
    chromium.executablePath(),
    [
      '--headless=new',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${PROFILE_DEBUG_PORT}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let browser: Browser | undefined;
  for (let attempt = 0; attempt < 50 && !browser; attempt += 1) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PROFILE_DEBUG_PORT}`).catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return undefined;
    });
  }
  if (!browser) {
    child.kill();
    throw new Error('Chromium with its own profile did not open its debugging port');
  }
  const connected = browser;
  return {
    browser: connected,
    close: async () => {
      await connected.close().catch(() => undefined);
      if (child.exitCode === null && child.signalCode === null) {
        const ended = new Promise((resolve) => child.once('exit', resolve));
        child.kill();
        await ended;
      }
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** Every path of every cache of the origin, with its origin. */
async function keptUrls(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls;
  });
}

/** Nothing but files of the origin, and nothing of the API, is kept. */
async function expectOnlyShellKept(page: Page): Promise<void> {
  for (const url of await keptUrls(page)) {
    expect(new URL(url).origin).toBe(PAGES_ORIGIN);
    expect(new URL(url).pathname).not.toMatch(/^\/v1(\/|$)/);
    expect(new URL(url).search).toBe('');
  }
}

test.describe('Installable app: the main app under the worker', () => {
  test.beforeEach(async () => {
    await deploy('a');
  });

  test('every page of the main app loads from the network under the worker and renders', async ({ browser }) => {
    test.setTimeout(240000);
    const context = await newProfile(browser);
    try {
      const page = await underWorker(context);
      await page.waitForTimeout(2000);
      const afterInstall = Date.now() - 1000;
      const errors = recordPageErrors(page);

      const paths = [
        '/',
        '/login',
        '/buy',
        '/sell',
        '/swap',
        '/kyc',
        '/support',
        // A deep link with query parameters.
        '/buy?asset-in=CHF&asset-out=BTC&amount-in=100&lang=en',
        // A path the app does not have: the start page answers it, as without the worker.
        '/no-such-page',
      ];
      for (const path of paths) {
        const response = await startApp(page, path);
        expect(response?.status(), path).toBe(200);
        // Passed on by the worker (network first), and fresh from the network: its Date is after the install.
        expect(response?.fromServiceWorker(), path).toBe(true);
        expect(Date.parse(response?.headers()['date'] ?? ''), path).toBeGreaterThanOrEqual(afterInstall);
        expect(response?.headers()['content-security-policy'], path).toContain("base-uri 'self'");
        await expect(page.locator('#root > *'), path).not.toHaveCount(0);
        expect((await workerState(page)).controlled, path).toBe(true);
      }
      expect(errors).toEqual([]);
      await expectOnlyShellKept(page);
    } finally {
      await context.close();
    }
  });

  test('API calls and calls to other hosts pass the worker unanswered and are never kept', async ({ browser }) => {
    test.setTimeout(240000);
    const user = await createUser({ tag: 'pwa-api', language: 'EN' });
    const context = await newProfile(browser);
    try {
      const page = await underWorker(context);
      const answers = recordAnswers(page);

      await startApp(page, `/account?session=${encodeURIComponent(user.jwt)}`);
      await expect.poll(() => authToken(page), { timeout: 30000 }).toBe(user.jwt);
      await followMenuLink(page, 'Buy');
      await expect(page).toHaveURL(/\/buy/);
      await page.waitForLoadState('networkidle');

      const api = answers.filter((answer) => answer.url.startsWith(`${API_ORIGIN}/v1/`));
      expect(api.length).toBeGreaterThan(0);
      expect(api.filter((answer) => answer.fromWorker)).toEqual([]);
      const foreign = answers.filter((answer) => new URL(answer.url).origin !== PAGES_ORIGIN);
      expect(foreign.filter((answer) => answer.fromWorker)).toEqual([]);
      await expectOnlyShellKept(page);
    } finally {
      await context.close();
    }
  });

  test('sign-in with a session, a launch with address and signature, and sign-out work under the worker', async ({
    browser,
  }) => {
    test.setTimeout(240000);
    const user = await createUser({ tag: 'pwa-session', language: 'EN' });
    const context = await newProfile(browser);
    try {
      const page = await underWorker(context);
      const errors = recordPageErrors(page);

      // Launch with ?session=: the app keeps the session and drops the parameter.
      await startApp(page, `/?session=${encodeURIComponent(user.jwt)}`);
      await expect.poll(() => authToken(page), { timeout: 30000 }).toBe(user.jwt);
      await expect.poll(() => new URL(page.url()).searchParams.has('session')).toBe(false);
      await followMenuLink(page, 'Account');
      await expect(page).toHaveURL(/\/account$/);
      await expect(page.locator(MENU_BUTTON)).toBeVisible();

      // Sign-out from the menu: the session is gone, also on the next start under the worker.
      await page.locator(MENU_BUTTON).click();
      await page.locator('#dfx-navigation-menu').getByRole('button', { name: 'Logout' }).click();
      await expect.poll(() => authToken(page), { timeout: 30000 }).toBeNull();
      await startApp(page, '/');
      expect(await authToken(page)).toBeNull();
      await page.locator(MENU_BUTTON).click();
      await expect(page.locator('#dfx-navigation-menu').getByRole('button', { name: 'Login' })).toBeVisible();
      // The open menu lays a layer over the page; a click where the button is closes it, whichever gets it.
      await page.locator(MENU_BUTTON).click({ force: true });
      await expect(page.locator('#dfx-navigation-menu')).toHaveCount(0);

      // A partner launch with ?address=&signature=: the app signs in with them.
      const wallet = testWallet(9310);
      const signature = await loginSignature(wallet);
      const signIn = page.waitForResponse(
        (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth',
      );
      await startApp(
        page,
        `/?address=${encodeURIComponent(wallet.address)}&signature=${encodeURIComponent(signature)}`,
      );
      const answer = await signIn;
      expect(answer.ok()).toBe(true);
      expect(answer.fromServiceWorker()).toBe(false);
      await expect.poll(() => authToken(page), { timeout: 30000 }).toBeTruthy();

      // A launch with its own redirect-uri keeps the way back to the partner.
      // The partner account is signed in now, so the app asks before it switches to the account of the link.
      await page.goto(
        `${PAGES_ORIGIN}/?session=${encodeURIComponent(user.jwt)}&redirect-uri=${encodeURIComponent(PARTNER_RETURN_URI)}`,
      );
      await page.getByRole('button', { name: 'Switch account' }).click({ timeout: 30000 });
      await expect.poll(() => authToken(page), { timeout: 30000 }).toBe(user.jwt);
      await expect
        .poll(() => page.evaluate(() => window.sessionStorage.getItem('dfx.srv.redirectUri')), { timeout: 15000 })
        .toBe(PARTNER_RETURN_URI);

      expect((await workerState(page)).controlled).toBe(true);
      expect(errors).toEqual([]);
      // Nothing of a session or a launch parameter is kept by the worker.
      await expectOnlyShellKept(page);
      const kept = await page.evaluate(async () => {
        const bodies: string[] = [];
        for (const name of await caches.keys()) {
          const cache = await caches.open(name);
          for (const request of await cache.keys()) {
            const response = await cache.match(request);
            if (response && (response.headers.get('content-type') ?? '').includes('html'))
              bodies.push(await response.text());
          }
        }
        return bodies.join('\n');
      });
      expect(kept).not.toContain(user.jwt);
      expect(kept).not.toContain(signature);
    } finally {
      await context.close();
    }
  });

  test('a hard reload starts the app past the worker, the next start is under the worker again', async ({
    browser,
  }) => {
    test.setTimeout(240000);
    const context = await newProfile(browser);
    try {
      const page = await underWorker(context);
      const session: CDPSession = await context.newCDPSession(page);
      const loaded = page.waitForEvent('load');
      await session.send('Page.reload', { ignoreCache: true });
      await loaded;
      await expect(page.locator(MENU_BUTTON)).toBeVisible({ timeout: 30000 });
      expect((await workerState(page)).controlled).toBe(false);
      expect(await registrations(page)).toEqual([`${PAGES_ORIGIN}/`]);

      await startApp(page, '/');
      expect((await workerState(page)).controlled).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('the worker answers no file the build does not have, and its script is served no-cache', async ({
    browser,
    request,
  }) => {
    test.setTimeout(240000);
    await ensurePagesHost();
    const worker = await request.get(`${PAGES_ORIGIN}/service-worker.js`);
    expect(worker.status()).toBe(200);
    expect(worker.headers()['cache-control']).toBe('no-cache, must-revalidate');
    expect(worker.headers()['content-type']).toContain('javascript');
    const missingScript = await request.get(`${PAGES_ORIGIN}/static/js/999.deadbeef.chunk.js`);
    expect(missingScript.status()).toBe(404);
    expect(missingScript.headers()['cache-control']).toBe('no-store');

    const context = await newProfile(browser);
    try {
      const page = await underWorker(context);
      const answers = recordAnswers(page);
      // A script of no build, asked for by the page: the server's 404 reaches it, and nothing is kept.
      const status = await page.evaluate(() =>
        fetch('/static/js/999.deadbeef.chunk.js').then((response) => response.status),
      );
      expect(status).toBe(404);
      expect(answers.find((answer) => answer.url.endsWith('/static/js/999.deadbeef.chunk.js'))?.fromWorker).toBe(false);
      expect((await keptUrls(page)).filter((url) => url.includes('999.deadbeef'))).toEqual([]);

      // The widget path: the worker does not answer it; the server's answer reaches the page as without the worker.
      const direct = await request.get(`${PAGES_ORIGIN}/widget/v1.0`);
      const widget = await page.goto(`${PAGES_ORIGIN}/widget/v1.0`);
      expect(widget?.fromServiceWorker()).toBe(false);
      expect(widget?.status()).toBe(direct.status());
      await expectOnlyShellKept(page);
    } finally {
      await context.close();
    }
  });

  test('the app in a frame of another site registers no worker and works', async ({ browser }) => {
    test.setTimeout(240000);
    await ensurePagesHost();
    // A partner site that embeds the app: a page of another site (127.0.0.1 is not localhost), served by a real
    // server on the loopback, so the browser frames the app as it frames app.dfx.swiss on a partner's page. A partner
    // page answered by the browser's request interception would be a public page that Chromium does not let frame a
    // loopback host.
    const partnerServer = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        `<!doctype html><title>Partner</title><iframe id="app" src="${PAGES_ORIGIN}/?lang=en" width="400" height="700"></iframe>`,
      );
    });
    await new Promise<void>((resolve) => partnerServer.listen(PARTNER_PORT, '127.0.0.1', resolve));
    const context = await newProfile(browser);
    try {
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PARTNER_PORT}/`);
      const frame = page.frameLocator('#app');
      await expect(frame.locator(MENU_BUTTON)).toBeVisible({ timeout: 30000 });
      const app = page.frames().find((candidate) => candidate.url().startsWith(PAGES_ORIGIN));
      expect(app).toBeDefined();
      // The frame is a secure context with the worker API, so only the app's own rule keeps it from registering.
      expect(await app?.evaluate(() => window.isSecureContext && 'serviceWorker' in navigator)).toBe(true);
      await page.waitForTimeout(5000);
      expect(await app?.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
      expect(await app?.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
      expect(context.serviceWorkers().filter((worker) => worker.url() === PAGES_WORKER_URL)).toEqual([]);
    } finally {
      await context.close();
      await new Promise((resolve) => partnerServer.close(resolve));
    }
  });

  test('offline, the start page starts from the shell; a screen no page loaded yet opens once the network is back', async ({
    browser,
  }) => {
    test.setTimeout(240000);
    const context = await newProfile(browser);
    try {
      const page = await underWorker(context);
      await whileOffline(context, async () => {
        const offline = await startApp(page, '/');
        expect(offline?.fromServiceWorker()).toBe(true);
        await expect(page.locator('#root > *')).not.toHaveCount(0);

        // The buy screen's file was never loaded under the worker: offline it cannot open. The app tries one reload
        // (the chunk repair), which the worker answers with the kept shell, and then shows its error page: the
        // customer reads that something went wrong, not a blank page.
        await followMenuLink(page, 'Buy');
        await expect(page.getByRole('heading', { name: 'Oh, sorry, something went wrong' })).toBeVisible({
          timeout: 30000,
        });
      });
      // Online again, the screen opens.
      await startApp(page, '/buy');
      await expect(page).toHaveURL(/\/buy|\/login/);
      await expect(page.getByRole('heading', { name: 'Oh, sorry, something went wrong' })).toHaveCount(0);
      await expect(page.locator('#root > *')).not.toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('the installed wallet app launches at /wallet under the worker, also offline', async () => {
    test.setTimeout(240000);
    await ensurePagesHost();
    // The full Chromium with a profile of its own on disk, as a customer's browser: the headless shell of the default
    // project has no app installation, and a Playwright context is an incognito profile, where Chromium installs no
    // app and opens a launched app in another profile, without the worker of the context.
    const { browser, close } = await chromiumWithProfile();
    try {
      const context = browser.contexts()[0];
      await isolateContextFromExternalHosts(context);
      const page = await underWorker(context);
      await page.goto(`${PAGES_ORIGIN}/wallet?lang=en`);
      const session = await context.newCDPSession(page);
      const errors = (await session.send('Page.getInstallabilityErrors')) as {
        installabilityErrors: Array<{ errorId: string }>;
      };
      expect(errors.installabilityErrors).toEqual([]);
      const manifest = (await session.send('Page.getAppManifest')) as { url: string; data: string };
      expect(manifest.url).toBe(`${PAGES_ORIGIN}/wallet-manifest.json`);
      const data = JSON.parse(manifest.data) as {
        id?: string;
        start_url: string;
        display: string;
        icons: Array<{ src: string; type?: string }>;
      };
      expect(new URL(data.start_url, manifest.url).pathname).toBe('/wallet');
      expect(data.display).toBe('standalone');
      for (const icon of data.icons) {
        const answer = await page.request.get(new URL(icon.src, manifest.url).href);
        expect(answer.status(), icon.src).toBe(200);
        // The PNG icons as PNG; the favicon is declared image/x-icon and served as image/vnd.microsoft.icon, the
        // registered name of the same format.
        const served = answer.headers()['content-type'] ?? '';
        if (icon.type === 'image/png') expect(served, icon.src).toBe('image/png');
        else expect(served, icon.src).toMatch(/^image\/(x-icon|vnd\.microsoft\.icon)$/);
      }
      expect(shellCaches(await keptPaths(page))).toHaveLength(1);

      // Installed and launched as from the home screen, while the device is offline: the app opens at its start URL,
      // the worker answers it with the kept wallet page and the wallet starts.
      const manifestId = new URL(typeof data.id === 'string' ? data.id : data.start_url, manifest.url).href;
      const browserSession = await browser.newBrowserCDPSession();
      try {
        await browserSession.send('PWA.install', { manifestId, installUrlOrBundleUrl: page.url() });
        await whileOffline(context, async () => {
          const launched = context.waitForEvent('page', {
            predicate: (opened) => new URL(opened.url()).pathname === '/wallet',
            timeout: 30000,
          });
          await browserSession.send('PWA.launch', { manifestId });
          const app = await launched;
          await app.waitForLoadState('load');
          expect(new URL(app.url()).pathname).toBe('/wallet');
          await expect(app.locator('#root > *')).not.toHaveCount(0, { timeout: 30000 });
          expect(await app.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBe(
            PAGES_WORKER_URL,
          );
          expect(await app.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute('href'))).toBe(
            '/wallet-manifest.json',
          );
        });
      } finally {
        await browserSession.send('PWA.uninstall', { manifestId }).catch(() => undefined);
      }
    } finally {
      await close();
    }
  });

  test('on a phone the wallet fits the screen width under the worker', async ({ browser }) => {
    test.setTimeout(240000);
    await ensurePagesHost();
    const context = await browser.newContext({
      ...devices['iPhone 13'],
      serviceWorkers: 'allow',
    });
    await isolateContextFromExternalHosts(context);
    try {
      const page = await underWorker(context);
      await page.goto(`${PAGES_ORIGIN}/wallet?lang=en`);
      await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 30000 });
      await page.waitForTimeout(2000);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await page.locator('meta[name="viewport"]').getAttribute('content')).toContain('maximum-scale=1');
      expect((await workerState(page)).controlled).toBe(true);
    } finally {
      await context.close();
    }
  });
});
