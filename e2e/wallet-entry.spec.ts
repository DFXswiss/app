import { expect, test, type Locator, type Page, type Route } from './visual/fixtures';
import { installPasskeyBrandAssets } from './helpers/passkey-brand-assets';
import { portfolioRoute } from './helpers/passkey-portfolio';
import { openDesk } from './helpers/passkey-spec';
// The open passkey session of the app (src/components/home/wallet/passkey-session.ts).
type OpenPasskeySession = { token: string; credentialId: string; bitcoinNetwork: 'mainnet' | 'testnet4' | 'regtest' };

type PasskeyWindow = {
  __dfxSetOpenPasskey?: (next: OpenPasskeySession | undefined) => void;
};

// A value jwt-decode cannot read is removed on boot. The expiry is in the future. The signature is not checked.
// The account claim makes the visual fixture a signed-in DFX session.
const ACCOUNT_TOKEN =
  'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJleHAiOjQxMDI0NDQ4MDAsImJsb2NrY2hhaW5zIjpbXSwiYWNjb3VudCI6N30.x';

const VISUAL_USER = {
  mail: 'user@example.com',
  language: { id: 2, name: 'English', symbol: 'EN' },
  kyc: { hash: '' },
  addresses: [],
};

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page, holdUser?: Promise<void>): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    // wallet-api launch configuration behind front-api: Bitcoin on-chain only, with its feature portfolioHistory on.
    if (request.method() === 'GET' && path === '/v1/wallet/config') {
      return fulfillJson(route, {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: { bitcoin: true, evm: false, spark: false },
        features: { portfolioHistory: true },
      });
    }
    // wallet-api with its fiatBalances switch off: the config above does not report it, so the desk neither asks for the
    // balances nor shows their section in these baselines; this answer only keeps such a request from going unanswered.
    if (request.method() === 'GET' && path === '/v1/wallet/fiat') {
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' }),
      });
    }
    // The pre-computed portfolio of the desk (wallet-api feature portfolioHistory): an account without a wallet.
    const portfolio = portfolioRoute(new URL(request.url()), request.method(), 'none');
    if (portfolio) {
      return route.fulfill({
        status: portfolio.status,
        contentType: 'application/json',
        body: JSON.stringify(portfolio.body),
      });
    }
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    // wallet-api's merged history is off here (403 WalletFeatureDisabled), so the desk keeps its Bitcoin history.
    if (path === '/v1/wallet/dfx-link' || path.startsWith('/v1/wallet/history')) {
      const refusal = { statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' };
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify(refusal) });
    }
    return fulfillJson(route, []);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const authorization = request.headers()['authorization'] ?? '';
    if (authorization.includes(ACCOUNT_TOKEN)) {
      if (request.method() === 'GET' && path === '/v2/user') {
        if (holdUser) await holdUser;
        return fulfillJson(route, VISUAL_USER);
      }
      return fulfillJson(route, []);
    }
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unauthorized' }),
    });
  });
}

async function stubPasskeyPlatform(page: Page, available = true): Promise<void> {
  await page.addInitScript((isAvailable) => {
    if (!isAvailable) {
      try {
        Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: undefined });
      } catch {
        const credentials = navigator.credentials;
        if (credentials) {
          Object.defineProperty(credentials, 'create', { configurable: true, value: undefined });
          Object.defineProperty(credentials, 'get', { configurable: true, value: undefined });
        }
      }
      return;
    }

    class PublicKeyCredential {
      static getClientCapabilities(): Promise<Record<string, boolean>> {
        return Promise.resolve({ 'extension:prf': true });
      }
    }
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: PublicKeyCredential });
  }, available);
}

// /wallet opens the passkey prompt by itself; here the device refuses it, as a dismissal or a browser that wants a click
// first does, and the wallet rests on the choice.
async function refusePrompt(page: Page): Promise<void> {
  await page.addInitScript(() => {
    navigator.credentials.get = (() =>
      Promise.reject(
        new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'),
      )) as CredentialsContainer['get'];
  });
  await page.route('**/v1/wallet/authenticate/begin', (route) =>
    fulfillJson(route, {
      challengeId: '11111111-1111-4111-8111-111111111111',
      challenge: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64url'),
      rpId: 'localhost',
      timeout: 600000,
    }),
  );
}

