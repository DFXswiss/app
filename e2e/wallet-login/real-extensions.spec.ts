/**
 * Opt-in check with the real Rabby and MetaMask extensions (project `extensions` of playwright.wallet-login.config.ts,
 * started only by hand: scripts/wallet-login-regression/run.sh extensions).
 *
 * Each case starts Chromium with a fresh, empty, temporary profile and the unpacked extensions given by
 * WALLET_LOGIN_RABBY_EXTENSION and WALLET_LOGIN_METAMASK_EXTENSION (fetch-extensions.sh fetches the pinned, checksum
 * verified release builds). No wallet is created or imported, no seed or key exists, and no request is approved: the
 * cases read what the extensions inject and what the app's wallet choice shows, then close the profile and delete it.
 * The DFX API is the same double as in the other specs. Facts about the extensions are plain cases, and so are the
 * expectations of #2225 (#2225-F1a, #2225-F1b), strict cases until the duplicate Rabby entry was fixed.
 */
// The plain test object: each case starts its own browser with the extensions, so no default browser is needed.
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiDouble, walletPicker } from './fixtures';

interface Extension {
  label: 'Rabby' | 'MetaMask';
  dir: string;
  version: string;
}

function extension(label: Extension['label'], variable: string): Extension {
  const dir = process.env[variable];
  if (!dir) {
    throw new Error(
      `${variable} is not set: name the unpacked ${label} extension (scripts/wallet-login-regression/fetch-extensions.sh ` +
        'fetches the pinned build and prints the variables)',
    );
  }
  // Chromium separates the directories of --load-extension by commas
  if (dir.includes(',')) throw new Error(`${variable}=${dir} holds a comma, which --load-extension cannot take`);
  const manifestFile = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestFile))
    throw new Error(`${variable}=${dir} holds no manifest.json of an unpacked extension`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as { name: string; version: string };
  let name = manifest.name;
  const message = /^__MSG_(\w+)__$/.exec(name);
  if (message) {
    const messages = JSON.parse(fs.readFileSync(path.join(dir, '_locales', 'en', 'messages.json'), 'utf8'));
    name = messages[message[1]]?.message ?? name;
  }
  if (!name.toLowerCase().includes(label.toLowerCase())) {
    throw new Error(`${variable}=${dir} is "${name}", not the ${label} extension`);
  }
  return { label, dir, version: manifest.version };
}

const rabby = () => extension('Rabby', 'WALLET_LOGIN_RABBY_EXTENSION');
const metaMask = () => extension('MetaMask', 'WALLET_LOGIN_METAMASK_EXTENSION');

interface Injected {
  windowEthereum: { isMetaMask?: boolean; isRabby?: boolean } | null;
  announced: { name?: string; rdns?: string; isWindowEthereum: boolean }[];
}

