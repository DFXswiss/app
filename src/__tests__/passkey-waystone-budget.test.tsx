// How the app shares out wallet-api's calls of an hour (WAYSTONE_CALL_BUDGET, util/waystone-wallet.ts): the real hook
// (useWaystone) on the real adapter, against a wallet-api with the limits of the real one. Only the package is a stand-in
// that makes the calls the package makes: one read in account(), a read and the registration in address(), and prepare,
// read, confirmation and submit in send().
const mockOpenStream = jest.fn();
jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en', translate: (_namespace: string, text: string) => text }),
}));
const mockConfig = {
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
  families: {},
  features: { waystoneRegtest: true },
};
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: () => true,
  loadedWalletConfig: () => mockConfig,
  refreshWalletFeatures: () => Promise.resolve(),
}));
jest.mock('../components/home/wallet/passkey-host', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-host'),
  walletEnvForHost: () => 'dev',
}));
jest.mock('../config/feature-flags', () => ({
  ...jest.requireActual('../config/feature-flags'),
  FEATURE_ENVIRONMENT: 'dev',
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ waystoneConfirmation: () => () => Promise.resolve({ signature: 'confirmation' }) }),
}));
// The recipient without its camera.
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-transfer'),
  PasskeyRecipientCapture: ({ onSelect }: { onSelect: (value: string) => void }) =>
    jest.requireActual('react').createElement('button', { onClick: () => onSelect('bcrt1zdest') }, 'Recipient'),
}));
type MockApi = Record<
  'waystoneLiveAccount' | 'waystoneLiveAddress' | 'waystoneLivePrepare' | 'waystoneLiveSubmit',
  (request?: unknown) => Promise<unknown>
>;
// The key the wallet registers.
const mockKey = { value: 'own' };
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  WaystoneTripleWallet: {
    open: async ({ api, confirmPayment }: { api: MockApi; confirmPayment: (payment: unknown) => Promise<unknown> }) => {
      const call = async (name: keyof MockApi) => {
        try {
          return await api[name]({ publicKey: mockKey.value });
        } catch (cause) {
          throw Object.assign(new Error('refused'), { code: 'waystone-request-failed', cause });
        }
      };
      return {
        account: () => call('waystoneLiveAccount'),
        address: async () => {
          await call('waystoneLiveAccount');
          return call('waystoneLiveAddress');
        },
        send: async (request: object) => {
          await call('waystoneLivePrepare');
          await call('waystoneLiveAccount');
          try {
            await confirmPayment({ ...request, feeSats: 1_000, changeSats: 0, txid: 'ab'.repeat(32) });
          } catch (cause) {
            throw Object.assign(new Error('refused'), { code: 'waystone-triple-confirmation-refused', cause });
          }
          return call('waystoneLiveSubmit');
        },
        dispose: () => undefined,
      };
    },
  },
}));

import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { LIVE_DEBOUNCE_MS, LIVE_FALLBACK_POLL_MS, startLiveUpdates } from '../components/home/wallet/passkey-live';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTestnetAssets from '../components/home/wallet/passkey-testnet-assets';
import { WAYSTONE_ERROR_TEXT, WaystoneSendPanel, useWaystone } from '../components/home/wallet/passkey-waystone';
import type { WalletStreamEvent } from '../util/wallet-event-stream';
import {
  WAYSTONE_CALL_BUDGET,
  openWaystoneWallet,
  type WaystoneConfig,
  type WaystoneReadFor,
  type WaystoneWallet,
  whenWaystoneRoom,
} from '../util/waystone-wallet';

jest.setTimeout(60_000);

// wallet-api's limits (src/waystone/waystone-regtest.limiter.ts of DFXswiss/wallet-api).
const LIVE_READS_PER_HOUR = 600;
const LIVE_WRITES_PER_HOUR = 120;
const HOUR_MS = 3_600_000;
// The longest wait between two repeats of a start.
const SLOWEST_REPEAT_MS = WAYSTONE_CALL_BUDGET.startRepeatMs[4];
const KEYS = { wiped: false } as unknown as NonNullable<OpenPasskey['keys']>;

// The windows of one browser: what one posts reaches every other one.
class FakeChannel {
  static open: FakeChannel[] = [];
  static posted: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    FakeChannel.open.push(this);
  }
  postMessage(data: unknown): void {
    FakeChannel.posted.push(data);
    const copy = JSON.stringify(data);
    for (const other of FakeChannel.open) {
      if (other !== this && other.name === this.name) other.onmessage?.({ data: JSON.parse(copy) });
    }
  }
}

let reads: number[];
let writes: number[];
let registrations: number;
let limited: number;
// What the next read answers instead of the account.
let nextRead: (() => Promise<unknown>) | undefined;
// The same for the next registration.
let nextWrite: (() => Promise<unknown>) | undefined;
// Whether no read gets an answer, and how it ends then.
let down: boolean;
let downAs: { statusCode?: number };
// How every call ends before wallet-api counts it, for example lost offline (the client's status 0).
let lost: { statusCode?: number; code?: string } | undefined;
// What the account names: the state of its node and its payments.
let nodeStatus: string;
let payments: object[];
// The address wallet-api's account names. While it names none, no registration is reused: every start registers.
let named: string | null;
let accounts = 0;
let accountId: string;

// wallet-api's sliding window (src/common/sliding-window-limiter.ts): a refused call, a read or a write, does not count.
function admit(times: number[], limit: number): void {
  if (lost) throw Object.assign(new Error('lost'), lost);
  const recent = times.filter((time) => time > Date.now() - HOUR_MS);
  if (recent.length < limit) {
    times.push(Date.now());
    return;
  }
  limited += 1;
  const retryAfter = Math.ceil((recent[0] + HOUR_MS - Date.now()) / 1000);
  throw Object.assign(new Error('429'), { statusCode: 429, code: 'WaystoneRateLimited', retryAfter });
}

const ACCOUNT = {
  rulesVersion: 3,
  mode: 'shared',
  address: 'bcrt1zown',
  utxos: [],
  payments: [],
  incoming: [],
  welcomeGrant: null,
  node: { status: 'ok', height: 1 },
};

const API: MockApi = {
  waystoneLiveAccount: async () => {
    admit(reads, LIVE_READS_PER_HOUR);
    const answer = nextRead;
    nextRead = undefined;
    if (down) throw Object.assign(new Error('network'), downAs);
    return answer ? answer() : { ...ACCOUNT, address: named, payments, node: { status: nodeStatus, height: 1 } };
  },
  waystoneLiveAddress: async () => {
    registrations += 1;
    admit(writes, LIVE_WRITES_PER_HOUR);
    const answer = nextWrite;
    nextWrite = undefined;
    return answer ? answer() : { rulesVersion: 3, address: 'bcrt1zown', welcomeGrant: null };
  },
  waystoneLivePrepare: async () => {
    admit(writes, LIVE_WRITES_PER_HOUR);
    return { rulesVersion: 3 };
  },
  waystoneLiveSubmit: async () => {
    admit(writes, LIVE_WRITES_PER_HOUR);
    return { rulesVersion: 3, paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' };
  },
};

// The most calls in any sliding hour.
function mostInAnHour(times: number[]): number {
  let most = 0;
  let first = 0;
  times.forEach((time, index) => {
    while (times[first] <= time - HOUR_MS) first += 1;
    most = Math.max(most, index - first + 1);
  });
  return most;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 30; step += 1) await Promise.resolve();
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => jest.advanceTimersByTime(ms));
  await flush();
}

let onEvent: (event: WalletStreamEvent) => void;
let stop: (() => void) | undefined;

async function changed(): Promise<void> {
  act(() => onEvent({ event: 'changed', data: '{"kinds":["chain"]}' }));
  await advance(LIVE_DEBOUNCE_MS);
}

