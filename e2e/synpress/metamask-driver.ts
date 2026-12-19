/**
 * MetaMask driver for the hand-run MetaMask specs in e2e/synpress.
 *
 * It replaces the Synpress packages, whose pinned zod 3.22.4 carries the high advisory
 * GHSA-mrhx-c7xc-m3w5 and does not load with a fixed zod. It drives exactly what the specs use, in
 * MetaMask 11.9.1 inside Chrome 126 (the last Chrome with Manifest V2), the versions that
 * `npm run synpress:setup` installs:
 *
 * - `MetaMask`: importWallet, connectToDapp, confirmSignature, confirmTransaction and switchNetwork,
 *   with the constructor arguments of the Synpress class (context, MetaMask page, password,
 *   extension id).
 * - `defineWalletSetup` and `metaMaskFixtures`: a wallet setup and the Playwright fixtures that start
 *   Chrome with MetaMask, run the setup on a fresh profile, unlock MetaMask and hand out `context`,
 *   `metamaskPage`, `extensionId`, `metamask` and a `page` opened at the base URL.
 * - `launchMetaMaskContext` and `findExtensionId`: the browser start that custom-fixtures.ts shares.
 *
 * The selectors follow the data-testid attributes of MetaMask 11.9.1. e2e/synpress/metamask-driver.spec.ts
 * proves every function against that MetaMask and a local anvil chain.
 */

import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const METAMASK_VERSION = '11.9.1';
export const CHROME_VERSION = '126.0.6478.0';

/** Where `npm run synpress:download-metamask` unpacks the extension. */
export const METAMASK_PATH = path.join(process.cwd(), `.cache-synpress/metamask-chrome-${METAMASK_VERSION}`);

const NOTIFICATION_TIMEOUT = 30_000;
const STEP_TIMEOUT = 20_000;
const NETWORK_LIST_TIMEOUT = 5_000;
const POPOVER_AFTER_UNLOCK_TIMEOUT = 5_000;

const testId = (id: string): string => `[data-testid="${id}"]`;

const FOOTER_NEXT = testId('page-container-footer-next');
const SIGNATURE_SIGN = testId('signature-sign-button');
const SCROLL_DOWN = testId('signature-request-scroll-button');
const NETWORK_DISPLAY = testId('network-display');
const NETWORK_ITEM = '.multichain-network-list-menu-content-wrapper .multichain-network-list-item';
const TEST_NETWORK_TOGGLE = '.multichain-network-list-menu-content-wrapper label.toggle-button';
// The close button of a popover such as "What's new", which MetaMask shows a moment after the unlock.
const POPOVER_CLOSE = `#popover-content ${testId('popover-close')}, #popover-content button[aria-label="Close"]`;
const NEW_NETWORK_GOT_IT = '.new-network-info__wrapper button.btn-primary';
const RECOVERY_REMINDER_GOT_IT = '.recovery-phrase-reminder button.btn-primary';

/**
 * The Chrome 126 binary that `npm run synpress:install-chrome` installs into ./chrome for this
 * platform, or METAMASK_CHROME_PATH when it is set.
 */
export function chromePath(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.METAMASK_CHROME_PATH) return env.METAMASK_CHROME_PATH;
  const root = path.join(process.cwd(), 'chrome');
  const app = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? path.join(root, `mac_arm-${CHROME_VERSION}`, 'chrome-mac-arm64', app)
      : path.join(root, `mac-${CHROME_VERSION}`, 'chrome-mac-x64', app);
  }
  if (platform === 'linux' && arch === 'x64') {
    return path.join(root, `linux-${CHROME_VERSION}`, 'chrome-linux64', 'chrome');
  }
  throw new Error(`No Chrome ${CHROME_VERSION} for MetaMask on ${platform} ${arch}. Set METAMASK_CHROME_PATH.`);
}

export interface LaunchOptions {
  /** The profile directory; an empty string starts a temporary one. */
  userDataDir?: string;
  /** The base URL of the context's pages. */
  baseURL?: string;
  /** The unpacked MetaMask extension. */
  extensionPath?: string;
}

/** Starts Chrome 126 with MetaMask 11.9.1. */
export async function launchMetaMaskContext({
  userDataDir = '',
  baseURL,
  extensionPath = METAMASK_PATH,
}: LaunchOptions = {}): Promise<BrowserContext> {
  if (!fs.existsSync(extensionPath)) {
    throw new Error(`MetaMask ${METAMASK_VERSION} is missing at ${extensionPath}. Run npm run synpress:setup.`);
  }
  return chromium.launchPersistentContext(userDataDir, {
    executablePath: chromePath(),
    headless: false,
    baseURL,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--disable-default-apps',
      '--disable-popup-blocking',
      '--disable-translate',
      '--disable-sync',
      // The driver reads the English MetaMask UI.
      '--lang=en-US',
      '--accept-lang=en-US,en',
    ],
    locale: 'en-US',
    viewport: { width: 1280, height: 720 },
  });
}

