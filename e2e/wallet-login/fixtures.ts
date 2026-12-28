/**
 * Doubles of the wallet login regression suite (docs/wallet-login-regression.md, issue #2225).
 *
 * The app, its router, its session handling and Chromium are real. Two things are doubles, and a green run proves
 * nothing about them (see the reality declaration in docs/test-architecture.md):
 *
 * - The DFX API: every request to `/v1/` and `/v2/` is answered by `ApiDouble` in the test process (`context.route`,
 *   so it also answers after a reload and after the app navigates). The app's API address is a closed local port, so
 *   nothing reaches a real API. The sign-in accepts a signature when it matches the challenge the double issued last;
 *   it checks no cryptography.
 * - The browser wallets: `WalletDouble` answers in the test process (`context.exposeBinding`), so a request the app
 *   sent stays open in the "wallet" across a reload of the page, as it does in a real extension. Its signature is a
 *   fixed function of the signed text, never a real key. The in-page objects it installs mirror the shapes real
 *   extensions were measured with (Rabby 0.94.20 announces a provider that is another object than window.ethereum;
 *   MetaMask 13.61.0 announces window.ethereum itself); real-extensions.spec.ts checks those shapes against the real
 *   extensions.
 */
import { createHash } from 'node:crypto';
import { expect, test as base, type BrowserContext, type Page, type Request, type Route } from '@playwright/test';

// --- the API double ---------------------------------------------------------------------------------------------

export const METRICS_PATH = '/v1/telemetry/wallet-login';

const CHF = {
  id: 1,
  name: 'CHF',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};
const ETH = {
  id: 1,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  description: 'Ethereum',
  type: 'Coin',
  category: 'Public',
  dexName: 'ETH',
  comingSoon: false,
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
  blockchain: 'Ethereum',
  decimals: 18,
  sortOrder: 0,
};

/** The text a wallet double signs, as the fixed fake signature over it (65 bytes, no key involved). */
export function fakeSignature(text: string): string {
  const hash = createHash('sha256').update(text).digest('hex');
  return `0x${(hash + hash + hash).slice(0, 130)}`;
}