const openSession = (): OpenPasskey => ({
  token: 'token-1',
  credentialId: 'cred',
  bitcoinNetwork: 'regtest',
  keys: KEYS,
  accountId,
});

function renderWaystone() {
  const session = openSession();
  return renderHook(() => useWaystone(session, API)).result;
}

async function readyWithStream() {
  const state = renderWaystone();
  await flush();
  act(() => {
    stop = startLiveUpdates('token-1', true);
  });
  expect(state.current.phase).toEqual({ step: 'ready' });
  expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.readsPerStart);
  return state;
}

async function focused(): Promise<void> {
  act(() => void window.dispatchEvent(new Event('focus')));
  await advance(LIVE_DEBOUNCE_MS);
}

// One every 500 ms until `bound` reads are made, and one more, which is held.
async function useUp(ask: () => Promise<void>, bound: number): Promise<void> {
  for (let asked = 0; asked < 1_000 && reads.length < bound; asked += 1) {
    await ask();
    await advance(250);
  }
  await ask();
  await advance(250);
  expect(reads).toHaveLength(bound);
}
const useUpEvents = () => useUp(changed, WAYSTONE_CALL_BUDGET.sharedReads);
// The 3 reads of the start are the user's.
const useUpFocus = () => useUp(focused, WAYSTONE_CALL_BUDGET.ownReads + WAYSTONE_CALL_BUDGET.readsPerStart);

type Adapter = Pick<typeof import('../util/waystone-wallet'), 'openWaystoneWallet'>;

function openAdapter(id: string | undefined = accountId, adapter: Adapter = { openWaystoneWallet }): WaystoneWallet {
  const opened = adapter.openWaystoneWallet({
    api: API,
    config: mockConfig as unknown as WaystoneConfig,
    keys: KEYS,
    accountId: id,
    confirm: async () => undefined,
  });
  if (opened.kind !== 'open') throw new Error('not open');
  return opened.wallet;
}

// Another window: its own copy of the module, on the same origin.
function otherWindow(): Adapter {
  let adapter!: Adapter;
  jest.isolateModules(() => {
    adapter = jest.requireActual('../util/waystone-wallet');
  });
  return adapter;
}

// Reads until the budget refuses, and says how many went through.
async function readAll(wallet: WaystoneWallet, readFor: WaystoneReadFor): Promise<number> {
  for (let count = 0; ; count += 1) {
    const answer = await wallet.account(readFor);
    if (answer.kind === 'error') {
      expect(answer.code).toBe('waystone-read-budget');
      return count;
    }
  }
}

// Registers until the hour has `total` writes; the last registration is kept, wallet-api names its address.
async function registerUpTo(wallet: WaystoneWallet, total: number): Promise<void> {
  named = null;
  for (let count = writes.length + 1; count < total; count += 1) expect(await startOf(wallet, 'open')).toBe(true);
  await wallet.account('user');
  named = ACCOUNT.address;
  expect(await startOf(wallet, 'open')).toBe(true);
  expect(writes).toHaveLength(total);
}

type StartFor = 'open' | 'pushStart' | 'repeat';

async function startOf(wallet: WaystoneWallet, readFor: StartFor = 'repeat'): Promise<boolean> {
  const first = await wallet.account(readFor);
  if (first.kind === 'error') {
    expect(first.code).toBe('waystone-read-budget');
    return false;
  }
  expect((await wallet.address()).kind).toBe('ok');
  expect((await wallet.account('startEnd')).kind).toBe('ok');
  return true;
}

// Starts until the budget refuses, and says how many went through.
async function startAll(wallet: WaystoneWallet, readFor: StartFor): Promise<number> {
  let count = 0;
  while (await startOf(wallet, readFor)) count += 1;
  return count;
}

// A payment as the Send steps make it, on the adapter alone: 3 reads and 2 writes.
async function payWith(wallet: WaystoneWallet): Promise<void> {
  expect((await wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 })).kind).toBe('ok');
  expect((await wallet.account('payment')).kind).toBe('ok');
}

// The Send page, opened and left again: every opening is a wallet of its own.
const send = (open: OpenPasskey) => (
  <WaystoneSendPanel
    open={open}
    walletApi={API}
    onDone={() => undefined}
    unavailable={(network) => <p>{('text' in network && network.text) || network.status}</p>}
  />
);

// The payment on the Send page that shows, from the recipient to its end.
async function payOnPage(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Recipient' }));
  fireEvent.change(screen.getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await flush();
  fireEvent.click(screen.getByTestId('waystone-confirm'));
  await flush();
  expect(screen.getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
}

// What another device of the account used at wallet-api: this browser knows nothing of it.
function otherDevice(times: number[], calls: number): void {
  for (let call = 0; call < calls; call += 1) times.unshift(Date.now() - 60_000);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: FakeChannel });
  reads = [];
  writes = [];
  registrations = 0;
  limited = 0;
  nextRead = undefined;
  nextWrite = undefined;
  down = false;
  downAs = {};
  lost = undefined;
  nodeStatus = 'ok';
  payments = [];
  named = ACCOUNT.address;
  mockKey.value = 'own';
  accounts += 1;
  accountId = `account-${accounts}`;
  FakeChannel.posted = [];
  mockOpenStream.mockReset();
  mockOpenStream.mockImplementation((_token: string, handlers: { onEvent: typeof onEvent; onOpen: () => void }) => {
    onEvent = handlers.onEvent;
    handlers.onOpen();
    return new Promise<void>(() => undefined);
  });
});

