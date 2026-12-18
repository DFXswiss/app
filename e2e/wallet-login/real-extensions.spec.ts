/**
 * Opt-in check with the real Rabby and MetaMask extensions (project `extensions` of playwright.wallet-login.config.ts,
 * started only by hand: scripts/wallet-login-regression/run.sh extensions).
 *
 * Each case starts Chromium with a fresh, empty, temporary profile and the unpacked extensions given by
 * WALLET_LOGIN_RABBY_EXTENSION and WALLET_LOGIN_METAMASK_EXTENSION (fetch-extensions.sh fetches the pinned, checksum
 * verified release builds). No wallet is created or imported, no seed or key exists, and no request is approved: the
 * cases read what the extensions inject and what the app's wallet choice shows, then close the profile and delete it.
 * The DFX API is the same double as in the other specs. Facts about the extensions are plain cases; the expectations
 * of #2225 are tagged @strict.
 */
// The plain test object: each case starts its own browser with the extensions, so no default browser is needed.
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiDouble, openBrowserWalletLogin, walletPicker } from './fixtures';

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
  run: (page: Page, context: BrowserContext) => Promise<void>,
  baseURL: string,
): Promise<void> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-login-profile-'));
  const dirs = extensions.map((e) => e.dir).join(',');
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.WALLET_LOGIN_CHROMIUM || undefined,
    headless: process.env.WALLET_LOGIN_HEADED !== '1',
    baseURL,
    locale: 'en-US',
    proxy: { server: 'http://127.0.0.1:9', bypass: 'localhost,127.0.0.1' },
    args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`],
  });
  try {
    await new ApiDouble({ delays: {}, blocked: new Set() }).install(context);
    const page = await context.newPage();
    await run(page, context);
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

async function injected(page: Page): Promise<Injected> {
  await page.goto('/login?blockchain=Ethereum&lang=en');
  // the extensions inject at document start; their EIP-6963 answer comes on request
  await page.waitForLoadState('load');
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

/** The wallet choice the app shows for the browser wallet tile, or undefined when it asks one wallet directly. */
async function choice(page: Page): Promise<string[] | undefined> {
  await openBrowserWalletLogin(page);
  const status = page.getByRole('status');
  await expect
    .poll(
      async () =>
        (await walletPicker(page).count()) > 0 ||
        /confirm the connection/i.test(await status.innerText().catch(() => '')),
      {
        timeout: 30_000,
        message: 'neither the wallet picker nor the connection step appeared',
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

  test('@strict #2225-F1a real Rabby alone shows no wallet picker', async ({ baseURL }, info) => {
    const ext = rabby();
    info.annotations.push({ type: 'extension', description: `Rabby ${ext.version}` });
    await withExtensions(
      [ext],
      async (page) => {
        const picker = await choice(page);
        expect(
          picker,
          `#2225-F1a: real Rabby ${ext.version} alone is offered as ${JSON.stringify(picker)}`,
        ).toBeUndefined();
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
      async (page) => {
        const seen = await injected(page);
        expect(seen.windowEthereum).toMatchObject({ isMetaMask: true });
        expect(seen.announced).toEqual([{ name: 'MetaMask', rdns: 'io.metamask', isWindowEthereum: true }]);
        expect(await choice(page)).toBeUndefined();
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

  test('@strict #2225-F1b real Rabby and MetaMask together: the picker lists each wallet once', async ({
    baseURL,
  }, info) => {
    const exts = [rabby(), metaMask()];
    info.annotations.push({ type: 'extension', description: exts.map((e) => `${e.label} ${e.version}`).join(', ') });
    await withExtensions(
      exts,
      async (page) => {
        const picker = await choice(page);
        expect(picker, `#2225-F1b: the picker of real Rabby and MetaMask is ${JSON.stringify(picker)}`).toHaveLength(2);
        expect([...(picker ?? [])].sort()).toEqual(['MetaMask', 'Rabby Wallet']);
      },
      baseURL as string,
    );
  });
});