async function withExtensions(
  extensions: Extension[],
  run: (page: Page, context: BrowserContext, api: ApiDouble) => Promise<void>,
  baseURL: string,
): Promise<void> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-login-profile-'));
  const dirs = extensions.map((e) => e.dir).join(',');
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.WALLET_LOGIN_CHROMIUM || undefined,
    headless: process.env.WALLET_LOGIN_HEADED !== '1',
    baseURL,
    locale: 'en-US',
    args: [
      `--disable-extensions-except=${dirs}`,
      `--load-extension=${dirs}`,
      // no host but this machine resolves, also for the extensions' own background requests (a proxy does not reach
      // localhost in a persistent context, and a route does not see an extension's service worker)
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ],
  });
  try {
    const api = new ApiDouble({ delays: {}, blocked: new Set() });
    await api.install(context);
    // With Rabby and MetaMask together the page gets uncaught rejections ("[object Object]") that the dev server's error
    // overlay (an element of `npm start` only, not of the app) lays over the page, where it takes every click. The
    // overlay is hidden here, and each page error is kept as an annotation of the case instead.
    await context.addInitScript(() => {
      const hide = () => {
        const style = document.createElement('style');
        style.textContent = '#webpack-dev-server-client-overlay { display: none !important; }';
        document.head.appendChild(style);
      };
      if (document.head) hide();
      else document.addEventListener('DOMContentLoaded', hide);
    });
    context.on('weberror', (error) =>
      test.info().annotations.push({ type: 'page error', description: String(error.error().message).slice(0, 200) }),
    );
    // a freshly installed extension injects into pages only once its background has started (Rabby measured so)
    await expect
      .poll(() => context.serviceWorkers().filter((w) => w.url().startsWith('chrome-extension://')).length, {
        timeout: 30_000,
        message: 'the background of every extension started',
      })
      .toBeGreaterThanOrEqual(extensions.length);
    const page = await context.newPage();
    try {
      await injecting(page);
      await run(page, context, api);
    } catch (e) {
      // the persistent context is no fixture, so Playwright keeps no screenshot of it by itself
      const info = test.info();
      await page
        .screenshot({ path: info.outputPath('failed.png') })
        .then(() =>
          info.attachments.push({ name: 'screenshot', path: info.outputPath('failed.png'), contentType: 'image/png' }),
        )
        .catch(() => undefined);
      fs.writeFileSync(
        info.outputPath('page.txt'),
        await page
          .locator('body')
          .innerText()
          .catch(() => ''),
      );
      throw e;
    }
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

/**
 * Waits until the extensions inject into the app's pages. Measured with Rabby 0.94.20 in a fresh profile: a page opened
 * before Rabby's first-run tab had opened stays without `window.ethereum` for good, while every page opened after it
 * gets it; so the page is opened again until the provider is there.
 */
async function injecting(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await page.goto('/login?blockchain=Ethereum&lang=en');
    const present = await page
      .waitForFunction(() => 'ethereum' in window, undefined, { timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (present) return;
  }
  throw new Error('the extensions injected no window.ethereum into the app within six page loads');
}

async function injected(page: Page): Promise<Injected> {
  await page.goto('/login?blockchain=Ethereum&lang=en');
  // the extensions inject at document start; their EIP-6963 answer comes on request
  await page.waitForLoadState('load');
  await page.waitForFunction(() => 'ethereum' in window, undefined, { timeout: 15_000 }).catch(() => undefined);
  return page.evaluate(async () => {
    const found: { info?: { name?: string; rdns?: string }; provider?: unknown }[] = [];
    const listener = (event: Event) => found.push((event as CustomEvent).detail);
    window.addEventListener('eip6963:announceProvider', listener);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    window.removeEventListener('eip6963:announceProvider', listener);
    const eth = (window as unknown as { ethereum?: { isMetaMask?: boolean; isRabby?: boolean } }).ethereum;
    return {
      windowEthereum: eth ? { isMetaMask: eth.isMetaMask, isRabby: eth.isRabby } : null,
      announced: found.map((d) => ({ name: d.info?.name, rdns: d.info?.rdns, isWindowEthereum: d.provider === eth })),
    };
  });
}

// The metrics record of a login attempt that asked a wallet: it ended after the wallet search, so no picker stood
// between the search and the wallet.
function askedRecord(api: ApiDouble): Record<string, unknown> | undefined {
  return api.metrics.map((m) => m.record).find((r) => r.phase !== 'discovery');
}

/** The wallet choice the app shows for the browser wallet tile, or undefined when it asks one wallet directly. */
async function choice(page: Page, api: ApiDouble): Promise<string[] | undefined> {
  // the login page, opened again until the extensions injected into it (a run showed a page without Rabby's provider
  // even after an earlier page had it), then the visitor's two clicks
  await injecting(page);
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 60_000 });
  await page.locator('[data-dfx-tile="metamask"]').click();
  const status = page.getByRole('status');
  await expect
    .poll(
      async () =>
        (await walletPicker(page).count()) > 0 ||
        // allInnerTexts does not wait: innerText would wait for a status element the picker view does not have
        /confirm the connection/i.test((await status.allInnerTexts()).join(' ')) ||
        // a wallet without an account (a fresh profile) refuses the connection at once (Rabby 0.94.20 measured: 4001
        // "wallet must has at least one account"), and the screen goes back before its connection step can be read;
        // the attempt's metrics record still shows that the app asked the wallet
        askedRecord(api) !== undefined,
      {
        timeout: 30_000,
        message: 'neither the wallet picker nor the connection step appeared, and no wallet was asked',
      },
    )
    .toBe(true);
  if (!(await walletPicker(page).count())) return undefined;
  return (await walletPicker(page).getByRole('button').allInnerTexts()).map((t) => t.trim());
}