afterEach(() => {
  act(() => stop?.());
  stop = undefined;
  cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('the numbers', () => {
  it("give the user wallet-api's limits, and keep a start, a payment and a call of 4 windows free", () => {
    const { windowMs, reads: userReads, writes: userWrites, sharedReads, sharedWrites, ...own } = WAYSTONE_CALL_BUDGET;
    expect(windowMs).toBe(HOUR_MS);
    expect(userReads).toBe(LIVE_READS_PER_HOUR);
    expect(userWrites).toBe(LIVE_WRITES_PER_HOUR);
    expect(sharedReads).toBe(LIVE_READS_PER_HOUR - own.readsPerStart - 3 - 4);
    expect(sharedWrites).toBe(LIVE_WRITES_PER_HOUR - 1 - 2 - 4);
    // All the app does by itself in an hour stays below it.
    const repeats = own.quickRepeats + HOUR_MS / SLOWEST_REPEAT_MS;
    expect(own.ownReads + repeats * own.readsPerStart).toBe(446);
    expect(446).toBeLessThan(sharedReads);
    expect(repeats).toBeLessThan(sharedWrites);
    // Without an answer one read a second, which is the longest a change may wait.
    expect(own.unansweredMs).toBe(1_000);
  });
});

// One case per row of the table at WAYSTONE_CALL_BUDGET, at its bound.
describe('the rows of the table', () => {
  it.each([
    ['push', 590],
    ['user', 600],
    ['payment', 600],
    ['focus', 350],
    ['timer', 350],
  ] as const)('%s reads %i times an hour, again in the millisecond the first is an hour old', async (row, bound) => {
    const wallet = openAdapter();
    const first = Date.now();
    expect(await readAll(wallet, row)).toBe(bound);
    jest.setSystemTime(first + HOUR_MS - 1);
    expect(await wallet.account(row)).toMatchObject({ code: 'waystone-read-budget', waitMs: 1 });
    jest.setSystemTime(first + HOUR_MS);
    expect((await wallet.account(row)).kind).toBe('ok');
    expect(limited).toBe(0);
  });

  it.each([
    ['open', 'writes', null, 120],
    ['open', 'reads', ACCOUNT.address, 200],
    ['pushStart', 'writes', null, 113],
    ['pushStart', 'reads', ACCOUNT.address, 196],
    ['repeat', 'pace', null, 20],
  ] as const)('%s starts up to its bound of %s', async (row, _bound, address, starts) => {
    named = address;
    expect(await startAll(openAdapter(), row)).toBe(starts);
    expect(limited).toBe(0);
  });

  it.each(['focus', 'timer', 'repeat'] as const)('%s also keeps to 590 reads of all', async (row) => {
    const wallet = openAdapter();
    expect(await readAll(wallet, 'push')).toBe(590);
    expect(await wallet.account(row)).toMatchObject({ code: 'waystone-read-budget' });
    expect(reads).toHaveLength(590);
  });

  it('startEnd and the calls inside a payment are never held by the app', async () => {
    const wallet = openAdapter();
    expect(await startOf(wallet, 'open')).toBe(true);
    await readAll(wallet, 'user');
    // Each ends after its prepare: wallet-api has no read left.
    for (let count = 1; count < LIVE_WRITES_PER_HOUR; count += 1) {
      await wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 });
    }
    expect(writes).toHaveLength(LIVE_WRITES_PER_HOUR);
    // wallet-api has room again, whatever the app counted.
    reads = [];
    writes = [];
    expect((await wallet.account('startEnd')).kind).toBe('ok');
    expect((await wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 })).kind).toBe('ok');
    expect(reads).toHaveLength(3);
    expect(writes).toHaveLength(2);
  });

  it.each([
    ['open', 120],
    ['pushStart', 113],
    ['repeat', 113],
  ] as const)('%s registers up to %i writes also where its first read drops the kept one', async (row, bound) => {
    const wallet = openAdapter();
    await registerUpTo(wallet, bound - 1);
    named = null;
    expect((await wallet.account(row)).kind).toBe('ok');
    expect((await wallet.address()).kind).toBe('ok');
    expect(writes).toHaveLength(bound);
    // The one just made is kept again, until the read.
    expect((await wallet.account(row)).kind).toBe('ok');
    expect(await wallet.address()).toMatchObject({ code: 'waystone-read-budget', waitMs: HOUR_MS });
    expect(writes).toHaveLength(bound);
    expect(limited).toBe(0);
  });

  it('a start of the user held right before its registration stays the one of the user', async () => {
    const other = openAdapter();
    const first = Date.now();
    await registerUpTo(other, 5);
    await advance(60_000);
    await registerUpTo(other, 120);
    down = true;
    const state = renderWaystone();
    await flush();
    down = false;
    // Its second and last start of the user counts on the kept registration, and its first read drops it.
    named = null;
    await advance(15_000);
    expect(registrations).toBe(120);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(first + HOUR_MS - Date.now() - 1);
    expect(registrations).toBe(120);
    await advance(1);
    // 115 writes are left in the hour: more than a repeat of the app may go to.
    expect(registrations).toBe(121);
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(limited).toBe(0);
  });

  it('all rows at their bounds leave a start of the user and a payment', async () => {
    named = null;
    const wallet = openAdapter();
    expect(await readAll(wallet, 'focus')).toBe(350);
    expect(await readAll(wallet, 'timer')).toBe(0);
    expect(await startAll(wallet, 'repeat')).toBe(20);
    expect(await startAll(wallet, 'pushStart')).toBe(60);
    expect(await readAll(wallet, 'push')).toBe(0);
    expect(reads).toHaveLength(590);
    expect(await startOf(wallet, 'open')).toBe(true);
    await payWith(wallet);
    expect(reads).toHaveLength(LIVE_READS_PER_HOUR - 4);
    expect(limited).toBe(0);
  });
});

describe('what counts as used', () => {
  it('opens Send and pays after 4 reads that were lost offline and 594 wallet-api admitted', async () => {
    const other = openAdapter();
    lost = { statusCode: 0 };
    for (let read = 0; read < 4; read += 1) {
      expect(await other.account('user')).toMatchObject({ code: 'waystone-request-failed' });
    }
    lost = undefined;
    expect(await startOf(other, 'open')).toBe(true);
    while (reads.length < 594) expect((await other.account('user')).kind).toBe('ok');
    render(send(openSession()));
    await flush();
    await payOnPage();
    expect(reads).toHaveLength(LIVE_READS_PER_HOUR);
    expect(limited).toBe(0);
  });

  it.each([
    [undefined, undefined, 600, 120],
    [0, undefined, 600, 120],
    [401, undefined, 600, 120],
    [403, undefined, 600, 120],
    [403, 'WaystoneRegtestUnavailable', 599, 119],
    [429, undefined, 600, 120],
    [400, 'BadRequest', 600, 120],
    [400, 'WaystoneKeyTypeRetired', 599, 119],
    [408, undefined, 600, 120],
    [500, undefined, 599, 119],
    [503, undefined, 600, 120],
    [503, 'WaystoneNodeUnavailable', 599, 119],
  ])('of a read and a write that ended with the status %s %s', async (statusCode, code, readsLeft, writesLeft) => {
    named = null;
    const wallet = openAdapter();
    lost = { statusCode, code };
    expect((await wallet.account('user')).kind).toBe('error');
    lost = undefined;
    expect(await readAll(wallet, 'user')).toBe(readsLeft);
    const other = openAdapter(`${accountId}-writes`);
    reads = [];
    lost = { statusCode, code };
    expect((await other.send({ destination: 'bcrt1zdest', amountSats: 2_000 })).kind).toBe('error');
    lost = undefined;
    expect(await startAll(other, 'open')).toBe(writesLeft);
  });

  it('counts a read that still runs, for a minute, and no lost one', async () => {
    const wallet = openAdapter();
    nextRead = () => new Promise(() => undefined);
    void wallet.account('user');
    await flush();
    await advance(60_000 - 1);
    expect(await readAll(wallet, 'user')).toBe(LIVE_READS_PER_HOUR - 1);
    await advance(1);
    // wallet-api counted it: this 429 is its own.
    expect(await wallet.account('user')).toMatchObject({ code: 'waystone-rate-limited' });
    const other = openAdapter(`${accountId}-lost`);
    lost = {};
    for (let read = 0; read < 400; read += 1) {
      expect(await other.account('focus')).toMatchObject({ code: 'waystone-request-failed' });
      expect(await other.account('focus')).toMatchObject({ code: 'waystone-read-budget', backoff: true });
      await advance(1_000);
    }
    lost = undefined;
    reads = [];
    expect(await readAll(other, 'focus')).toBe(350);
  });

  it('a start of the app reserves the rest of its calls until it ends, for the work of the app alone', async () => {
    const here = openAdapter();
    const there = openAdapter(accountId, otherWindow());
    expect(await startOf(here, 'open')).toBe(true);
    while (reads.length < 586) expect((await here.account('user')).kind).toBe('ok');
    expect((await here.account('repeat')).kind).toBe('ok');
    // 587 used and 2 reserved: one more read fits, no second start.
    expect(await there.account('pushStart')).toMatchObject({ code: 'waystone-read-budget' });
    // So near the bound the window waits for what another one may have sent in the same moment.
    await advance(100);
    const other = openAdapter();
    expect((await other.account('push')).kind).toBe('ok');
    await advance(100);
    expect(await other.account('push')).toMatchObject({ code: 'waystone-read-budget' });
    // The user is not held back by it.
    for (let read = 0; read < 3; read += 1) expect((await there.account('user')).kind).toBe('ok');
    expect(reads).toHaveLength(591);
    expect((await here.address()).kind).toBe('error');
    expect(limited).toBe(0);
  });

  it('a start that ends early frees what it reserved at once, in every window', async () => {
    const here = openAdapter();
    const there = openAdapter(accountId, otherWindow());
    expect(await startOf(here, 'open')).toBe(true);
    while (reads.length < 585) expect((await here.account('user')).kind).toBe('ok');
    expect((await here.account('repeat')).kind).toBe('ok');
    nodeStatus = 'unavailable';
    mockKey.value = 'other';
    await advance(100);
    expect(await there.account('pushStart')).toMatchObject({ code: 'waystone-read-budget' });
    expect(await here.address()).toMatchObject({ code: 'waystone-node-unavailable' });
    nodeStatus = 'ok';
    expect(reads).toHaveLength(587);
    await advance(100);
    expect((await there.account('pushStart')).kind).toBe('ok');
    here.dispose();
  });

  it("shows wallet-api's own 429 as such where another device used the hour", async () => {
    const wallet = openAdapter();
    expect(await startOf(wallet, 'open')).toBe(true);
    // The read after the prepare is the last one: wallet-api refuses the one after the confirmation, nothing is signed.
    otherDevice(reads, 596);
    expect(await wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 })).toMatchObject({
      code: 'waystone-rate-limited',
      retryAfter: 3_540,
    });
    expect(writes).toHaveLength(2);
    render(send(openSession()));
    await flush();
    expect(screen.getByText(WAYSTONE_ERROR_TEXT['waystone-rate-limited'])).toBeInTheDocument();
    expect(limited).toBe(2);
  });
});

