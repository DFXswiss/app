import { expect, imagesLoaded, test, type Page, type Route } from './visual/fixtures';

// The wallet selection on /login/wallet (page id 'wallets'). Bootstrap calls are mocked so the signed-out
// selection renders without a live API; branded wallet logos are the app's own files under public/images/wallets/.
// The suite builds with the test switch set test.json, so the switch loginWalletChoiceWithoutPasskey is on: the login's
// wallet selection (/login -> Crypto wallet, /login/wallet) offers no DFX Bitcoin Wallet. The cases of its position off
// set the runtime switch-off window.__dfxLoginWalletChoiceWithoutPasskeyOff; both positions are photographed, in the
// wallet card and in the older tile grid (?borderless=1 and ?headless=true). The link of the DFX Bitcoin Wallet tile to /wallet is checked
// on /connect, which keeps the tile in both positions.
// DFX Bitcoin Wallet keeps develop's fallback wallet icon: its feature-tree tile is not a wallet tile (no `wallet` field), so the choice does not render the tile image.
// The suite runs on localhost, a test network host, which replaces only the gate of walletEntryPoints and the URL flag
// ?feature=Passkey for the DFX Wallet tile; in the login's selection the switch loginWalletChoiceWithoutPasskey still
// hides it. A green run does not prove the rule on other hosts (the tile with the switch walletEntryPoints,
// otherwise only with ?feature=Passkey); the Jest suites feature-tree.test.tsx and wallet-ungated.test.tsx cover that,
// and e2e-stack/specs/auth.spec.ts and wallet-entry-points.spec.ts run on a non-test host.

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    return fulfillJson(route, []);
  });

  await page.route('**/v2/**', async (route) => {
    // All account requests receive 401 so the selection stays signed out.
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unauthorized' }),
    });
  });
}

// Switches loginWalletChoiceWithoutPasskey off for every document of the page (the runtime switch-off; never on).
async function switchLoginChoiceHidingOff(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (
      window as unknown as { __dfxLoginWalletChoiceWithoutPasskeyOff?: boolean }
    ).__dfxLoginWalletChoiceWithoutPasskeyOff = true;
  });
}

// The app scrolls inside its layout's scroll box, not the document, so even a full-page screenshot shows only its
// visible part (as e2e/partner-customer-overview.spec.ts says): the viewport grows by the hidden part, width unchanged,
// until the box shows the whole grid. The last tile of the grid (Command line) must then lie inside the picture.
async function showWholeGrid(page: Page): Promise<void> {
  const box = page.locator('.dfx-wallet-scroll');
  for (let round = 0; round < 3; round += 1) {
    const hidden = await box.evaluate((node) => node.scrollHeight - node.clientHeight);
    if (hidden <= 0) break;
    const viewport = page.viewportSize();
    if (viewport === null) throw new Error('viewport is missing before the grid screenshot');
    await page.setViewportSize({ width: viewport.width, height: viewport.height + hidden });
  }
  await box.evaluate((node) => node.scrollTo(0, 0));
  expect(await box.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(0);
  const viewport = page.viewportSize();
  const last = await page.locator('img[data-dfx-tile="cli"]').boundingBox();
  if (viewport === null || last === null) throw new Error('the Command line tile is not rendered');
  expect(last.y + last.height).toBeLessThanOrEqual(viewport.height);
}

async function stubPasskeyPlatform(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class PublicKeyCredential {
      static getClientCapabilities(): Promise<Record<string, boolean>> {
        return Promise.resolve({ 'extension:prf': true });
      }
    }
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: PublicKeyCredential });
  });
}

async function expectLocalWalletLogos(page: Page, fileNames: string[]): Promise<void> {
  const localWalletIcons = page.locator('.dfx-wallet-auth-choices img[src^="/images/wallets/"]');
  await expect(localWalletIcons).toHaveCount(fileNames.length);
  const icons = await localWalletIcons.evaluateAll(async (images) => {
    await Promise.all(images.map((image) => (image as HTMLImageElement).decode()));
    return images.map((image) => ({
      src: image.getAttribute('src'),
      width: (image as HTMLImageElement).naturalWidth,
      height: (image as HTMLImageElement).naturalHeight,
    }));
  });
  expect(icons.map(({ src }) => src)).toEqual(fileNames.map((fileName) => `/images/wallets/${fileName}`));
  for (const icon of icons) {
    expect(icon.width, `${icon.src} must decode with a non-zero width`).toBeGreaterThan(0);
    expect(icon.height, `${icon.src} must decode with a non-zero height`).toBeGreaterThan(0);
  }
}

async function expectChoices(page: Page, names: string[]): Promise<void> {
  for (const name of names) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
}