test.describe('real extensions in a fresh profile', () => {
  test('Rabby alone announces a provider that is another object than window.ethereum', async ({ baseURL }, info) => {
    const ext = rabby();
    info.annotations.push({ type: 'extension', description: `Rabby ${ext.version}` });
    await withExtensions(
      [ext],
      async (page) => {
        const seen = await injected(page);
        expect(seen.windowEthereum).toMatchObject({ isRabby: true });
        expect(seen.announced).toEqual([{ name: 'Rabby Wallet', rdns: 'io.rabby', isWindowEthereum: false }]);
      },
      baseURL as string,
    );
  });

  test('#2225-F1a real Rabby alone shows no wallet picker', async ({ baseURL }, info) => {
    const ext = rabby();
    info.annotations.push({ type: 'extension', description: `Rabby ${ext.version}` });
    await withExtensions(
      [ext],
      async (page, _context, api) => {
        const picker = await choice(page, api);
        expect(
          picker,
          `#2225-F1a: real Rabby ${ext.version} alone is offered as ${JSON.stringify(picker)}`,
        ).toBeUndefined();
        // the attempt that asked Rabby found exactly one wallet: Rabby's two objects are one entry
        await expect.poll(() => askedRecord(api), { timeout: 30_000 }).toBeDefined();
        expect(askedRecord(api)).toMatchObject({ walletFamily: 'rabby', walletSource: 'eip6963', walletCount: 1 });
      },
      baseURL as string,
    );
  });

  test('MetaMask alone announces window.ethereum itself, and the app asks it without a picker', async ({
    baseURL,
  }, info) => {
    const ext = metaMask();
    info.annotations.push({ type: 'extension', description: `MetaMask ${ext.version}` });
    await withExtensions(
      [ext],
      async (page, _context, api) => {
        const seen = await injected(page);
        expect(seen.windowEthereum).toMatchObject({ isMetaMask: true });
        expect(seen.announced).toEqual([{ name: 'MetaMask', rdns: 'io.metamask', isWindowEthereum: true }]);
        expect(await choice(page, api)).toBeUndefined();
        await expect(page.getByRole('status')).toContainText('MetaMask');
      },
      baseURL as string,
    );
  });

  test('Rabby and MetaMask together announce one provider each', async ({ baseURL }, info) => {
    const exts = [rabby(), metaMask()];
    info.annotations.push({ type: 'extension', description: exts.map((e) => `${e.label} ${e.version}`).join(', ') });
    await withExtensions(
      exts,
      async (page) => {
        const seen = await injected(page);
        expect(seen.announced.map((a) => a.rdns).sort()).toEqual(['io.metamask', 'io.rabby']);
      },
      baseURL as string,
    );
  });

  test('#2225-F1b real Rabby and MetaMask together: the picker lists each wallet once', async ({ baseURL }, info) => {
    const exts = [rabby(), metaMask()];
    info.annotations.push({ type: 'extension', description: exts.map((e) => `${e.label} ${e.version}`).join(', ') });
    await withExtensions(
      exts,
      async (page, _context, api) => {
        const picker = await choice(page, api);
        // two wallets always show the picker; its absence is no #2225 finding and fails on the first line
        expect(picker, 'two real wallets show the wallet picker').toBeDefined();
        expect(
          [...(picker ?? [])].sort(),
          `#2225-F1b: the picker of real Rabby and MetaMask is ${JSON.stringify(picker)}`,
        ).toEqual(['MetaMask', 'Rabby Wallet']);
      },
      baseURL as string,
    );
  });
});