function unsignedJwt(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

export interface ApiRequest {
  at: number;
  method: string;
  path: string;
  pageUrl?: string;
}

export interface MetricRecord {
  at: number;
  body: string;
  headers: Record<string, string>;
  record: Record<string, unknown>;
}

// The page a request came from; a request of the app's service worker has no frame (Playwright throws for it).
function pageOf(request: Request): string | undefined {
  try {
    return request.frame().url();
  } catch {
    return 'service worker';
  }
}

export interface ApiDoubleOptions {
  /** milliseconds before the answer, by "METHOD /path" */
  delays?: Record<string, number>;
  /** requests that fail at the network level, as a request block in DevTools does, by "METHOD /path" */
  blocked?: Set<string>;
}

export class ApiDouble {
  readonly requests: ApiRequest[] = [];
  readonly metrics: MetricRecord[] = [];
  readonly signIns: { address: string; challenge?: string; accepted: boolean }[] = [];
  private challenges = 0;
  private lastChallenge?: string;

  constructor(readonly options: ApiDoubleOptions = { delays: {}, blocked: new Set() }) {}

  block(key: string): void {
    (this.options.blocked ??= new Set()).add(key);
  }

  unblock(key: string): void {
    this.options.blocked?.delete(key);
  }

  delay(key: string, ms: number): void {
    (this.options.delays ??= {})[key] = ms;
  }

  count(key: string): number {
    return this.requests.filter((r) => `${r.method} ${r.path}` === key).length;
  }

  async install(context: BrowserContext): Promise<void> {
    // a fault of the double answers 599 with its message instead of leaving the request open (the app would wait)
    await context.route(/\/v[12]\//, (route) =>
      this.answer(route).catch((e) =>
        route
          .fulfill({ status: 599, contentType: 'text/plain', body: `wallet-login double: ${e}` })
          .catch(() => undefined),
      ),
    );
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const key = `${method} ${path}`;
    this.requests.push({ at: Date.now(), method, path, pageUrl: pageOf(request) });

    const delay = this.options.delays?.[key];
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (this.options.blocked?.has(key)) return route.abort('blockedbyclient');

    if (key === `POST ${METRICS_PATH}`) {
      this.metrics.push({
        at: Date.now(),
        body: request.postData() ?? '',
        headers: request.headers(),
        record: JSON.parse(request.postData() ?? '{}'),
      });
      return route.fulfill({ status: 204, headers: { 'x-front-api': 'local' } });
    }
    return this.respond(route, request, key);
  }

  private json(route: Route, body: unknown, status = 200): Promise<void> {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private respond(route: Route, request: Request, key: string): Promise<void> {
    switch (key) {
      case 'GET /v1/language':
        return this.json(route, [{ id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true }]);
      case 'GET /v1/fiat':
        return this.json(route, [CHF]);
      case 'GET /v1/asset':
        return this.json(route, [ETH]);
      case 'GET /v1/bankAccount':
      case 'GET /v1/country':
        return this.json(route, []);
      case 'GET /v1/setting/infoBanner':
        return this.json(route, null);
      case 'POST /v1/log/clientError':
        return this.json(route, {}, 201);
      case 'GET /v1/auth/signMessage': {
        // a single-use challenge per request, as DFXswiss/backend#6214 issues it
        this.challenges += 1;
        this.lastChallenge = `wallet-login-regression-challenge-${this.challenges}`;
        return this.json(route, { message: 'Sign in to DFX (regression double)', challenge: this.lastChallenge });
      }
      case 'POST /v1/auth': {
        const body = JSON.parse(request.postData() ?? '{}') as {
          address: string;
          signature: string;
          challenge?: string;
        };
        const accepted =
          body.challenge === this.lastChallenge && body.signature === fakeSignature(body.challenge ?? '');
        this.signIns.push({ address: body.address, challenge: body.challenge, accepted });
        if (!accepted) {
          return this.json(route, { statusCode: 401, message: 'Invalid challenge', code: 'CHALLENGE_INVALID' }, 401);
        }
        this.lastChallenge = undefined;
        return this.json(route, { accessToken: unsignedJwt(body.address) }, 201);
      }
      case 'GET /v2/user': {
        const token = request.headers()['authorization']?.split('.')[1];
        const address = token ? JSON.parse(Buffer.from(token, 'base64url').toString()).address : undefined;
        const entry = {
          address,
          wallet: 'DFX',
          explorerUrl: 'https://example.invalid',
          blockchains: ['Ethereum'],
          isCustody: false,
        };
        return this.json(route, {
          id: 1,
          activeAddress: entry,
          addresses: [entry],
          mail: 'wallet-login-regression@example.invalid',
          currency: CHF,
          language: { id: 2, name: 'English', symbol: 'EN' },
          kyc: { level: 30, status: 'Completed' },
          disabledAddresses: [],
        });
      }
      default:
        // an unexpected call shows as an error on screen instead of passing silently
        return this.json(route, { error: `Unexpected ${key}` }, 501);
    }
  }
}

// --- the wallet doubles -----------------------------------------------------------------------------------------

/** How one wallet shows itself in the page. */
export interface WalletShape {
  id: string;
  address: string;
  flags: Record<string, boolean>;
  /** EIP-6963 announcement of the wallet's provider */
  announce?: { uuid: string; name: string; rdns: string };
  /**
   * The legacy way the page reaches the wallet: `same` puts the announced provider itself on window.ethereum
   * (MetaMask), `separate` puts another object with the same flags there that reaches the same wallet (Rabby),
   * `providers` lists the provider in window.ethereum.providers.
   */
  legacy?: 'same' | 'separate' | 'providers';
}

export interface WalletCall {
  seq: number;
  wallet: string;
  via: 'announced' | 'legacy';
  method: string;
  params: unknown[];
  /** the page load the request came from (1 = first load) */
  load: number;
  settled: boolean;
  answer?: unknown;
}

type Answer = { result: unknown } | { error: { code: number; message: string } };

interface Held {
  call: WalletCall;
  resolve: (answer: Answer) => void;
}

/**
 * The wallets of the browser. Every request reaches the test process; by default each wallet answers like an unlocked
 * wallet on Ethereum that approves. `hold(method)` keeps the next requests of that method open until released.
 * Like MetaMask, a second account request while one is open is refused with -32002; a second signature request is
 * queued next to the first one.
 */
export class WalletDouble {
  readonly calls: WalletCall[] = [];
  private held: Held[] = [];
  private holding = new Set<string>();
  private rejecting = new Map<string, { code: number; message: string }>();
  private connected = new Set<string>();
  private signingUnauthorized = false;
  private loads = 0;

  constructor(readonly wallets: WalletShape[]) {}

  /** Keeps the next requests of `method` open until `release` or `releaseAll`. */
  hold(method: string): void {
    this.holding.add(method);
  }

  /** Lets requests of `method` be answered at once again (the held ones stay held). */
  stopHolding(method: string): void {
    this.holding.delete(method);
  }

  /** Rejects every request of `method` with `error` (a user rejection is code 4001). */
  reject(method: string, error: { code: number; message: string }): void {
    this.rejecting.set(method, error);
  }

  /**
   * Refuses every signature with 4100 until the site's account is confirmed again with wallet_requestPermissions, as
   * MetaMask 13.61 does on a network it has just added for the site: it grants the network without the account.
   */
  refuseSigningUntilReconfirmed(): void {
    this.signingUnauthorized = true;
  }

  connect(walletId: string): void {
    this.connected.add(walletId);
  }

  open(method?: string): WalletCall[] {
    return this.held.map((h) => h.call).filter((c) => !method || c.method === method);
  }

  /** Answers a held request as the wallet would after the user approved it. */
  release(call: WalletCall): void {
    const index = this.held.findIndex((h) => h.call === call);
    if (index < 0) throw new Error(`request ${call.seq} (${call.method}) is not open in the wallet double`);
    const [held] = this.held.splice(index, 1);
    held.resolve(this.approve(call));
  }

  requests(method?: string, walletId?: string): WalletCall[] {
    return this.calls.filter((c) => (!method || c.method === method) && (!walletId || c.wallet === walletId));
  }

  async install(context: BrowserContext): Promise<void> {
    await context.exposeBinding(
      '__walletLoginDouble',
      (_source, wallet: string, via: 'announced' | 'legacy', method: string, params: unknown[]) =>
        this.request(wallet, via, method, params ?? []),
    );
    await context.exposeBinding('__walletLoginDoubleLoad', () => (this.loads += 1));
    await context.addInitScript(installWalletsInPage, this.wallets);
  }

  private request(wallet: string, via: 'announced' | 'legacy', method: string, params: unknown[]): Promise<Answer> {
    const call: WalletCall = {
      seq: this.calls.length + 1,
      wallet,
      via,
      method,
      params,
      load: this.loads,
      settled: false,
    };
    this.calls.push(call);

    const rejection = this.rejecting.get(method);
    if (rejection) return this.settle(call, { error: rejection });

    if (method === 'personal_sign' && this.signingUnauthorized) {
      return this.settle(call, {
        error: { code: 4100, message: 'The requested account and/or method has not been authorized by the user.' },
      });
    }
    if (method === 'wallet_requestPermissions') this.signingUnauthorized = false;

    if (
      method === 'eth_requestAccounts' &&
      this.held.some((h) => h.call.wallet === wallet && h.call.method === method)
    ) {
      return this.settle(call, {
        error: { code: -32002, message: `Request of type 'wallet_requestPermissions' already pending` },
      });
    }
    if (this.holding.has(method)) {
      return new Promise((resolve) => this.held.push({ call, resolve: (answer) => resolve(this.mark(call, answer)) }));
    }
    return this.settle(call, this.approve(call));
  }

  private settle(call: WalletCall, answer: Answer): Promise<Answer> {
    return Promise.resolve(this.mark(call, answer));
  }

  private mark(call: WalletCall, answer: Answer): Answer {
    call.settled = true;
    call.answer = answer;
    return answer;
  }

  private approve(call: WalletCall): Answer {
    const shape = this.wallets.find((w) => w.id === call.wallet);
    if (!shape) return { error: { code: 4100, message: 'unknown wallet' } };
    switch (call.method) {
      case 'eth_accounts':
        return { result: this.connected.has(shape.id) ? [shape.address] : [] };
      case 'eth_requestAccounts':
        this.connected.add(shape.id);
        return { result: [shape.address] };
      case 'wallet_requestPermissions':
        this.connected.add(shape.id);
        return { result: [{ parentCapability: 'eth_accounts' }] };
      case 'eth_chainId':
        return { result: '0x1' };
      case 'net_version':
        return { result: '1' };
      case 'wallet_switchEthereumChain':
        return { result: null };
      case 'personal_sign':
        return { result: fakeSignature(signedText(call.params[0])) };
      default:
        return { error: { code: 4200, message: `Unsupported method ${call.method}` } };
    }
  }
}

/** The text of a personal_sign request: a 0x hex string is the UTF-8 text it encodes. */
export function signedText(param: unknown): string {
  const value = String(param ?? '');
  return /^0x[0-9a-f]*$/i.test(value) ? Buffer.from(value.slice(2), 'hex').toString('utf8') : value;
}

// Runs in the page before any script of the app, on every load: builds the providers of `wallets`.
function installWalletsInPage(wallets: WalletShape[]): void {
  type Binding = (wallet: string, via: string, method: string, params: unknown[]) => Promise<Answer>;
  const w = window as unknown as {
    __walletLoginDouble: Binding;
    __walletLoginDoubleLoad: () => Promise<number>;
    ethereum?: Record<string, unknown>;
  };
  void w.__walletLoginDoubleLoad();

  const provider = (id: string, via: 'announced' | 'legacy', flags: Record<string, boolean>) => {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    return {
      ...flags,
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        const reply = await w.__walletLoginDouble(id, via, method, params ?? []);
        if ('error' in reply) throw reply.error;
        return reply.result;
      },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        listeners[event] = [...(listeners[event] ?? []), listener];
      },
      removeListener: (event: string, listener: (...args: unknown[]) => void) => {
        listeners[event] = (listeners[event] ?? []).filter((l) => l !== listener);
      },
    };
  };

  const announced: { info: object; provider: object }[] = [];
  const listed: object[] = [];
  for (const wallet of wallets) {
    const own = wallet.announce ? provider(wallet.id, 'announced', wallet.flags) : undefined;
    if (own && wallet.announce) {
      announced.push({ info: { ...wallet.announce, icon: 'data:image/svg+xml;base64,PHN2Zy8+' }, provider: own });
    }
    if (wallet.legacy === 'same') w.ethereum = own ?? provider(wallet.id, 'legacy', wallet.flags);
    else if (wallet.legacy === 'separate') w.ethereum = provider(wallet.id, 'legacy', wallet.flags);
    else if (wallet.legacy === 'providers') listed.push(own ?? provider(wallet.id, 'legacy', wallet.flags));
  }
  if (listed.length) {
    w.ethereum = { ...(w.ethereum ?? (listed[0] as Record<string, unknown>)), providers: listed };
  }

  const announce = () =>
    announced.forEach((detail) =>
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze(detail) })),
    );
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
}

