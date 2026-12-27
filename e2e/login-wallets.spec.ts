import { hexlify, randomBytes, Wallet } from 'ethers';
import { expect, imagesLoaded, test, type Page, type Route } from './visual/fixtures';

// The wallet selection on /login/wallet (page id 'wallets'). Bootstrap calls are mocked so the signed-out
// selection renders without a live API; branded wallet logos are the app's own files under public/images/wallets/.
// The login's wallet selection (/login -> Crypto wallet, /login/wallet) offers no DFX Bitcoin Wallet; it is photographed
// in the wallet card and in the older tile grid (?borderless=1 and ?headless=true). The link of the DFX Bitcoin Wallet
// tile to /wallet is checked on /connect, which keeps the tile.
// DFX Bitcoin Wallet keeps develop's fallback wallet icon: its feature-tree tile is not a wallet tile (no `wallet` field), so the choice does not render the tile image.
// The suite runs on localhost, a test network host, which replaces only the gate of walletEntryPoints and the URL flag
// ?feature=Passkey for the DFX Wallet tile; the login's selection does not show it there either. A green run does not prove the rule on other hosts (the tile with the switch walletEntryPoints,
// otherwise only with ?feature=Passkey); the Jest suites feature-tree.test.tsx and wallet-ungated.test.tsx cover that,
// and e2e-stack/specs/auth.spec.ts and wallet-entry-points.spec.ts run on a non-test host.

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

// The DFX login text the API answers in GET auth/signMessage after its environment prefix and before the address.
const LOGIN_TEXT =
  'By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

// A new Web3 V3 key file as the agent form writes it (ethers' scrypt profile), made in the test runner.
async function agentKeyFile(password: string): Promise<string> {
  return new Wallet(hexlify(randomBytes(32))).encrypt(password);
}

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