describe('a pushed change', () => {
  const payment = (id: string) => ({
    id,
    txid: id.repeat(64),
    amountSats: 1_000,
    status: 'confirmed',
    height: 1,
    createdAt: '2027-01-01T00:00:00Z',
  });
  const rows = () => screen.queryAllByTestId('passkey-history-row').length;

  // The home page with Waystone as its only test network, one payment in its history.
  async function home(): Promise<void> {
    payments = [payment('a')];
    const session = openSession();
    const holding = { asset: 'test:BTC', symbol: 'BTC', name: 'Test Bitcoin', decimals: 8, balance: '777000' };
    render(
      <PasskeyTestnetAssets
        networks={['waystone']}
        open={session}
        walletApi={API}
        online
        rows={[{ holding: { ...holding, value: 0, state: 'synced' } }]}
      />,
    );
    await flush();
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    expectHome(1);
  }

  function expectHome(listed: number): void {
    expect(screen.getByTestId('passkey-testnet')).toHaveAttribute('data-networks', 'waystone=ready');
    expect(screen.getByTestId('passkey-asset-row')).toHaveTextContent('0.00777 BTC');
    expect(rows()).toBe(listed);
  }

  it('is read within a second after 350 reads in three minutes, and Home keeps balance and history', async () => {
    await home();
    const began = Date.now();
    // The 3 reads of the start, and one for each event.
    for (let event = 0; event < 350; event += 1) {
      await changed();
      await advance(250);
    }
    expect(reads).toHaveLength(353);
    expect(Date.now() - began).toBeLessThan(180_000);
    payments = [payment('b'), ...payments];
    await changed();
    expect(reads).toHaveLength(354);
    expectHome(2);
    expect(screen.queryByTestId('passkey-testnet-network-notice')).toBeNull();
    expect(limited).toBe(0);
  });

  it('waits at 590 reads for the exact millisecond, while Home keeps its state and says that it is late', async () => {
    await home();
    await useUpEvents();
    payments = [payment('b'), ...payments];
    await changed();
    await advance(1_000);
    payments = [payment('c'), ...payments];
    await changed();
    expectHome(1);
    expect(screen.getByTestId('passkey-testnet-network-notice')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-read-budget'],
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await advance(reads[0] + HOUR_MS - Date.now() - 1);
    expect(reads).toHaveLength(590);
    expectHome(1);
    await advance(1);
    expect(reads).toHaveLength(591);
    expectHome(3);
    expect(screen.queryByTestId('passkey-testnet-network-notice')).toBeNull();
    expect(limited).toBe(0);
  });

  it("keeps Home's state also after wallet-api's own 429", async () => {
    await home();
    otherDevice(reads, 597);
    await changed();
    expect(limited).toBe(1);
    expectHome(1);
    expect(screen.getByTestId('passkey-testnet-network-notice')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-read-budget'],
    );
  });

  it('is read at once while the reads of the focus are used up and held', async () => {
    await readyWithStream();
    await useUpFocus();
    await changed();
    expect(reads).toHaveLength(354);
    await advance(250);
    await focused();
    expect(reads).toHaveLength(354);
  });

  it('starts a wallet whose node was down at once, also while the repeats of the app pause', async () => {
    named = null;
    expect(await startAll(openAdapter(), 'repeat')).toBe(20);
    nodeStatus = 'unavailable';
    const state = renderWaystone();
    await flush();
    await advance(15_000);
    // No registration wallet-api would refuse for its node, and count.
    expect(registrations).toBe(20);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-node-unavailable']);
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    nodeStatus = 'ok';
    await changed();
    expect(registrations).toBe(21);
    expect(state.current.phase).toEqual({ step: 'ready' });
  });
});

// Every wait for the budget listens to the count (whenWaystoneRoom): none waits for a time it reckoned once.
describe('what the budget holds back', () => {
  // A read or a registration that runs until it is ended; one that ends so was never counted by wallet-api.
  function running(kind: 'read' | 'write'): (error: object) => Promise<void> {
    let fail!: (error: Error) => void;
    const answer = () =>
      new Promise<unknown>((_resolve, reject) => {
        fail = reject;
      });
    if (kind === 'read') nextRead = answer;
    else nextWrite = answer;
    return async (error) => {
      (kind === 'read' ? reads : writes).pop();
      await act(async () => fail(Object.assign(new Error('ended'), error)));
      await flush();
    };
  }

  type State = Awaited<ReturnType<typeof readyWithStream>>;
  const tryAgain = (state: State) => act(async () => state.current.retry());
  const paid = (state: State) => act(async () => state.current.follow(state.current.wallet as WaystoneWallet));
  const LIMITED = { statusCode: 429, code: 'WaystoneRateLimited', retryAfter: 60 };

  it.each([
    ['a pushed change', 'is lost offline', 590, changed, { statusCode: 0 }, false],
    ['a pushed change', 'times out', 590, changed, {}, false],
    ['a pushed change', 'ends with 401', 590, changed, { statusCode: 401 }, false],
    ['a pushed change', 'ends with 403', 590, changed, { statusCode: 403 }, false],
    ['a pushed change', 'ends with 429', 590, changed, LIMITED, false],
    ['a pushed change', 'is lost in another window', 590, changed, { statusCode: 0 }, true],
    ['the read of a focus', 'is lost offline', 590, focused, { statusCode: 0 }, false],
    ['Try again', 'is lost offline', 600, tryAgain, { statusCode: 0 }, false],
    ['the read after a payment', 'is lost offline', 600, paid, { statusCode: 0 }, false],
  ])('%s goes out as soon as a running read elsewhere %s', async (_call, _end, bound, ask, error, elsewhere) => {
    const state = await readyWithStream();
    const other = openAdapter(accountId, elsewhere ? otherWindow() : undefined);
    while (reads.length < bound - 1) expect((await other.account('user')).kind).toBe('ok');
    const end = running('read');
    void other.account('user');
    await flush();
    expect(reads).toHaveLength(bound);
    await ask(state);
    await flush();
    expect(reads).toHaveLength(bound);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(10);
    expect(reads).toHaveLength(bound);
    await end(error);
    expect(reads).toHaveLength(bound);
    expect(reads[bound - 1]).toBe(Date.now());
    expect(state.current.notice).toBeUndefined();
    expect(limited).toBe(0);
  });

  it('also goes out at once in a session without an event stream, between two reads of its timer', async () => {
    const state = renderWaystone();
    await flush();
    const other = openAdapter();
    while (reads.length < LIVE_READS_PER_HOUR - 1) expect((await other.account('user')).kind).toBe('ok');
    const end = running('read');
    void other.account('user');
    await tryAgain(state);
    await flush();
    expect(reads).toHaveLength(LIVE_READS_PER_HOUR);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(10);
    await end({ statusCode: 0 });
    expect(reads).toHaveLength(LIVE_READS_PER_HOUR);
    expect(reads[LIVE_READS_PER_HOUR - 1]).toBe(Date.now());
    expect(state.current.notice).toBeUndefined();
    expect(limited).toBe(0);
  });

  it('the read of the timer goes out as soon as a running read elsewhere is lost', async () => {
    const state = renderWaystone();
    await flush();
    const other = openAdapter();
    while (reads.length < 589) expect((await other.account('user')).kind).toBe('ok');
    const end = running('read');
    await advance(14_000);
    void other.account('user');
    await advance(1_000);
    expect(reads).toHaveLength(590);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(10);
    await end({ statusCode: 0 });
    expect(reads).toHaveLength(590);
    expect(reads[589]).toBe(Date.now());
    expect(state.current.notice).toBeUndefined();
    expect(limited).toBe(0);
  });

  it('a start the app repeats goes out as soon as a running read elsewhere is lost', async () => {
    const other = openAdapter();
    expect(await startOf(other, 'open')).toBe(true);
    down = true;
    const state = renderWaystone();
    await flush();
    await advance(15_000);
    down = false;
    // The two reads of its starts got no answer.
    expect(reads).toHaveLength(5);
    while (reads.length < 589) expect((await other.account('user')).kind).toBe('ok');
    const end = running('read');
    void other.account('user');
    await advance(30_000);
    expect(reads).toHaveLength(590);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await end({ statusCode: 0 });
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(reads).toHaveLength(592);
    expect(reads[589]).toBe(Date.now());
    expect(limited).toBe(0);
  });

  it('a start of the user goes out as soon as a running read elsewhere is lost', async () => {
    const other = openAdapter();
    expect(await startOf(other, 'open')).toBe(true);
    while (reads.length < 597) expect((await other.account('user')).kind).toBe('ok');
    const end = running('read');
    void other.account('user');
    const state = renderWaystone();
    await flush();
    expect(reads).toHaveLength(598);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(10);
    await end({ statusCode: 0 });
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(reads).toHaveLength(600);
    expect(limited).toBe(0);
  });

  it('a start goes out as soon as the running registration that took the last write is lost', async () => {
    named = null;
    const other = openAdapter();
    for (let start = 0; start < 119; start += 1) expect(await startOf(other, 'open')).toBe(true);
    await other.account('open');
    const end = running('write');
    void other.address();
    await flush();
    expect(writes).toHaveLength(120);
    const state = renderWaystone();
    await flush();
    expect(registrations).toBe(120);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(10);
    await end({ statusCode: 0 });
    expect(registrations).toBe(121);
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(limited).toBe(0);
  });

  it('a start held right before its registration waits for a write, and reads nothing meanwhile', async () => {
    const other = openAdapter();
    const first = Date.now();
    await registerUpTo(other, 5);
    await advance(60_000);
    await registerUpTo(other, 120);
    // The page holds a registration of the address, but of another key: the start counts on it and has to register.
    mockKey.value = 'other';
    const before = reads.length;
    const state = renderWaystone();
    await flush();
    expect(reads).toHaveLength(before + 2);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(first + HOUR_MS - Date.now() - 1);
    expect(reads).toHaveLength(before + 2);
    await advance(1);
    expect(registrations).toBe(121);
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(limited).toBe(0);
  });

  it('sends nothing for a hidden tab, and asks again when it shows', async () => {
    const state = await readyWithStream();
    await useUpEvents();
    const show = (visibilityState: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibilityState });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    try {
      show('hidden');
      await advance(HOUR_MS);
      expect(reads).toHaveLength(590);
      show('visible');
      await flush();
      expect(reads).toHaveLength(591);
      expect(state.current.notice).toBeUndefined();
      // The refresh of every return.
      await advance(LIVE_DEBOUNCE_MS);
      expect(reads).toHaveLength(592);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });
});

// One per defect an earlier state of the count had.
describe('the count', () => {
  const CHANNEL = 'dfx.waystone.calls';
  type Message = { account: string; now: number; calls?: { end?: string }[] };

  it('never takes back that a read was lost, whatever older message of another window comes later', async () => {
    const wallet = openAdapter();
    nextRead = () => Promise.reject(Object.assign(new Error('lost'), { statusCode: 0 }));
    expect((await wallet.account('user')).kind).toBe('error');
    const begun = (FakeChannel.posted as Message[]).find(
      (message) => message.account === accountId && message.calls?.[0]?.end === undefined && message.calls,
    );
    reads = [];
    while (reads.length < 589) expect((await wallet.account('user')).kind).toBe('ok');
    // Another window answers a third one from what it knew before the read was lost.
    new FakeChannel(CHANNEL).postMessage(begun);
    expect((await wallet.account('push')).kind).toBe('ok');
    expect(reads).toHaveLength(590);
    expect(await wallet.account('push')).toMatchObject({ code: 'waystone-read-budget' });
  });

  it('counts only the 2 reads a start sends while the node is down, and starts at once when it answers', async () => {
    const wallet = openAdapter();
    nodeStatus = 'unavailable';
    for (let start = 0; start < 196; start += 1) {
      expect((await wallet.account('pushStart')).kind).toBe('ok');
      expect(await wallet.address()).toMatchObject({ code: 'waystone-node-unavailable' });
    }
    expect(reads).toHaveLength(392);
    nodeStatus = 'ok';
    expect(await startOf(wallet, 'pushStart')).toBe(true);
    expect(await readAll(wallet, 'push')).toBe(195);
    expect(limited).toBe(0);
  });

  it('reads the change pushed right after the recovery within a second of it, after any number of lost reads', async () => {
    const state = await readyWithStream();
    down = true;
    for (let event = 0; event < 20; event += 1) {
      await changed();
      await advance(750);
    }
    const before = reads.length;
    expect(before).toBeGreaterThan(15);
    down = false;
    await changed();
    await advance(750);
    expect(reads.length).toBeGreaterThan(before);
    expect(state.current.notice).toBeUndefined();
    await advance(60_000);
    // One for the changes still owed, which began in the millisecond the new one was announced, and so one for that.
    expect(reads).toHaveLength(before + 2);
  });

  it("reads a change within a second of a sleep that outlasted wallet-api's own wait", async () => {
    const state = await readyWithStream();
    otherDevice(reads, 597);
    await changed();
    expect(limited).toBe(1);
    // It is followed once the wait of wallet-api has passed, 59 minutes later.
    await changed();
    const before = reads.length;
    // The device sleeps: its clock goes on, no timer does.
    jest.setSystemTime(Date.now() + HOUR_MS);
    await changed();
    await advance(1_000);
    expect(reads.length).toBeGreaterThan(before);
    expect(state.current.notice).toBeUndefined();
    expect(limited).toBe(1);
  });

  it('wakes every call that waits, also when one of them fails', async () => {
    const wallet = openAdapter();
    while (reads.length < 589) expect((await wallet.account('user')).kind).toBe('ok');
    nextRead = () => new Promise(() => undefined);
    void wallet.account('user');
    await flush();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const woken: string[] = [];
    const failure = new Error('listener');
    whenWaystoneRoom(accountId, 'push', () => {
      woken.push('first');
      throw failure;
    });
    whenWaystoneRoom(accountId, 'push', () => woken.push('second'));
    await advance(60_000 - 1);
    expect(woken).toEqual([]);
    await advance(1);
    expect(woken).toEqual(['first', 'second']);
    expect(error).toHaveBeenCalledWith(failure);
    // React leaves microtasks behind that the fake timers count; run those, no timer.
    jest.runAllTicks();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('pushed changes while reads get no answer', () => {
  it.each([
    ['at all', {}],
    ['but one of the gateway', { statusCode: 502 }],
  ])('are read once a second without an answer %s, however many events come', async (_case, as) => {
    const state = await readyWithStream();
    down = true;
    downAs = as;
    for (let event = 0; event < 600; event += 1) {
      await changed();
      await advance(250);
    }
    const sent = reads.slice(WAYSTONE_CALL_BUDGET.readsPerStart);
    expect(Math.min(...sent.slice(1).map((time, index) => time - sent[index]))).toBe(1_000);
    expect(sent.length).toBeGreaterThan(295);
    // The hour is not used up, and the page does not say so.
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    down = false;
    await advance(1_000);
    expect(state.current.notice).toBeUndefined();
    expect(limited).toBe(0);
  });

  it('use up no hour: after more than one without an answer the change shows within a second', async () => {
    const state = await readyWithStream();
    lost = { statusCode: 0 };
    await changed();
    for (let second = 0; second < 1.1 * 3_600; second += 1) await advance(1_000);
    expect(reads).toHaveLength(3);
    lost = undefined;
    await advance(1_000);
    expect(reads).toHaveLength(4);
    expect(state.current.notice).toBeUndefined();
    // Nothing is sent without a change.
    await advance(60_000);
    expect(reads).toHaveLength(4);
  });

  it('wait a second after the last one, while the user is never held, and any answer in any window ends it', async () => {
    const wallet = openAdapter();
    const there = openAdapter(accountId, otherWindow());
    lost = { statusCode: 0 };
    for (let read = 0; read < 10; read += 1) {
      expect(await wallet.account('push')).toMatchObject({ code: 'waystone-request-failed', unanswered: true });
      for (const row of ['push', 'pushStart', 'focus', 'timer', 'repeat'] as const) {
        expect(await wallet.account(row)).toMatchObject({ code: 'waystone-read-budget', waitMs: 1_000, backoff: true });
      }
      await advance(1_000);
    }
    for (let read = 0; read < 700; read += 1) {
      expect(await wallet.account('user')).toMatchObject({ code: 'waystone-request-failed' });
    }
    lost = undefined;
    expect(await wallet.account('push')).toMatchObject({ waitMs: 1_000, backoff: true });
    await advance(1);
    expect((await there.account('user')).kind).toBe('ok');
    expect((await wallet.account('push')).kind).toBe('ok');
  });

  it('use up no registration that got no answer', async () => {
    named = null;
    const wallet = openAdapter();
    for (let start = 0; start < 130; start += 1) {
      nextWrite = () => Promise.reject(new Error('network'));
      expect((await wallet.account('pushStart')).kind).toBe('ok');
      expect(await wallet.address()).toMatchObject({ code: 'waystone-request-failed' });
      reads = [];
      writes = [];
    }
    expect(await startOf(wallet, 'pushStart')).toBe(true);
    expect(await startOf(wallet, 'pushStart')).toBe(true);
  });
});

describe('repeated starts while an event stream runs', () => {
  async function unstarted() {
    down = true;
    const state = renderWaystone();
    await flush();
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    await flush();
    return state;
  }

  it('keep to the pace of the table while no event is owed', async () => {
    await unstarted();
    const began = Date.now();
    for (let elapsed = 0; elapsed < HOUR_MS; elapsed += 5_000) await advance(5_000);
    const waits = reads.map((time, index) => (time - (reads[index - 1] ?? began)) / 1_000);
    expect(waits).toEqual([0, 15, 30, 60, 120, ...Array<number>(11).fill(300)]);
  });

  it('belong to the pushed change from the first event on', async () => {
    named = null;
    expect(await startAll(openAdapter(), 'repeat')).toBe(20);
    const state = await unstarted();
    await advance(15_000);
    const before = reads.length;
    await advance(30_000);
    // The row `repeat` pauses.
    expect(reads).toHaveLength(before);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await changed();
    expect(reads).toHaveLength(before + 1);
    down = false;
    // No second event: the repeat is one for the change, and comes within seconds.
    await advance(1_000);
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(reads).toHaveLength(before + 4);
  });
});

describe('the events of an open wallet', () => {
  it('reads a lone event at once', async () => {
    await readyWithStream();
    await advance(10_000);
    await changed();
    expect(reads).toHaveLength(4);
    expect(LIVE_DEBOUNCE_MS).toBeLessThan(1_000);
  });

  it('keeps events every 500 ms for more than an hour within the limit in every sliding hour', async () => {
    const state = await readyWithStream();
    const began = Date.now();
    await useUpEvents();
    // Until then every event was read at once.
    expect(Date.now() - began).toBeLessThan((WAYSTONE_CALL_BUDGET.sharedReads + 5) * 500);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    while (Date.now() < began + 1.2 * HOUR_MS) {
      await changed();
      await advance(250);
    }
    // The first read after the pause comes in the moment the oldest one is an hour old, and the events go on from there.
    expect(reads[WAYSTONE_CALL_BUDGET.sharedReads]).toBe(reads[0] + HOUR_MS);
    expect(reads.length).toBe(2 * WAYSTONE_CALL_BUDGET.sharedReads);
    expect(mostInAnHour(reads)).toBe(WAYSTONE_CALL_BUDGET.sharedReads);
    expect(limited).toBe(0);
  });

  it('waits for the earliest moment the bound allows, not longer, for the last event of a burst', async () => {
    const state = await readyWithStream();
    await useUpEvents();
    await advance(reads[0] + HOUR_MS - Date.now() - 1);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.sharedReads);
    await advance(1);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.sharedReads + 1);
    expect(state.current.notice).toBeUndefined();
    await advance(HOUR_MS);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.sharedReads + 1);
  });

  it('reads an event every 11 s at once for hours', async () => {
    await readyWithStream();
    for (let event = 1; event <= 700; event += 1) {
      await changed();
      expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.readsPerStart + event);
      await advance(11_000 - LIVE_DEBOUNCE_MS);
    }
  });

  it('repeats a read wallet-api refused with a wait of 2 s after 2 s', async () => {
    await readyWithStream();
    nextRead = () => Promise.reject(Object.assign(new Error('429'), { statusCode: 429, retryAfter: 2 }));
    await changed();
    expect(reads).toHaveLength(4);
    await advance(2_000 - 1);
    expect(reads).toHaveLength(4);
    await advance(1);
    expect(reads).toHaveLength(5);
  });

  it('shares the bound between all views of the page that show Waystone', async () => {
    const views = [renderWaystone(), renderWaystone(), renderWaystone()];
    await flush();
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    views.forEach((view) => expect(view.current.phase).toEqual({ step: 'ready' }));
    const until = Date.now() + 1.2 * HOUR_MS;
    while (Date.now() < until) {
      await changed();
      await advance(250);
    }
    expect(mostInAnHour(reads)).toBe(WAYSTONE_CALL_BUDGET.sharedReads);
    expect(limited).toBe(0);
  });

  it.each([
    ['reads with the safety poll of a broken stream', false],
    ["keeps the safety poll within the bound of the app's own reads", true],
  ])('%s', async (_case, usedUp) => {
    await readyWithStream();
    if (usedUp) await useUpFocus();
    const before = reads.length;
    act(() => stop?.());
    mockOpenStream.mockImplementation(() => Promise.reject(new Error('gone')));
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    await flush();
    for (let poll = 0; poll < 5; poll += 1) await advance(LIVE_FALLBACK_POLL_MS);
    if (usedUp) expect(reads).toHaveLength(before);
    else expect(reads.length).toBeGreaterThan(before);
  });
});

describe('the payments', () => {
  // A payment as the Send steps make it: the package's send, then the page's read after it.
  async function pay(state: { current: ReturnType<typeof useWaystone> }): Promise<void> {
    const wallet = state.current.wallet as WaystoneWallet;
    let sent: unknown;
    await act(async () => {
      sent = await wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 });
    });
    expect(sent).toMatchObject({ kind: 'ok' });
    await act(async () => state.current.follow(wallet));
    await flush();
  }

  it.each([
    [30, 'the app has used up its own reads', useUpFocus, focused],
    [3, 'events have used up theirs', useUpEvents, changed],
  ])('sends %i payments with all their reads while %s', async (count, _case, useUpReads, ask) => {
    const state = await readyWithStream();
    state.current.registerReview(async () => undefined);
    await useUpReads();
    const used = reads.length;
    for (let payment = 1; payment <= count; payment += 1) {
      await pay(state);
      expect(reads).toHaveLength(used + 3 * payment);
      expect(state.current.notice).toBeUndefined();
      await ask();
      expect(reads).toHaveLength(used + 3 * payment);
      await advance(250);
    }
    expect(limited).toBe(0);
  });

  it('repeats the read after a payment that got no answer within seconds, also while events have used up theirs', async () => {
    const state = await readyWithStream();
    await useUpEvents();
    nextRead = () => Promise.reject(new Error('network'));
    await act(async () => state.current.follow(state.current.wallet as WaystoneWallet));
    await flush();
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.sharedReads + 1);
    await advance(1_000);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.sharedReads + 2);
    expect(state.current.notice).toBeUndefined();
  });

  it.each([
    ['Try again', 'user'],
    ['the read after a payment', 'payment'],
  ] as const)("holds back %s only at wallet-api's limit, then reads in time", async (_case, readFor) => {
    const limit = LIVE_READS_PER_HOUR;
    const state = await readyWithStream();
    await advance(60_000);
    const other = openAdapter();
    await act(async () => {
      await readAll(other, readFor);
    });
    expect(reads).toHaveLength(limit);
    await act(async () => {
      if (readFor === 'user') state.current.retry();
      else state.current.follow(state.current.wallet as WaystoneWallet);
    });
    await flush();
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    await advance(reads[0] + HOUR_MS - Date.now() - 1);
    expect(reads).toHaveLength(limit);
    await advance(1);
    expect(reads).toHaveLength(limit + 1);
    expect(state.current.notice).toBeUndefined();
    expect(limited).toBe(0);
  });
});