// Playwright freezes CSS animations on the first frame. That frame of this spinner has a
// one-unit dash, and the real circle is 30px on a full-page shot. The shot enlarges it,
// draws the track, and pins a visible arc.
async function showSpinnerStroke(page: Page): Promise<void> {
  await page.evaluate(() => {
    const svg = document.querySelector('svg[viewBox="0 0 66 66"]');
    if (!(svg instanceof SVGElement)) return;
    svg.style.setProperty('width', '96px', 'important');
    svg.style.setProperty('height', '96px', 'important');
    svg.style.setProperty('margin', '48px', 'important');
    svg.style.setProperty('display', 'block', 'important');
    const circles = Array.from(svg.querySelectorAll('circle'));
    const track = circles[0];
    const arc = circles.at(-1);
    if (track instanceof SVGElement) {
      track.style.setProperty('stroke', 'rgba(7, 36, 64, 0.25)', 'important');
    }
    if (!(arc instanceof SVGElement)) return;
    arc.style.setProperty('animation', 'none', 'important');
    arc.style.setProperty('stroke', '#F5516C', 'important');
    arc.style.setProperty('stroke-dasharray', '90, 174', 'important');
    arc.style.setProperty('stroke-dashoffset', '0', 'important');
  });
}

async function plantAccountToken(page: Page): Promise<void> {
  await page.addInitScript((token) => {
    window.localStorage.setItem('dfx.authenticationToken', token);
  }, ACCOUNT_TOKEN);
}

async function expectWalletAddress(page: Page): Promise<void> {
  await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
}

// The login layout clips inside overflow-auto. Expanding those nodes and growing the viewport is
// what makes each control fully visible instead of a 1280×720 crop.
async function shoot(
  page: Page,
  name: string,
  controls: Locator[],
  prepare?: (page: Page) => Promise<void>,
): Promise<void> {
  await page.evaluate(() => {
    const expanded: HTMLElement[] = [];
    const collect = (): HTMLElement[] =>
      Array.from(document.querySelectorAll('*')).filter(
        (node): node is HTMLElement => node instanceof HTMLElement && node.scrollHeight > node.clientHeight,
      );
    const expand = (nodes: HTMLElement[]): void => {
      for (const node of nodes) {
        node.style.overflow = 'visible';
        node.style.height = 'auto';
        node.style.maxHeight = 'none';
        expanded.push(node);
      }
    };
    expand(collect());
    expand(collect());
    window.scrollTo(0, 0);
    for (const node of expanded) node.scrollTop = 0;
  });
  const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  if (scrollHeight > 5000) throw new Error(`document scroll height ${scrollHeight} exceeds 5000`);
  await page.setViewportSize({ width: 1280, height: Math.max(720, scrollHeight) });
  await page.evaluate(() => window.scrollTo(0, 0));
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error(`viewport is missing before ${name}`);
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    if (control === undefined) throw new Error(`required control is missing (${name} #${index})`);
    const box = await control.boundingBox();
    if (box === null) throw new Error(`required control bounding box is null (${name} #${index})`);
    if (box.y < 0 || box.y + box.height > viewport.height) {
      throw new Error(
        `required control is outside the viewport (${name} #${index}): ` +
          `y=${box.y} height=${box.height} viewport=${viewport.height}`,
      );
    }
  }
  if (prepare) await prepare(page);
  // The header logo is the bundled `DFX` image on the standalone design and the remote `logo` image elsewhere.
  await page
    .locator('img[alt="DFX"], img[alt="logo"]')
    .evaluateAll((images: HTMLImageElement[]) => Promise.all(images.map((image) => image.decode())));
  await expect(page).toHaveScreenshot(name, { fullPage: true, animations: 'disabled' });
}