test.describe('Login wallet selection', () => {
  test('starts with MetaMask and hardware wallets, without the DFX Wallet and Alby', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/login/wallet?lang=en');

    const options = page.locator('.dfx-wallet-auth-choices').getByRole('button');
    // Switch loginWalletChoiceWithoutPasskey (on in test.json): no DFX Bitcoin Wallet in the login's selection.
    await expect(options.nth(0)).toHaveAccessibleName('MetaMask or Rabby');
    await expect(options.nth(1)).toHaveAccessibleName('Hardware wallet');
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
    await expect(options.filter({ hasText: 'Alby' })).toHaveCount(0);
    await expect(page.locator('[data-dfx-tile="dfx-wallet"]')).toHaveCount(0);

    await expectLocalWalletLogos(page, [
      'metamask.svg',
      'rabby.svg',
      'phantom.svg',
      'trust-wallet.svg',
      'tronlink.png',
      'walletconnect.svg',
    ]);
    // Hardware wallet has no logo of its own: the fallback wallet icon.
    await expect(options.nth(1).locator('img')).toHaveCount(0);
    await expect(options.nth(1).locator('.dfx-wallet-auth-choice-fallback-icon svg')).toBeVisible();
    const metamaskOrRabby = page.getByRole('button', { name: 'MetaMask or Rabby', exact: true }).locator('img');
    await expect(metamaskOrRabby).toHaveCount(2);
    await expect(metamaskOrRabby.nth(0)).toHaveAttribute('src', '/images/wallets/metamask.svg');
    await expect(metamaskOrRabby.nth(1)).toHaveAttribute('src', '/images/wallets/rabby.svg');
    await expect(page.locator('.dfx-wallet-auth-choices img[src*="dfx.swiss/images/app/"]')).toHaveCount(0);

    await imagesLoaded(page);
    await expect(page).toHaveScreenshot('login-wallets-dfx-wallet.png', { fullPage: true, animations: 'disabled' });
  });

  test('shows the wallet logos at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);
    await page.goto('/login/wallet?lang=en');

    await expect(page.locator('.dfx-wallet-auth-choices').getByRole('button').nth(0)).toHaveAccessibleName(
      'MetaMask or Rabby',
    );
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
    await expectLocalWalletLogos(page, [
      'metamask.svg',
      'rabby.svg',
      'phantom.svg',
      'trust-wallet.svg',
      'tronlink.png',
      'walletconnect.svg',
    ]);

    const combinedLogo = page
      .getByRole('button', { name: 'MetaMask or Rabby', exact: true })
      .locator('.dfx-wallet-auth-choice-combined-logo');
    const combinedLogoBox = await combinedLogo.boundingBox();
    if (!combinedLogoBox) throw new Error('MetaMask or Rabby combined logo is not rendered');
    expect(Math.round(combinedLogoBox.width)).toBe(32);
    expect(Math.round(combinedLogoBox.height)).toBe(32);

    const combinedImages = combinedLogo.locator('img');
    await expect(combinedImages).toHaveCount(2);
    for (let index = 0; index < 2; index += 1) {
      const imageBox = await combinedImages.nth(index).boundingBox();
      if (!imageBox) throw new Error(`MetaMask or Rabby logo ${index + 1} is not rendered`);
      expect(Math.round(imageBox.width)).toBe(20);
      expect(Math.round(imageBox.height)).toBe(20);
    }

    await expect(page).toHaveScreenshot('login-wallets-phone.png', { fullPage: true, animations: 'disabled' });
  });

  test('shows the hardware wallet choices with their local logos', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/login/wallet?lang=en');

    await page.getByRole('button', { name: 'Hardware wallet', exact: true }).click();

    await expectChoices(page, ['BitBox', 'Ledger', 'Trezor']);
    await expectLocalWalletLogos(page, ['bitbox.svg', 'ledger.svg', 'trezor.svg']);
    await expect(page).toHaveScreenshot('login-wallets-hardware.png', { fullPage: true, animations: 'disabled' });
  });

  test('shows the Monero wallet choices with their local logos', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/?lang=en');

    await page.locator('[data-dfx-tile="buy"]').click();
    const monero = page.locator('[data-dfx-tile="monero"]');
    await expect(monero).toBeVisible();
    await monero.click();

    await expect(page.locator('.dfx-wallet-auth-choices')).toBeVisible();
    await expectChoices(page, ['Cake Wallet', 'Monero Wallet', 'Command line wallet']);
    await expectLocalWalletLogos(page, ['cake.svg', 'monero.png']);
    await expect(page).toHaveScreenshot('login-wallets-monero.png', { fullPage: true, animations: 'disabled' });
  });

  test('shows the TRON wallet choices with their local logos', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/?lang=en');

    await page.locator('[data-dfx-tile="buy"]').click();
    const tron = page.locator('[data-dfx-tile="tron"]');
    await expect(tron).toBeVisible();
    await tron.click();
    await expect(page.locator('[data-dfx-tile="usdt"]')).toBeVisible();
    await tron.click();

    await expect(page.locator('.dfx-wallet-auth-choices')).toBeVisible();
    await expectChoices(page, ['Trust Wallet', 'TronLink', 'Command line wallet']);
    await expectLocalWalletLogos(page, ['trust-wallet.svg', 'tronlink.png']);
    await expect(page).toHaveScreenshot('login-wallets-tron.png', { fullPage: true, animations: 'disabled' });
  });

  test('leaves the login card for the home service grid on Back from /login', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/login?lang=en');

    await expect(page.getByRole('heading', { name: 'Log in to DFX', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    // Back leaves /login for /: hero copy and image tiles, no sign-in heading or wallet prompt above the actions.
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await expect(page.getByText(/Access\s*DFX/i)).toBeVisible();
    await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="sell"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="swap"]')).toBeVisible();
    await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
    await expect(page.getByText('Choose a wallet to continue', { exact: true })).toHaveCount(0);
    // No screenshot: the screen after Back is / itself, whose grid other handbook baselines show.
  });

  // The view of /login with the wallet selection stacked on it (the login's title over the wallets), on desktop and on a
  // phone: the handbook baselines of that screen.
  for (const size of [
    { name: 'desktop', width: 1280, height: 1040, shot: 'login-wallets-login-crypto-wallet.png' },
    { name: 'phone', width: 390, height: 844, shot: 'login-wallets-login-crypto-wallet-phone.png' },
  ]) {
    test(`offers no DFX Wallet in the wallet selection of /login -> Crypto wallet (${size.name})`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await installRoutes(page);
      await page.goto('/login?lang=en');

      await page.getByRole('button', { name: 'Crypto wallet', exact: true }).click();

      await expect(page.getByRole('heading', { name: 'Log in to DFX', exact: true })).toBeVisible();
      await expect(page.getByText('Choose a wallet to continue', { exact: true })).toBeVisible();
      const options = page.locator('.dfx-wallet-auth-choices').getByRole('button');
      // Switch loginWalletChoiceWithoutPasskey (on in test.json): no DFX Bitcoin Wallet in the login's selection.
      await expect(options.nth(0)).toHaveAccessibleName('MetaMask or Rabby');
      await expect(options.nth(1)).toHaveAccessibleName('Hardware wallet');
      await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
      await expectLocalWalletLogos(page, [
        'metamask.svg',
        'rabby.svg',
        'phantom.svg',
        'trust-wallet.svg',
        'tronlink.png',
        'walletconnect.svg',
      ]);

      await imagesLoaded(page);
      await expect(page).toHaveScreenshot(size.shot, { fullPage: true, animations: 'disabled' });
    });
  }

  // The switch loginWalletChoiceWithoutPasskey off, through its runtime switch-off: the login's selection starts with the
  // DFX Bitcoin Wallet again. Both entries on desktop and on a phone: the handbook baselines of that position.
  for (const size of [
    {
      name: 'desktop',
      width: 1280,
      height: 1040,
      loginShot: 'login-wallets-login-crypto-wallet-switch-off.png',
      shot: 'login-wallets-switch-off.png',
    },
    {
      name: 'phone',
      width: 390,
      height: 844,
      loginShot: 'login-wallets-login-crypto-wallet-switch-off-phone.png',
      shot: 'login-wallets-switch-off-phone.png',
    },
  ]) {
    test(`offers the DFX Wallet again in the login wallet selection with the runtime switch-off (${size.name})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await switchLoginChoiceHidingOff(page);
      await installRoutes(page);
      await page.goto('/login?lang=en');

      await page.getByRole('button', { name: 'Crypto wallet', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Log in to DFX', exact: true })).toBeVisible();
      const options = page.locator('.dfx-wallet-auth-choices').getByRole('button');
      await expect(options.nth(0)).toHaveAccessibleName('DFX Bitcoin Wallet');
      await expect(options.nth(1)).toHaveAccessibleName('MetaMask or Rabby');
      await expect(options).toHaveCount(8);
      await imagesLoaded(page);
      await expect(page).toHaveScreenshot(size.loginShot, { fullPage: true, animations: 'disabled' });

      await page.goto('/login/wallet?lang=en');
      const walletOptions = page.locator('.dfx-wallet-auth-choices').getByRole('button');
      await expect(walletOptions.nth(0)).toHaveAccessibleName('DFX Bitcoin Wallet');
      await expect(walletOptions.nth(1)).toHaveAccessibleName('MetaMask or Rabby');
      await expect(walletOptions).toHaveCount(8);
      await imagesLoaded(page);
      await expect(page).toHaveScreenshot(size.shot, { fullPage: true, animations: 'disabled' });
    });
  }

  // The older tile grid of the login's wallet selection, which a standalone visitor gets without the wallet card
  // (src/components/layout.tsx, usesWalletDesign): ?borderless=1 (no padding) and ?headless=true (in a tab of its own
  // with the header and the content padding). Each in both positions of loginWalletChoiceWithoutPasskey, both entries,
  // on desktop and on a phone, with the whole grid in the picture.
  for (const layout of [
    { name: 'borderless', query: 'borderless=1' },
    { name: 'headless', query: 'headless=true' },
  ]) {
    for (const position of [
      { name: 'on', off: false, suffix: '' },
      { name: 'off', off: true, suffix: '-switch-off' },
    ]) {
      for (const size of [
        { name: 'desktop', width: 1280, height: 1040, suffix: '' },
        { name: 'phone', width: 390, height: 844, suffix: '-phone' },
      ]) {
        test(`shows the login wallet selection as a tile grid with ?${layout.query}, switch ${position.name} (${size.name})`, async ({
          page,
        }) => {
          await page.setViewportSize({ width: size.width, height: size.height });
          if (position.off) await switchLoginChoiceHidingOff(page);
          await installRoutes(page);
          const dfxWallet = page.locator('img[data-dfx-tile="dfx-passkey-wallet"]');

          await page.goto(`/login?lang=en&${layout.query}`);
          await page.locator('img[data-dfx-tile="login-with-crypto-wallet"]').click();
          await expect(page.locator('img[data-dfx-tile="metamask"]')).toBeVisible();
          await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
          await expect(dfxWallet).toHaveCount(position.off ? 1 : 0);
          await imagesLoaded(page);
          await showWholeGrid(page);
          await expect(page).toHaveScreenshot(
            `login-wallets-${layout.name}-login-crypto-wallet${position.suffix}${size.suffix}.png`,
            { fullPage: true, animations: 'disabled' },
          );

          await page.setViewportSize({ width: size.width, height: size.height });
          await page.goto(`/login/wallet?lang=en&${layout.query}`);
          await expect(page.locator('img[data-dfx-tile="metamask"]')).toBeVisible();
          await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
          await expect(dfxWallet).toHaveCount(position.off ? 1 : 0);
          await imagesLoaded(page);
          await showWholeGrid(page);
          await expect(page).toHaveScreenshot(`login-wallets-${layout.name}${position.suffix}${size.suffix}.png`, {
            fullPage: true,
            animations: 'disabled',
          });
        });
      }
    }
  }

  test('opens the passkey wallet on /wallet from the DFX Wallet tile of /connect and keeps the query', async ({
    page,
  }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    // /connect keeps the DFX Wallet tile with the switch loginWalletChoiceWithoutPasskey on.
    await page.goto('/connect?feature=Passkey&lang=en');

    await page.getByRole('button', { name: 'DFX Bitcoin Wallet', exact: true }).click();

    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
  });

  test('opens the passkey wallet on /wallet from the Passkey tile of /login and keeps the query', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    await page.goto('/login?feature=Passkey&lang=en');

    await page.getByRole('button', { name: 'Passkey', exact: true }).click();

    // A link like the other entries of the wallet: no sign-in in place on /login.
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Log in to DFX', exact: true })).toHaveCount(0);
    // No screenshot: /wallet with its sign-in is the baseline of wallet-entry.spec.ts.
  });

  test('offers no entry into the passkey wallet to an integrator sign-in with a redirect-uri', async ({ page }) => {
    // The hiding of loginWalletChoiceWithoutPasskey is switched off, so only the redirect-uri rule hides the DFX Bitcoin
    // Wallet in the wallet selection below.
    await switchLoginChoiceHidingOff(page);
    await installRoutes(page);
    // A return target the app accepts (a local page; an https target must be a known partner page).
    const redirect = encodeURIComponent('http://localhost:4000/return');
    await page.goto(`/login?feature=Passkey&lang=en&redirect-uri=${redirect}`);

    // With a partner's return the sign-in shows the tiles of the app's own grid.
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(0);

    // "Crypto wallet" of the same sign-in leads to the wallet selection, which offers no DFX Bitcoin Wallet either: with
    // the hiding off, its absence is the redirect-uri rule's.
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
  });
});
