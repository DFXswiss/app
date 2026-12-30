import { expect, imagesLoaded, test, type Locator, type Page } from './visual/fixtures';
import { installDeskAuthenticator } from './passkey-desk-authenticator';
import {
  ADD_WALLET_PAGE,
  backToSettings,
  confirmWordsPoints,
  DESK_CHALLENGE,
  expectButtonsFollowContent,
  expectRevealedRecoveryWords,
  fulfillJson,
  holdPasskeyPlatform,
  installLoginRoutes,
  installPasskeySpecHooks,
  installRegisterErrorRoutes,
  loginCardShown,
  openDesk,
  openDeskDirectly,
  openPasskeyLoginDirectly,
  openPasskeyLoginFromTile,
  openWalletPage,
  openRevoke,
  openWalletLogin,
  openSettings,
  openSettingsAtRest,
  passkeyPromptsOfTab,
  repaintVisibleStage,
  registerThroughGuidance,
  registerUnlockedDesk,
  shoot,
  stubPasskeyPlatform,
  uncoverWords,
  waitForPlatform,
} from './helpers/passkey-spec';
import { openSettingsGroup } from './helpers/passkey-wallet';

// Every test opens its own page with its own routes, so the tests of this file spread over the workers and the
// CI shards instead of running one after another in one worker (a render shard timed out on them).
test.describe.configure({ mode: 'parallel' });

installPasskeySpecHooks();

// The sign-in card in each language: its heading, which proves the page is translated, and the name of the passkey tile.
const LOGIN_CARDS = {
  en: { agent: 'Key pair (suitable for AI agents)', heading: 'Log in to DFX', tile: 'Passkey' },
  de: { agent: 'Schlüsselpaar (für KI-Agenten geeignet)', heading: 'Bei DFX anmelden', tile: 'Passkey' },
  fr: { agent: 'Paire de clés (adaptée aux agents IA)', heading: 'Se connecter à DFX', tile: 'Clé d’accès' },
  it: { agent: 'Coppia di chiavi (adatta agli agenti IA)', heading: 'Accedere a DFX', tile: 'Passkey' },
} as const;
type LoginLanguage = keyof typeof LOGIN_CARDS;

// Opens /login with the passkey tile in a language and waits for the card's translated heading and the page's fonts.
async function openLoginCard(page: Page, lang: LoginLanguage): Promise<void> {
  await page.goto(`/login?feature=Passkey&lang=${lang}`);
  await expect(page.locator('#dfx-wallet-auth-title')).toHaveText(LOGIN_CARDS[lang].heading);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

// Horizontal overflow of the document and of the layout's scroll box, which can scroll sideways on its own.
async function horizontalOverflow(page: Page): Promise<{ document: number; scrollBox: number }> {
  return page.evaluate(() => {
    const box = document.querySelector('.dfx-wallet-scroll');
    return {
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scrollBox: box ? box.scrollWidth - box.clientWidth : -1,
    };
  });
}

// The third tile of the sign-in card: its name in the card's language with the blue passkey line icon in the same field
// as the signs of Crypto wallet and Email, its name in full and no horizontal scroll bar.
async function expectPasskeyLoginTile(page: Page, lang: LoginLanguage): Promise<Locator> {
  const tiles = page.locator('.dfx-wallet-auth-choices > button');
  await expect(tiles).toHaveCount(4);
  const agentTile = tiles.nth(3);
  await expect(agentTile).toHaveAttribute('data-dfx-tile', 'login-with-agent');
  await expect(agentTile).toHaveAccessibleName(LOGIN_CARDS[lang].agent);
  await expect(agentTile.locator('img')).toHaveAttribute('src', '/images/wallets/ai-agent.svg');
  const passkeyTile = tiles.nth(2);
  await expect(passkeyTile).toHaveAttribute('data-dfx-tile', 'login-with-passkey');
  await expect(passkeyTile).toHaveAccessibleName(new RegExp(`^${LOGIN_CARDS[lang].tile}$`));
  await expect(passkeyTile.locator('img')).toHaveCount(0);
  const glyph = passkeyTile.locator('.dfx-wallet-auth-choice-icon > svg.dfx-wallet-auth-choice-glyph');
  await expect(glyph).toBeVisible();
  const wallet = tiles.nth(0).locator('.dfx-wallet-auth-choice-fallback-icon svg');
  const [glyphStyle, walletColor] = await Promise.all([
    glyph.evaluate((node) => {
      const style = getComputedStyle(node);
      return { color: style.color, fill: style.fill, width: style.width, height: style.height };
    }),
    wallet.evaluate((node) => getComputedStyle(node).color),
  ]);
  expect(glyphStyle).toEqual({ color: walletColor, fill: 'none', width: '24px', height: '24px' });
  const label = passkeyTile.locator('.dfx-wallet-auth-choice-label strong');
  // A hidden label keeps its text and measures 0 everywhere, so it must be visible before it is measured.
  await expect(label).toBeVisible();
  expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await horizontalOverflow(page)).toEqual({ document: 0, scrollBox: 0 });
  return passkeyTile;
}

// Before a shot of the sign-in card: every picture of the page loaded, the DFX logo of the header really drawn
// (`complete` is also true after a failed load). The tile no longer has a picture to wait for, and the logo arrives
// after the first paint.
async function expectPicturesLoaded(page: Page): Promise<void> {
  await imagesLoaded(page);
  const logo = page.locator('a.dfx-wallet-logo img');
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
}