// The device's prompt stays open and every call of navigator.credentials.get is counted; wallet-api hands out its
// challenge, so a login that starts reaches the prompt.
async function countPasskeyPrompts(page: Page): Promise<() => Promise<number | undefined>> {
  await page.addInitScript(() => {
    const counted = window as unknown as { __passkeyPrompts?: number };
    counted.__passkeyPrompts = 0;
    navigator.credentials.get = (() => {
      counted.__passkeyPrompts = (counted.__passkeyPrompts ?? 0) + 1;
      return new Promise(() => undefined);
    }) as CredentialsContainer['get'];
  });
  await page.route('**/v1/wallet/authenticate/begin', (route) =>
    fulfillJson(route, {
      challengeId: '11111111-1111-4111-8111-111111111111',
      challenge: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64url'),
      rpId: 'localhost',
      timeout: 600000,
    }),
  );
  return () => page.evaluate(() => (window as unknown as { __passkeyPrompts?: number }).__passkeyPrompts);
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
  test('shows the AI agent key file, creation and password mismatch on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);
    await page.goto('/login?lang=en');
    await page.getByRole('button', { name: 'Key pair (suitable for AI agents)', exact: true }).click();
    await expect(page.getByLabel('Encrypted key file')).toBeVisible();
    await expect(page).toHaveScreenshot('agent-open.png', { fullPage: true, animations: 'disabled' });
    await page.getByRole('button', { name: 'Create an agent wallet' }).click();
    await expect(page.getByLabel('Repeat the key file password')).toBeVisible();
    await expect(page).toHaveScreenshot('agent-new.png', { fullPage: true, animations: 'disabled' });
    await page.getByLabel('New password', { exact: false }).fill('example mismatch');
    await page.getByLabel('Repeat the key file password').fill('different');
    await page.getByRole('button', { name: 'Create wallet and save file' }).click();
    await expect(page.getByText('Use at least 16 characters and enter the same password twice.')).toBeVisible();
    await expect(page).toHaveScreenshot('agent-mismatch.png', { fullPage: true, animations: 'disabled' });
  });

  // The other variants of the agent form for the handbook: the first login after a new wallet, each error a sign-in
  // can show and the busy state. The routes only bring the form into each state; the real sign-in is tested in
  // e2e-stack/specs/auth.spec.ts. "Could not save the key file" needs a failing key generation or download, which
  // the browser does not produce on request (declared in the pull request).
  test('shows the AI agent first login, sign-in errors and busy state on a phone', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);

    // A key file in the format the app writes, made for this run; no API ever sees it.
    const password = 'handbook key file password';
    const keyFile = {
      name: 'agent.json',
      mimeType: 'application/json',
      buffer: Buffer.from(await agentKeyFile(password)),
    };

    let signInfo: 'foreign' | 'valid' | 'held' = 'foreign';
    let releaseHeld: (() => void) | undefined;
    await page.route('**/v1/auth/signMessage**', async (route) => {
      const address = new URL(route.request().url()).searchParams.get('address') ?? '';
      if (signInfo === 'held') await new Promise<void>((release) => (releaseHeld = release));
      const prefix = signInfo === 'foreign' ? '[stg]_' : '[dev]_';
      await fulfillJson(route, { message: `${prefix}${LOGIN_TEXT}${address}` });
    });
    await page.route('**/v1/auth', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Bad' }) })
        : route.fallback(),
    );

    await page.goto('/login?lang=en');
    await page.getByRole('button', { name: 'Key pair (suitable for AI agents)', exact: true }).click();

    // A new wallet: the first-login view with the new address (masked: it is random)
    await page.getByRole('button', { name: 'Create an agent wallet' }).click();
    await page.getByLabel('New password', { exact: false }).fill(password);
    await page.getByLabel('Repeat the key file password').fill(password);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Create wallet and save file' }).click();
    await download;
    await expect(page.getByText('Open the file you just saved to complete your first login.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page).toHaveScreenshot('agent-first-login.png', {
      fullPage: true,
      animations: 'disabled',
      mask: [page.locator('[data-dfx-agent="login"] code')],
    });

    async function signIn(file: typeof keyFile): Promise<void> {
      await page.getByLabel('Encrypted key file').setInputFiles(file);
      await page.getByLabel('Key file password', { exact: true }).fill(password);
      await page.locator('[data-dfx-agent="login"] button[type="submit"]').click();
    }

    // A file that is no key file of the app
    await page.getByRole('button', { name: 'Open an existing wallet' }).click();
    await signIn({ ...keyFile, buffer: Buffer.from('{}') });
    await expect(page.getByRole('alert')).toHaveText('Check the key file and its password.', { timeout: 30_000 });
    await expect(page).toHaveScreenshot('agent-file-error.png', { fullPage: true, animations: 'disabled' });

    // A sign-in request for another environment's login text
    await signIn(keyFile);
    await expect(page.getByRole('alert')).toHaveText('Could not verify the DFX sign-in request. Try again.', {
      timeout: 30_000,
    });
    await expect(page).toHaveScreenshot('agent-verify-error.png', { fullPage: true, animations: 'disabled' });

    // DFX refuses the sign-in
    signInfo = 'valid';
    await signIn(keyFile);
    await expect(page.getByRole('alert')).toHaveText('Connection failed!', { timeout: 30_000 });
    await expect(page).toHaveScreenshot('agent-login-error.png', { fullPage: true, animations: 'disabled' });

    // While the sign-in runs
    signInfo = 'held';
    await signIn(keyFile);
    await expect(page.getByRole('button', { name: 'Please wait…' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => releaseHeld !== undefined, { timeout: 30_000 }).toBe(true);
    await expect(page).toHaveScreenshot('agent-busy.png', { fullPage: true, animations: 'disabled' });
    releaseHeld?.();
  });

  test('starts with MetaMask and hardware wallets, without the DFX Wallet and Alby', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/login/wallet?lang=en');

    const options = page.locator('.dfx-wallet-auth-choices').getByRole('button');
    // No DFX Bitcoin Wallet in the login's selection.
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
      // No DFX Bitcoin Wallet in the login's selection.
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

  // The older tile grid of the login's wallet selection, which a standalone visitor gets without the wallet card
  // (src/components/layout.tsx, usesWalletDesign): ?borderless=1 (no padding) and ?headless=true (in a tab of its own
  // with the header and the content padding). Each with both entries, on desktop and on a phone, with the whole grid in
  // the picture.
  for (const layout of [
    { name: 'borderless', query: 'borderless=1' },
    { name: 'headless', query: 'headless=true' },
  ]) {
    for (const size of [
      { name: 'desktop', width: 1280, height: 1040, suffix: '' },
      { name: 'phone', width: 390, height: 844, suffix: '-phone' },
    ]) {
      test(`shows the login wallet selection as a tile grid with ?${layout.query} (${size.name})`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await installRoutes(page);
        const dfxWallet = page.locator('img[data-dfx-tile="dfx-passkey-wallet"]');

        await page.goto(`/login?lang=en&${layout.query}`);
        await page.locator('img[data-dfx-tile="login-with-crypto-wallet"]').click();
        await expect(page.locator('img[data-dfx-tile="metamask"]')).toBeVisible();
        await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
        await expect(dfxWallet).toHaveCount(0);
        await imagesLoaded(page);
        await showWholeGrid(page);
        await expect(page).toHaveScreenshot(`login-wallets-${layout.name}-login-crypto-wallet${size.suffix}.png`, {
          fullPage: true,
          animations: 'disabled',
        });

        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`/login/wallet?lang=en&${layout.query}`);
        await expect(page.locator('img[data-dfx-tile="metamask"]')).toBeVisible();
        await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
        await expect(dfxWallet).toHaveCount(0);
        await imagesLoaded(page);
        await showWholeGrid(page);
        await expect(page).toHaveScreenshot(`login-wallets-${layout.name}${size.suffix}.png`, {
          fullPage: true,
          animations: 'disabled',
        });
      });
    }
  }

  test('opens the passkey wallet on /wallet from the DFX Wallet tile of /connect and keeps the query', async ({
    page,
  }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    // /connect keeps the DFX Wallet tile, which the login's selection does not offer.
    await page.goto('/connect?feature=Passkey&lang=en');

    await page.getByRole('button', { name: 'DFX Web Wallet', exact: true }).click();

    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
  });

  // Product owner order of 2026-12-17, switch walletPasskeyTilePrompt as the test switch set holds it: the click is the
  // choice of the passkey sign-in, so /wallet opens its prompt instead of its login card (passkey-login.spec.ts, "the
  // Passkey tile of /login", follows it to the open wallet). The prompts are counted in the page (a reload resets them)
  // and the views are checked at single moments, without an observer.
  test('opens the passkey prompt on /wallet from the Passkey tile of /login and keeps the query', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    const prompts = await countPasskeyPrompts(page);
    await page.goto('/login?feature=Passkey&lang=en');

    await page.getByRole('button', { name: 'Passkey', exact: true }).click();

    // Without a fresh sign-in target the tile leaves /login for /wallet, which opens the passkey prompt itself.
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Log in to DFX', exact: true })).toHaveCount(0);
    // The prompt itself opened, once, without a click on Log in.
    await expect.poll(prompts).toBe(1);
    // No screenshot: this view is the baseline passkey-login-preparing-ceremony.png of passkey-login.spec.ts.
  });

  // The other entries keep the login card: here DFX Bitcoin Wallet of the selection (above) and a direct /wallet.
  test('shows the login card of /wallet opened directly, without a prompt', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    const prompts = await countPasskeyPrompts(page);
    await page.goto('/wallet?feature=Passkey&lang=en');
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    // The login card is the settled view: no prompt opened on the way to it.
    expect(await prompts()).toBe(0);
  });

  test('offers no entry into the passkey wallet to an integrator sign-in with a redirect-uri', async ({ page }) => {
    await installRoutes(page);
    // A return target the app accepts (a local page; an https target must be a known partner page).
    const redirect = encodeURIComponent('http://localhost:4000/return');
    await page.goto(`/login?feature=Passkey&lang=en&redirect-uri=${redirect}`);

    // With a partner's return the sign-in shows the tiles of the app's own grid.
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(0);

    // "Crypto wallet" of the same sign-in leads to the wallet selection, which offers no DFX Bitcoin Wallet either.
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
  });
});
