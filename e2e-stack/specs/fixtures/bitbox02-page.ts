/**
 * A page of the harness that runs `bitbox-api`, the maker's library in the version the app uses, on the
 * `navigator.hid` of fixtures/bitbox02-hid.ts. It proves what the library and the firmware do where the product has no
 * code for it yet; it is no page of the app. The library is served from node_modules as published.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';

const ORIGIN = 'http://bitbox02-harness.e2e.test';
const LIBRARY = path.dirname(require.resolve('bitbox-api'));
const FILES: Record<string, string> = {
  'bitbox_api_bg.js': 'text/javascript',
  'webhid.js': 'text/javascript',
  'bitbox_api_bg.wasm': 'application/wasm',
};

type Outcome = 'waiting' | 'answered' | 'failed';

interface PageBitBox {
  /** Connects, unlocks and pairs; answers the pairing code the page would show. */
  connect(): Promise<string | undefined>;
  call(method: string, args: unknown[]): Promise<unknown>;
  begin(method: string, args: unknown[]): number;
  outcome(id: number): Outcome;
  closed(): number;
}

// A bundler turns the library's import of its WebAssembly file into these steps; here the page takes them itself.
const SCRIPT = `
import * as library from './bitbox_api_bg.js';
import * as webhid from './webhid.js';
const { instance } = await WebAssembly.instantiateStreaming(fetch('./bitbox_api_bg.wasm'), {
  './bitbox_api_bg.js': library,
  './webhid.js': webhid,
});
library.__wbg_set_wasm(instance.exports);

let device;
let closed = 0;
const outcomes = [];
const typed = async (work) => {
  try {
    return await work();
  } catch (error) {
    // For an error it does not know the library says only so, and keeps the original in err.
    const { code, message, err } = library.ensureError(error);
    throw new Error(code + ': ' + (err?.message ?? message));
  }
};
const invoke = (method, args) =>
  typed(async () => {
    const result = await device[method](...args.map((arg) => (arg?.bytes ? Uint8Array.from(arg.bytes) : arg)));
    if (result === null || typeof result !== 'object' || Array.isArray(result)) return result;
    return Object.fromEntries(
      Object.entries(result).map(([key, value]) => [
        key,
        value instanceof Uint8Array ? [...value] : typeof value === 'bigint' ? Number(value) : value,
      ]),
    );
  });
window.bitbox = {
  connect: () =>
    typed(async () => {
      const opened = await library.bitbox02ConnectWebHID(() => {
        closed += 1;
      });
      const pairing = await opened.unlockAndPair();
      const code = pairing.getPairingCode();
      device = await pairing.waitConfirm();
      return code;
    }),
  call: invoke,
  begin: (method, args) => {
    const id = outcomes.push('waiting') - 1;
    invoke(method, args).then(
      () => (outcomes[id] = 'answered'),
      () => (outcomes[id] = 'failed'),
    );
    return id;
  },
  outcome: (id) => outcomes[id],
  closed: () => closed,
};
`;

declare global {
  interface Window {
    bitbox: PageBitBox;
  }
}

/** A message for the device, which the page hands over as bytes. */
export const bytes = (text: string): { bytes: number[] } => ({ bytes: [...Buffer.from(text, 'utf8')] });

export class BitBox02Page {
  private constructor(private readonly page: Page) {}

  /** Opens the page of the harness; `installBitBox02Hid` comes first. */
  static async open(page: Page): Promise<BitBox02Page> {
    await page.route(`${ORIGIN}/**`, async (route) => {
      const name = path.basename(new URL(route.request().url()).pathname);
      if (name === 'bitbox02-harness') {
        await route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><title>BitBox02</title><script type="module">${SCRIPT}</script>`,
        });
      } else if (FILES[name]) {
        await route.fulfill({ contentType: FILES[name], body: fs.readFileSync(path.join(LIBRARY, name)) });
      } else {
        await route.fulfill({ status: 404, body: '' });
      }
    });
    await page.goto(`${ORIGIN}/bitbox02-harness`);
    await page.waitForFunction(() => window.bitbox !== undefined);
    return new BitBox02Page(page);
  }

  /** Connects and pairs the plugged-in device; answers the pairing code, undefined for a pairing the page remembers. */
  connect(): Promise<string | undefined> {
    return this.page.evaluate(() => window.bitbox.connect());
  }

  /** Calls a method of the paired device and waits for its answer; an error of the library reads `<code>: <message>`. */
  call<T>(method: string, ...args: unknown[]): Promise<T> {
    return this.page.evaluate(([name, values]) => window.bitbox.call(name, values), [
      method,
      args,
    ] as const) as Promise<T>;
  }

  /** Calls a method without waiting for its answer. */
  async begin(method: string, ...args: unknown[]): Promise<() => Promise<Outcome>> {
    const id = await this.page.evaluate(([name, values]) => window.bitbox.begin(name, values), [method, args] as const);
    return () => this.page.evaluate((call) => window.bitbox.outcome(call), id);
  }

  /** How often the library reported the end of a connection. */
  closed(): Promise<number> {
    return this.page.evaluate(() => window.bitbox.closed());
  }
}
