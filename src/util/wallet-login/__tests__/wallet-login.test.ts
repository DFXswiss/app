// The building blocks of the browser wallet login (switch walletLoginResilience): deadlines, typed errors, the
// isolated attempt with its deadlines, cancel and late answers, the watch of account and network, the EIP-6963
// discovery with its legacy fallback and the privacy-safe metrics record.

import { PENDING_WALLET_REQUEST_HINT } from '../../pending-wallet-request';
import { USER_REJECTED_CODE } from '../../user-rejection';
import { WalletSource, WalletFamily, discoverInjectedWallets, familyName, walletFamily } from '../injected-wallets';
import { watchWalletDrift } from '../wallet-drift';
import { WalletLoginAttempt, newAttemptId } from '../wallet-login-attempt';
import {
  PENDING_REQUEST_CODE,
  UNAUTHORIZED_CODE,
  WalletLoginError,
  WalletLoginErrorKind,
  toWalletLoginError,
} from '../wallet-login-error';
import {
  BrowserFamily,
  WalletLoginMetricInput,
  browserOf,
  buildWalletLoginMetric,
  recordedOutcome,
  sendWalletLoginMetric,
} from '../wallet-login-metrics';
import {
  DEFAULT_WALLET_LOGIN_DEADLINES,
  WALLET_LOGIN_PHASES,
  WalletLoginPhase,
  walletLoginDeadlines,
} from '../wallet-login-phase';

const P = WalletLoginPhase;
const K = WalletLoginErrorKind;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

afterEach(() => jest.useRealTimers());

describe('walletLoginDeadlines', () => {
  it('starts from 5/120/10/120/120/15/15/120/20/20 seconds', () => {
    expect(DEFAULT_WALLET_LOGIN_DEADLINES).toEqual({
      discovery: 5_000,
      permission: 120_000,
      chainRead: 10_000,
      chainSwitch: 120_000,
      chainAdd: 120_000,
      logout: 15_000,
      challenge: 15_000,
      signing: 120_000,
      auth: 20_000,
      session: 20_000,
    });
  });

  it.each([undefined, '', 'not json', '[1]', 'null', '3'])('keeps the defaults for the setting %p', (setting) => {
    expect(walletLoginDeadlines(setting)).toBe(DEFAULT_WALLET_LOGIN_DEADLINES);
  });

  it('takes only whole numbers from one second to ten minutes for known phases', () => {
    const deadlines = walletLoginDeadlines(
      JSON.stringify({ signing: 60_000, auth: 999, session: 600_001, permission: 1.5e4 + 0.5, logout: '9000', x: 5 }),
    );

    expect(deadlines).toEqual({ ...DEFAULT_WALLET_LOGIN_DEADLINES, signing: 60_000 });
    expect(walletLoginDeadlines(JSON.stringify({ auth: 1_000, session: 600_000 }))).toMatchObject({
      auth: 1_000,
      session: 600_000,
    });
  });
});

