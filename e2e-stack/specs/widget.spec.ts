/**
 * Widget-mode feasibility and honest coverage for the e2e-stack harness.
 *
 * `frontend-widget` now exists and serves a real widget-mode build (`src/index-widget.tsx`
 * as entry via `e2e-stack/images/frontend-widget/Dockerfile`, host document at
 * `e2e-stack/images/frontend-widget/host.html`). The three tests under "Widget mode —
 * frontend-widget build" are therefore real, passing, browser-executed tests against
 * `E2E_WIDGET_URL` (default `http://frontend-widget`).
 *
 * The widget defines its custom element with `shadow: 'closed'` (see `src/index-widget.tsx`), so
 * Playwright cannot reach inside the shadow tree as shipped — proven below with a synthetic
 * closed-shadow page and re-confirmed against the real component. The first three widget tests
 * therefore cover the OUTSIDE view of `<dfx-services>`: custom-element registration,
 * mounting/rendering (presence + non-zero size), reaction to HTML-attribute changes on the
 * light-DOM host, and absence of uncaught exceptions.
 *
 * The inside is reachable in a test that forces shadow roots open before the bundle loads
 * (`forceOpenShadowRoots` in `fixtures/shadow-root.ts`, test-only; product code keeps the closed
 * root). "Widget mode — mail login by code" uses it to drive the embedded mail login against the
 * real API. Its limit: the API neither stores nor logs the 6-digit code it mails (the mail text is
 * marked sensitive and, under `loc`, no mail leaves the API), so the harness cannot read the code
 * and the test stops at the code step — request, wrong code, resend and back are real; entering
 * the correct code and the logged-in state are not covered here.
 *
 * The SEC-076 tests below stay outside the shadow tree as well: whether the widget runs logged
 * in shows in the requests it sends to the real API with the customer's token, in the token
 * the SDK keeps in the host page's localStorage, and in the host page's address.
 *
 * Observation (unchanged gap): repo-root `widget.html` is a DIFFERENT file from the new,
 * correctly-pathed `e2e-stack/images/frontend-widget/host.html` that `frontend-widget`
 * actually serves. The root file still hardcodes `http://localhost:3000` script/stylesheet
 * URLs, is not under `public/`, is not copied into any image document root, and is not
 * built or served by this harness. The new host page is not a fix for that old file; both
 * coexist, and the gap test against the normal `frontend` service remains valid.
 */

import type { Page } from '@playwright/test';
import { randomBytes } from 'crypto';
import { ethers } from 'ethers';
import {
  authToken,
  expect,
  forceOpenShadowRoots,
  loginSignature,
  required,
  signatureLogin,
  test,
  testWallet,
  trackRow,
  waitForRow,
} from './fixtures';
import { cleanupCreatedData } from './fixtures/factories';
import {
  createInvitationWallet,
  expectNoWalletInvitation,
  expectWalletInvitation,
  storedInvite,
  storedInviteKey,
} from './fixtures/invitation';
import { followInviteSwitches } from './fixtures/feature-switches';
import { recordRequests } from './fixtures/switch-off';

test.describe.configure({ mode: 'serial' });

function widgetUrl(): string {
  return process.env.E2E_WIDGET_URL ?? 'http://frontend-widget';
}

/**
 * The shared `page` fixture allowlists the frontend origin from `E2E_FRONTEND_URL`
 * (default `http://frontend.e2e.test`), the API and localhost. Without this handler,
 * navigations to `frontend-widget` get an empty 200 text/plain substitute. Register
 * after the fixture's route so Playwright runs us first (most-recently-registered-first);
 * continue widget-host traffic, fallback everything else to the fixture.
 */
async function allowWidgetHost(page: Page): Promise<void> {
  const widgetHost = new URL(widgetUrl()).hostname;
  await page.route('**/*', async (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === widgetHost) return route.continue();
    return route.fallback();
  });
}