// CONTRIBUTING.md, "Navigation: the way back" (#2433): the way back of a sign-in step is the first element at the very
// top left of the sign-in card. Nothing of the card lies above it or to its left, the title stands beside it on the
// right without touching it, its touch target is 44px, its focus ring (the shell's 3px ring, drawn inside the button by
// wallet-design.css) lies inside the card's border, and the arrow stands at the card's left content edge. Measured in the
// browser, the ring with the button focused by the keyboard, so it holds the layout and not only the order of the
// elements.
async function expectWayBackAtTopLeft(page: Page, view: string): Promise<void> {
  // Focused by the keyboard (Tab to the next control and Shift+Tab back), so :focus-visible and its ring apply.
  const button = page.locator('.dfx-wallet-auth [data-testid=passkey-flow-back] > button');
  await button.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(button, view).toBeFocused();
  const problems = await page.locator('.dfx-wallet-auth').evaluate((card) => {
    const found: string[] = [];
    const backs = card.querySelectorAll('[data-testid=passkey-flow-back] > button');
    const back = backs[0];
    if (backs.length !== 1 || !(back instanceof HTMLElement)) return [`${backs.length} ways back in the card`];
    const box = back.getBoundingClientRect();
    if (Math.round(box.width) < 44 || Math.round(box.height) < 44)
      found.push(`touch target ${box.width}x${box.height}`);
    const frame = card.getBoundingClientRect();
    const border = getComputedStyle(card);
    const innerLeft = frame.left + parseFloat(border.borderLeftWidth);
    const innerTop = frame.top + parseFloat(border.borderTopWidth);
    // The ring of the focused button is exactly the shell's 3px ring, drawn inside the button (offset -3px); it reaches
    // its computed outline width plus its computed outline-offset beyond the button's box (nothing when drawn inside).
    const style = getComputedStyle(back);
    if (!back.matches(':focus-visible')) found.push('the way back is not focus-visible');
    if (style.outlineStyle === 'none') found.push('the way back has no focus ring');
    if (style.outlineWidth !== '3px') found.push(`focus ring width ${style.outlineWidth}, not 3px`);
    if (style.outlineOffset !== '-3px') found.push(`focus ring offset ${style.outlineOffset}, not -3px`);
    const ring = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    if (!Number.isFinite(ring)) found.push(`focus ring ${style.outlineWidth} / ${style.outlineOffset}`);
    if (box.left - ring < innerLeft - 0.5)
      found.push(`focus ring at ${box.left - ring}, card border ends at ${innerLeft}`);
    if (box.top - ring < innerTop - 0.5) found.push(`focus ring at ${box.top - ring}, card border ends at ${innerTop}`);
    const describe = (node: Element): string =>
      `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}${
        typeof node.className === 'string' && node.className ? `.${node.className.trim().split(/\s+/)[0]}` : ''
      }`;
    for (const node of Array.from(card.querySelectorAll('*'))) {
      if (node.contains(back) || back.contains(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || getComputedStyle(node).visibility === 'hidden') continue;
      if (rect.top < box.top - 0.5) found.push(`${describe(node)} above the way back (${rect.top} < ${box.top})`);
      const beside = rect.top < box.bottom - 0.5 && rect.bottom > box.top + 0.5;
      if (beside && rect.left < box.left - 0.5) found.push(`${describe(node)} left of the way back`);
      if (beside && rect.left < box.right - 0.5 && rect.right > box.left + 0.5) {
        found.push(`${describe(node)} overlaps the way back`);
      }
    }
    // The title beside the way back: its first line (the first client rect of a Range over its text, also when the title
    // wraps) meets the button vertically and starts to its right, so a title moved entirely below the arrow fails.
    const title = card.querySelector('#dfx-wallet-auth-title');
    if (!(title instanceof HTMLElement) || !title.textContent?.trim()) found.push('card title missing');
    else {
      const range = document.createRange();
      range.selectNodeContents(title);
      const line = Array.from(range.getClientRects()).find((rect) => rect.width > 0 && rect.height > 0);
      range.detach();
      if (line === undefined) found.push('title has no rendered line');
      else {
        if (!(line.top < box.bottom - 0.5 && line.bottom > box.top + 0.5))
          found.push(
            `title's first line (${line.top}-${line.bottom}) not beside the way back (${box.top}-${box.bottom})`,
          );
        if (line.left < box.right - 0.5)
          found.push(`title's first line starts at ${line.left}, way back ends at ${box.right}`);
      }
    }
    const arrow = back.querySelector('svg')?.getBoundingClientRect();
    const content = card.querySelector('.dfx-wallet-auth-content')?.getBoundingClientRect();
    if (arrow === undefined || content === undefined) found.push('arrow or card content missing');
    else if (Math.abs(arrow.left - content.left) > 1)
      found.push(`arrow at ${arrow.left}, content edge at ${content.left}`);
    return found;
  });
  expect(problems, view).toEqual([]);
  await button.blur();
}

test.describe('/wallet sign-in: the way back at the very top left of the card', () => {
  test.beforeEach(async ({ context }) => {
    await installPasskeyBrandAssets(context);
  });

  for (const width of [390, 1280]) {
    test(`login card, error card and choice at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPasskeyPlatform(page);
      await installRoutes(page);
      // a wallet page below /wallet opens no prompt by itself: it rests on the login card
      await page.goto('/wallet/receive?lang=en');
      await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
      await expectWayBackAtTopLeft(page, `login card at ${width}px`);

      // the mocked wallet-api answers no login options to the sign-in /wallet starts by itself: the error card, whose
      // way back returns to the choice
      await page.goto('/wallet?lang=en');
      await expect(page.getByRole('alert')).toBeVisible();
      const back = page.getByRole('button', { name: 'Back', exact: true });
      await expect(back).toBeVisible();
      await expectWayBackAtTopLeft(page, `error card at ${width}px`);

      await back.click();
      await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
      await expectWayBackAtTopLeft(page, `choice at ${width}px`);
    });

    test(`blocked platform at ${width}px, also with the German title`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPasskeyPlatform(page, false);
      await installRoutes(page);
      await page.goto('/wallet?lang=en');
      await expect(page.getByText('This browser has no passkey support')).toBeVisible();
      await expectWayBackAtTopLeft(page, `blocked platform at ${width}px`);

      await page.goto('/wallet?lang=de');
      await expect(page.getByTestId('passkey-flow-back').getByRole('button')).toBeVisible();
      await expect(page.locator('#dfx-wallet-auth-title')).toHaveText('Verbinde Deine Wallet');
      await expectWayBackAtTopLeft(page, `blocked platform in German at ${width}px`);
    });

    // The longest translation of the card's title (src/translations/languages/*.json, "Connect your wallet" and
    // "Log in to DFX"): the French one, which wraps beside the arrow on a phone.
    test(`login card with the longest title (French) at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPasskeyPlatform(page);
      await installRoutes(page);
      // a wallet page below /wallet rests on the login card (/wallet opens the passkey prompt by itself)
      await page.goto('/wallet/receive?lang=fr');
      await expect(page.locator('#dfx-wallet-auth-title')).toHaveText('Connectez votre portefeuille');
      await expect(page.getByTestId('passkey-login-card')).toBeVisible();
      await expect(page.getByTestId('passkey-flow-back').getByRole('button')).toBeVisible();
      await expectWayBackAtTopLeft(page, `login card in French at ${width}px`);
    });

    // The mocks of this spec answer no login options, so these steps come from the desk mocks of
    // e2e/helpers/passkey-spec.ts, which passkey-login.spec.ts reaches them with: their device refuses the prompt
    // /wallet opens by itself, as it came without a click, and the screen rests on the choice, which leads out of the
    // wallet.
    test(`choice after a refused prompt and welcome step at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openDesk(page, 'unlocked');
      await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
      await expect(
        page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back to DFX', exact: true }),
      ).toBeVisible();
      await expectWayBackAtTopLeft(page, `choice after a refused prompt at ${width}px`);

      await page.getByRole('button', { name: 'Create a new wallet' }).click();
      await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
      await expect(page.getByTestId('passkey-flow-back').getByRole('button')).toBeVisible();
      await expectWayBackAtTopLeft(page, `welcome step at ${width}px`);
    });
  }
});

test.describe('/wallet passkey entry', () => {
  test.beforeEach(async ({ context }) => {
    await installPasskeyBrandAssets(context);
  });

  test('shows a spinner while the signed-in user is still loading', async ({ page }) => {
    let release = (): void => undefined;
    const holdUser = new Promise<void>((resolve) => {
      release = resolve;
    });
    await plantAccountToken(page);
    await installRoutes(page, holdUser);
    await page.goto('/wallet?lang=en');

    const spinner = page.locator('svg[viewBox="0 0 66 66"]');
    await expect(spinner).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expectWalletAddress(page);
    await shoot(page, 'wallet-entry-loading.png', [spinner], showSpinnerStroke);
    release();
  });

  test('shows the disabled placeholder when this browser has no passkeys', async ({ page }) => {
    await stubPasskeyPlatform(page, false);
    await installRoutes(page);
    await page.goto('/wallet?lang=en');

    const notice = page.getByText('This browser has no passkey support');
    await expect(notice).toBeVisible();
    // On a wallet page Close would only start the wallet over on this same notice, so it is not offered; the way back
    // at the top left leads to the start of DFX (no page the customer cannot get out of: a decision of 2026-12-15 under
    // the owner's mandate, reversible by the owner).
    await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back to DFX' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Passkey' })).toHaveCount(0);
    await expect(page.getByText('Passkey login arrives with the wallet beta')).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expectWalletAddress(page);
    await shoot(page, 'wallet-entry-blocked.png', [notice]);
  });

  test('shows the choice after a refused prompt without leaving /wallet', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    await refusePrompt(page);
    await page.goto('/wallet?lang=en');

    const heading = page.getByText('Do you already have a DFX Web Wallet?');
    const login = page.getByRole('button', { name: 'Log in with existing wallet' });
    await expect(heading).toBeVisible();
    await expect(login).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create passkey' })).toHaveCount(0);
    await expectWalletAddress(page);
    await page.getByTestId('passkey-choice-card').evaluate(async (card) => {
      const match = getComputedStyle(card).backgroundImage.match(/url\("([^"]+)"\)/);
      if (!match) throw new Error('Missing Passkey choice card background image');
      const background = new Image();
      background.src = match[1];
      await background.decode();
    });
    await shoot(page, 'wallet-entry-signed-out.png', [heading, login]);
  });

  test('shows the passkey wallet on /wallet without the header while a DFX session is signed in', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await plantAccountToken(page);
    await installRoutes(page);
    await refusePrompt(page);
    await page.goto('/wallet?lang=en');
    // A DFX session that existed when /wallet opened shows the choice of the passkey sign-in, without the main app's header: the
    // wallet is a product of its own, no logo link to / and no menu.
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
    await expect(page.locator('a[href="/"]')).toHaveCount(0);
    await page.waitForFunction(() => typeof (window as unknown as PasskeyWindow).__dfxSetOpenPasskey === 'function');
    await page.evaluate(() => {
      // A wallet-api session without a key ring: the desk renders, loads no account and derives nothing.
      (window as unknown as PasskeyWindow).__dfxSetOpenPasskey?.({
        token: 'handbook-wallet-token',
        credentialId: 'handbook-credential',
        bitcoinNetwork: 'regtest',
      });
    });
    const settings = page.getByRole('button', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await expect(page.getByRole('img', { name: 'DFX' })).toHaveCount(0);
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toHaveCount(0);
    await expectWalletAddress(page);
    // shoot measures the height of the page: the assets and the line of the folded history must be there before.
    await expect(page.getByText('No assets yet', { exact: true })).toBeVisible();
    const history = page.getByRole('region', { name: 'History' });
    await expect(history.getByRole('button', { name: 'History', exact: true })).toBeVisible();
    await shoot(page, 'wallet-entry-signed-in-passkey.png', [settings]);
  });

  // The wallet page shows no app header: a sign-in card has its way back at the top left and returns in place to the
  // card the wallet rests on (CONTRIBUTING.md, "Navigation: the way back"). Here the sign-in /wallet starts by itself
  // fails (the mocked wallet-api answers no login options), which shows the error card; the wallet rests on the choice.
  test('shows the way back at the top left of a sign-in card on /wallet and returns to the choice', async ({
    page,
  }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    await page.goto('/wallet?lang=en');

    const card = page.getByRole('alert');
    const back = page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back' });
    await expect(card).toHaveText('Something went wrong. Your bitcoin is safe. Please try again.');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(back).toBeVisible();
    await expectWalletAddress(page);
    await shoot(page, 'wallet-entry-sign-in-card-back.png', [back, card]);

    await back.click();
    await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
    // The choice's one control at the top left is "Back to DFX" (no page the customer cannot get out of: a decision
    // of 2026-12-15 under the owner's mandate, reversible by the owner), the second step out of the wallet.
    const choiceBack = page.getByTestId('passkey-flow-back');
    await expect(choiceBack.getByRole('button')).toHaveCount(1);
    await expect(choiceBack.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expectWalletAddress(page);
  });

  test('shows the choice after a refused prompt also when a DFX session is already signed in', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await plantAccountToken(page);
    await installRoutes(page);
    await refusePrompt(page);
    await page.goto('/wallet?lang=en');

    const heading = page.getByText('Do you already have a DFX Web Wallet?');
    const login = page.getByRole('button', { name: 'Log in with existing wallet' });
    await expect(heading).toBeVisible();
    await expect(login).toBeVisible();
    await expect(page.locator('img[src*="/kaufen_"]')).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expectWalletAddress(page);
    await shoot(page, 'wallet-entry-signed-in.png', [heading, login]);
  });
});