describe('toWalletLoginError', () => {
  it('keeps a typed error', () => {
    const error = new WalletLoginError(K.TIMEOUT, P.SIGNING);
    expect(toWalletLoginError(error, P.AUTH, true)).toBe(error);
  });

  it.each([
    ['a rejection by the user', { code: USER_REJECTED_CODE, message: 'User rejected' }],
    ['a wrapped rejection', { cause: { code: USER_REJECTED_CODE } }],
  ])('types %s as rejected', (_name, e) => {
    expect(toWalletLoginError(e, P.SIGNING, true)).toMatchObject({ kind: K.REJECTED, phase: P.SIGNING });
  });

  it.each([
    ['the code -32002', { code: PENDING_REQUEST_CODE, message: 'Request already pending' }],
    ['the text of a pending request', new Error('Already processing eth_requestAccounts. Please wait.')],
    ['the hint of the MetaMask hook', new Error(PENDING_WALLET_REQUEST_HINT)],
  ])('types %s as pending', (_name, e) => {
    expect(toWalletLoginError(e, P.PERMISSION, true).kind).toBe(K.PENDING);
  });

  const MM_UNAUTHORIZED = 'The requested account and/or method has not been authorized by the user.';

  it.each([
    ['the code 4100 of MetaMask 13', { code: UNAUTHORIZED_CODE, message: MM_UNAUTHORIZED }],
    ['the code 4100 without text', { code: UNAUTHORIZED_CODE }],
    ['the text of MetaMask without code', new Error(MM_UNAUTHORIZED)],
    ['the text with data appended by the transport', new Error(`${MM_UNAUTHORIZED}\n{"origin":"x"}`)],
  ])('types %s in a wallet phase as unauthorized, with no plain retry (#2225 follow-up)', (_name, e) => {
    const error = toWalletLoginError(e, P.SIGNING, true);
    expect(error).toMatchObject({ kind: K.UNAUTHORIZED, phase: P.SIGNING, detail: undefined });
    expect(error.isRetryable).toBe(false);
    // the raw text of the wallet is never the message of the typed error
    expect(error.message).toBe(K.UNAUTHORIZED);
  });

  it('keeps a 4100 of an API phase and an offline browser as before, and a rejection as a rejection', () => {
    expect(toWalletLoginError({ code: UNAUTHORIZED_CODE }, P.AUTH, false).kind).toBe(K.OFFLINE);
    expect(toWalletLoginError({ code: UNAUTHORIZED_CODE, message: 'x' }, P.AUTH, true).kind).toBe(K.UNKNOWN);
    expect(toWalletLoginError({ code: USER_REJECTED_CODE, message: MM_UNAUTHORIZED }, P.SIGNING, true).kind).toBe(
      K.REJECTED,
    );
    expect(toWalletLoginError({ code: 4900, message: 'Disconnected' }, P.SIGNING, true).kind).toBe(K.UNKNOWN);
  });

  it('types a failure of an API phase while offline as offline, and of a wallet phase not', () => {
    expect(toWalletLoginError(new Error('x'), P.AUTH, false).kind).toBe(K.OFFLINE);
    expect(toWalletLoginError(new Error('x'), P.SIGNING, false).kind).toBe(K.UNKNOWN);
  });

  it('types a request that reached no server (status 0) of an online browser as unreachable, not offline (#2225)', () => {
    const error = toWalletLoginError({ statusCode: 0, message: 'Network error' }, P.CHALLENGE, true);
    expect(error.kind).toBe(K.UNREACHABLE);
    expect(error.isRetryable).toBe(true);
    expect(toWalletLoginError({ statusCode: 0, message: 'Network error' }, P.AUTH, true).kind).toBe(K.UNREACHABLE);
  });

  it('types a request that reached no server (status 0) of an offline browser as offline, also outside an API phase', () => {
    expect(toWalletLoginError({ statusCode: 0, message: 'Network error' }, P.CHALLENGE, false).kind).toBe(K.OFFLINE);
    expect(toWalletLoginError({ statusCode: 0, message: 'Network error' }, P.SIGNING, false).kind).toBe(K.OFFLINE);
  });

  it.each(['CHALLENGE_EXPIRED', 'CHALLENGE_INVALID'])('types the API code %s as expired', (code) => {
    expect(toWalletLoginError({ statusCode: 401, message: 'm', code }, P.AUTH, true).kind).toBe(K.EXPIRED);
  });

  it('keeps the message and a well-formed code of an API error', () => {
    const error = toWalletLoginError(
      { statusCode: 401, message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' },
      P.AUTH,
      true,
    );

    expect(error).toMatchObject({ kind: K.API, detail: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
    expect(error.isRetryable).toBe(true);
    expect(error.message).toBe('Invalid credentials');
    expect(error.name).toBe('WalletLoginError');
  });

  it('drops a code that is no stable code and a message that is no text', () => {
    const error = toWalletLoginError({ statusCode: 500, message: 42, code: 'has spaces' }, P.AUTH, true);

    expect(error).toMatchObject({ kind: K.API, detail: undefined, code: undefined, message: K.API });
    expect(error.isRetryable).toBe(true);
  });

  it.each(['ACCOUNT_MERGED', 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'IP_COUNTRY_NOT_ALLOWED', 'LOGIN_DENIED'])(
    'offers no retry after the API code %s',
    (code) => {
      expect(toWalletLoginError({ statusCode: 403, message: 'm', code }, P.AUTH, true).isRetryable).toBe(false);
    },
  );

  it('types anything else as unknown with its text', () => {
    expect(toWalletLoginError(new Error('boom'), P.CHAIN_READ, true)).toMatchObject({
      kind: K.UNKNOWN,
      detail: 'boom',
    });
    expect(toWalletLoginError({ message: 'plain' }, P.CHAIN_READ, true).detail).toBe('plain');
    expect(toWalletLoginError(undefined, P.CHAIN_READ, true)).toMatchObject({ kind: K.UNKNOWN, detail: undefined });
    expect(toWalletLoginError('text', P.CHAIN_READ, true).detail).toBeUndefined();
  });
});

describe('WalletLoginAttempt', () => {
  function attempt(overrides: Partial<ConstructorParameters<typeof WalletLoginAttempt>[0]> = {}) {
    let now = 0;
    const clock = { tick: (ms: number) => (now += ms) };
    const onPhase = jest.fn();
    const created = new WalletLoginAttempt({
      deadlines: DEFAULT_WALLET_LOGIN_DEADLINES,
      onPhase,
      win: window,
      now: () => now,
      id: 'abcdef0123456789',
      ...overrides,
    });
    return { attempt: created, clock, onPhase };
  }

  it('makes a random id of 16 hex characters', () => {
    expect(newAttemptId()).toMatch(/^[0-9a-f]{16}$/);
    expect(newAttemptId({ getRandomValues: <T extends ArrayBufferView | null>(a: T) => a })).toBe('0000000000000000');
    expect(newAttemptId(undefined)).toMatch(/^[0-9a-f]{16}$/);
    expect(newAttemptId({} as Crypto)).toMatch(/^[0-9a-f]{16}$/);
    expect(new WalletLoginAttempt({ deadlines: DEFAULT_WALLET_LOGIN_DEADLINES }).id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('runs a step, reports its phase and adds up the time of each phase', async () => {
    const { attempt: a, clock, onPhase } = attempt();
    const answer = deferred<string>();
    expect(a.phase).toBe(P.DISCOVERY);

    const step = a.run(P.CHAIN_READ, () => answer.promise);
    clock.tick(30);
    answer.resolve('0x1');
    await expect(step).resolves.toBe('0x1');
    await a.run(P.CHAIN_READ, () => {
      clock.tick(15);
      return 'again';
    });

    expect(onPhase).toHaveBeenCalledWith(P.CHAIN_READ);
    expect(a.phase).toBe(P.CHAIN_READ);
    expect(a.timings).toEqual({ chainRead: 45 });
    expect(a.signal.aborted).toBe(false);
  });

  it('runs without a window, a clock or a listener', async () => {
    const a = new WalletLoginAttempt({ deadlines: DEFAULT_WALLET_LOGIN_DEADLINES });

    await expect(a.run(P.AUTH, () => 'ok')).resolves.toBe('ok');
    await expect(a.run(P.AUTH, () => Promise.reject(new Error('no')))).rejects.toMatchObject({ kind: K.UNKNOWN });
  });

  it('ends a step that never answers by its deadline and ends the whole attempt', async () => {
    jest.useFakeTimers();
    const { attempt: a } = attempt();
    const late = deferred<string[]>();

    const step = a.run(P.PERMISSION, () => late.promise);
    jest.advanceTimersByTime(119_999);
    expect(a.isActive).toBe(true);
    jest.advanceTimersByTime(1);

    await expect(step).rejects.toMatchObject({ kind: K.TIMEOUT, phase: P.PERMISSION });
    expect(a.isActive).toBe(false);
    // the late answer changes nothing, and no further step starts
    late.resolve(['0xabc']);
    await expect(a.run(P.CHAIN_READ, () => 1)).rejects.toMatchObject({ kind: K.CANCELLED, phase: P.CHAIN_READ });
  });

  it.each(WALLET_LOGIN_PHASES)('bounds the phase %s by its own deadline', async (phase) => {
    jest.useFakeTimers();
    const { attempt: a } = attempt({ win: undefined });

    const step = a.run(phase, never);
    jest.advanceTimersByTime(DEFAULT_WALLET_LOGIN_DEADLINES[phase]);

    await expect(step).rejects.toMatchObject({ kind: K.TIMEOUT, phase });
  });

  it('rejects a running step at once on cancel and ignores its late answer and failure', async () => {
    const { attempt: a } = attempt();
    const signing = deferred<string>();

    const step = a.run(P.SIGNING, (signal) => {
      expect(signal).toBe(a.signal);
      return signing.promise;
    });
    a.cancel();
    a.cancel();

    await expect(step).rejects.toMatchObject({ kind: K.CANCELLED, phase: P.SIGNING });
    signing.resolve('0xsig');
    expect(a.isActive).toBe(false);
  });

  it('turns an answer that arrives after the attempt ended into cancelled', async () => {
    const { attempt: a } = attempt();
    const answer = deferred<string>();
    const failure = deferred<string>();

    const resolved = a.run(P.AUTH, () => answer.promise);
    const rejected = a.run(P.CHALLENGE, () => failure.promise);
    // ended without the abort event reaching the steps first: the signal is replaced by a plain end
    Object.defineProperty(a, 'isActive', { get: () => false });
    answer.resolve('token');
    failure.reject(new Error('late'));

    await expect(resolved).rejects.toMatchObject({ kind: K.CANCELLED });
    await expect(rejected).rejects.toMatchObject({ kind: K.CANCELLED });
  });

  it('ends with the kind given to fail, for the running step and every later one', async () => {
    const { attempt: a } = attempt();

    const step = a.run(P.CHAIN_READ, never);
    a.fail(K.IDENTITY_CHANGED);
    a.fail(K.NETWORK_CHANGED);

    await expect(step).rejects.toMatchObject({ kind: K.IDENTITY_CHANGED, phase: P.CHAIN_READ });
    await expect(a.run(P.AUTH, () => 1)).rejects.toMatchObject({ kind: K.IDENTITY_CHANGED, phase: P.AUTH });
  });

  it('types a failed step and keeps the attempt open for the screen to decide', async () => {
    const { attempt: a } = attempt();

    await expect(a.run(P.SIGNING, () => Promise.reject({ code: USER_REJECTED_CODE }))).rejects.toMatchObject({
      kind: K.REJECTED,
    });
    await expect(
      a.run(P.SIGNING, () => {
        throw new Error('sync');
      }),
    ).rejects.toMatchObject({ kind: K.UNKNOWN, detail: 'sync' });
    expect(a.isActive).toBe(true);

    a.end();
    expect(a.isActive).toBe(false);
  });

  it('refuses an API step while offline and ends a waiting one when the browser goes offline', async () => {
    const { attempt: a } = attempt();
    const online = jest.spyOn(window.navigator, 'onLine', 'get');

    online.mockReturnValue(false);
    await expect(a.run(P.CHALLENGE, () => 'x')).rejects.toMatchObject({ kind: K.OFFLINE, phase: P.CHALLENGE });
    // a wallet step does not need the network
    await expect(a.run(P.CHAIN_READ, () => 1)).resolves.toBe(1);

    online.mockReturnValue(true);
    const auth = a.run(P.AUTH, never);
    window.dispatchEvent(new Event('offline'));
    await expect(auth).rejects.toMatchObject({ kind: K.OFFLINE, phase: P.AUTH });
    expect(a.isActive).toBe(false);
    online.mockRestore();
  });

  it('types a failure of an API step after the network went away as offline', async () => {
    const { attempt: a } = attempt();
    const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const failure = deferred<string>();

    const step = a.run(P.LOGOUT, () => failure.promise);
    online.mockReturnValue(false);
    failure.reject(new Error('Failed to fetch'));

    await expect(step).rejects.toMatchObject({ kind: K.OFFLINE });
    online.mockRestore();
  });
});

describe('watchWalletDrift', () => {
  function provider() {
    const listeners: Record<string, ((value: unknown) => void)[]> = {};
    return {
      request: jest.fn(),
      on: jest.fn((event: string, listener: (value: unknown) => void) => (listeners[event] ??= []).push(listener)),
      removeListener: jest.fn((event: string, listener: (value: unknown) => void) => {
        listeners[event] = listeners[event].filter((l) => l !== listener);
      }),
      emit: (event: string, value: unknown) => listeners[event]?.forEach((l) => l(value)),
      count: (event: string) => listeners[event]?.length ?? 0,
    };
  }

  it('ignores changes before the account and chain are known', () => {
    const p = provider();
    const onDrift = jest.fn();
    watchWalletDrift(p, onDrift);

    p.emit('accountsChanged', ['0xother']);
    p.emit('chainChanged', '0x89');

    expect(onDrift).not.toHaveBeenCalled();
  });

  it('reports another account, no account and another network, but not the same ones', () => {
    const p = provider();
    const onDrift = jest.fn();
    const watch = watchWalletDrift(p, onDrift);
    watch.setAccount('0xABC');
    watch.setChain(1);

    p.emit('accountsChanged', ['0xabc']);
    p.emit('chainChanged', '0x1');
    p.emit('chainChanged', 1);
    expect(onDrift).not.toHaveBeenCalled();

    p.emit('accountsChanged', ['0xdef']);
    p.emit('accountsChanged', []);
    p.emit('accountsChanged', 'odd');
    p.emit('chainChanged', '0x89');
    p.emit('chainChanged', 'odd');
    expect(onDrift.mock.calls).toEqual([
      [K.IDENTITY_CHANGED],
      [K.IDENTITY_CHANGED],
      [K.IDENTITY_CHANGED],
      [K.NETWORK_CHANGED],
      [K.NETWORK_CHANGED],
    ]);
  });

  it('removes both listeners on stop', () => {
    const p = provider();
    const watch = watchWalletDrift(p, jest.fn());
    expect(p.count('accountsChanged')).toBe(1);
    expect(p.count('chainChanged')).toBe(1);

    watch.stop();

    expect(p.count('accountsChanged')).toBe(0);
    expect(p.count('chainChanged')).toBe(0);
  });

  it('works with a wallet without events', () => {
    const watch = watchWalletDrift({ request: jest.fn() }, jest.fn());
    expect(() => watch.stop()).not.toThrow();
  });
});

describe('discoverInjectedWallets', () => {
  const win = window as unknown as { ethereum?: unknown };
  const undo: (() => void)[] = [];

  function provider(flags: Record<string, unknown> = {}) {
    return { request: jest.fn(), ...flags };
  }

  function announce(details: unknown[], later = false) {
    const onRequest = () => {
      const send = () =>
        details.forEach((detail) => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail })));
      if (later) setTimeout(send, 1_000);
      else send();
    };
    window.addEventListener('eip6963:requestProvider', onRequest);
    undo.push(() => window.removeEventListener('eip6963:requestProvider', onRequest));
  }

  afterEach(() => {
    undo.splice(0).forEach((u) => u());
    delete win.ethereum;
  });

  it('finds every announced wallet once, in the order of announcement, then the legacy ones nobody announced', async () => {
    const metaMask = provider({ isMetaMask: true });
    const rabby = provider({ isRabby: true, isMetaMask: true });
    const legacyOnly = provider({ isCoinbaseWallet: true });
    win.ethereum = { ...provider(), providers: [metaMask, legacyOnly, 'no provider'] };
    announce([
      {
        info: { uuid: 'r', name: 'Rabby Wallet', rdns: 'io.rabby', icon: 'data:image/svg+xml;base64,AAA' },
        provider: rabby,
      },
      {
        info: { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', icon: 'https://evil.example/x.png' },
        provider: metaMask,
      },
      { info: { uuid: 'm', name: 'MetaMask again', rdns: 'io.metamask' }, provider: provider() },
      { info: { uuid: 'x', name: 'Copy', rdns: 'io.metamask' }, provider: rabby },
      { info: { uuid: '', name: 'No id' }, provider: provider() },
      { info: { uuid: 'np', name: 'No provider' }, provider: {} },
      undefined,
    ]);

    const wallets = await discoverInjectedWallets({ waitMs: 4_000 });

    expect(wallets.map((w) => [w.key, w.name, w.family, w.source, w.icon])).toEqual([
      ['r', 'Rabby Wallet', WalletFamily.RABBY, WalletSource.EIP6963, 'data:image/svg+xml;base64,AAA'],
      ['m', 'MetaMask', WalletFamily.METAMASK, WalletSource.EIP6963, undefined],
      ['legacy-0', 'Coinbase Wallet', WalletFamily.COINBASE, WalletSource.LEGACY, undefined],
    ]);
    expect(wallets[0].provider).toBe(rabby);
  });

  it('cleans the name and rdns a wallet gives itself', async () => {
    announce([
      {
        info: { uuid: 'u', name: ` \u0000Evil\u001fName${'x'.repeat(60)}`, rdns: 'com.example.wallet' },
        provider: provider(),
      },
      { info: { uuid: 'v', name: '\u0007', rdns: '' }, provider: provider({ isPhantom: true }) },
      { info: { uuid: 'w', name: 7 }, provider: provider() },
    ]);

    const wallets = await discoverInjectedWallets({ waitMs: 1_000 });

    expect(wallets[0].name).toBe(`EvilName${'x'.repeat(32)}`);
    expect(wallets[0].family).toBe(WalletFamily.OTHER);
    expect(wallets[0].rdns).toBe('com.example.wallet');
    expect(wallets[1]).toMatchObject({ name: 'Phantom', rdns: undefined, family: WalletFamily.PHANTOM });
    expect(wallets[2].name).toBe('Browser wallet');
  });

  it('falls back to window.ethereum itself without announcements and without a providers list', async () => {
    const legacy = provider({ isTrust: true });
    win.ethereum = legacy;

    const wallets = await discoverInjectedWallets({ waitMs: 4_000 });

    expect(wallets).toEqual([
      {
        key: 'legacy-0',
        name: 'Trust Wallet',
        family: WalletFamily.TRUST,
        source: WalletSource.LEGACY,
        provider: legacy,
      },
    ]);
  });

  it('ignores a window.ethereum that is no provider and an empty providers list', async () => {
    jest.useFakeTimers();
    win.ethereum = { providers: [] };
    const found = discoverInjectedWallets({ waitMs: 2_000 });
    jest.advanceTimersByTime(2_000);
    await expect(found).resolves.toEqual([]);

    win.ethereum = { ...provider({ isBraveWallet: true }), providers: [] };
    const fallback = discoverInjectedWallets({ waitMs: 2_000 });
    jest.advanceTimersByTime(400);
    await expect(fallback).resolves.toMatchObject([{ family: WalletFamily.BRAVE }]);
  });

  it('waits up to waitMs for a wallet that announces itself late, but never less than the settle time', async () => {
    jest.useFakeTimers();
    announce([{ info: { uuid: 'late', name: 'Late', rdns: 'com.okex.wallet' }, provider: provider() }], true);

    const found = discoverInjectedWallets({ waitMs: 3_000 });
    jest.advanceTimersByTime(1_000);
    jest.advanceTimersByTime(2_000);
    await expect(found).resolves.toMatchObject([{ key: 'late', family: WalletFamily.OKX }]);

    // a wait shorter than the settle time still waits the settle time, here without any wallet yet
    const none = discoverInjectedWallets({ waitMs: 10, settleMs: 50 });
    jest.advanceTimersByTime(49);
    let isEnded = false;
    none.then(() => (isEnded = true));
    await Promise.resolve();
    expect(isEnded).toBe(false);
    jest.advanceTimersByTime(1);
    await expect(none).resolves.toEqual([]);
  });

  it('ends at once with what it knows when aborted, also when aborted before', async () => {
    const controller = new AbortController();
    const found = discoverInjectedWallets({ waitMs: 60_000, signal: controller.signal });
    controller.abort();
    await expect(found).resolves.toEqual([]);

    await expect(discoverInjectedWallets({ waitMs: 60_000, signal: controller.signal })).resolves.toEqual([]);
  });

  it('names each family', () => {
    expect(Object.values(WalletFamily).map(familyName)).toEqual([
      'MetaMask',
      'Rabby',
      'Coinbase Wallet',
      'Trust Wallet',
      'Brave Wallet',
      'OKX Wallet',
      'Phantom',
      'Browser wallet',
    ]);
    expect(walletFamily('io.metamask.flask', undefined)).toBe(WalletFamily.METAMASK);
    expect(walletFamily('com.coinbase.wallet', undefined)).toBe(WalletFamily.COINBASE);
    expect(walletFamily('com.trustwallet.app', undefined)).toBe(WalletFamily.TRUST);
    expect(walletFamily('com.brave.wallet', undefined)).toBe(WalletFamily.BRAVE);
    expect(walletFamily('app.phantom', undefined)).toBe(WalletFamily.PHANTOM);
    expect(walletFamily(undefined, { request: jest.fn(), isTrustWallet: true })).toBe(WalletFamily.TRUST);
    expect(walletFamily(undefined, { request: jest.fn(), isOKExWallet: true })).toBe(WalletFamily.OKX);
    expect(walletFamily(undefined, { request: jest.fn(), isOkxWallet: true })).toBe(WalletFamily.OKX);
    expect(walletFamily(undefined, { request: jest.fn() })).toBe(WalletFamily.OTHER);
    // Rabby also sets isMetaMask; the more specific flag wins
    expect(walletFamily(undefined, { request: jest.fn(), isRabby: true, isMetaMask: true })).toBe(WalletFamily.RABBY);
    expect(walletFamily(undefined, { request: jest.fn(), isMetaMask: true })).toBe(WalletFamily.METAMASK);
    expect(walletFamily(undefined, undefined)).toBe(WalletFamily.OTHER);
  });
});

describe('the metrics record', () => {
  const CHROME =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  function input(overrides: Partial<WalletLoginMetricInput> = {}): WalletLoginMetricInput {
    return {
      attemptId: '0123456789abcdef',
      outcome: 'success',
      phase: P.SESSION,
      timings: { discovery: 404.6, permission: 1234, signing: 9_999_999, auth: -5, chainRead: Number.NaN },
      walletFamily: WalletFamily.RABBY,
      walletSource: WalletSource.EIP6963,
      walletCount: 2,
      userAgent: CHROME,
      mobile: false,
      isConnect: false,
      retry: 0,
      ...overrides,
    };
  }

  it('holds only allowlisted values, rounded durations and bucketed counts', () => {
    expect(buildWalletLoginMetric(input())).toEqual({
      v: 1,
      attemptId: '0123456789abcdef',
      outcome: 'success',
      phase: 'session',
      timings: { discovery: 400, permission: 1230, signing: 600_000, auth: 0 },
      walletFamily: 'rabby',
      walletSource: 'eip6963',
      walletCount: 2,
      browserFamily: 'chrome',
      browserVersion: 131,
      mobile: false,
      flow: 'login',
      retry: 0,
    });
  });

  it('never carries an address, a signature, a wallet name, a user agent or a raw error', () => {
    const metric = buildWalletLoginMetric(
      input({
        attemptId: '0x1234567890123456789012345678901234567890',
        outcome: K.API,
        apiCode: 'Invalid signature 0xdeadbeef',
        walletCount: 17,
        retry: 9,
        isConnect: true,
        walletFamily: undefined,
        walletSource: undefined,
        mobile: true,
      }),
    );
    const text = JSON.stringify(metric);

    expect(metric).toMatchObject({
      attemptId: '0000000000000000',
      walletCount: 5,
      retry: 5,
      flow: 'connect',
      walletFamily: 'other',
      walletSource: 'legacy',
      mobile: true,
    });
    expect(metric).not.toHaveProperty('apiCode');
    expect(text).not.toMatch(/0x[0-9a-f]{8}|Mozilla|Invalid|Rabby Wallet/i);
    expect(buildWalletLoginMetric(input({ apiCode: 'INVALID_SIGNATURE' })).apiCode).toBe('INVALID_SIGNATURE');
  });

  it('records an unreachable DFX API as an API failure, the outcome front-api accepts, and keeps every other one', () => {
    expect(buildWalletLoginMetric(input({ outcome: K.UNREACHABLE, phase: P.CHALLENGE }))).toMatchObject({
      outcome: 'api',
      phase: 'challenge',
    });
    expect(buildWalletLoginMetric(input({ outcome: K.UNREACHABLE })).apiCode).toBeUndefined();
    expect(recordedOutcome(K.UNREACHABLE)).toBe(K.API);
    for (const outcome of ['success', K.OFFLINE, K.PENDING, K.API, K.CANCELLED, K.UNKNOWN] as const) {
      expect(recordedOutcome(outcome)).toBe(outcome);
    }
  });

  it('records a request the wallet has not authorized as unknown, the outcome of version 1, at its phase', () => {
    expect(recordedOutcome(K.UNAUTHORIZED)).toBe(K.UNKNOWN);
    expect(buildWalletLoginMetric(input({ outcome: K.UNAUTHORIZED, phase: P.SIGNING }))).toMatchObject({
      outcome: 'unknown',
      phase: 'signing',
    });
  });

  it.each([
    [
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36',
      BrowserFamily.SAMSUNG,
      25,
    ],
    [`${CHROME} Edg/131.0.0.0`, BrowserFamily.EDGE, 131],
    [`${CHROME} OPR/115.0.0.0`, BrowserFamily.OPERA, 115],
    [`${CHROME} Brave/131`, BrowserFamily.BRAVE, 131],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', BrowserFamily.FIREFOX, 133],
    [CHROME, BrowserFamily.CHROME, 131],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      BrowserFamily.SAFARI,
      18,
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      BrowserFamily.SAFARI,
      18,
    ],
    ['Chrome/12345', BrowserFamily.CHROME, 999],
    ['curl/8.5.0', BrowserFamily.OTHER, 0],
  ])('reads the family and major version of %s', (userAgent, family, version) => {
    expect(browserOf(userAgent)).toEqual({ family, version });
  });

  it('sends the record and swallows every failure of sending it', async () => {
    const metric = buildWalletLoginMetric(input());
    const send = jest.fn().mockResolvedValue(undefined);
    sendWalletLoginMetric(metric, send);
    expect(send).toHaveBeenCalledWith(metric);

    const rejected = jest.fn().mockRejectedValue(new Error('offline'));
    expect(() => sendWalletLoginMetric(metric, rejected)).not.toThrow();
    await Promise.resolve();

    const throwing = jest.fn(() => {
      throw new Error('sync');
    });
    expect(() => sendWalletLoginMetric(metric, throwing)).not.toThrow();
  });
});