test.describe('Widget mode — closed shadow root', () => {
  test('Playwright cannot interact with content inside a closed shadow root', async ({ page }) => {
    // Minimal, browser-executed proof — no widget bundle required. Closed shadow roots
    // expose no `element.shadowRoot` and Playwright locators do not pierce them.
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <body>
          <div id="open-host"></div>
          <div id="closed-host"></div>
          <script>
            const openHost = document.getElementById('open-host');
            const openRoot = openHost.attachShadow({ mode: 'open' });
            openRoot.innerHTML = '<button id="open-btn">Open Secret</button>';

            const closedHost = document.getElementById('closed-host');
            const closedRoot = closedHost.attachShadow({ mode: 'closed' });
            closedRoot.innerHTML = '<button id="closed-btn">Closed Secret</button>';
            // Keep a reference so the closed root is not GC'd and the button stays mounted.
            window.__e2eClosedRoot = closedRoot;
          </script>
        </body>
      </html>
    `);

    // Open shadow: Playwright can reach inside via the composed tree / pierceable root.
    await expect(page.locator('#open-btn')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Open Secret' })).toBeVisible();

    // Closed shadow: no supported pierce path — locators find nothing.
    await expect(page.locator('#closed-btn')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Closed Secret' })).toHaveCount(0);

    const closedShadowRootFromDom = await page.evaluate(() => {
      const host = document.getElementById('closed-host');
      return host ? host.shadowRoot : 'missing-host';
    });
    expect(closedShadowRootFromDom, 'element.shadowRoot is null for mode: "closed"').toBeNull();

    // The button does exist if we hold the closed root ourselves (proves the tree is real).
    const closedBtnText = await page.evaluate(() => {
      const root = (window as unknown as { __e2eClosedRoot?: ShadowRoot }).__e2eClosedRoot;
      return root?.querySelector('#closed-btn')?.textContent ?? null;
    });
    expect(closedBtnText).toBe('Closed Secret');
  });
});

test.describe('Widget mode — frontend image gap', () => {
  test('running frontend does not register dfx-services or serve a widget host page', async ({ page }) => {
    // Static reading only for repo-root widget.html: it hardcodes http://localhost:3000 for
    // bundle.js / CSS (API port in this stack, not the frontend). That file is NOT copied into
    // the frontend image (not under public/; Dockerfile builds the normal CRA app only). We
    // could not load widget.html live from the running container as a real host document —
    // only by navigating its path, which hits nginx SPA fallback. Do not invent a live
    // browser test against the static widget.html content that was never served.

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 1) /widget.html — SPA fallback serves the normal app index, not a widget host page.
    const widgetHtmlRes = await page.goto('/widget.html', { waitUntil: 'domcontentloaded' });
    // nginx try_files falls back to index.html → 200 of the normal SPA, not 404.
    const widgetHtmlStatus = required(widgetHtmlRes, 'navigation to /widget.html must produce a response').status();
    expect(widgetHtmlStatus, 'SPA fallback typically returns 200 for unknown paths').toBe(200);

    await page.waitForLoadState('networkidle').catch(() => undefined);

    const customElementOnWidgetPath = await page.evaluate(() => customElements.get('dfx-services'));
    expect(
      customElementOnWidgetPath,
      'dfx-services must not be registered — widget entry (index-widget.tsx) is not the build entry',
    ).toBeUndefined();

    const dfxServicesCount = await page.locator('dfx-services').count();
    expect(dfxServicesCount, 'no <dfx-services> host element on the SPA shell').toBe(0);

    // 2) Plausible built-widget asset paths also fail to deliver a widget bundle.
    const candidatePaths = ['/static/js/bundle.js', '/widget/v1.0.css', '/main-widget.css', '/index-widget.js'];
    for (const assetPath of candidatePaths) {
      const res = await page.request.get(assetPath);
      const contentType = (res.headers()['content-type'] ?? '').toLowerCase();
      const isHtml = contentType.includes('text/html');
      const isMissing = res.status() === 404 || !res.ok();
      // Real widget CSS/JS would be 200 with a non-HTML content type. SPA fallback HTML or 404
      // is the expected gap for this image.
      const isUnexpectedRealAsset =
        res.ok() && !isHtml && (contentType.includes('javascript') || contentType.includes('css'));
      if (isUnexpectedRealAsset && (assetPath.endsWith('.js') || assetPath.includes('bundle'))) {
        await page.goto('/');
        await page.addScriptTag({ url: assetPath }).catch(() => undefined);
        const defined = await page.evaluate(() => customElements.get('dfx-services'));
        expect(defined, `loading ${assetPath} must not register dfx-services`).toBeUndefined();
      } else {
        expect(
          isMissing || isHtml || !isUnexpectedRealAsset,
          `${assetPath}: status=${res.status()} content-type=${contentType} — expected missing widget asset or SPA HTML fallback`,
        ).toBe(true);
      }
    }

    // 3) Root of the running app is the normal SPA, still without the widget custom element.
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    const onRoot = await page.evaluate(() => customElements.get('dfx-services'));
    expect(onRoot).toBeUndefined();
    await expect(page.locator('body')).not.toBeEmpty();
    expect(pageErrors, `uncaught pageerror probing widget paths: ${pageErrors.join('; ')}`).toEqual([]);
  });
});

test.describe('Widget mode — frontend-widget build', () => {
  test('dfx-services custom element registers and mounts Main.widget', async ({ page }) => {
    await allowWidgetHost(page);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(() => undefined);

    const defined = await page.evaluate(() => typeof customElements.get('dfx-services'));
    expect(defined, 'customElements.get("dfx-services") must be a function').toBe('function');

    const dfxServices = page.locator('dfx-services');
    await expect(dfxServices).toHaveCount(1);

    const box = await dfxServices.boundingBox();
    const mountedBox = required(box, '<dfx-services> must have a bounding box');
    expect(mountedBox.width, 'rendered width > 0').toBeGreaterThan(0);
    expect(mountedBox.height, 'rendered height > 0').toBeGreaterThan(0);

    expect(pageErrors, `uncaught pageerror on widget mount: ${pageErrors.join('; ')}`).toEqual([]);
  });

  test('widget accepts lang/session/service attribute changes at runtime without crashing or navigating the host page', async ({
    page,
  }) => {
    await allowWidgetHost(page);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(() => undefined);

    const urlBefore = page.url();

    // Only the light-DOM attributes are externally observable with the shipped closed shadow root
    // (proven above). Even that is limited: App.tsx's `hasNavigatedHomeRef` only reads `params.service` on
    // the FIRST render and never re-navigates afterwards, so a `service` change after mount cannot
    // be proven to have any internal effect either from out here. What this test can honestly
    // assert: setting all three attributes after mount does not throw, does not navigate the host
    // page (MemoryRouter), and the widget stays mounted with a non-zero box. It intentionally does
    // NOT claim these attributes are "reactive" -- that would require reading rendered content
    // inside the closed shadow root, which Playwright cannot do without forceOpenShadowRoots.
    await page.evaluate(() => {
      const el = document.querySelector('dfx-services');
      if (!el) throw new Error('dfx-services host missing');
      el.setAttribute('service', 'sell');
      el.setAttribute('lang', 'de');
      el.setAttribute('session', 'e2e-widget-attr-smoke-session');
    });
    await page.waitForTimeout(1500);

    const serviceAttr = await page.evaluate(
      () => document.querySelector('dfx-services')?.getAttribute('service') ?? null,
    );
    expect(serviceAttr, 'service attribute must still be set on the host element').toBe('sell');

    const langAttr = await page.evaluate(() => document.querySelector('dfx-services')?.getAttribute('lang') ?? null);
    expect(langAttr, 'lang attribute must still be set on the host element').toBe('de');

    const sessionAttr = await page.evaluate(
      () => document.querySelector('dfx-services')?.getAttribute('session') ?? null,
    );
    expect(sessionAttr, 'session attribute must still be set on the host element').toBe(
      'e2e-widget-attr-smoke-session',
    );

    expect(page.url(), 'MemoryRouter must not change the browser URL').toBe(urlBefore);

    const dfxServices = page.locator('dfx-services');
    await expect(dfxServices).toHaveCount(1);
    const box = await dfxServices.boundingBox();
    const remountedBox = required(box, '<dfx-services> still mounted after attribute change');
    expect(remountedBox.width).toBeGreaterThan(0);
    expect(remountedBox.height).toBeGreaterThan(0);

    expect(pageErrors, `uncaught pageerror on attribute change: ${pageErrors.join('; ')}`).toEqual([]);
  });

  test('widget closed shadow tree renders without uncaught exceptions', async ({ page }) => {
    await allowWidgetHost(page);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(() => undefined);

    // Real component: shadowRoot is null from the outside (closed mode) — same as the synthetic proof.
    // Do not use `?? 'missing'` on shadowRoot itself: null is the success value for closed mode.
    const shadowRoot = await page.evaluate(() => {
      const el = document.querySelector('dfx-services');
      if (!el) return 'missing-host';
      return el.shadowRoot;
    });
    expect(shadowRoot, 'real dfx-services.shadowRoot is null (closed)').toBeNull();

    const dfxServices = page.locator('dfx-services');
    await expect(dfxServices).toHaveCount(1);
    const box = await dfxServices.boundingBox();
    const shadowBox = required(box, 'content renders inside closed shadow despite uninspectable tree');
    expect(shadowBox.width).toBeGreaterThan(0);
    expect(shadowBox.height).toBeGreaterThan(0);

    expect(pageErrors, `uncaught pageerror on closed-shadow widget: ${pageErrors.join('; ')}`).toEqual([]);
  });
});

/**
 * Records every API request the page sends with `Authorization: Bearer <jwt>`. The widget's
 * shadow tree is closed, so whether it runs logged in as that customer shows from the outside
 * in exactly two places: the requests it sends to the real API with the token, and the token
 * the SDK stores in the host page's localStorage.
 */
function recordBearerRequests(page: Page, jwt: string): () => Promise<string[]> {
  const pending: Promise<string | undefined>[] = [];
  page.on('request', (request) => {
    pending.push(
      request
        .allHeaders()
        .then((headers) => (headers.authorization === `Bearer ${jwt}` ? request.url() : undefined))
        .catch(() => undefined),
    );
  });
  return async () => (await Promise.all(pending)).filter((url): url is string => url !== undefined);
}

/** Replaces the host page's widget with a new `<dfx-services>` that carries only `attributes`. */
async function mountWidget(page: Page, attributes: Record<string, string>): Promise<void> {
  await page.evaluate((attrs) => {
    const container = document.getElementById('widget-container');
    if (!container) throw new Error('widget container missing');
    container.querySelector('dfx-services')?.remove();
    const widget = document.createElement('dfx-services');
    for (const [name, value] of Object.entries(attrs)) widget.setAttribute(name, value);
    container.appendChild(widget);
  }, attributes);
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  // The SDK reads the stored token and the user context loads the user in effects after the
  // mount; give a session that would be taken over the time to show up in requests.
  await page.waitForTimeout(3000);
}

test.describe('Widget mode — session comes only from the embedder (SEC-076)', () => {
  test.beforeEach(async ({ page }) => {
    await allowWidgetHost(page);
  });

  test('parameters an earlier widget or an older version stored on the host page do not set the wallet type', async ({
    page,
  }) => {
    const jwt = await signatureLogin(testWallet(0));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await settle(page);
    // what a version before the fix stored from a host URL `?redirect=/sell&type=Address`
    await page.evaluate(() => {
      window.localStorage.removeItem('dfx.srv.activeWallet');
      window.localStorage.setItem(
        'dfx.srv.queryParams',
        JSON.stringify({ redirect: '/sell', type: 'Address', mail: 'earlier-customer@example.com' }),
      );
    });

    const authorizedRequest = page.waitForRequest(
      async (request) => (await request.allHeaders()).authorization === `Bearer ${jwt}`,
      { timeout: 20000 },
    );
    // only `session`, as in the README example: no other attribute that a version before the fix would have stored
    // over the earlier parameters, so the stored ones were the only source of `redirect` and `type`
    await mountWidget(page, { session: jwt });
    await authorizedRequest;
    await settle(page);

    // with a session, the wallet context stores the parameter `type` as the active wallet
    expect(
      await page.evaluate(() => window.localStorage.getItem('dfx.srv.activeWallet')),
      'a stored type must not become the wallet type of the new widget',
    ).toBeNull();
    expect(
      await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams')),
      'the parameters an earlier widget stored must be removed',
    ).toBeNull();
  });
  test('a session, redirect and type in the host page URL do not log the widget in and stay in the host address', async ({
    page,
  }) => {
    const jwt = await signatureLogin(testWallet(0));
    const bearerRequests = recordBearerRequests(page, jwt);

    const hostQuery = `?session=${encodeURIComponent(jwt)}&redirect=%2Fsell&type=Address`;
    const hostUrl = new URL(`/${hostQuery}`, widgetUrl()).toString();
    await page.goto(hostUrl, { waitUntil: 'domcontentloaded' });
    await settle(page);

    expect(await bearerRequests(), 'no API request may carry the session from the host page URL').toEqual([]);
    expect(await authToken(page), 'the host page URL session must not be stored').toBeNull();
    expect(page.url(), 'the widget must not rewrite the host page address').toBe(hostUrl);
  });

  test('a session an earlier widget left in the host page storage does not survive a reload', async ({ page }) => {
    const jwt = await signatureLogin(testWallet(0));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await page.evaluate((token) => window.localStorage.setItem('dfx.authenticationToken', token), jwt);

    const bearerRequests = recordBearerRequests(page, jwt);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settle(page);

    expect(await bearerRequests(), 'no API request may carry the stored session of an earlier widget').toEqual([]);
    expect(await authToken(page), 'the stored session of an earlier widget must be removed').toBeNull();
  });

  test('a new widget with only an address and no signature does not take over the stored session', async ({ page }) => {
    const wallet = testWallet(0);
    const jwt = await signatureLogin(wallet);

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await settle(page);
    await page.evaluate((token) => window.localStorage.setItem('dfx.authenticationToken', token), jwt);

    const bearerRequests = recordBearerRequests(page, jwt);
    await mountWidget(page, { service: 'buy', address: wallet.address });
    await settle(page);

    expect(await bearerRequests(), 'partial credentials must leave the new widget logged out').toEqual([]);
    expect(await authToken(page), 'the stored session of the earlier widget must be removed').toBeNull();
  });

  test('a session the embedder sets as attribute logs the widget in', async ({ page }) => {
    const jwt = await signatureLogin(testWallet(0));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await settle(page);

    const authorizedRequest = page.waitForRequest(
      async (request) => (await request.allHeaders()).authorization === `Bearer ${jwt}`,
      { timeout: 20000 },
    );
    await mountWidget(page, { service: 'buy', session: jwt });

    await authorizedRequest;
    await page.waitForFunction((expected) => window.localStorage.getItem('dfx.authenticationToken') === expected, jwt, {
      timeout: 15000,
    });
    expect(page.url(), 'the widget must not rewrite the host page address').toBe(new URL('/', widgetUrl()).toString());
  });
});

// A partner embeds the widget with address and signature and the invitation of a referrer (`invite` attribute): the
// widget signs the new account up with the invitation wallet, and the API records the referrer's wallet invitation.
test.describe('Widget mode — invitation attribute', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('a widget with invite, address and signature signs the new account up as an invitation', async ({ page }) => {
    test.setTimeout(90000);
    await allowWidgetHost(page);

    const { referrer, walletName } = await createInvitationWallet('widget-invite-referrer');
    const visitor = ethers.Wallet.createRandom();
    const signature = await loginSignature({
      address: visitor.address,
      privateKey: visitor.privateKey,
      mnemonic: visitor.mnemonic.phrase,
    });

    const inviteRequests = recordRequests(page, ['/v1/auth/invite']);
    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(() => undefined);

    const signUp = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
    });
    // a fresh element, so the widget mounts with the attributes a partner page sets in its markup
    await page.evaluate(
      ({ address, signature, invite }) => {
        const widget = document.createElement('dfx-services');
        widget.setAttribute('address', address);
        widget.setAttribute('signature', signature);
        widget.setAttribute('invite', invite);
        const current = document.querySelector('dfx-services');
        if (current) current.replaceWith(widget);
        else document.body.appendChild(widget);
      },
      { address: visitor.address, signature, invite: walletName },
    );

    const response = await signUp;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [visitor.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    const sent = response.request().postDataJSON() as { address?: unknown; wallet?: unknown; inviteKey?: unknown };
    // The sign-up carries the visitor's address in every position of the invitation switches.
    expect(sent).toMatchObject({ address: visitor.address });
    // The DFX API's switches of the invitation (GET /v1/auth/invite/config), both recorded in every position (no early
    // return before pendingInvite).
    const { invitation, pending } = await followInviteSwitches();
    // invitation off: the widget reads no `invite` attribute; the sign-up names no invitation wallet and carries no
    // key, nothing reaches the invite routes (the read of their switches, GET /v1/auth/invite/config, is no invite), and
    // the account becomes no invitation.
    if (!invitation) {
      expect(sent.wallet).not.toBe(walletName);
      expect(sent.inviteKey).toBeUndefined();
      expect(
        inviteRequests.filter((request) => !request.endsWith('/v1/auth/invite/config')),
        'requests to the invite routes',
      ).toEqual([]);
      await expectNoWalletInvitation(user.userDataId);
      expect(await storedInviteKey(page)).toBeNull();
      return;
    }
    expect(sent).toMatchObject({ wallet: walletName });
    // pendingInvite: the sign-up waits for the key of the invite the widget handed to the DFX API and sends it;
    // while it is off the sign-up names the invitation wallet without a key, as before.
    if (pending) expect(sent.inviteKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    else expect(sent.inviteKey).toBeUndefined();
    await expectWalletInvitation(user.userDataId, referrer.userDataId);

    // pendingInvite of the DFX API on: a widget keeps the key of its pending invite in memory only and leaves the
    // host page's storage alone (SEC-076)
    expect(await storedInviteKey(page)).toBeNull();
    expect(await storedInvite(page)).toBeUndefined();
  });
});

test.describe('Widget mode — mail login by code', () => {
  const CODE_TEXT = 'We have sent you an email with a 6-digit code. Please enter it here to log in.';
  // Any six digits other than the mailed code; collides with a chance of one in a million.
  const WRONG_CODE = '000000';
  // The login redirect is built from the widget build's public URL (REACT_APP_PUBLIC_URL in
  // images/frontend-widget/Dockerfile), the frontend's origin that the API accepts (SERVICES_URL in
  // env/api.env). A login from /login without a redirect path returns to /buy (src/util/login-redirect.ts).
  const REDIRECT_URI = `${new URL(process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test').origin}/buy`;

  test('menu → Login → E-Mail requests a code; wrong code, resend and back run against the real API', async ({
    page,
  }) => {
    await forceOpenShadowRoots(page);
    await allowWidgetHost(page);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(widgetUrl(), { waitUntil: 'domcontentloaded' });

    const shadowRoot = await page.evaluate(() => document.querySelector('dfx-services')?.shadowRoot != null);
    expect(shadowRoot, 'forceOpenShadowRoots must make the widget root reachable').toBe(true);

    const widget = page.locator('dfx-services');
    await widget.getByRole('button', { name: 'Open menu' }).click({ timeout: 15000 });
    await widget.getByRole('button', { name: 'Login' }).click();
    await widget.locator('img[src*="mail"]').click();

    const mail = `e2e+widget-code-${randomBytes(4).toString('hex')}@example.invalid`;
    await widget.getByPlaceholder('example@mail.com').fill(mail);

    const codeRequest = page.waitForResponse(
      (res) => res.url().endsWith('/v1/auth/mail') && res.request().method() === 'POST',
    );
    await widget.getByRole('button', { name: 'Next' }).click();
    const requestBody = (await codeRequest).request().postDataJSON() as {
      mail: string;
      withCode?: boolean;
      redirectUri?: string;
    };
    expect(requestBody, 'the embedded app asks for a code instead of a link').toMatchObject({ mail, withCode: true });
    expect(requestBody.redirectUri, 'the login redirect is on the frontend origin the API accepts').toBe(REDIRECT_URI);
    expect((await codeRequest).ok(), 'the API accepts the code request').toBe(true);
    const { secret } = (await (await codeRequest).json()) as { secret: string };
    expect(secret, 'the API answers the code request with a secret').toBeTruthy();

    await expect(widget.getByText(CODE_TEXT, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(widget.getByPlaceholder('6-digit code')).toBeVisible();

    // The request reached the API's mail login: the account and its login mail exist.
    const userData = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [mail], 15000);
    await waitForRow(`SELECT id FROM notification WHERE "userDataId" = $1 AND context = 'Login'`, [userData.id], 15000);

    // Wrong code: the API rejects it (401) and the step asks again.
    await widget.getByPlaceholder('6-digit code').fill(WRONG_CODE);
    const exchange = page.waitForResponse(
      (res) => res.url().endsWith('/v1/auth/mail/code') && res.request().method() === 'POST',
    );
    await widget.getByRole('button', { name: 'Confirm' }).click();
    expect((await exchange).request().postDataJSON(), 'the typed code goes out with the request secret').toEqual({
      secret,
      code: WRONG_CODE,
    });
    expect((await exchange).status(), 'wrong code is rejected by the API').toBe(401);
    await expect(widget.getByText('The code is incorrect. Please check it and try again.')).toBeVisible();
    await expect(widget.getByPlaceholder('6-digit code')).toHaveValue('');

    // Resend: a new code request for the same address.
    const resend = page.waitForResponse(
      (res) => res.url().endsWith('/v1/auth/mail') && res.request().method() === 'POST',
    );
    await widget.getByRole('button', { name: 'Send new code' }).click();
    const resendResponse = await resend;
    expect(resendResponse.request().postDataJSON(), 'resend asks for a code for the same address').toMatchObject({
      mail,
      withCode: true,
    });
    expect(resendResponse.ok(), 'resend is accepted by the API').toBe(true);
    await expect(widget.getByText('We have sent you a new code.')).toBeVisible();
    await expect(widget.getByText('The code is incorrect. Please check it and try again.')).toHaveCount(0);

    // Back: the mail form returns with the address kept.
    // the header's back button carries the same accessible name; take the form's text button
    await widget
      .getByRole('button', { name: 'Back', exact: true })
      .filter({ hasText: /^Back$/ })
      .click();
    await expect(widget.getByPlaceholder('example@mail.com')).toHaveValue(mail);

    // No code was accepted, so no session exists.
    const token = await page.evaluate(() => localStorage.getItem('dfx.authenticationToken'));
    expect(token, 'no session without a correct code').toBeNull();

    expect(pageErrors, `uncaught pageerror in the mail-code flow: ${pageErrors.join('; ')}`).toEqual([]);
  });
});