test.describe('Passkey login', () => {
  // English and French have a shot each (desktop and phone); German and Italian show the same name as English.
  for (const { lang, suffix, title } of [
    { lang: 'en', suffix: '', title: '' },
    { lang: 'fr', suffix: '-fr', title: ' in French' },
  ] as const) {
    test(`shows the name and icon of the passkey tile${title}`, async ({ page }) => {
      await installLoginRoutes(page);
      await openLoginCard(page, lang);
      const passkeyTile = await expectPasskeyLoginTile(page, lang);
      await expectPicturesLoaded(page);
      await shoot(page, `passkey-login-tiles${suffix}.png`, [passkeyTile]);
    });

    test(`shows the passkey tile at phone width${title}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installLoginRoutes(page);
      await openLoginCard(page, lang);
      await expectPasskeyLoginTile(page, lang);
      await expectPicturesLoaded(page);
      await expect(page).toHaveScreenshot(`passkey-login-tiles${suffix}-phone.png`, { fullPage: true });
    });
  }

  test('shows the whole names of the passkey and key pair tiles at 320 px in every language', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await installLoginRoutes(page);
    for (const lang of ['de', 'en', 'fr', 'it'] as const) {
      await openLoginCard(page, lang);
      const label = page.locator('[data-dfx-tile="login-with-passkey"] .dfx-wallet-auth-choice-label strong');
      await expect(label).toHaveText(new RegExp(`^${LOGIN_CARDS[lang].tile}$`));
      await expect(label, lang).toBeVisible();
      // Never cut with an ellipsis, and no sideways scrolling of the page or of the layout's scroll box.
      expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth), lang).toBe(true);
      // The longer name of the key pair tile wraps: every line stands inside its label.
      const keyPairLabel = page.locator('[data-dfx-tile="login-with-agent"] .dfx-wallet-auth-choice-label strong');
      await expect(keyPairLabel).toHaveText(LOGIN_CARDS[lang].agent);
      await expect(keyPairLabel, lang).toBeVisible();
      expect(
        await keyPairLabel.evaluate(
          (node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight,
        ),
        lang,
      ).toBe(true);
      expect(await horizontalOverflow(page), lang).toEqual({ document: 0, scrollBox: 0 });
    }
  });

  // The catalog of the browser's language loads first, the one of the link's language after it: the card must still
  // end in the link's language, with no further step of the visitor.
  test.describe('in a German browser', () => {
    test.use({ locale: 'de-CH' });

    test('shows the sign-in card in French for ?lang=fr', async ({ page }) => {
      await installLoginRoutes(page);
      await openLoginCard(page, 'fr');
      await expectPasskeyLoginTile(page, 'fr');
      expect(await page.evaluate(() => navigator.language)).toBe('de-CH');
    });
  });

  // The login card of a wallet page other than /wallet, which opens the prompt by itself (below).
  test('shows the login card of a wallet page when this browser can use passkeys', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await installLoginRoutes(page);
    await page.goto('/wallet/receive?feature=Passkey&lang=en');
    await waitForPlatform(page);
    await expect(page.getByText('This browser has no passkey support')).toHaveCount(0);
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-available.png', { fullPage: true });
  });

  // A visitor without a passkey: the prompt /wallet opens by itself ends on the choice, which offers a new wallet; no
  // further passkey prompt opens before Create wallet of the welcome step.
  test('creates a new wallet from the choice without a further passkey prompt before it', async ({ page }) => {
    await openDeskDirectly(page, 'refused');
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(1);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
    // Back returns to the choice, with both ways.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(1);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    expect(await loginCardShown(page)).toBe(false);
  });

  test('opens the passkey placeholder when this browser has no passkeys', async ({ page }) => {
    await stubPasskeyPlatform(page, false);
    await openWalletPage(page);
    await expect(page.getByText('This browser has no passkey support')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Passkey' })).toHaveCount(0);
    // /wallet has no header: the view's own way back at the top left leads to DFX, no Close at
    // the bottom.
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-blocked.png', { fullPage: true });
    await page.getByRole('button', { name: 'Back to DFX', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
  });

  test('shows the preparing card while the platform check is open', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await holdPasskeyPlatform(page);
    await openWalletPage(page);
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    // On /wallet no Close at the bottom; nothing runs yet, so the way back at the top left leads to DFX.
    await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    const originalViewport = page.viewportSize();
    if (originalViewport === null) throw new Error('passkey visual test requires a viewport');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Connect your wallet', exact: true })).toBeInViewport();
    await expect(page.locator('.dfx-wallet-auth-content')).toBeInViewport();
    await page.setViewportSize(originalViewport);
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await expect(page).toHaveScreenshot('passkey-login-preparing.png', { fullPage: true });
  });

  // The wallet starts the ceremony itself: this view follows the opening of /wallet without a Log in.
  test('shows the preparing card with Cancel while the login ceremony runs', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      const credentials = navigator.credentials;
      if (credentials) credentials.get = (() => new Promise(() => undefined)) as CredentialsContainer['get'];
    });
    await installLoginRoutes(page);
    await page.route('**/v1/wallet/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
      return fulfillJson(route, []);
    });
    await page.goto('/wallet?feature=Passkey&lang=en');
    await waitForPlatform(page);
    // A ceremony runs: Cancel at the bottom ends it, and the top left has no way out of /wallet.
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await expect(page).toHaveScreenshot('passkey-login-preparing-ceremony.png', { fullPage: true });
  });

  test('shows the register error on the form', async ({ page }) => {
    await installDeskAuthenticator(page, true, true);
    await installLoginRoutes(page);
    await installRegisterErrorRoutes(page);
    await openWalletLogin(page);
    await waitForPlatform(page);
    await registerThroughGuidance(page);
    const sentence = page.getByText('Something went wrong. Your bitcoin is safe. Please try again.', { exact: true });
    await expect(sentence).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    // Try again already creates the wallet again; the error card of a registration has no second way to it.
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-error.png', { fullPage: true });
  });

  test('shows the sentence when the passkey cannot hold a wallet', async ({ page }) => {
    await installDeskAuthenticator(page, false, true);
    await installLoginRoutes(page);
    await installRegisterErrorRoutes(page);
    await openWalletLogin(page);
    await waitForPlatform(page);
    await registerThroughGuidance(page);
    const sentence = page.getByText('This passkey cannot hold a wallet on this device.', { exact: true });
    await expect(sentence).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
    await expect(
      page.getByText('Something went wrong. Your bitcoin is safe. Please try again.', { exact: true }),
    ).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-prf.png', { fullPage: true });
  });

  // M-14: a failure with a known cause names it instead of the general sentence, and never the raw answer.
  for (const [name, status, contentType, body, sentence] of [
    [
      'passkey-login-unreachable.png',
      502,
      'text/html',
      '<html>Bad Gateway</html>',
      'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.',
    ],
    [
      'passkey-login-rate-limited.png',
      429,
      'application/json',
      JSON.stringify({ statusCode: 429, code: 'ChallengeRateLimited', message: 'ChallengeRateLimited' }),
      'Too many attempts in a short time. Please wait a few minutes and try again.',
    ],
  ] as const) {
    test(`shows the sentence for a refused register (${status})`, async ({ page }) => {
      await installDeskAuthenticator(page, true, true);
      await installLoginRoutes(page);
      await page.route('**/v1/wallet/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        // The first login is dismissed on the device, which leads to the choice of the entry.
        if (route.request().method() === 'POST' && path.endsWith('/authenticate/begin')) {
          return fulfillJson(route, DESK_CHALLENGE);
        }
        if (route.request().method() === 'POST' && path.endsWith('/register/begin')) {
          return route.fulfill({ status, contentType, body });
        }
        return fulfillJson(route, []);
      });
      await openWalletLogin(page);
      await waitForPlatform(page);
      await registerThroughGuidance(page);
      await expect(page.getByText(sentence, { exact: true })).toBeVisible();
      await expect(page.getByText('ChallengeRateLimited')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page).toHaveScreenshot(name, { fullPage: true });
    });
  }

  test('returns to the form when starting another ceremony', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Use another passkey' }).click();
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-another.png', { fullPage: true });
  });

  // M-07, decision E-07: 15 minutes without activity lock the wallet. The page clock runs the 30-second
  // check of the idle lock forward; the login form then says why and offers Unlock.
  test('locks the wallet after 15 minutes without activity and offers Unlock', async ({ page }) => {
    await page.clock.install();
    await registerUnlockedDesk(page);
    await page.clock.runFor('15:30');
    await expect(
      page.getByText('Your wallet was locked after 15 minutes without activity.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-locked-idle.png', { fullPage: true });
  });

  // Activity starts the 15 minutes again; a hidden tab is not locked while hidden (browsers slow its timers)
  // but as soon as it shows again.
  test('keeps a used wallet open and locks a hidden one when it shows again', async ({ page }) => {
    await page.clock.install();
    await registerUnlockedDesk(page);
    const settings = page.getByRole('button', { name: 'Settings' });
    await page.clock.runFor('14:00');
    await page.keyboard.press('Shift');
    await page.clock.runFor('14:00');
    await expect(settings).toBeVisible();

    const setVisibility = (state: 'hidden' | 'visible') =>
      page.evaluate((next) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    await setVisibility('hidden');
    await page.clock.runFor('16:00');
    await expect(settings).toBeVisible();
    await setVisibility('visible');
    await expect(
      page.getByText('Your wallet was locked after 15 minutes without activity.', { exact: true }),
    ).toBeVisible();
  });

  test('signs out from the settings', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-signed-out.png', { fullPage: true });
  });

  // One open wallet per browser: a second tab asks for no passkey while the first holds the wallet and offers
  // "Use here"; taking it over opens it there and locks the first tab, which says so. The second tab claims the tab
  // already for the restore of a reload (walletReload, on in test.json), so the view shows without a click.
  test('keeps the wallet open in one tab only', async ({ page, context }) => {
    await registerUnlockedDesk(page);
    const second = await context.newPage();
    await openDesk(second, 'unlocked');
    await expect(second.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible();
    await expect(second.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    // no Close of its own: Back at the top left returns to the login card and leaves the wallet to the other tab
    // (decision of 2026-12-15 under the owner's mandate, reversible by the owner: the navigation rule of the sign-in
    // wins on this view)
    await expect(second.getByRole('button', { name: 'Close' })).toHaveCount(0);
    const back = second.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back', exact: true });
    await expect(back).toBeVisible();
    await expect(second.getByRole('button', { name: 'Back to DFX', exact: true })).toHaveCount(0);
    await expect(second).toHaveScreenshot('passkey-login-elsewhere.png', { fullPage: true });
    await second.getByRole('button', { name: 'Use here' }).click();
    await expect(second.getByRole('button', { name: 'Settings' })).toBeVisible();
    await page.bringToFront();
    await expect(page.getByText('Your wallet was opened in another tab.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-locked-other-tab.png', { fullPage: true });
  });

  test('shows the revoked sentence after revoking with the passkey', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openRevoke(page);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page
      .getByRole('region', { name: 'Block passkey', exact: true })
      .getByRole('button', { name: 'Block passkey', exact: true })
      .click();
    const sentence = page.getByText('The DFX Web Wallet was revoked.', { exact: true });
    await expect(sentence).toBeVisible();
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-revoked.png', { fullPage: true });
  });

  test('shows the failed sign-in', async ({ page }) => {
    await openDesk(page, 'locked');
    await page.getByRole('button', { name: 'Log in' }).click();
    const sentence = page.getByText(
      'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.',
      { exact: true },
    );
    const heading = page.getByText('Log in with your passkey');
    const login = page.getByRole('button', { name: 'Log in' });
    await expect(sentence).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(login).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-failed.png', { fullPage: true });
  });

  test('shows the account choice after the dismissed prompt of /wallet', async ({ page }) => {
    await openDesk(page, 'unlocked');
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-choice.png', { fullPage: true });
    // The wallet rests on the choice, no login card is behind it: its one way back leads out of the wallet.
    const back = page.getByTestId('passkey-flow-back');
    await expect(back.getByRole('button')).toHaveCount(1);
    await back.getByRole('button', { name: 'Back to DFX', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
  });

  // A wallet page other than /wallet opens no prompt by itself: after a Log in of its login card the choice returns to
  // that card in place (the navigation rule of the sign-in, decision of 2026-12-15 under the owner's mandate, reversible
  // by the owner), and the card's "Back to DFX" is the second step out of the wallet.
  test('returns from the choice to the login card it was opened from', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await page.goto('/wallet/receive?feature=Passkey&lang=en');
    await expect(page.getByTestId('passkey-login-card')).toBeVisible();
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    const back = page.getByTestId('passkey-flow-back');
    await expect(back.getByRole('button', { name: 'Back to DFX', exact: true })).toHaveCount(0);
    await back.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByTestId('passkey-choice-card')).toHaveCount(0);
    await expect(page.getByTestId('passkey-login-card')).toBeVisible();
    await page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back to DFX', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
  });

  test('shows the welcome step with the editable wallet name before the passkey prompt', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    // 09:05 in the browser's time zone (Europe/Zurich, UTC+1 in November), whatever the runner's zone is.
    await page.clock.setFixedTime(new Date('2026-11-28T08:05:00Z'));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
    await expect(page.getByLabel('Wallet name')).toHaveValue('DFX Web Wallet 2026-11-28 09:05');
    // Self-custody as plain text and a help link (M-22); nothing to tick before Create wallet.
    await expect(page.getByTestId('passkey-welcome-custody')).toContainText('You alone hold your bitcoin.');
    await expect(
      page.getByRole('link', { name: 'How to open your wallet with your 12 words, without DFX' }),
    ).toHaveAttribute('href', 'https://docs.dfx.swiss/en/wallet-exit.html');
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-welcome.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('   ');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('alert')).toHaveText('Please enter a wallet name.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-invalid.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('a'.repeat(65));
    await expect(page.getByRole('alert')).toHaveText('The wallet name can have at most 64 characters.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-too-long.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('🔑'.repeat(22));
    await expect(page.getByRole('alert')).toHaveText(
      'The wallet name is too long. Use fewer special characters or emoji.',
    );
    await expect(page).toHaveScreenshot('passkey-login-welcome-bytes.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('DFX\u0007Wallet');
    await expect(page.getByRole('alert')).toHaveText('The wallet name cannot contain control characters.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-control.png', { fullPage: true });
  });

  test('shows the account choice and the welcome step on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesk(page, 'unlocked', true);
    // 09:05 in the browser's time zone (Europe/Zurich, UTC+1 in November), whatever the runner's zone is.
    await page.clock.setFixedTime(new Date('2026-11-28T08:05:00Z'));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await expectButtonsFollowContent(page);
    await expect(page).toHaveScreenshot('passkey-login-choice-phone.png');
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
    await expect(page.getByLabel('Wallet name')).toHaveValue('DFX Web Wallet 2026-11-28 09:05');
    await expectButtonsFollowContent(page);
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-welcome-phone.png');
  });

  test('shows the create screen while the new passkey is being saved', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openDesk(page, 'unlocked', true);
    // 09:05 in the browser's time zone (Europe/Zurich, UTC+1 in November), whatever the runner's zone is.
    await page.clock.setFixedTime(new Date('2026-11-28T08:05:00Z'));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
    await page.evaluate(() => {
      const credentials = navigator.credentials;
      if (!credentials) throw new Error('navigator.credentials is missing');
      credentials.create = (() => new Promise(() => undefined)) as CredentialsContainer['create'];
    });
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Creating your wallet' })).toBeVisible();
    await expect(page.getByTestId('passkey-creating-card')).toContainText('DFX Web Wallet 2026-11-28 09:05');
    await expect(page.getByRole('status')).toHaveText(
      'Your browser now asks you to save the passkey. Confirm it with your fingerprint, face or device PIN.',
    );
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-creating.png', { fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-creating-phone.png');
  });

  test('shows the unknown passkey card when authenticate finish is unknown', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      const get = () =>
        Promise.resolve({
          id: 'cred',
          rawId: new Uint8Array(8).buffer,
          type: 'public-key',
          response: {
            clientDataJSON: new Uint8Array([1]).buffer,
            authenticatorData: new Uint8Array(37).buffer,
            signature: new Uint8Array([1]).buffer,
            userHandle: new Uint8Array([1]).buffer,
          },
          getClientExtensionResults: () => ({}),
        });
      const credentials = navigator.credentials;
      if (credentials) credentials.get = get as unknown as CredentialsContainer['get'];
    });
    await installLoginRoutes(page);
    await page.route('**/v1/wallet/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
      if (method === 'POST' && path.endsWith('/authenticate/finish')) {
        // wallet-api's answer for a passkey it never registered.
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 404,
            message: 'PasskeyCredentialNotFound',
            code: 'PasskeyCredentialNotFound',
          }),
        });
      }
      return fulfillJson(route, []);
    });
    await openWalletLogin(page);
    // the prompt /wallet opens by itself is answered with that passkey
    await expect(page.getByText('This passkey does not belong to a DFX Web Wallet')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-unknown.png', { fullPage: true });
  });

  test('shows the in-app browser card when the user agent contains Telegram', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      const ua = `${navigator.userAgent} Telegram`;
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua });
    });
    await openWalletPage(page);
    await expect(page.getByText('Open this page in your browser')).toBeVisible();
    // Inside Telegram or Instagram the customer may not open a browser: "Back to DFX" at the top left leads back.
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-inapp.png', { fullPage: true });
  });

  test('shows the iPhone in-app card', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 Telegram',
      });
    });
    await openWalletPage(page);
    await expect(page.getByText('Open this page in your browser', { exact: true })).toBeVisible();
    await expect(
      page.getByText("On iPhone, you'll find the compass or Safari icon at the top right.", { exact: true }),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-inapp-ios.png', { fullPage: true });
  });

  test('shows the operating system hint when the OS is too old', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      });
      const flag = '__passkeyPlatformReady';
      class PublicKeyCredential {
        static getClientCapabilities(): Promise<Record<string, boolean>> {
          Object.defineProperty(window, flag, { configurable: true, value: true });
          return Promise.resolve({ 'extension:prf': true });
        }
      }
      try {
        Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: PublicKeyCredential });
      } catch {
        const existing = window.PublicKeyCredential as {
          getClientCapabilities?: () => Promise<Record<string, boolean>>;
        };
        if (existing) existing.getClientCapabilities = PublicKeyCredential.getClientCapabilities;
      }
      const create = () => Promise.resolve(null);
      const get = () => Promise.resolve(null);
      const credentials = navigator.credentials;
      if (credentials) {
        credentials.create = create as unknown as CredentialsContainer['create'];
        credentials.get = get as unknown as CredentialsContainer['get'];
      } else {
        Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
      }
    });
    await openWalletPage(page);
    await expect(page.getByText('This operating system (16.0) cannot sign in with a passkey.')).toBeVisible();
    await expect(page.getByText('Open this page in your browser')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-os.png', { fullPage: true });
  });

  // A passkey without PRF of a password account (switch passwordWallet, on in test.json): wallet-api names the account
  // in authenticate/finish and answers GET /wallet/seed. The set step runs the real wallet package in the browser
  // (Argon2id, envelope); the routes below only store and hand back its ciphertext, as wallet-api does.
  async function openPasswordAccount(page: import('@playwright/test').Page, stored: 'none' | 'broken') {
    // 10:00 in the browser's time zone (Europe/Zurich, UTC+1 in December): the device line shows a fixed date.
    await page.clock.setFixedTime(new Date('2026-12-08T09:00:00Z'));
    // The password shots are about the password steps and sheets, not the desk behind them: they keep the balance
    // chart of a wallet-api with its feature portfolioHistory off (as in passkey-wallet-states.spec.ts).
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
    await openDesk(page, 'locked');
    const brokenAt = '2026-12-07T09:00:00.000Z';
    const state: { seed: Record<string, unknown> | null; rateLimited: boolean; readFails: boolean } = {
      seed:
        stored === 'broken' ? { id: 'seed-1', createdAt: brokenAt, updatedAt: brokenAt, payload: {}, slots: [] } : null,
      rateLimited: false,
      readFails: false,
    };
    await page.route('**/v1/wallet/authenticate/finish', (route) =>
      fulfillJson(route, { token: 'password-wallet-token', accountId: '00000000-0000-4000-8000-00000000c0de' }),
    );
    await page.route('**/v1/wallet/seed', async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as { slots: Record<string, unknown>[] };
        const createdAt = '2026-12-08T09:00:00.000Z';
        // wallet-api's stored secret: { id, createdAt, updatedAt, payload, slots }.
        state.seed = {
          ...body,
          createdAt,
          updatedAt: createdAt,
          slots: body.slots.map((s) => ({ ...s, credentialId: null, createdAt })),
        };
        return fulfillJson(route, state.seed, 201);
      }
      // wallet-api's limit of seed reads per account.
      if (state.rateLimited) {
        return fulfillJson(
          route,
          { statusCode: 429, code: 'WalletSeedRateLimited', message: 'WalletSeedRateLimited' },
          429,
        );
      }
      if (state.readFails) {
        return fulfillJson(
          route,
          { statusCode: 500, code: 'InternalServerError', message: 'InternalServerError' },
          500,
        );
      }
      return fulfillJson(route, { seedProtection: 'password', walletSeed: state.seed });
    });
    await page.getByRole('button', { name: 'Log in' }).click();
    return state;
  }

  test('sets the password of a passkey without PRF and keeps the wallet unlocked on this device', async ({ page }) => {
    const state = await openPasswordAccount(page, 'none');
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible();
    await expect(
      page.getByLabel(
        'Keep the wallet unlocked on this device for 7 days. Signing in with your passkey is still required.',
      ),
    ).toBeChecked();
    await expect(page.getByRole('button', { name: 'Set password' })).toBeVisible();
    // The username is there for the password manager, not for the eye.
    const username = await page.getByTestId('passkey-password-username').boundingBox();
    expect(username?.width).toBeLessThanOrEqual(1);
    expect(username?.height).toBeLessThanOrEqual(1);
    await expect(page).toHaveScreenshot('passkey-login-password-set.png', { fullPage: true });

    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('alert')).toHaveText('The password needs at least 10 characters.');
    await expect(page).toHaveScreenshot('passkey-login-password-short.png', { fullPage: true });

    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery!');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('alert')).toHaveText('The passwords do not match.');
    await expect(page).toHaveScreenshot('passkey-login-password-mismatch.png', { fullPage: true });

    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });

    await openSettingsAtRest(page);
    await openSettingsGroup(page, 'Security');
    // A password wallet has "Change password" in its Security group.
    await expect(page.getByRole('button', { name: 'Change password' })).toBeVisible();
    await page.getByRole('button', { name: 'Change password' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('passkey-login-password-settings.png', { fullPage: true });
    await page.getByRole('button', { name: 'Change password' }).click();
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    await expect(sheet.getByLabel('Current password')).toBeVisible();
    await expect(sheet.getByTestId('passkey-password-device')).toContainText('Unlocked on this device until');
    await expect(page).toHaveScreenshot('passkey-login-password-change.png', { fullPage: true });

    await sheet.getByRole('button', { name: 'Ask for the password on this device' }).click();
    await expect(sheet.getByText('This device now asks for the password at the next sign-in.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-device-forgotten.png', { fullPage: true });

    // The recovery words of a password wallet open with its password instead of the passkey. The words themselves
    // are random and not photographed.
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await openSettings(page);
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: 'Recovery words', exact: true }).click();
    const words = page.getByRole('region', { name: 'Recovery words', exact: true });
    await confirmWordsPoints(words);
    await expect(words.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(words.locator('#passkey-words-reveal-hint')).toHaveText(
      'Next, enter the password of this wallet. The words then appear on this screen.',
    );
    await expect(words.getByRole('button', { name: 'Show words' })).toBeDisabled();
    await words.getByRole('button', { name: 'Show words' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('passkey-login-password-words.png', { fullPage: true });
    const revealWith = async (password: string) => {
      await words.getByLabel('Password', { exact: true }).fill(password);
      await words.getByRole('button', { name: 'Show words' }).click();
    };
    await revealWith('not the password 0');
    await expect(words.getByRole('alert')).toHaveText('This password is not correct.', { timeout: 30000 });
    await words.getByRole('button', { name: 'Show words' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('passkey-login-password-words-wrong.png', { fullPage: true });

    // wallet-api refuses the read of the seed: its rate limit, or any other failure, under the field as well.
    state.rateLimited = true;
    await revealWith('correct horse battery');
    await expect(words.getByRole('alert')).toHaveText('Too many attempts. Please wait a while and try again.');
    await words.getByRole('button', { name: 'Show words' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('passkey-login-password-words-rate-limited.png', { fullPage: true });
    state.rateLimited = false;
    state.readFails = true;
    await revealWith('correct horse battery');
    await expect(words.getByRole('alert')).toHaveText('Something went wrong. Your bitcoin is safe. Please try again.');
    await words.getByRole('button', { name: 'Show words' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('passkey-login-password-words-failed.png', { fullPage: true });
    state.readFails = false;

    await words.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await words.getByRole('button', { name: 'Show words' }).click();
    await expect(words.getByRole('button', { name: 'Tap to show' })).toBeVisible({ timeout: 30000 });
    await uncoverWords(words);
    await expectRevealedRecoveryWords(page);
  });

  // A password wallet is equal to a PRF wallet: its further wallets and Add wallet are there, and the confirmation of
  // a key names the password that encrypts it. The list is a fixture; the recognition is the real package's.
  test('adds a wallet to a password account: the confirmation names the password, a kept key asks for it', async ({
    page,
  }) => {
    await openPasswordAccount(page, 'none');
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });
    const entry = (id: string, kind: string, secret: unknown = null) => ({
      id,
      kind,
      createdAt: '2026-12-08T08:00:00.000Z',
      blockchains: ['BitcoinRegtest'],
      watchOnly: false,
      spendableScriptTypes: ['wpkh'],
      readOnlyReason: null,
      syncState: 'synced',
      descriptor: null,
      descriptors: [],
      addresses: [],
      secret,
    });
    const items: unknown[] = [entry('passkey', 'passkey')];
    await page.route('**/v1/wallet/wallets', (route) =>
      route.request().method() === 'GET' ? fulfillJson(route, { items }) : route.fallback(),
    );
    await openSettings(page);
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    await page
      .getByRole('region', { name: 'Wallets', exact: true })
      .getByRole('button', { name: 'Add wallet' })
      .click();
    const add = page.getByRole('region', { name: ADD_WALLET_PAGE });
    await add.getByRole('button', { name: 'Enter' }).click();
    // A regtest private key (WIF) of this spec; the confirmation never shows it.
    await add.getByLabel('Words, key or address').fill('cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy');
    await expect(add.getByTestId('passkey-wallet-recognised')).toContainText('Recognised · Full access');
    await add.getByRole('button', { name: 'Continue' }).click();
    await expect(
      add.getByText('The key is encrypted on this device with your password. DFX never sees it.'),
    ).toBeVisible();
    await add.getByLabel('Name').fill('Paper key');
    await expect(page).toHaveScreenshot('passkey-login-password-wallets-confirm-key.png', { fullPage: true });

    // Opened again with the key this device kept ("Keep the wallet unlocked"), the session holds no password key: the
    // add of a key asks for the password in place before it goes on.
    await backToSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Use another passkey' }).click();
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });
    await openSettings(page);
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    await page
      .getByRole('region', { name: 'Wallets', exact: true })
      .getByRole('button', { name: 'Add wallet' })
      .click();
    await add.getByRole('button', { name: 'Enter' }).click();
    await add.getByLabel('Words, key or address').fill('cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy');
    await add.getByRole('button', { name: 'Continue' }).click();
    await add.getByLabel('Name').fill('Paper key');
    await add.getByRole('button', { name: 'Add wallet' }).click();
    await expect(
      add.getByText('Enter the password of this wallet. The key or recovery words are encrypted with it.'),
    ).toBeVisible();
    await expect(add.getByLabel('Password', { exact: true })).toBeFocused();
    await expect(page).toHaveScreenshot('passkey-login-password-wallets-password.png', { fullPage: true });

    // The same session lists a private key of the account: without the password key its name waits for the password
    // ("Enter the password to show its name" and Enter password, never "not readable"), and Enter password asks for
    // it for the names alone. The ciphertext is a fixture no key opens; its balance is a fixture too.
    await backToSettings(page);
    items.push(
      entry('7a1e9c02-4b3d-4f6a-8e15-2c9d0b7f6a31', 'private-key', {
        payload: { v: 1, nonce: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAA' },
        slots: [],
      }),
    );
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', (route) =>
      JSON.parse(route.request().postData() ?? '{}').importId
        ? fulfillJson(route, {
            blockchain: 'BitcoinRegtest',
            tipHeight: 120,
            balance: { confirmed: 2500000, unconfirmed: 0, total: 2500000 },
            addresses: [],
            utxos: [],
            history: [],
            historyLimit: 1,
            historyComplete: true,
            complete: true,
          })
        : route.fallback(),
    );
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    const wallets = page.getByRole('region', { name: 'Wallets', exact: true });
    await expect(wallets.getByRole('list', { name: 'Wallets' })).toContainText('Enter the password to show its name');
    await expect(wallets.getByRole('button', { name: 'Enter password' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-wallets-locked.png', { fullPage: true });

    await wallets.getByRole('button', { name: 'Enter password' }).click();
    await expect(
      wallets.getByText('Enter the password of this wallet to show the names of its keys and recovery words.'),
    ).toBeVisible();
    await expect(wallets.getByLabel('Password', { exact: true })).toBeFocused();
    await expect(page).toHaveScreenshot('passkey-login-password-wallets-names.png', { fullPage: true });
  });

  test('changes the password of a password wallet with the passkey step-up', async ({ page }) => {
    // Six password derivations (Argon2id) in a row: set, the wrong password, the failed step-up and the change with
    // the current and the new password. On the CI runner, next to the other password tests of its shard, that took
    // longer than the 60 s of a test; the waits and assertions stay as they are.
    test.slow();
    await openPasswordAccount(page, 'none');
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });
    await openSettings(page);
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: 'Change password' }).click();
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    // Every state of this test shows the device line above the form (the box was ticked).
    await expect(sheet.getByTestId('passkey-password-device')).toContainText('Unlocked on this device until');

    // The change re-wraps every secret with a password slot: this account has no import, and wallet management is
    // off. The step-up and the new slots go to wallet-api as one change.
    await page.route('**/v1/wallet/imported-seeds', (route) => fulfillJson(route, { items: [] }));
    await page.route('**/v1/wallet/wallets', (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'off' }, 403),
    );
    // The step-up answers once with a server error, then waits until the test lets it go, then answers.
    let beginCalls = 0;
    let releaseBegin: () => void = () => undefined;
    const beginHeld = new Promise<void>((resolve) => {
      releaseBegin = resolve;
    });
    await page.route('**/v1/wallet/seed/password/begin', async (route) => {
      beginCalls += 1;
      if (beginCalls === 1) {
        return fulfillJson(
          route,
          { statusCode: 500, code: 'InternalServerError', message: 'InternalServerError' },
          500,
        );
      }
      await beginHeld;
      return fulfillJson(route, DESK_CHALLENGE);
    });
    // wallet-api answers the change with the stored slots (PasswordChangeResultDto).
    await page.route('**/v1/wallet/seed/password', (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as {
        slots: { secretId: string; slot: Record<string, unknown> }[];
      };
      const createdAt = '2026-12-08T09:05:00.000Z';
      return fulfillJson(route, {
        slots: body.slots.map(({ secretId, slot }) => ({ secretId, slot: { ...slot, credentialId: null, createdAt } })),
      });
    });
    const fillChange = async (current: string, next: string, confirm = next) => {
      await sheet.getByLabel('Current password').fill(current);
      await sheet.getByLabel('New password').fill(next);
      await sheet.getByLabel('Confirm password').fill(confirm);
      await sheet.getByRole('button', { name: 'Change password' }).click();
    };

    // What the form checks on this device: an empty current password, a short new one, a confirmation that differs.
    await fillChange('', 'another long password 7');
    await expect(sheet.getByText('Please enter the password.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-change-empty.png', { fullPage: true });
    await fillChange('correct horse battery', 'short');
    await expect(sheet.getByText('The password needs at least 10 characters.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-change-short.png', { fullPage: true });
    await fillChange('correct horse battery', 'another long password 7', 'another long password 8');
    await expect(sheet.getByText('The passwords do not match.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-change-mismatch.png', { fullPage: true });

    // A wrong current password fails on this device before the passkey is asked.
    await fillChange('not the password 0', 'another long password 7');
    await expect(sheet.getByText('This password is not correct.')).toBeVisible({ timeout: 30000 });
    await expect(sheet.getByLabel('Current password')).toHaveValue('');
    await expect(page).toHaveScreenshot('passkey-login-password-change-wrong.png', { fullPage: true });

    // wallet-api fails the step-up without a code: the general sentence, nothing changed.
    await fillChange('correct horse battery', 'another long password 7');
    await expect(sheet.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toBeVisible({
      timeout: 30000,
    });
    await expect(page).toHaveScreenshot('passkey-login-password-change-failed.png', { fullPage: true });

    // The change itself. While it runs, the sheet says so and both Close buttons wait.
    await fillChange('correct horse battery', 'another long password 7');
    await expect(sheet.getByText('Securing your wallet. This can take a few seconds…')).toBeVisible();
    await expect.poll(() => beginCalls, { timeout: 30000 }).toBe(2);
    await expect(sheet.getByRole('button', { name: 'Close' }).last()).toBeDisabled();
    await expect(page).toHaveScreenshot('passkey-login-password-change-busy.png', { fullPage: true });
    releaseBegin();
    await expect(sheet.getByText('The password was changed.')).toBeVisible({ timeout: 30000 });
    await expect(page).toHaveScreenshot('passkey-login-password-changed.png', { fullPage: true });
  });

  test('switches to the unlock step when the seed is stored already', async ({ page }) => {
    await openPasswordAccount(page, 'none');
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible();
    // wallet-api stores one seed per account: this device lost the race. The answer waits until the working state of
    // the step is photographed.
    let releaseStore: () => void = () => undefined;
    const storeHeld = new Promise<void>((resolve) => {
      releaseStore = resolve;
    });
    let storeCalled = false;
    await page.route('**/v1/wallet/seed', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      storeCalled = true;
      await storeHeld;
      return fulfillJson(route, { statusCode: 409, code: 'WalletSeedExists', message: 'exists' }, 409);
    });
    await page
      .getByLabel('Keep the wallet unlocked on this device for 7 days. Signing in with your passkey is still required.')
      .uncheck();
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('status')).toHaveText('Securing your wallet. This can take a few seconds…');
    await expect.poll(() => storeCalled, { timeout: 30000 }).toBe(true);
    await expect(page).toHaveScreenshot('passkey-login-password-busy.png', { fullPage: true });
    releaseStore();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30000 });
    await expect(
      page.getByText('The password of this wallet is already set. Enter it to open the wallet.'),
    ).toBeVisible();
    await expect(
      page.getByLabel(
        'Keep the wallet unlocked on this device for 7 days. Signing in with your passkey is still required.',
      ),
    ).not.toBeChecked();
    await expect(page).toHaveScreenshot('passkey-login-password-elsewhere.png', { fullPage: true });
  });

  test('refuses a wrong password at the unlock step of a stored seed', async ({ page }) => {
    await openPasswordAccount(page, 'none');
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible();
    // Without the tick this device keeps nothing, so the next sign-in asks for the password.
    await page
      .getByLabel('Keep the wallet unlocked on this device for 7 days. Signing in with your passkey is still required.')
      .uncheck();
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });

    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Use another passkey' }).click();
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill('not the password 0');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByText('This password is not correct.')).toBeVisible({ timeout: 30000 });
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
    await expect(page).toHaveScreenshot('passkey-login-password-wrong.png', { fullPage: true });
  });

  test('names the rate limit of the seed read on the login', async ({ page }) => {
    await openDesk(page, 'locked');
    await page.route('**/v1/wallet/authenticate/finish', (route) =>
      fulfillJson(route, { token: 'password-wallet-token', accountId: '00000000-0000-4000-8000-00000000c0de' }),
    );
    await page.route('**/v1/wallet/seed', (route) =>
      fulfillJson(route, { statusCode: 429, code: 'WalletSeedRateLimited', message: 'WalletSeedRateLimited' }, 429),
    );
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Too many attempts. Please wait a while and try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-login-rate-limited.png', { fullPage: true });
  });

  test('asks the password of a password account and shows what the unlock answered', async ({ page }) => {
    const state = await openPasswordAccount(page, 'broken');
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-unlock.png', { fullPage: true });

    // Unlock with an empty field says what is missing.
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByText('Please enter the password.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-unlock-empty.png', { fullPage: true });

    // A stored seed without a password slot cannot open: the general sentence, the field empty again.
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
    await expect(page).toHaveScreenshot('passkey-login-password-failed.png', { fullPage: true });

    state.rateLimited = true;
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByText('Too many attempts. Please wait a while and try again.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-rate-limited.png', { fullPage: true });
  });

  // Imported wallets (M-03 part B) are there for a password account as for a PRF account (CONTRIBUTING.md, "Password
  // wallets are equal to PRF wallets"): the password key opens them, the texts name the password, and a sign-in that
  // opened the wallet from this device asks for the password on the screen instead of refusing. The list answers as
  // wallet-api does; an import with only a slot of another passkey shows how an unreadable entry reads here.
  test('opens the imported wallets of a password account with its password key', async ({ page }) => {
    // Password derivations (Argon2id) for the set, the wrong and the right password, in the same shard as the
    // step-up test above: the same time budget as that test.
    test.slow();
    await openPasswordAccount(page, 'none');
    const foreignAt = '2026-12-07T09:00:00.000Z';
    await page.route('**/v1/wallet/imported-seeds', (route) =>
      route.request().method() === 'GET'
        ? fulfillJson(route, {
            items: [
              {
                id: '00000000-0000-4000-8000-00000000f001',
                createdAt: foreignAt,
                updatedAt: foreignAt,
                payload: { v: 1, alg: 'A256GCM', nonce: 'AAAAAAAAAAAAAAAA', ciphertext: 'A'.repeat(64) },
                slots: [
                  {
                    v: 1,
                    id: '00000000-0000-4000-8000-00000000f002',
                    kind: 'passkey-prf',
                    credentialId: 'b3RoZXItcGFzc2tleQ',
                    kdf: null,
                    nonce: 'AAAAAAAAAAAAAAAA',
                    wrappedKey: 'A'.repeat(64),
                    createdAt: foreignAt,
                  },
                ],
              },
            ],
          })
        : route.fallback(),
    );
    // The password is set with "Keep the wallet unlocked" ticked, so the next sign-in opens the wallet from the device.
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });

    const openImports = async () => {
      await openSettings(page);
      await openSettingsGroup(page, 'Security');
      await page.getByRole('button', { name: 'Imported wallets' }).click();
      return page.getByRole('dialog', { name: 'Imported wallets' });
    };
    let sheet = await openImports();
    await expect(sheet.getByText('Your password cannot open this wallet.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Add existing wallet' })).toBeEnabled();
    await expect(page).toHaveScreenshot('passkey-login-password-imports.png', { fullPage: true });
    await sheet.getByRole('button', { name: 'Add existing wallet' }).click();
    const note = sheet.getByText(/If you forget your password, DFX cannot open this wallet any more/);
    await note.scrollIntoViewIfNeeded();
    await expect(note).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-imports-add.png', { fullPage: true });
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await sheet.getByRole('button', { name: 'Close' }).last().click();

    // Signed in again, the wallet opens from this device without the password, and so without the password key.
    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30000 });
    sheet = await openImports();
    await expect(sheet.getByText('Enter your password to open your imported wallets.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-password-imports-password.png', { fullPage: true });
    await sheet.getByLabel('Password', { exact: true }).fill('not the password 0');
    await sheet.getByRole('button', { name: 'Unlock' }).click();
    await expect(sheet.getByRole('alert')).toHaveText('This password is not correct.', { timeout: 30000 });
    await expect(page).toHaveScreenshot('passkey-login-password-imports-wrong.png', { fullPage: true });
    await sheet.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await sheet.getByRole('button', { name: 'Unlock' }).click();
    await expect(sheet.getByText('Your password cannot open this wallet.')).toBeVisible({ timeout: 30000 });
  });
});

// The prompt that opens by itself (owner decision of 2026-12-26): whoever opens /wallet
// gets the passkey prompt without a click on Log in, once per opening, and the login card does not render in
// between. A dismissed or refused prompt and Cancel end on the choice, never on the login card. With the in-page
// authenticator of the shots: no real user activation, no Safari, no Touch ID, no signature wallet-api would accept. No
// screenshot: the views have their baselines already (passkey-login-preparing-ceremony.png and passkey-login-choice.png
// above, the open wallet in passkey-wallet.spec.ts).
test.describe('/wallet opened directly', () => {
  test('opens the wallet without another click, and the login card is not added in between', async ({ page }) => {
    await openDeskDirectly(page, 'unlocked');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/wallet');
    expect(await passkeyPromptsOfTab(page)).toBe(1);
    expect(await loginCardShown(page)).toBe(false);
  });

  test('shows the preparing view with Cancel during the prompt; Cancel leads to the choice, without a second prompt', async ({
    page,
  }) => {
    await openDeskDirectly(page, 'held');
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Connect your wallet', exact: true })).toBeVisible();
    await expect.poll(() => passkeyPromptsOfTab(page)).toBe(1);

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(1);
    expect(await loginCardShown(page)).toBe(false);
  });

  // NotAllowedError is a dismissal or a prompt the browser blocks without a click; the wallet package's
  // 'user-activation-missing' ends the same way (unit tests). A reload is a new opening, Back and Forward are none.
  test('a refused prompt ends on the choice; only a reload opens another prompt', async ({ page }) => {
    const choice = page.getByText('Do you already have a DFX Web Wallet?');
    await page.goto('/?lang=en');
    await openDeskDirectly(page, 'refused');
    await expect(choice).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(1);

    await page.reload();
    await expect(choice).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(2);

    await page.getByRole('button', { name: 'Back to DFX', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expect(choice).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(2);
    expect(await loginCardShown(page)).toBe(false);
  });
});

// The Passkey tile of /login opens /login/passkey, a page of its own that signs in to the DFX account and shows no
// wallet (order of 2026-12-26). Same limits of the in-page authenticator as above; the DFX API's answers are synthetic.
test.describe('/login/passkey', () => {
  const onPage = (page: Page) => expect.poll(() => new URL(page.url()).pathname).toBe('/login/passkey');

  for (const { name, open } of [
    { name: 'the Passkey tile of /login', open: openPasskeyLoginFromTile },
    { name: 'the typed address', open: openPasskeyLoginDirectly },
  ]) {
    test(`${name} opens the prompt, signs in to DFX and leads to /buy without the wallet`, async ({ page }) => {
      const paths: string[] = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) paths.push(new URL(frame.url()).pathname);
      });
      await open(page, 'unlocked');
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/buy');
      expect(await passkeyPromptsOfTab(page)).toBe(1);
      expect(await loginCardShown(page)).toBe(false);
      expect(paths).not.toContain('/wallet');
    });
  }

  test('shows the preparing view during the prompt; Cancel stays on the page with the choice', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPasskeyLoginFromTile(page, 'held');
    await onPage(page);
    await expect(page.getByRole('heading', { name: 'Log in to DFX', exact: true })).toBeVisible();
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    await expect.poll(() => passkeyPromptsOfTab(page)).toBe(1);
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await expect(page).toHaveScreenshot('login-passkey-preparing.png', { fullPage: true });

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await onPage(page);
    expect(await passkeyPromptsOfTab(page)).toBe(1);
  });

  test('a failed DFX sign-in stays on the page; Try again signs in without another prompt', async ({ page }) => {
    await openPasskeyLoginDirectly(page, 'unlocked', true);
    await expect(page.getByRole('alert')).toBeVisible();
    await onPage(page);
    await expect(page).toHaveScreenshot('login-passkey-failed.png', { fullPage: true });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/buy');
    expect(await passkeyPromptsOfTab(page)).toBe(1);
  });

  // Another account's DFX session on this device: an account claim without the wallet's login address, unsigned, as in
  // passkey-wallet-states.spec.ts. The real accounts are in e2e-stack/specs/wallet-entry-points.spec.ts.
  test('asks before it replaces the DFX login of another account; Cancel stays, Continue signs in', async ({
    page,
  }) => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const other = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ exp: 4102444800, blockchains: [], account: 9 })}.x`;
    await page.addInitScript((token) => window.localStorage.setItem('dfx.authenticationToken', token), other);
    const stored = () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPasskeyLoginDirectly(page, 'unlocked');

    const dialog = page.getByRole('dialog', { name: 'Switch your DFX login?' });
    await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await expect(page).toHaveScreenshot('login-passkey-replace.png', { fullPage: true });

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const logIn = page.getByRole('button', { name: 'Log in', exact: true });
    await expect(logIn).toBeVisible();
    await onPage(page);
    expect(await stored()).toBe(other);
    await expect(page).toHaveScreenshot('login-passkey-declined.png', { fullPage: true });

    await logIn.click();
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/buy');
    expect(await stored()).not.toBe(other);
    expect(await passkeyPromptsOfTab(page)).toBe(1);
  });

  // The DFX API lets the open account 9 take a further login address and does not know the wallet's.
  test('asks which DFX account a new wallet should use; Add to this account signs in to the open one', async ({
    page,
  }) => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const other = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ exp: 4102444800, blockchains: [], account: 9 })}.x`;
    await page.addInitScript((token) => window.localStorage.setItem('dfx.authenticationToken', token), other);
    const stored = () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const user = page.waitForResponse((response) => new URL(response.url()).pathname === '/v2/user');
    await openPasskeyLoginDirectly(page, 'unlocked', false, 9);

    // This passkey answers at once, maybe before the open account is loaded; the page then asks without the choice.
    // Asked again with the account loaded, it offers it.
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await user;
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Which DFX account should this wallet use?' });
    await expect(dialog.getByRole('button', { name: 'Open a separate account', exact: true })).toBeVisible();
    await expect(dialog.getByTestId('passkey-account-hint')).toHaveText('u***@example.com');
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    expect(await stored()).toBe(other);
    await expect(page).toHaveScreenshot('login-passkey-account-choice.png', { fullPage: true });

    const signIn = page.waitForRequest(
      (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth',
    );
    await dialog.getByRole('button', { name: 'Add to this account', exact: true }).click();
    expect((await signIn).postDataJSON()).toMatchObject({ accountId: 9 });
    expect((await signIn).headers()['authorization']).toBe(`Bearer ${other}`);
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/buy');
    expect(await stored()).not.toBe(other);
    expect(await passkeyPromptsOfTab(page)).toBe(1);
  });

  test('a refused prompt stays on the page; a reload asks again, and the way back leads to /login', async ({
    page,
  }) => {
    const choice = page.getByText('Do you already have a DFX Web Wallet?');
    await openPasskeyLoginDirectly(page, 'refused');
    await expect(choice).toBeVisible();
    await onPage(page);
    // The way back is the arrow of the app header; the card has none of its own.
    await expect(page.getByTestId('passkey-flow-back')).toHaveCount(0);
    await expect(page).toHaveScreenshot('login-passkey-choice.png', { fullPage: true });

    await page.reload();
    await expect(choice).toBeVisible();
    expect(await passkeyPromptsOfTab(page)).toBe(2);
    expect(await loginCardShown(page)).toBe(false);

    await page.locator('.dfx-wallet-navigation').getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/login');
    await expect(page.getByRole('button', { name: 'Passkey' })).toBeVisible();
  });
});