describe('the starts', () => {
  it('fills the hour with own reads, repeated starts and payments without one refusal of wallet-api', async () => {
    named = null;
    const wallet = openAdapter();
    expect(await readAll(wallet, 'focus')).toBe(WAYSTONE_CALL_BUDGET.ownReads);
    expect(await startAll(wallet, 'repeat')).toBe(WAYSTONE_CALL_BUDGET.quickRepeats);
    for (let payment = 0; payment < 45; payment += 1) await payWith(wallet);
    expect(await readAll(wallet, 'push')).toBe(45);
    expect(reads).toHaveLength(590);
    expect(writes).toHaveLength(110);
    // What is left is the user's, up to wallet-api's own limit.
    expect(await startOf(wallet)).toBe(false);
    expect(await readAll(wallet, 'focus')).toBe(0);
    expect(await readAll(wallet, 'payment')).toBe(10);
    expect(await readAll(wallet, 'user')).toBe(0);
    expect(limited).toBe(0);
  });

  it.each([
    ['after 350 reads of the app itself and 79 starts with the kept registration', 587],
    ["with the last 6 reads of wallet-api's hour", 594],
  ])('opens Send and completes a payment %s', async (_case, used) => {
    const other = openAdapter();
    expect(await readAll(other, 'focus')).toBe(350);
    for (let start = 0; start < 79; start += 1) expect(await startOf(other, 'open')).toBe(true);
    while (reads.length < used) expect((await other.account('user')).kind).toBe('ok');
    expect(reads).toHaveLength(used);
    render(send(openSession()));
    await flush();
    await payOnPage();
    expect(reads).toHaveLength(used + 6);
    expect(registrations).toBe(1);
    expect(limited).toBe(0);
  });

  it.each([
    ['all reads', LIVE_READS_PER_HOUR],
    ['all but 2 reads, one less than a start needs', LIVE_READS_PER_HOUR - 2],
  ])('holds back the opened Send page after %s, says so, and starts it in time', async (_case, used) => {
    const other = openAdapter();
    expect(await startOf(other, 'open')).toBe(true);
    await advance(60_000);
    while (reads.length < used) expect((await other.account('user')).kind).toBe('ok');
    render(send(openSession()));
    await flush();
    expect(screen.getByText(WAYSTONE_ERROR_TEXT['waystone-read-budget'])).toBeInTheDocument();
    expect(reads).toHaveLength(used);
    await advance(HOUR_MS - 60_000 - 1);
    expect(reads).toHaveLength(used);
    await advance(1);
    expect(reads).toHaveLength(used + 3);
    expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'recipient');
    expect(limited).toBe(0);
  });

  it.each([
    ['with the registration the page holds', ACCOUNT.address, 1],
    ['also where every opening registers', null, 61],
  ])(
    'opens Send 61 times in an hour and sends a payment after the app used up its own reads: %s',
    async (_case, address, registered) => {
      named = address;
      await readAll(openAdapter(), 'focus');
      const session = openSession();
      for (let opening = 1; opening <= 60; opening += 1) {
        const { unmount } = render(send(session));
        await flush();
        expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'recipient');
        unmount();
        await advance(30_000);
      }
      render(send(session));
      await flush();
      await payOnPage();
      expect(registrations).toBe(registered);
      expect(writes).toHaveLength(registered + 2);
      expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.ownReads + 61 * 3 + 3);
      expect(reads.length).toBeLessThan(LIVE_READS_PER_HOUR);
      expect(limited).toBe(0);
    },
  );

  it('starts an opened view by itself after the network was away, however much the user opened before', async () => {
    named = null;
    const other = openAdapter();
    await readAll(other, 'focus');
    for (let start = 0; start < 60; start += 1) expect(await startOf(other, 'open')).toBe(true);
    const before = reads.length;
    down = true;
    const state = renderWaystone();
    await flush();
    await advance(15_000);
    // The two starts of the user are used up.
    expect(reads).toHaveLength(before + 2);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    down = false;
    await advance(30_000);
    expect(state.current.phase).toEqual({ step: 'ready' });
    expect(state.current.notice).toBeUndefined();
    expect(registrations).toBe(61);
    expect(limited).toBe(0);
  });

  it('pauses the starts the app repeats for 5 minutes after 20 of them, never Try again', async () => {
    named = null;
    const other = openAdapter();
    await startAll(other, 'repeat');
    expect(registrations).toBe(WAYSTONE_CALL_BUDGET.quickRepeats);
    down = true;
    const state = renderWaystone();
    await flush();
    await advance(15_000);
    const before = reads.length;
    down = false;
    await advance(30_000);
    expect(reads).toHaveLength(before);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    const waiting = renderWaystone();
    await flush();
    expect(waiting.current.phase).toEqual({ step: 'ready' });
    await act(async () => state.current.retry());
    await flush();
    expect(state.current.phase).toEqual({ step: 'ready' });
    // The app's own next one comes 5 minutes after its last.
    await advance(SLOWEST_REPEAT_MS - 45_000 - 1);
    expect(await startOf(other)).toBe(false);
    await advance(1);
    expect(await startOf(other)).toBe(true);
    expect(await startOf(other)).toBe(false);
    expect(limited).toBe(0);
  });

  it('keeps all the app does by itself within its bound in every sliding hour, and a start and a payment fit', async () => {
    named = null;
    const wallet = openAdapter();
    const until = Date.now() + 2.5 * HOUR_MS;
    while (Date.now() < until) {
      await wallet.account('focus');
      await startOf(wallet);
      jest.setSystemTime(Date.now() + 5_000);
    }
    expect(mostInAnHour(reads)).toBeGreaterThan(WAYSTONE_CALL_BUDGET.ownReads);
    expect(mostInAnHour(reads)).toBeLessThanOrEqual(446);
    expect(mostInAnHour(writes)).toBeLessThanOrEqual(32);
    expect(await startOf(wallet, 'open')).toBe(true);
    await payWith(wallet);
    expect(limited).toBe(0);
  });

  it.each([
    ['reads', ACCOUNT.address, 'user'],
    ['writes', null, 'open'],
  ] as const)('stops its own repeats while a start and a payment still fit: %s', async (kind, address, by) => {
    named = address;
    const wallet = openAdapter();
    expect(await startOf(wallet, 'open')).toBe(true);
    const used = () => (kind === 'reads' ? reads.length : writes.length);
    const bound = kind === 'reads' ? WAYSTONE_CALL_BUDGET.sharedReads : WAYSTONE_CALL_BUDGET.sharedWrites;
    const cost = kind === 'reads' ? 3 : 1;
    while (used() < bound - cost) {
      if (by === 'user') expect((await wallet.account('user')).kind).toBe('ok');
      else expect(await startOf(wallet, 'open')).toBe(true);
    }
    expect(await startOf(wallet)).toBe(true);
    expect(used()).toBe(bound);
    expect(await startOf(wallet)).toBe(false);
    expect(await startOf(wallet, 'open')).toBe(true);
    await payWith(wallet);
    expect(used()).toBe((kind === 'reads' ? LIVE_READS_PER_HOUR : LIVE_WRITES_PER_HOUR) - 4);
    expect(limited).toBe(0);
  });

  it("lets the user use all of wallet-api's writes and reads, and holds a start back exactly there", async () => {
    named = null;
    const wallet = openAdapter();
    while (await startOf(wallet, 'open'));
    expect(writes).toHaveLength(LIVE_WRITES_PER_HOUR);
    expect(await startOf(wallet)).toBe(false);
    await readAll(wallet, 'user');
    expect(reads).toHaveLength(LIVE_READS_PER_HOUR);
    expect(limited).toBe(0);
  });

  it('starts with the kept registration also when all writes are used', async () => {
    const wallet = openAdapter();
    named = null;
    expect(await startOf(wallet, 'open')).toBe(true);
    named = ACCOUNT.address;
    expect(await startOf(wallet, 'open')).toBe(true);
    while (writes.length < LIVE_WRITES_PER_HOUR) await payWith(wallet);
    expect(writes).toHaveLength(LIVE_WRITES_PER_HOUR);
    expect(await startOf(wallet, 'open')).toBe(true);
    expect(registrations).toBe(2);
    expect(limited).toBe(0);
  });

  it('counts the writes of payments against the starts', async () => {
    named = null;
    const wallet = openAdapter();
    for (let payment = 0; payment < LIVE_WRITES_PER_HOUR / 2; payment += 1) {
      await wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 });
    }
    expect(writes).toHaveLength(LIVE_WRITES_PER_HOUR);
    expect(await startOf(wallet, 'open')).toBe(false);
    expect(await startOf(wallet)).toBe(false);
  });

  it('registers again for another key, another or no address at wallet-api, and after an hour', async () => {
    const registrationsOf = async (wallet = openAdapter()) => {
      expect(await startOf(wallet, 'open')).toBe(true);
      return registrations;
    };
    expect(await registrationsOf()).toBe(1);
    expect(await registrationsOf()).toBe(1);
    mockKey.value = 'other';
    expect(await registrationsOf()).toBe(2);
    named = null;
    expect(await registrationsOf()).toBe(3);
    named = 'bcrt1zearlier';
    expect(await registrationsOf()).toBe(4);
    named = ACCOUNT.address;
    expect(await registrationsOf()).toBe(5);
    await advance(HOUR_MS - 1);
    expect(await registrationsOf()).toBe(5);
    await advance(1);
    expect(await registrationsOf()).toBe(6);
    // Another account has its own registration.
    expect(await registrationsOf(openAdapter(`${accountId}-other`))).toBe(7);
  });

  it.each([
    ['without an event', 0],
    ['also after events that came meanwhile', 3],
  ])('starts by itself in the moment the hour allows another start the user asked for, %s', async (_case, events) => {
    named = null;
    const other = openAdapter();
    const first = Date.now();
    await startOf(other, 'open');
    // Only the first one is an hour old then: the starts the app repeats would still wait.
    await advance(60_000);
    while (await startOf(other, 'open'));
    expect(registrations).toBe(LIVE_WRITES_PER_HOUR);
    await advance(540_000);
    const state = renderWaystone();
    await flush();
    expect(state.current.phase).toEqual({ step: 'loading' });
    expect(state.current.notice).toEqual({
      text: WAYSTONE_ERROR_TEXT['waystone-read-budget'],
      retryAfter: (HOUR_MS - 600_000) / 1000,
    });
    if (events > 0) {
      act(() => {
        stop = startLiveUpdates('token-1', true);
      });
    }
    for (let event = 0; event < events; event += 1) {
      await changed();
      await advance(1_000);
    }
    await advance(first + HOUR_MS - Date.now() - 1);
    expect(registrations).toBe(LIVE_WRITES_PER_HOUR);
    await advance(1);
    expect(registrations).toBe(LIVE_WRITES_PER_HOUR + 1);
    expect(state.current.phase).toEqual({ step: 'ready' });
  });
});