// --- shapes of real wallets -------------------------------------------------------------------------------------

export const ADDRESS_A = '0x1111111111111111111111111111111111111111';
export const ADDRESS_B = '0x2222222222222222222222222222222222222222';

/** Rabby 0.94.20 as measured: announces its own provider; window.ethereum is another object with the same flags. */
export const RABBY: WalletShape = {
  id: 'rabby',
  address: ADDRESS_A,
  flags: { isRabby: true, isMetaMask: true },
  announce: { uuid: 'uuid-rabby', name: 'Rabby Wallet', rdns: 'io.rabby' },
  legacy: 'separate',
};

/** MetaMask 13.61.0 as measured: the announced provider is window.ethereum itself. */
export const METAMASK: WalletShape = {
  id: 'metamask',
  address: ADDRESS_A,
  flags: { isMetaMask: true },
  announce: { uuid: 'uuid-metamask', name: 'MetaMask', rdns: 'io.metamask' },
  legacy: 'same',
};

// --- the test object --------------------------------------------------------------------------------------------

export interface WalletLoginFixtures {
  api: ApiDouble;
}

export const test = base.extend<WalletLoginFixtures>({
  // automatic: every case answers the API, also one that does not read the double
  api: [
    async ({ context }, use) => {
      const api = new ApiDouble({ delays: {}, blocked: new Set() });
      await api.install(context);
      await use(api);
    },
    { auto: true },
  ],
});

export { expect };

/** Installs `wallets` in the browser of `page` before its first load. */
export async function installWallets(context: BrowserContext, wallets: WalletShape[]): Promise<WalletDouble> {
  const double = new WalletDouble(wallets);
  await double.install(context);
  return double;
}

/** Opens the login and chooses the browser wallet tile ("MetaMask or Rabby"), as a visitor does. */
export async function openBrowserWalletLogin(page: Page): Promise<void> {
  await page.goto('/login?blockchain=Ethereum&lang=en');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 60_000 });
  await page.locator('[data-dfx-tile="metamask"]').click();
}

/** The wallet picker of the browser wallet login, by its accessible name. */
export function walletPicker(page: Page) {
  return page.getByRole('list', { name: 'Choose your wallet' });
}

/** Waits until the visitor is signed in and the app left the login (it opens /buy after a wallet login). */
export async function expectSignedIn(page: Page): Promise<void> {
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/buy');
}

/** Waits `ms` with nothing to wait for: lets late records of an ended attempt arrive before they are counted. */
export async function settle(page: Page, ms = 3000): Promise<void> {
  await page.waitForTimeout(ms);
}