/**
 * The id of the MetaMask extension, as chrome://extensions names it. Playwright lists no background
 * page of MetaMask 11.9.1, and an onboarded profile opens no MetaMask tab by itself.
 */
export async function findExtensionId(context: BrowserContext): Promise<string> {
  const page = await context.newPage();
  try {
    await page.goto('chrome://extensions');
    const extensions = (await page.evaluate('chrome.management.getAll()')) as { id: string; name: string }[];
    const metamask = extensions.find((extension) => extension.name === 'MetaMask');
    if (!metamask) throw new Error(`MetaMask is not installed. Extensions: ${extensions.map((e) => e.name).join(', ')}`);
    return metamask.id;
  } finally {
    await page.close();
  }
}

/** Clicks the locator when it shows within the time; a popover that never shows is no error. */
async function clickIfVisible(page: Page, selector: string, timeout = 1_000): Promise<void> {
  const locator = page.locator(selector).first();
  if (await locator.waitFor({ state: 'visible', timeout }).then(() => true, () => false)) {
    await locator.click();
  }
}

async function closePopovers(page: Page, timeout = 1_000): Promise<void> {
  await clickIfVisible(page, POPOVER_CLOSE, timeout);
  await clickIfVisible(page, NEW_NETWORK_GOT_IT);
  await clickIfVisible(page, RECOVERY_REMINDER_GOT_IT);
}

/**
 * MetaMask's request window (notification.html) that shows the selector. The window of the previous
 * request may still be listed while it closes, so every open one is asked, the newest first.
 */