describe('the other windows of the browser', () => {
  it('counts what each of them called, also before it opened', async () => {
    const here = openAdapter();
    for (let read = 0; read < 200; read += 1) await here.account('focus');
    const there = openAdapter(accountId, otherWindow());
    expect(await readAll(there, 'focus')).toBe(WAYSTONE_CALL_BUDGET.ownReads - 200);
    expect(await readAll(here, 'focus')).toBe(0);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.ownReads);
    // Another account has its own hour.
    expect((await openAdapter(`${accountId}-other`).account('focus')).kind).toBe('ok');
  });

  it('tells them the account and the kind, cause and time of each call, nothing else', async () => {
    await openAdapter().account('focus');
    await startOf(openAdapter());
    openAdapter(accountId, otherWindow());
    expect(FakeChannel.posted.length).toBeGreaterThan(2);
    for (const message of FakeChannel.posted as Record<string, unknown>[]) {
      expect(['account', 'now', 'device', 'calls']).toEqual(expect.arrayContaining(Object.keys(message)));
      const known = ['id', 'kind', 'by', 'view', 'at', 'start', 'writes', 'end', 'endAt'];
      for (const call of (message.calls ?? []) as object[]) {
        expect(known).toEqual(expect.arrayContaining(Object.keys(call)));
      }
    }
  });

  it('keeps the bound of its own window in a browser without BroadcastChannel', async () => {
    Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: undefined });
    const alone = openAdapter(accountId, otherWindow());
    expect(await readAll(alone, 'focus')).toBe(WAYSTONE_CALL_BUDGET.ownReads);
  });

  it('counts sessions that do not know their account as one', async () => {
    const adapter = otherWindow();
    const first = openAdapter('', adapter);
    expect(await readAll(first, 'focus')).toBe(WAYSTONE_CALL_BUDGET.ownReads);
    const opened = adapter.openWaystoneWallet({
      api: API,
      config: mockConfig as unknown as WaystoneConfig,
      keys: KEYS,
      confirm: async () => undefined,
    });
    if (opened.kind !== 'open') throw new Error('not open');
    expect(await readAll(opened.wallet, 'focus')).toBe(0);
  });
});

it("forgets a call after an hour, also when the device's clock is set back meanwhile", async () => {
  const wallet = openAdapter();
  expect(await readAll(wallet, 'focus')).toBe(WAYSTONE_CALL_BUDGET.ownReads);
  jest.setSystemTime(Date.now() - 2 * HOUR_MS);
  expect(await wallet.account('focus')).toMatchObject({ code: 'waystone-read-budget', waitMs: HOUR_MS });
  await advance(HOUR_MS - 1);
  expect(await wallet.account('focus')).toMatchObject({ code: 'waystone-read-budget', waitMs: 1 });
  await advance(1);
  reads = [];
  expect((await wallet.account('focus')).kind).toBe('ok');
});
