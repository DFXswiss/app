/**
 * Cross-cutting E2E properties for the full-stack Playwright harness:
 * language switching, URL params / deep links, API error handling, session end, small screens.
 *
 * Does not claim individual screen routes (see registry/cross-cutting.ts — empty claims).
 */

import type { Page, Response, Route } from '@playwright/test';
import { ethers } from 'ethers';
import {
  authToken,
  decodeJwtPayload,
  expect,
  gotoWithSession,
  headerBackButton,
  loginAs,
  loginSignature,
  normPath,
  openScreen,
  PARTNER_RETURN_URI,
  queryOne,
  signatureLogin,
  test,
  testWallet,
  UNKNOWN_RETURN_URI,
} from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import { followSwitch } from './fixtures/follow-switch';

/** The switch rootLoginRedirect in the switch set of the run, followed and recorded for the running case. */
function rootLoginRedirect(): boolean {
  return followSwitch('rootLoginRedirect');
}

test.describe.configure({ mode: 'serial' });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

/** Wait until a one-shot query param has been stripped by removeUrlParams (app-handling.context). */
async function expectParamStripped(page: Page, param: string, timeoutMs = 15000): Promise<void> {
  await expect
    .poll(() => new URL(page.url()).searchParams.has(param), {
      message: `expected URL param "${param}" to be stripped from ${page.url()}`,
      timeout: timeoutMs,
    })
    .toBe(false);
}

const NO_STORED_LANGUAGE = { language: null, detector: null, linkLanguage: false };

/** Every place the app kept the language on the device before languageFromAccount. */
async function storedLanguage(
  page: Page,
): Promise<{ language: string | null; detector: string | null; linkLanguage: boolean }> {
  return page.evaluate(() => {
    const params = window.localStorage.getItem('dfx.srv.queryParams');
    return {
      language: window.localStorage.getItem('dfx.srv.language'),
      detector: window.localStorage.getItem('i18nextLng'),
      linkLanguage: params ? 'lang' in (JSON.parse(params) ?? {}) : false,
    };
  });
}

/**
 * The answer to the PUT /v2/user that sends a language to the account. Register it before the click that sends it:
 * the UI turns to the new language before the API has answered, so only this answer says the row is written.
 */
function languageSent(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) => {
      const request = response.request();
      if (request.method() !== 'PUT' || !/\/v2\/user\/?$/.test(new URL(response.url()).pathname)) return false;
      try {
        return Boolean(request.postDataJSON()?.language);
      } catch {
        return false;
      }
    },
    { timeout: 15000 },
  );
}

/** Wait for the language answer, check it succeeded for `symbol`, then read the account's language from the DB. */
async function expectLanguageSaved(sent: Promise<Response>, userDataId: number, symbol: string): Promise<void> {
  const response = await sent;
  expect(response.ok(), `PUT /v2/user returned ${response.status()}`).toBe(true);
  const languageId = (await queryOne<{ id: number }>(`SELECT id FROM language WHERE symbol = $1`, [symbol]))?.id;
  expect(response.request().postDataJSON()?.language?.id, `PUT /v2/user sends ${symbol}`).toBe(languageId);
  const dbLang = await queryOne<{ symbol: string }>(
    `SELECT l.symbol
     FROM user_data ud
     JOIN language l ON l.id = ud."languageId"
     WHERE ud.id = $1`,
    [userDataId],
  );
  expect(dbLang?.symbol, `user_data language should persist as ${symbol} after switch`).toBe(symbol);
}

/** Open the top-right nav menu (hamburger / close icon in Navigation). */
async function openNavMenu(page: Page): Promise<void> {
  await page.locator('div.absolute.right-4').click();
  await expect(page.getByRole('button', { name: /^(Logout|Login)$/ })).toBeVisible({ timeout: 10000 });
}

/**
 * Open a settings-style StyledDropdown by field label text and pick an option whose visible
 * label matches `optionName` (language names come from the language table, e.g. "English").
 */