async function requestWindow(context: BrowserContext, extensionId: string, selector: string): Promise<Page> {
  const url = `chrome-extension://${extensionId}/notification.html`;
  const deadline = Date.now() + NOTIFICATION_TIMEOUT;
  while (Date.now() < deadline) {
    const windows = context.pages().filter((page) => !page.isClosed() && page.url().startsWith(url));
    for (const page of windows.reverse()) {
      if (await page.locator(selector).first().isVisible().catch(() => false)) return page;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`MetaMask shows no request window with ${selector} within ${NOTIFICATION_TIMEOUT} ms.`);
}

async function clickFooterNext(page: Page): Promise<void> {
  const next = page.locator(FOOTER_NEXT);
  await expect(next).toBeEnabled({ timeout: STEP_TIMEOUT });
  await next.click();
}

export class MetaMask {
  /**
   * @param context - the browser context MetaMask runs in
   * @param page - MetaMask's own page (home.html)
   * @param password - the wallet password
   * @param extensionId - the extension id; needed for every request window (connect, sign, send)
   */
  constructor(
    readonly context: BrowserContext,
    readonly page: Page,
    readonly password: string,
    readonly extensionId?: string,
  ) {}

  private requireExtensionId(): string {
    if (!this.extensionId) throw new Error('MetaMask extension id is missing: pass it to the MetaMask constructor.');
    return this.extensionId;
  }

  /** Onboards MetaMask by importing the seed phrase and setting the password. */
  async importWallet(seedPhrase: string): Promise<void> {
    const page = this.page;
    const words = seedPhrase.trim().split(/\s+/);
    await page.locator(testId('onboarding-terms-checkbox')).click({ timeout: STEP_TIMEOUT });
    await page.locator(testId('onboarding-import-wallet')).click();
    await page.locator(testId('metametrics-no-thanks')).click({ timeout: STEP_TIMEOUT });
    if (words.length !== 12) {
      await page.locator('.import-srp__number-of-words-dropdown select').selectOption(String(words.length));
    }
    for (const [index, word] of words.entries()) {
      await page.locator(testId(`import-srp__srp-word-${index}`)).fill(word);
    }
    await page.locator(testId('import-srp-confirm')).click();
    await page.locator(testId('create-password-new')).fill(this.password, { timeout: STEP_TIMEOUT });
    await page.locator(testId('create-password-confirm')).fill(this.password);
    await page.locator(testId('create-password-terms')).click();
    await page.locator(testId('create-password-import')).click();
    await page.locator(testId('onboarding-complete-done')).click({ timeout: STEP_TIMEOUT });
    await page.locator(testId('pin-extension-next')).click({ timeout: STEP_TIMEOUT });
    await page.locator(testId('pin-extension-done')).click({ timeout: STEP_TIMEOUT });
    await expect(page.locator(NETWORK_DISPLAY)).toBeVisible({ timeout: STEP_TIMEOUT });
    await closePopovers(page);
  }

  /** Unlocks MetaMask on its home page. */
  async unlock(): Promise<void> {
    await this.page.locator(testId('unlock-password')).fill(this.password, { timeout: STEP_TIMEOUT });
    await this.page.locator(testId('unlock-submit')).click();
    await expect(this.page.locator(NETWORK_DISPLAY)).toBeVisible({ timeout: STEP_TIMEOUT });
    await closePopovers(this.page, POPOVER_AFTER_UNLOCK_TIMEOUT);
  }

  /** Approves the connection request of the dapp with the selected account (Next, then Connect). */
  async connectToDapp(): Promise<void> {
    const page = await requestWindow(this.context, this.requireExtensionId(), FOOTER_NEXT);
    await clickFooterNext(page);
    await clickFooterNext(page);
  }

  /** Signs the waiting signature request; a typed-data request is scrolled to its end first. */
  async confirmSignature(): Promise<void> {
    // A personal message shows Sign in the page footer, a typed-data request in the signature footer.
    const sign = `${FOOTER_NEXT}, ${SIGNATURE_SIGN}`;
    const page = await requestWindow(this.context, this.requireExtensionId(), sign);
    const next = page.locator(sign);
    const scroll = page.locator(SCROLL_DOWN);
    while (await next.isDisabled()) {
      await scroll.click({ timeout: STEP_TIMEOUT });
    }
    await next.click();
  }

  /** Confirms the waiting transaction with the gas fee the site suggests. */
  async confirmTransaction(): Promise<void> {
    const page = await requestWindow(this.context, this.requireExtensionId(), FOOTER_NEXT);
    await clickFooterNext(page);
  }

  /** Selects the network by its name in MetaMask's network list; test networks are shown first when asked. */
  async switchNetwork(networkName: string, isTestnet = false): Promise<void> {
    const page = this.page;
    await closePopovers(page);
    await page.locator(NETWORK_DISPLAY).click();
    if (isTestnet) {
      const toggle = page.locator(TEST_NETWORK_TOGGLE).first();
      if ((await toggle.getAttribute('class'))?.includes('toggle-button--off')) await toggle.click();
    }
    const items = page.locator(NETWORK_ITEM);
    await expect(items.first()).toBeVisible({ timeout: STEP_TIMEOUT });
    // The test networks show a moment after the toggle, so the list is awaited for the name.
    const exactName = new RegExp(`^\\s*${networkName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
    const item = items.filter({ has: page.locator('p', { hasText: exactName }) }).first();
    if (!(await item.waitFor({ state: 'visible', timeout: NETWORK_LIST_TIMEOUT }).then(() => true, () => false))) {
      // MetaMask's LavaMoat refuses scripts in its page (allTextContents), so each name is read on its own.
      const names: string[] = [];
      for (const name of await items.locator('p').all()) names.push(((await name.textContent()) ?? '').trim());
      throw new Error(`MetaMask has no network named ${networkName}. Networks: ${names.join(', ')}`);
    }
    await item.click();
    await expect(page.locator(NETWORK_DISPLAY)).toContainText(networkName, { timeout: STEP_TIMEOUT });
    await closePopovers(page);
  }
}

export interface WalletSetup {
  walletPassword: string;
  fn: (context: BrowserContext, walletPage: Page) => Promise<void>;
}

/** A wallet setup: the password and the steps that onboard a fresh MetaMask (usually importWallet). */
export function defineWalletSetup(walletPassword: string, fn: WalletSetup['fn']): WalletSetup {
  return { walletPassword, fn };
}

export interface MetaMaskFixtures {
  extensionId: string;
  metamaskPage: Page;
  metamask: MetaMask;
}

/** MetaMask's home page in the context, opened when it is not open yet. */
async function openHome(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`chrome-extension://${extensionId}/home.html`);
  return page;
}

/**
 * Playwright fixtures with MetaMask: every test gets a fresh profile that the wallet setup onboards.
 * Chrome then starts again on that profile, as a cached wallet would, and MetaMask is unlocked. The
 * `page` is opened at the base URL when the project has one.
 */
export function metaMaskFixtures(walletSetup: WalletSetup) {
  let metamaskPage: Page;
  return base.extend<MetaMaskFixtures>({
    context: async ({ baseURL }, use) => {
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'metamask-profile-'));
      try {
        const setupContext = await launchMetaMaskContext({ userDataDir });
        try {
          const setupPage = await openHome(setupContext, await findExtensionId(setupContext));
          await walletSetup.fn(setupContext, setupPage);
        } finally {
          await setupContext.close();
        }
        const context = await launchMetaMaskContext({ userDataDir, baseURL });
        try {
          const extensionId = await findExtensionId(context);
          metamaskPage = await openHome(context, extensionId);
          await new MetaMask(context, metamaskPage, walletSetup.walletPassword, extensionId).unlock();
          await use(context);
        } finally {
          await context.close();
        }
      } finally {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      }
    },
    extensionId: async ({ context }, use) => {
      await use(await findExtensionId(context));
    },
    metamaskPage: async ({ context: _context }, use) => {
      await use(metamaskPage);
    },
    metamask: async ({ context, extensionId }, use) => {
      await use(new MetaMask(context, metamaskPage, walletSetup.walletPassword, extensionId));
    },
    page: async ({ context, baseURL }, use) => {
      const page = await context.newPage();
      if (baseURL) await page.goto('/');
      await use(page);
    },
  });
}