async function selectSettingsDropdown(
  page: Page,
  fieldLabel: RegExp | string,
  optionName: string | RegExp,
): Promise<void> {
  const label =
    typeof fieldLabel === 'string'
      ? page.getByText(fieldLabel, { exact: true }).first()
      : page.getByText(fieldLabel).first();
  const openBtn = label.locator('xpath=../following-sibling::button[1]');
  await openBtn.click();
  const option =
    typeof optionName === 'string'
      ? page.getByRole('button', { name: new RegExp(`^${escapeRegExp(optionName)}`) }).first()
      : page.getByRole('button', { name: optionName }).first();
  await option.click();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build a JWT-shaped token (unsigned / dummy signature). Frontend only decodes; API verifies. */
function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' }), 'utf8').toString('base64url');
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${header}.${body}.e2e`;
}

function attachPageErrorCollectors(page: Page): { pageErrors: string[]; consoleErrors: string[] } {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  return { pageErrors, consoleErrors };
}

/** Horizontal overflow check with a small layout tolerance (scrollbar / sub-pixel). */
async function assertNoHorizontalOverflow(page: Page, tolerancePx = 8): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `horizontal overflow: scrollWidth=${scrollWidth} clientWidth=${clientWidth}`).toBeLessThanOrEqual(
    clientWidth + tolerancePx,
  );
}

function isStackApi(url: string): boolean {
  try {
    const u = new URL(url);
    return u.pathname.includes('/v1/') || u.pathname.includes('/v2/');
  } catch {
    return false;
  }
}

function isTransactionFetch(url: string, method: string): boolean {
  return method === 'GET' && isStackApi(url) && /transaction/i.test(url);
}

/**
 * Register a most-recently-wins page.route that injects status for matching API URLs.
 * Uses route.fallback() so the fixture isolateFromExternalHosts handler still runs for
 * other requests. Playwright evaluates handlers last-registered-first.
 */
async function injectApiErrors(
  page: Page,
  opts: {
    status?: number;
    abort?: boolean;
    match: (url: string, method: string) => boolean;
    body?: string;
  },
): Promise<{ hits: { url: string; status: number }[] }> {
  const hits: { url: string; status: number }[] = [];
  await page.route('**/*', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    if (!opts.match(url, req.method())) {
      return route.fallback();
    }
    if (opts.abort) {
      hits.push({ url, status: 0 });
      return route.abort('connectionfailed');
    }
    const status = opts.status ?? 500;
    hits.push({ url, status });
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: opts.body ?? JSON.stringify({ statusCode: status, message: `E2E injected ${status}` }),
    });
  });
  return { hits };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe('Cross-cutting', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // =========================================================================
  // 1. Language switching
  // =========================================================================

  test.describe('Language switching', () => {
    test('settings switcher exposes only DE/EN/FR/IT; switch persists in DB and across reload', async ({ page }) => {
      const user = await createUser({ tag: 'cc-lang', language: 'EN', kycLevel: 30, completePersonalData: true });

      // Seeded languages (7) vs appLanguages filter (4) in settings.context.tsx.
      const seeded = await queryOne<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM language`);
      expect(Number(seeded?.cnt), 'seed should include 7 languages').toBe(7);

      const langRows = await queryOne<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM language WHERE symbol IN ('DE','EN','FR','IT')`,
      );
      expect(Number(langRows?.cnt), 'DE/EN/FR/IT must exist in language table').toBe(4);

      const enName =
        (await queryOne<{ name: string }>(`SELECT name FROM language WHERE symbol = 'EN' LIMIT 1`))?.name ?? 'English';
      const deName =
        (await queryOne<{ name: string }>(`SELECT name FROM language WHERE symbol = 'DE' LIMIT 1`))?.name ?? 'German';
      const frName =
        (await queryOne<{ name: string }>(`SELECT name FROM language WHERE symbol = 'FR' LIMIT 1`))?.name ?? 'French';
      const itName =
        (await queryOne<{ name: string }>(`SELECT name FROM language WHERE symbol = 'IT' LIMIT 1`))?.name ?? 'Italian';

      await openScreen(page, '/settings', user.jwt);
      await expect(page.getByText('Settings', { exact: true }).first()).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('Language', { exact: true }).first()).toBeVisible();

      // Open language dropdown — only the four app languages (DE/EN/FR/IT).
      const langLabel = page.getByText('Language', { exact: true }).first();
      await langLabel.locator('xpath=../following-sibling::button[1]').click();
      await page.waitForTimeout(400);

      for (const expected of [enName, deName, frName, itName]) {
        await expect(
          page.getByRole('button', { name: new RegExp(`^${escapeRegExp(expected)}`) }).first(),
          `switcher should offer language name "${expected}"`,
        ).toBeVisible({ timeout: 5000 });
      }

      // PT / ES / SQ are seeded but filtered out of availableLanguages (appLanguages = EN,DE,FR,IT).
      // stickerLanguages adds SQ only for stickers, not the main switcher.
      for (const symbol of ['PT', 'ES', 'SQ'] as const) {
        const row = await queryOne<{ name: string }>(`SELECT name FROM language WHERE symbol = $1 LIMIT 1`, [symbol]);
        if (row?.name) {
          const count = await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(row.name)}$`) }).count();
          expect(count, `FINDING if >0: ${symbol} (${row.name}) should NOT be in the main language switcher`).toBe(0);
        }
      }

      // Dropdown is already open with all four options visible — select German directly,
      // no need to close and reopen (this custom dropdown does not close on Escape).
      // Finding note: if a string stays English, it is an untranslated key — fail loudly, do not hide.
      const germanSent = languageSent(page);
      await page
        .getByRole('button', { name: new RegExp(`^${escapeRegExp(deName)}`) })
        .first()
        .click();
      await expect(page.getByText('Einstellungen', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Sprache', { exact: true }).first()).toBeVisible({ timeout: 15000 });

      // Postgres persistence via user_data.languageId → language.symbol, read once the API answered the PUT.
      await expectLanguageSaved(germanSent, user.userDataId, 'DE');

      // Survives reload — UI still German, not only DB. While languageFromAccount is on the account is the only source:
      // the device keeps no language. While it is off the device keeps the chosen one too.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle');
      await expect(page.getByText('Einstellungen', { exact: true }).first()).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('Sprache', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      if (followSwitch('languageFromAccount')) {
        expect(await storedLanguage(page), 'the device keeps no language').toEqual(NO_STORED_LANGUAGE);
      } else {
        expect((await storedLanguage(page)).language, 'the device keeps the chosen language').toBe('DE');
      }

      // Switch back to English (second selectable language) and confirm UI + DB again.
      const englishSent = languageSent(page);
      await selectSettingsDropdown(page, /^(Language|Sprache|Langue|Lingua)$/, enName);
      await expect(page.getByText('Settings', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Language', { exact: true }).first()).toBeVisible({ timeout: 15000 });

      await expectLanguageSaved(englishSent, user.userDataId, 'EN');
    });

    // languageFromAccount on: the link's lang for its visit, else the account's language, else the browser's (en-US
    // here); nothing of it is kept on the device. Off: the device keeps the language and it applies again. At a bare `/`,
    // rootLoginRedirect selects the login card or home tiles, which both show the browser's language, or the kept one; a
    // link's language appears on the home tiles.
    test.describe('from the account', () => {
      test.use({ locale: 'en-US' });

      const source = testSwitch('languageFromAccount')
        ? 'comes from the link, the account or the browser, and stays off the device'
        : 'kept on the device applies again, and a link changes it (switch languageFromAccount off)';
      test(`the language ${source}`, async ({ page }) => {
        const user = await createUser({ tag: 'cc-lang-account', language: 'FR' });
        const redirected = rootLoginRedirect();
        const homeTile = (language: string) => page.locator(`img[src$="/kaufen_${language}.jpg"]`);
        const LOGIN_CARD = { en: 'Log in to DFX', de: 'Bei DFX anmelden', fr: 'Se connecter à DFX' };
        // The screen a bare `/` leads to shows in `language`.
        const expectStart = async (language: keyof typeof LOGIN_CARD) => {
          await expect
            .poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 })
            .toBe(redirected ? '/login' : '/');
          await expect(
            redirected ? page.getByRole('heading', { name: LOGIN_CARD[language], exact: true }) : homeTile(language),
          ).toBeVisible({ timeout: 20000 });
        };

        await page.goto('/');
        await expectStart('en');
        await page.evaluate(() => {
          window.localStorage.setItem('dfx.srv.language', 'DE');
          window.localStorage.setItem('i18nextLng', 'de');
          window.localStorage.setItem('dfx.srv.queryParams', JSON.stringify({ lang: 'de' }));
        });
        await page.reload({ waitUntil: 'domcontentloaded' });

        // Switch off: the device keeps the language, as before the switch. The stored one applies, and a link's language
        // takes its place for the visits after it.
        if (!followSwitch('languageFromAccount')) {
          await expectStart('de');
          expect((await storedLanguage(page)).language).toBe('DE');
          await page.goto('/?lang=fr');
          await expect(homeTile('fr')).toBeVisible({ timeout: 20000 });
          await expect.poll(async () => (await storedLanguage(page)).language, { timeout: 15000 }).toBe('FR');
          await page.goto('/');
          await expectStart('fr');
          return;
        }

        // A language an earlier version stored is removed at the start and does not apply.
        await expectStart('en');
        await expect.poll(() => storedLanguage(page), { timeout: 15000 }).toEqual(NO_STORED_LANGUAGE);

        // The link's language applies to its visit and is not kept for the next one.
        await page.goto('/?lang=de');
        await expect(homeTile('de')).toBeVisible({ timeout: 20000 });
        await expectParamStripped(page, 'lang');
        expect(await storedLanguage(page)).toEqual(NO_STORED_LANGUAGE);
        await page.goto('/');
        await expectStart('en');

        // Signed in, the account's language applies; after logout the browser's applies again.
        await openScreen(page, '/settings', user.jwt);
        await expect(page.getByText('Paramètres', { exact: true }).first()).toBeVisible({ timeout: 20000 });
        await expect(page.getByText('Langue', { exact: true }).first()).toBeVisible({ timeout: 15000 });
        expect(await storedLanguage(page)).toEqual(NO_STORED_LANGUAGE);
        // Opening the settings shows the account's language and does not send the browser's to the account.
        await page.waitForLoadState('networkidle');
        // The Language field shows the name (item.name) of the API's language list: the account's French, not English.
        const frName =
          (await queryOne<{ name: string }>(`SELECT name FROM language WHERE symbol = 'FR' LIMIT 1`))?.name ?? 'French';
        const languageField = page
          .getByText('Langue', { exact: true })
          .first()
          .locator('xpath=../following-sibling::button[1]');
        await expect(languageField.locator('p').first(), 'the Language field shows the account language').toHaveText(
          frName,
        );
        const accountLanguage = await queryOne<{ symbol: string }>(
          `SELECT l.symbol FROM user_data ud JOIN language l ON l.id = ud."languageId" WHERE ud.id = $1`,
          [user.userDataId],
        );
        expect(accountLanguage?.symbol, 'the settings screen keeps the account language').toBe('FR');

        await openNavMenu(page);
        await page.getByRole('button', { name: 'Logout' }).click();
        await expect.poll(async () => await authToken(page), { timeout: 15000 }).toBeFalsy();
        await page.goto('/');
        await expectStart('en');
        expect(await storedLanguage(page)).toEqual(NO_STORED_LANGUAGE);
      });
    });

    // The German, French and Italian catalogs are chunks of their own that load on demand (#1181). A German browser
    // gets the loader until its catalog is there, never an English first paint, and a failed catalog chunk is
    // reported and recovered by one reload of the standalone app (client-error.ts). The bare `/` shows the login page
    // with rootLoginRedirect (root-route.tsx) and the home screen without it, so the title checked is that screen's
    // catalog text: the heading of the login card ("Log in to DFX" without the catalog, "Bei DFX anmelden" with it)
    // or the home title `screens/home.title` ("Access DFX with this easy toolbox", "Eine einfache Toolbox für DFX").
    // Each case follows rootLoginRedirect in the switch set of the run (rootLoginRedirect(), recorded on the case).
    test.describe('first load in a translated language', () => {
      test.use({ locale: 'de-DE' });

      type FirstScreen = { path: string; english: string; german: string };
      const germanCatalog = /\/lang-de\.[^/]*\.js(\?|$)/;
      // The first screen a bare `/` leads to in the position of rootLoginRedirect of the running case.
      const firstScreen = (): FirstScreen =>
        rootLoginRedirect()
          ? { path: '/login', english: 'Log in to DFX', german: 'Bei DFX anmelden' }
          : { path: '/', english: 'with this easy', german: 'Eine einfache' };
      const englishTitle = (page: Page, screen: FirstScreen) => page.getByText(screen.english);
      const germanTitle = (page: Page, screen: FirstScreen) => page.getByText(screen.german);

      // The German title of the first screen shows on the path the switch leads `/` to.
      async function expectGermanFirstScreen(page: Page, screen: FirstScreen, timeout: number): Promise<void> {
        await expect(germanTitle(page, screen).first()).toBeVisible({ timeout });
        expect(normPath(new URL(page.url()).pathname), 'the screen a bare / leads to').toBe(screen.path);
      }

      // Records in the page whether the English title of the first screen was ever painted, from the first paint on.
      async function watchEnglishTitle(page: Page, screen: FirstScreen): Promise<void> {
        await page.addInitScript((english: string) => {
          const w = window as unknown as { englishTitleSeen?: boolean };
          new MutationObserver(() => {
            if ((document.getElementById('root')?.textContent ?? '').includes(english)) w.englishTitleSeen = true;
          }).observe(document, { subtree: true, childList: true, characterData: true });
        }, screen.english);
      }

      test('shows the loader until the German catalog is there, then German without an English first paint', async ({
        page,
      }) => {
        const screen = firstScreen();
        await watchEnglishTitle(page, screen);
        let release: () => void = () => undefined;
        const released = new Promise<void>((resolve) => (release = resolve));
        let catalogRequested = false;
        await page.route(germanCatalog, async (route: Route) => {
          catalogRequested = true;
          await released;
          await route.continue();
        });
        // The providers that load the start data (/v1/language among it) sit inside the gate: an app rendered before
        // its catalog would request it at once.
        const languageRequests: string[] = [];
        page.on('request', (request) => {
          if (new URL(request.url()).pathname.endsWith('/v1/language')) languageRequests.push(request.url());
        });

        await page.goto('/', { waitUntil: 'commit' });
        await expect.poll(() => catalogRequested, { timeout: 20000 }).toBe(true);

        // While the catalog is held, give the app the time it would need to render and load its start data: it shows
        // the loader, renders no screen in any language and sends no start request.
        await page.waitForTimeout(5000);
        expect(languageRequests, 'nothing below the gate rendered while the catalog loads').toEqual([]);
        await expect(englishTitle(page, screen)).toHaveCount(0);
        await expect(germanTitle(page, screen)).toHaveCount(0);
        await expect(page.locator('#root svg').first(), 'the loader shows while the catalog loads').toBeVisible();

        release();
        await expectGermanFirstScreen(page, screen, 20000);
        await expect(englishTitle(page, screen)).toHaveCount(0);
        expect(
          await page.evaluate(() => (window as unknown as { englishTitleSeen?: boolean }).englishTitleSeen ?? false),
          'the English title of the first screen was never painted',
        ).toBe(false);
      });

      test('a failed German catalog chunk is reported and the app reloads once, then shows German', async ({
        page,
      }) => {
        const screen = firstScreen();
        let catalogRequests = 0;
        await page.route(germanCatalog, (route: Route) => (++catalogRequests === 1 ? route.abort() : route.continue()));

        const reports: string[] = [];
        let documentLoads = 0;
        page.on('request', (request) => {
          if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/v1/log/clientError')) {
            reports.push(request.postData() ?? '');
          }
          // document requests only: the router's history changes load no document
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentLoads++;
        });

        await page.goto('/');

        await expect
          .poll(() => reports.some((body) => body.includes('ChunkLoadError') && body.includes('lang-de')), {
            message: 'the failed catalog chunk is reported',
            timeout: 15000,
          })
          .toBe(true);
        // the reload follows the repair fetch of the chunk, so it is awaited rather than read once
        await expect.poll(() => documentLoads, { message: 'the first load and one reload', timeout: 15000 }).toBe(2);
        await expectGermanFirstScreen(page, screen, 30000);
        expect(documentLoads, 'exactly one reload').toBe(2);
      });
    });
  });

  // =========================================================================
  // 2. URL parameters / deep links
  // =========================================================================

  test.describe('URL parameters / deep links', () => {
    test('session param logs in, is stripped, and garbage session does not authenticate', async ({ page }) => {
      const user = await createUser({ tag: 'cc-session', language: 'EN' });

      await page.goto(`/?session=${encodeURIComponent(user.jwt)}`);
      await page.waitForLoadState('domcontentloaded');
      await expect
        .poll(async () => Boolean(await authToken(page)), {
          message: 'valid session param should set dfx.authenticationToken',
          timeout: 15000,
        })
        .toBe(true);
      await expectParamStripped(page, 'session');

      // Negative: non-JWT garbage must not leave a truthy auth token.
      await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
      await page.goto('/?session=not-a-jwt-at-all');
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);
      const garbageToken = await authToken(page);
      expect(garbageToken, 'garbage session must not set authentication token').toBeFalsy();
      await expectParamStripped(page, 'session');

      // JWT-shaped but missing customer identity (account) — wallet.context rejects and logs out.
      const bogusJwt = makeJwt({ role: 'User', exp: Math.floor(Date.now() / 1000) + 3600 });
      await page.goto(`/?session=${encodeURIComponent(bogusJwt)}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);
      expect(await authToken(page), 'JWT without account claim must not authenticate').toBeFalsy();
    });

    // SEC-083: a link never replaces a session of another account without the visitor's confirmation.
    test.describe('a login link while signed in', () => {
      const SWITCH_PROMPT = { name: 'Switch account?' };

      function exactly(address: string): RegExp {
        return new RegExp(`^${escapeRegExp(address)}$`, 'i');
      }

      /** Records the sign-ins the browser sends to POST /v1/auth. */
      function recordSignIns(page: Page): string[] {
        const signIns: string[] = [];
        page.on('request', (request) => {
          if (request.method() === 'POST' && /\/v1\/auth$/.test(new URL(request.url()).pathname)) {
            signIns.push(request.postData() ?? '');
          }
        });
        return signIns;
      }

      test('a session link of another account asks first; Keep stays in the current account', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-keep-visitor', language: 'EN' });
        const author = await createUser({ tag: 'cc-link-keep-author', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);

        await page.goto(`/buy?session=${encodeURIComponent(author.jwt)}&hide-target-selection=true`);

        await expect(page.getByRole('heading', SWITCH_PROMPT)).toBeVisible({ timeout: 15000 });
        await expect(page.getByText(exactly(visitor.address))).toBeVisible();
        await expect(page.getByText(exactly(author.address))).toBeVisible();
        expect(await authToken(page), 'the prompt must not replace the session').toBe(visitor.jwt);
        await expectParamStripped(page, 'session');
        const signIns = recordSignIns(page);

        await page.getByRole('button', { name: 'Keep current account' }).click();

        await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
        await page.waitForLoadState('networkidle');
        expect(await authToken(page), 'Keep must leave the session of the visitor').toBe(visitor.jwt);
        expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.srv.launchCredentials'))).toBeNull();
        expect(signIns, 'Keep sends no sign-in').toEqual([]);
      });

      test('a root session link of another account keeps the home screen with the current account', async ({
        page,
      }) => {
        const visitor = await createUser({ tag: 'cc-root-link-keep-visitor', language: 'EN' });
        const author = await createUser({ tag: 'cc-root-link-keep-author', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);

        await page.goto(`/?session=${encodeURIComponent(author.jwt)}`);

        await expect(page.getByRole('heading', SWITCH_PROMPT)).toBeVisible({ timeout: 15000 });
        await expect(page.getByText(exactly(visitor.address))).toBeVisible();
        await expect(page.getByText(exactly(author.address))).toBeVisible();
        expect(await authToken(page), 'the prompt must not replace the session').toBe(visitor.jwt);
        await expectParamStripped(page, 'session');
        const signIns = recordSignIns(page);

        await page.getByRole('button', { name: 'Keep current account' }).click();

        await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
        await page.waitForLoadState('networkidle');
        expect(await authToken(page), 'Keep must leave the session of the visitor').toBe(visitor.jwt);
        expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.srv.launchCredentials'))).toBeNull();
        expect(signIns, 'Keep sends no sign-in').toEqual([]);
        expect(normPath(new URL(page.url()).pathname)).toBe('/');
        await expect(page.locator('img[src*="dfx.swiss/images/app/"]').first()).toBeAttached({ timeout: 15000 });
        await expect(page.getByText('Account', { exact: true })).toHaveCount(0);
      });

      test('a session link of another account switches after the visitor confirms', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-switch-visitor', language: 'EN' });
        const author = await createUser({ tag: 'cc-link-switch-author', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);

        await page.goto(`/buy?session=${encodeURIComponent(author.jwt)}&hide-target-selection=true`);
        await expect(page.getByRole('heading', SWITCH_PROMPT)).toBeVisible({ timeout: 15000 });
        await page.getByRole('button', { name: 'Switch account' }).click();

        await expect
          .poll(() => authToken(page), { message: 'Switch must sign in to the account of the link', timeout: 15000 })
          .toBe(author.jwt);
        await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
        await expectParamStripped(page, 'session');
        // SEC-074: a link that switched the account does not hide where the purchase is paid out.
        const storedParams = await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'));
        expect(storedParams ?? '').not.toContain('hideTargetSelection');
      });

      test('an address and signature link of another account asks first and switches on confirm', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-addr-visitor', language: 'EN' });
        const author = await createUser({ tag: 'cc-link-addr-author', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);
        const signIns = recordSignIns(page);

        const signature = await loginSignature(author.wallet);
        await page.goto(`/?address=${encodeURIComponent(author.address)}&signature=${encodeURIComponent(signature)}`);

        await expect(page.getByRole('heading', SWITCH_PROMPT)).toBeVisible({ timeout: 15000 });
        await expect(page.getByText(exactly(author.address))).toBeVisible();
        expect(signIns, 'nothing signs in before the visitor decides').toEqual([]);
        expect(await authToken(page)).toBe(visitor.jwt);

        await page.getByRole('button', { name: 'Switch account' }).click();

        await expect
          .poll(
            async () => {
              const token = await authToken(page);
              return token ? decodeJwtPayload(token).account : undefined;
            },
            { message: 'Switch must sign in to the account of the link', timeout: 20000 },
          )
          .toBe(decodeJwtPayload(author.jwt).account);
        expect(signIns).toHaveLength(1);
      });

      test('a malformed or expired session link keeps the current session', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-malformed', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);

        for (const session of [
          'not-a-jwt-at-all',
          makeJwt({ role: 'User', exp: Math.floor(Date.now() / 1000) + 3600 }),
          makeJwt({ account: 999999, role: 'User', exp: Math.floor(Date.now() / 1000) - 60 }),
        ]) {
          await page.goto(`/?session=${encodeURIComponent(session)}`);
          await page.waitForLoadState('networkidle');
          await expectParamStripped(page, 'session');
          await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
          expect(await authToken(page), `the link "${session}" must not end the session`).toBe(visitor.jwt);
          expect(normPath(new URL(page.url()).pathname)).toBe('/');
          await expect(page.locator('img[src*="dfx.swiss/images/app/"]').first()).toBeAttached({ timeout: 15000 });
        }
      });

      test('a session link of the same account that the API rejects keeps the session', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-same-forged', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);
        // The visitor's own claims (account and address, not expired) with a signature the API does not accept.
        const [header, payload] = visitor.jwt.split('.');
        const forged = `${header}.${payload}.${'A'.repeat(43)}`;
        const signIns = recordSignIns(page);
        // Public endpoints answer 200 also to the forged session; only GET user proves or refutes it. Wait for the
        // API's 401 to that request instead of relying on the order of the answers.
        const userRejected = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            /\/v\d+\/user\/?$/.test(new URL(response.url()).pathname) &&
            response.request().headers()['authorization'] === `Bearer ${forged}`,
          { timeout: 15000 },
        );

        await page.goto(`/buy?session=${encodeURIComponent(forged)}`);

        expect((await userRejected).status(), 'the API rejects the forged session').toBe(401);
        await expectParamStripped(page, 'session');
        await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
        await expect
          .poll(() => authToken(page), { message: 'the rejected link must give the session back', timeout: 15000 })
          .toBe(visitor.jwt);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(2000);
        expect(await authToken(page), 'the visitor stays signed in on the buy screen').toBe(visitor.jwt);
        expect(signIns, 'a session link sends no sign-in').toEqual([]);
      });

      test('a failing address link of the same account keeps the session on the buy screen', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-same-bad-signature', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);
        // A real signature of another wallet: well-formed, but not the visitor's.
        const wrongSignature = await loginSignature(testWallet(41));
        const signIns = recordSignIns(page);

        await page.goto(
          `/buy?address=${encodeURIComponent(visitor.address)}&signature=${encodeURIComponent(wrongSignature)}`,
        );

        await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
        await expect.poll(() => signIns.length, { message: 'the link signs in once', timeout: 15000 }).toBe(1);
        await expect
          .poll(() => authToken(page), { message: 'the failed link must give the session back', timeout: 15000 })
          .toBe(visitor.jwt);
        // The buy screen changes its parameters (blockchain) after the restore; that must not try the link again.
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(2000);
        expect(signIns, 'the failed link is not tried again').toHaveLength(1);
        expect(await authToken(page), 'the visitor stays signed in on the buy screen').toBe(visitor.jwt);
      });

      test('a session link of the same account signs in without asking', async ({ page }) => {
        const visitor = await createUser({ tag: 'cc-link-same', language: 'EN' });
        await gotoWithSession(page, '/', visitor.jwt);
        const again = await signatureLogin(visitor.wallet);

        await page.goto(`/?session=${encodeURIComponent(again)}`);

        await expect.poll(() => authToken(page), { timeout: 15000 }).toBe(again);
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('heading', SWITCH_PROMPT)).toHaveCount(0);
      });
    });

    test('address+signature params log in and are stripped', async ({ page }) => {
      // Fresh wallet so we exercise the URL credential path, not a pre-minted session JWT.
      const wallet = testWallet(40);
      const signRes = await fetch(`${apiBase()}/v1/auth/signMessage?address=${encodeURIComponent(wallet.address)}`);
      expect(signRes.ok, `signMessage status ${signRes.status}`).toBe(true);
      const { message } = (await signRes.json()) as { message: string };
      const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

      await page.goto(`/?address=${encodeURIComponent(wallet.address)}&signature=${encodeURIComponent(signature)}`);
      await page.waitForLoadState('domcontentloaded');
      await expect
        .poll(async () => Boolean(await authToken(page)), {
          message: 'address+signature should establish a session',
          timeout: 20000,
        })
        .toBe(true);
      await expectParamStripped(page, 'address');
      await expectParamStripped(page, 'signature');
    });

    test('redirect param navigates after session and is stripped', async ({ page }) => {
      const user = await createUser({ tag: 'cc-redir', language: 'EN' });

      await page.goto(`/?session=${encodeURIComponent(user.jwt)}&redirect=${encodeURIComponent('/settings')}`);
      await page.waitForLoadState('domcontentloaded');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'redirect=/settings with valid session should land on /settings',
          timeout: 20000,
        })
        .toBe('/settings');
      await expectParamStripped(page, 'session');
      await expectParamStripped(page, 'redirect');
      await expect(page.getByText('Settings', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    });

    // An absolute http(s) or protocol-relative redirect of another origin opens only its path in the app
    // (redirectTarget in wallet.context.tsx); the customer never leaves the app's origin.
    for (const { name, redirect } of [
      { name: 'an absolute URL of another origin', redirect: 'https://other.example/settings' },
      { name: 'a protocol-relative URL of another origin', redirect: '//other.example/settings' },
      { name: 'an absolute URL with surrounding spaces', redirect: '  https://other.example/settings  ' },
    ]) {
      test(`redirect param with ${name} opens its path in the app and is stripped`, async ({ page, baseURL }) => {
        const user = await createUser({ tag: 'cc-redir-abs', language: 'EN' });
        const appOrigin = new URL(baseURL ?? '').origin;

        await page.goto(`/?session=${encodeURIComponent(user.jwt)}&redirect=${encodeURIComponent(redirect)}`);
        await page.waitForLoadState('domcontentloaded');
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `redirect=${JSON.stringify(redirect)} with valid session should land on /settings`,
            timeout: 20000,
          })
          .toBe('/settings');
        expect(new URL(page.url()).origin, 'the redirect must not leave the app origin').toBe(appOrigin);
        expect(await authToken(page), 'the session must be set').toBe(user.jwt);
        await expectParamStripped(page, 'session');
        await expectParamStripped(page, 'redirect');
        await expect(page.getByText('Settings', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      });
    }

    // A redirect to a staff page (switch internalPages): on, the staff account lands on it; off, it is no page of the
    // app, and the account lands on /account however the link spells the address. `address` is what the address bar then
    // shows with the switch on. Every link starts on /settings, so neither landing is the page it started on.
    for (const { name, redirect, address } of [
      { name: 'a relative path', redirect: '../compliance', address: '/compliance' },
      { name: 'a percent-encoded path', redirect: '/%63ompliance', address: '/%63ompliance' },
      { name: 'a relative, percent-encoded path', redirect: '../%63ompliance', address: '/%63ompliance' },
      { name: 'an encoded dot segment', redirect: '/compliance/%2e/..', address: '/compliance' },
    ]) {
      test(`redirect param to a staff page with ${name} follows the switch internalPages`, async ({ page }) => {
        const isOn = followSwitch('internalPages');
        const landing = isOn ? address : '/account';
        const { jwt } = await loginAs('Compliance');

        await page.goto(`/settings?session=${encodeURIComponent(jwt)}&redirect=${encodeURIComponent(redirect)}`);
        await page.waitForLoadState('domcontentloaded');
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `redirect=${redirect} of a staff session should land on ${landing}`,
            timeout: 20000,
          })
          .toBe(landing);
        await expectParamStripped(page, 'session');
        await expectParamStripped(page, 'redirect');

        const staffScreen = page.getByText('Database search', { exact: true });
        const accountScreen = page.getByText('Activity', { exact: true });
        await expect(isOn ? staffScreen : accountScreen).toBeVisible({ timeout: 15000 });
        // nothing moves the account on once the page is loaded
        await page.waitForLoadState('networkidle');
        if (!isOn) await expect(staffScreen).toHaveCount(0);
        expect(normPath(new URL(page.url()).pathname)).toBe(landing);
        expect(await authToken(page), 'the session must be set').toBe(jwt);
      });
    }

    // The router refuses a redirect with another scheme; wallet.context.tsx catches the rejection, so the
    // customer stays on the landing page, logged in, without an unhandled rejection and without running the script.
    test('redirect param with a javascript: URL stays on the landing page without a page error', async ({ page }) => {
      const user = await createUser({ tag: 'cc-redir-js', language: 'EN' });
      const { pageErrors } = attachPageErrorCollectors(page);
      const dialogs: string[] = [];
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.dismiss();
      });

      await gotoWithSession(page, '/?redirect=' + encodeURIComponent('javascript:alert(1)'), user.jwt);
      await expectParamStripped(page, 'session');
      await expectParamStripped(page, 'redirect');
      // Give the post-login redirect step time to run (and to reject) before the assertions.
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);

      expect(normPath(new URL(page.url()).pathname), 'a javascript: redirect must keep the landing page').toBe('/');
      expect(await authToken(page), 'the session must stay set').toBe(user.jwt);
      expect(dialogs, 'the javascript: redirect must not run').toEqual([]);
      expect(pageErrors, 'the refused redirect must not raise a page error').toEqual([]);
      await expect(page.locator('img[alt="DFX"]')).toBeVisible({ timeout: 15000 });
    });

    // A redirect target stored by an earlier visit must not be inherited by a separate session launch;
    // a launch that carries its own redirect-uri must still be able to close back to it.
    test('session launch does not inherit a redirect-uri stored by an earlier visit', async ({ page }) => {
      const user = await createUser({ tag: 'cc-stale-redirect', language: 'EN' });

      // A real earlier visit stores a redirect target of its own; prove the starting state is real.
      await page.goto('/?redirect-uri=' + encodeURIComponent(PARTNER_RETURN_URI));
      await page.waitForFunction(
        (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
        PARTNER_RETURN_URI,
        { timeout: 15000 },
      );
      // With the target stored, the home screen offers the way back to it.
      await expect(headerBackButton(page)).toBeVisible({ timeout: 15000 });

      // This launch carries a session but no redirect-uri, so the stored target must be gone.
      await gotoWithSession(page, '/', user.jwt);
      expect(normPath(new URL(page.url()).pathname)).toBe('/');
      expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.srv.redirectUri'))).toBeNull();
      await expect(page.getByRole('img', { name: 'DFX' })).toBeVisible({ timeout: 15000 });
      await expect(headerBackButton(page)).toHaveCount(0);
    });

    test('session launch with its own redirect-uri closes back to it', async ({ page }) => {
      const user = await createUser({ tag: 'cc-own-redirect', language: 'EN' });

      await gotoWithSession(page, '/?redirect-uri=' + encodeURIComponent(PARTNER_RETURN_URI), user.jwt);
      expect(normPath(new URL(page.url()).pathname)).toBe('/');
      // The launch's own redirect target is stored after the boot-time clear.
      await page.waitForFunction(
        (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
        PARTNER_RETURN_URI,
        { timeout: 15000 },
      );
      await expectParamStripped(page, 'redirect-uri');

      const back = headerBackButton(page);
      await expect(back).toBeVisible({ timeout: 15000 });
      await back.click();

      // Closing navigates about 2 s later (setTimeout in closeServices); assert the URL only, because
      // the page then lives on the partner origin with storage of its own.
      await page.waitForURL((url) => url.href === PARTNER_RETURN_URI, { timeout: 15000 });
    });

    test('session launch ignores a redirect-uri that is not a known return target', async ({ page }) => {
      const user = await createUser({ tag: 'cc-unknown-redirect', language: 'EN' });

      await gotoWithSession(page, '/?redirect-uri=' + encodeURIComponent(UNKNOWN_RETURN_URI), user.jwt);
      expect(normPath(new URL(page.url()).pathname)).toBe('/');
      await expectParamStripped(page, 'redirect-uri');

      // The flow goes on as without a redirect-uri: nothing stored, no way back to it. Standalone, `/` has the wallet
      // design, whose header logo is the bundled one with the alt text "DFX" (DfxLogo in src/components/navigation.tsx).
      await expect(page.locator('img[alt="DFX"]')).toBeVisible({ timeout: 15000 });
      expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.srv.redirectUri'))).toBeNull();
      await expect(headerBackButton(page)).toHaveCount(0);
    });

    test('lang param changes UI language and is stripped', async ({ page }) => {
      const user = await createUser({ tag: 'cc-lang-param', language: 'EN' });

      // lang takes precedence over user language (settings.context customLanguage).
      await page.goto(`/settings?session=${encodeURIComponent(user.jwt)}&lang=DE`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByText('Einstellungen', { exact: true }).first()).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('Sprache', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await expectParamStripped(page, 'lang');
      await expectParamStripped(page, 'session');
    });

    test('blockchain and asset-out params have effect on /buy and are stripped', async ({ page }) => {
      // Note: urlParamsToRemove lists blockchain, assets, asset-in, asset-out — there is no bare
      // `asset` param. We exercise blockchain + asset-out (the practical "asset" deep-link).
      const user = await createUser({
        tag: 'cc-buy-params',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });

      await openScreen(page, '/buy', user.jwt);
      // Prefill after session is established (openScreen pathname check rejects query strings).
      await page.goto('/buy?blockchain=Ethereum&asset-out=ETH&assets=ETH');
      await page.waitForLoadState('networkidle');

      await expectParamStripped(page, 'blockchain');
      await expectParamStripped(page, 'asset-out');
      await expectParamStripped(page, 'assets');

      // Observable effect: get-side asset control shows ETH (or Ethereum-chain asset preselection).
      // The get-side asset field is a StyledSearchDropdown whose trigger is an <input type="text">,
      // NOT button#dropDownButton -- that id belongs to the wallet-address StyledDropdown, which is
      // always present and unrelated to asset-out (see buy.spec.ts readOpenSearchDropdownOptions /
      // chooseFromSectionSearchDropdown). Asserting on button#dropDownButton could pass even if
      // asset-out had no effect at all.
      await expect(page.getByRole('heading', { name: /You get/ })).toBeVisible({ timeout: 20000 });
      const getSide = page.locator('h2', { hasText: /You get/ }).locator('..');
      const assetInput = getSide.locator('input[type="text"]').first();
      await expect(assetInput).toBeVisible({ timeout: 15000 });
      await expect
        .poll(async () => (await assetInput.inputValue()).toUpperCase(), {
          message: 'asset-out=ETH should preselect an ETH-like asset on the buy form',
          timeout: 20000,
        })
        .toMatch(/ETH/);
    });
  });

  // =========================================================================
  // 3. API error handling
  // =========================================================================

  test.describe('API error handling', () => {
    test('500 on transaction list shows a comprehensible error, not a blank page', async ({ page }) => {
      // The list is a read the app asks again after a 5xx, with waits of 30 seconds in all
      // (src/util/retried-read.util.ts): the error shows after them. The waits pass in real time, since the page
      // runs against the real stack and a moved clock would also pass the timers of everything else on it.
      test.setTimeout(120_000);
      const { pageErrors } = attachPageErrorCollectors(page);
      const user = await createUser({
        tag: 'cc-err-500',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });

      const { hits } = await injectApiErrors(page, {
        status: 500,
        match: isTransactionFetch,
        body: JSON.stringify({ statusCode: 500, message: 'E2E injected 500' }),
      });

      const responsePromise = page.waitForResponse(
        (r) => isTransactionFetch(r.url(), r.request().method()) && r.status() === 500,
        { timeout: 30000 },
      );

      await gotoWithSession(page, '/tx', user.jwt);
      await page.waitForLoadState('networkidle');
      const injected = await responsePromise;
      expect(injected.status()).toBe(500);
      expect(hits.length, 'route handler must intercept at least one transaction GET').toBeGreaterThan(0);

      await expect(page.locator('body')).not.toBeEmpty();
      // ErrorHint shows the generic red line and the ApiException message under it.
      await expect(page.locator('.text-dfxRed-100').first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText('E2E injected 500', { exact: true })).toBeVisible({ timeout: 15000 });
      expect(pageErrors, `uncaught pageerror on 500: ${pageErrors.join('; ')}`).toEqual([]);
    });

    test('400 on transaction list shows error state without uncaught exceptions', async ({ page }) => {
      const { pageErrors } = attachPageErrorCollectors(page);
      const user = await createUser({
        tag: 'cc-err-400',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });

      const { hits } = await injectApiErrors(page, {
        status: 400,
        match: isTransactionFetch,
        body: JSON.stringify({ statusCode: 400, message: 'E2E injected 400' }),
      });

      const responsePromise = page.waitForResponse(
        (r) => isTransactionFetch(r.url(), r.request().method()) && r.status() === 400,
        { timeout: 30000 },
      );
      await gotoWithSession(page, '/tx', user.jwt);
      await page.waitForLoadState('networkidle');
      await responsePromise;
      expect(hits.length).toBeGreaterThan(0);

      await expect(page.locator('body')).not.toBeEmpty();
      await expect(page.locator('.text-dfxRed-100').first()).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('E2E injected 400', { exact: true })).toBeVisible({ timeout: 15000 });
      expect(pageErrors, `uncaught pageerror on 400: ${pageErrors.join('; ')}`).toEqual([]);
    });

    test('403 on transaction list shows error state without uncaught exceptions', async ({ page }) => {
      const { pageErrors } = attachPageErrorCollectors(page);
      const user = await createUser({
        tag: 'cc-err-403',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });

      const { hits } = await injectApiErrors(page, {
        status: 403,
        match: isTransactionFetch,
        body: JSON.stringify({ statusCode: 403, message: 'E2E injected 403' }),
      });

      const responsePromise = page.waitForResponse(
        (r) => isTransactionFetch(r.url(), r.request().method()) && r.status() === 403,
        { timeout: 30000 },
      );
      await gotoWithSession(page, '/tx', user.jwt);
      await page.waitForLoadState('networkidle');
      await responsePromise;
      expect(hits.length).toBeGreaterThan(0);

      await expect(page.locator('body')).not.toBeEmpty();
      await expect(page.locator('.text-dfxRed-100').first()).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('E2E injected 403', { exact: true })).toBeVisible({ timeout: 15000 });
      expect(pageErrors, `uncaught pageerror on 403: ${pageErrors.join('; ')}`).toEqual([]);
    });

    test('connection abort does not white-screen the app', async ({ page }) => {
      const { pageErrors } = attachPageErrorCollectors(page);
      const user = await createUser({
        tag: 'cc-err-abort',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });

      const { hits } = await injectApiErrors(page, {
        abort: true,
        match: isTransactionFetch,
      });

      await gotoWithSession(page, '/tx', user.jwt);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(2500);

      expect(hits.length, 'abort handler should intercept transaction GETs').toBeGreaterThan(0);
      await expect(page.locator('body')).not.toBeEmpty();
      const bodyText = (await page.locator('body').innerText()).trim();
      expect(bodyText.length, 'body should retain visible content after aborted API call').toBeGreaterThan(0);
      // Aborted fetches may log console errors; uncaught page exceptions must not crash the shell.
      expect(pageErrors, `uncaught pageerror on abort: ${pageErrors.join('; ')}`).toEqual([]);
    });

    test('401 falls back to logged-out state without a tight retry loop', async ({ page }) => {
      // Bound: more than ~12 identical GETs to the same path within 5s after the first 401
      // would indicate an uncontrolled retry storm. A few retries/refetches from React effects
      // are acceptable; dozens are not.
      const user = await createUser({
        tag: 'cc-err-401',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });
      await openScreen(page, '/tx', user.jwt);
      await expect(
        page.getByText('Your Transactions', { exact: true }).or(page.getByText('No transactions found')).first(),
      ).toBeVisible({ timeout: 20000 });

      const requestLog: { url: string; t: number }[] = [];
      await page.route('**/*', async (route: Route) => {
        const req = route.request();
        const url = req.url();
        if (!isStackApi(url)) return route.fallback();
        if (req.method() === 'GET' || req.method() === 'PUT' || req.method() === 'POST') {
          requestLog.push({ url, t: Date.now() });
          return route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 401, message: 'Unauthorized' }),
          });
        }
        return route.fallback();
      });

      // Trigger fresh fetches under 401.
      await page.goto('/tx');
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);

      expect(requestLog.length, '401 interceptor must see at least one API call').toBeGreaterThan(0);

      const windowStart = requestLog[0]?.t ?? Date.now();
      const inWindow = requestLog.filter((r) => r.t - windowStart <= 5000);
      const byPath = new Map<string, number>();
      for (const r of inWindow) {
        let path = r.url;
        try {
          path = new URL(r.url).pathname;
        } catch {
          /* keep raw */
        }
        byPath.set(path, (byPath.get(path) ?? 0) + 1);
      }
      for (const [path, count] of byPath) {
        expect(
          count,
          `path ${path} was requested ${count} times in 5s after 401 — expected a clean logout, not a retry loop (bound: 12)`,
        ).toBeLessThanOrEqual(12);
      }

      // Clean logged-out (or clearly not-authenticated) state.
      await page.waitForTimeout(1000);
      const token = await authToken(page);
      expect(token, 'after 401 the authentication token must be removed').toBeFalsy();
      const path = normPath(new URL(page.url()).pathname);
      const loginBtn = await page
        .getByRole('button', { name: 'Login' })
        .isVisible()
        .catch(() => false);
      const loginText = await page
        .getByText('Login', { exact: true })
        .first()
        .isVisible()
        .catch(() => false);
      if (rootLoginRedirect()) {
        const loggedOutUi = path === '/login' || path.startsWith('/login') || loginBtn || loginText;
        expect(loggedOutUi, `after 401 expected logged-out UI; path=${path}`).toBe(true);
      } else {
        const loggedOutUi = path === '/login' || path === '/' || path.startsWith('/login') || loginBtn || loginText;
        expect(loggedOutUi, `after 401 expected logged-out UI; path=${path}`).toBe(true);
      }
    });
  });

  // =========================================================================
  // 4. Session end
  // =========================================================================

  test.describe('Session end', () => {
    test('UI logout clears token and blocks protected screens', async ({ page }) => {
      const user = await createUser({ tag: 'cc-logout', language: 'EN', kycLevel: 30, completePersonalData: true });

      await openScreen(page, '/account', user.jwt);
      await page.waitForLoadState('networkidle');
      expect(await authToken(page), 'precondition: logged in').toBeTruthy();

      await openNavMenu(page);
      await page.getByRole('button', { name: 'Logout' }).click();

      await expect
        .poll(async () => await authToken(page), {
          message: 'Logout should remove dfx.authenticationToken',
          timeout: 15000,
        })
        .toBeFalsy();

      // Previously reachable protected screen is no longer authenticated.
      await page.goto('/tx');
      await page.waitForLoadState('networkidle');
      if (rootLoginRedirect()) {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: 'after logout, /tx should redirect to login',
            timeout: 15000,
          })
          .toMatch(/^\/login(?:\/|$)/);
      } else {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: 'after logout, /tx should redirect to login/home',
            timeout: 15000,
          })
          .not.toBe('/tx');
        const afterPath = normPath(new URL(page.url()).pathname);
        expect(['/login', '/'].includes(afterPath) || afterPath.startsWith('/login')).toBe(true);
      }
    });

    test('expired JWT payload is not treated as an active session', async ({ page }) => {
      // Frontend only decodes JWT for session param (Utils.isJwt + account claim); signature is
      // not verified client-side. We craft an already-expired payload with a dummy account.
      // Goal: observe that this is not an *effective* active session (client rejects, API 401s,
      // token cleared, and/or protected UI redirects) — not that every code path checks `exp`.
      const expired = makeJwt({
        account: 999999001,
        user: 999999001,
        role: 'User',
        address: '0x0000000000000000000000000000000000000e2e',
        exp: Math.floor(Date.now() / 1000) - 3600,
      });

      let sawApi401 = false;
      page.on('response', (res) => {
        if (isStackApi(res.url()) && res.status() === 401) sawApi401 = true;
      });

      // Do not use gotoWithSession — it asserts the token is set.
      await page.goto(`/?session=${encodeURIComponent(expired)}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);

      const tokenInitial = await authToken(page);

      await page.goto('/account');
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2500);

      const path = normPath(new URL(page.url()).pathname);
      const tokenAfter = await authToken(page);
      const loginVisible = await page
        .getByRole('button', { name: 'Login' })
        .or(page.getByText('Login', { exact: true }).first())
        .isVisible()
        .catch(() => false);

      if (tokenAfter) {
        try {
          decodeJwtPayload(tokenAfter);
        } catch {
          /* residual non-decodable token is still not a valid active session */
        }
      }

      // Acceptable: token never stored/cleared, redirected away, or login UI shown. A 401 observed
      // on the wire (sawApi401) does NOT by itself prove the app left the protected state -- it is
      // reported in the failure message for diagnostics only, not treated as sufficient.
      const notEffectivelyAuthed = !tokenAfter || path !== '/account' || loginVisible;
      expect(
        notEffectivelyAuthed,
        `expired JWT must not act as a working session (path=${path}, tokenInitial=${Boolean(tokenInitial)}, ` +
          `tokenAfter=${Boolean(tokenAfter)}, sawApi401=${sawApi401})`,
      ).toBe(true);
    });
  });

  // =========================================================================
  // 5. Small screens
  // =========================================================================

  test.describe('Small screens', () => {
    test('phone viewport: nav usable, no horizontal overflow, primary actions reachable', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 });
      const user = await createUser({
        tag: 'cc-mobile',
        language: 'EN',
        kycLevel: 30,
        completePersonalData: true,
      });

      // Home
      await gotoWithSession(page, '/', user.jwt);
      await page.waitForLoadState('networkidle');
      await assertNoHorizontalOverflow(page);
      await openNavMenu(page);
      await expect(
        page
          .getByText('Settings', { exact: true })
          .or(page.getByRole('button', { name: 'Logout' }))
          .first(),
      ).toBeVisible();
      await page
        .locator('div.fixed.inset-0.z-40')
        .click({ force: true })
        .catch(async () => {
          await page.locator('div.absolute.right-4').click();
        });

      // Settings
      await openScreen(page, '/settings', user.jwt);
      await page.waitForLoadState('networkidle');
      await assertNoHorizontalOverflow(page);
      await expect(page.getByText('Language', { exact: true }).first()).toBeVisible();
      const langBtn = page
        .getByText('Language', { exact: true })
        .first()
        .locator('xpath=../following-sibling::button[1]');
      await expect(langBtn).toBeVisible();
      await expect(langBtn).toBeEnabled();

      // Account
      await openScreen(page, '/account', user.jwt);
      await page.waitForLoadState('networkidle');
      await assertNoHorizontalOverflow(page);
      await openNavMenu(page);
      await expect(page.getByRole('button', { name: 'Logout' })).toBeVisible();
      await page
        .locator('div.fixed.inset-0.z-40')
        .click({ force: true })
        .catch(() => undefined);

      // Buy (transaction-ish primary flow without heavy setup)
      await openScreen(page, '/buy', user.jwt);
      await page.waitForLoadState('networkidle');
      await assertNoHorizontalOverflow(page);
      await expect(
        page
          .getByRole('heading', { name: 'You spend' })
          .or(page.getByText('Buy', { exact: true }).first())
          .first(),
      ).toBeVisible({ timeout: 20000 });
      // The amount input is the primary action of /buy; if the phone viewport drops it, this test
      // has found what it is looking for and must fail rather than skip the check.
      const amount = page.locator('input[type="number"]').first();
      await expect(amount, 'the /buy amount input must be reachable on the phone viewport').toBeVisible();
      await amount.click();
    });
  });
});
