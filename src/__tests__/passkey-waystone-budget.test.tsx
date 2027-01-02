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
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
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
          await confirmPayment({ ...request, feeSats: 1_000, changeSats: 0, txid: 'ab'.repeat(32) });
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
import { WAYSTONE_ERROR_TEXT, WaystoneSendPanel, useWaystone } from '../components/home/wallet/passkey-waystone';
import type { WalletStreamEvent } from '../util/wallet-event-stream';
import {
  WAYSTONE_CALL_BUDGET,
  openWaystoneWallet,
  type WaystoneConfig,
  type WaystoneReadFor,
  type WaystoneWallet,
} from '../util/waystone-wallet';

jest.setTimeout(60_000);

// wallet-api's limits (src/waystone/waystone-regtest.limiter.ts of DFXswiss/wallet-api).
const LIVE_READS_PER_HOUR = 600;
const LIVE_WRITES_PER_HOUR = 120;
const HOUR_MS = 3_600_000;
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
// Whether no read gets an answer.
let down: boolean;
// The address wallet-api's account names. While it names none, no registration is reused: every start registers.
let named: string | null;
let accounts = 0;
let accountId: string;

// wallet-api's sliding window: a refused read does not count, a refused write does.
function admit(times: number[], limit: number, countRefused: boolean): void {
  const recent = times.filter((time) => time > Date.now() - HOUR_MS);
  const full = recent.length >= limit;
  if (!full || countRefused) times.push(Date.now());
  if (!full) return;
  limited += 1;
  const retryAfter = Math.ceil((recent[0] + HOUR_MS - Date.now()) / 1000);
  throw Object.assign(new Error('429'), { statusCode: 429, retryAfter });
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
    admit(reads, LIVE_READS_PER_HOUR, false);
    const answer = nextRead;
    nextRead = undefined;
    if (down) throw new Error('network');
    return answer ? answer() : { ...ACCOUNT, address: named };
  },
  waystoneLiveAddress: async () => {
    registrations += 1;
    admit(writes, LIVE_WRITES_PER_HOUR, true);
    return { rulesVersion: 3, address: 'bcrt1zown', welcomeGrant: null };
  },
  waystoneLivePrepare: async () => {
    admit(writes, LIVE_WRITES_PER_HOUR, true);
    return { rulesVersion: 3 };
  },
  waystoneLiveSubmit: async () => {
    admit(writes, LIVE_WRITES_PER_HOUR, true);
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

// Events of every 500 ms until they have used up what they may.
async function useUpEvents(): Promise<void> {
  for (let event = 0; event < 1_000 && reads.length < WAYSTONE_CALL_BUDGET.eventReads; event += 1) {
    await changed();
    await advance(250);
  }
  await changed();
  await advance(250);
  expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads);
}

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

async function startOf(wallet: WaystoneWallet, readFor: 'open' | 'start' = 'start'): Promise<boolean> {
  if ((await wallet.account(readFor)).kind === 'error') return false;
  expect((await wallet.address()).kind).toBe('ok');
  expect((await wallet.account('user')).kind).toBe('ok');
  return true;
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
  down = false;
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
  it("give the user wallet-api's limits, and keep a start, a payment and 10 calls free of the app's own work", () => {
    const { windowMs, reads: userReads, writes: userWrites, eventReads, ...own } = WAYSTONE_CALL_BUDGET;
    expect(windowMs).toBe(HOUR_MS);
    expect(userReads).toBe(LIVE_READS_PER_HOUR);
    expect(userWrites).toBe(LIVE_WRITES_PER_HOUR);
    expect(own.repeatReads).toBe(LIVE_READS_PER_HOUR - 10 - own.readsPerStart - 3);
    expect(own.repeatWrites).toBe(LIVE_WRITES_PER_HOUR - 10 - 1 - 2);
    // All the app does by itself in an hour stays below it.
    const repeats = own.quickRepeats + HOUR_MS / own.repeatEveryMs;
    expect(eventReads + repeats * own.readsPerStart).toBe(536);
    expect(536).toBeLessThan(own.repeatReads);
    expect(repeats).toBeLessThan(own.repeatWrites);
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
    expect(Date.now() - began).toBeLessThan((WAYSTONE_CALL_BUDGET.eventReads + 5) * 500);
    expect(state.current.notice?.text).toBe(WAYSTONE_ERROR_TEXT['waystone-read-budget']);
    while (Date.now() < began + 1.2 * HOUR_MS) {
      await changed();
      await advance(250);
    }
    // The first read after the pause comes in the moment the oldest one is an hour old, and the events go on from there.
    expect(reads[WAYSTONE_CALL_BUDGET.eventReads]).toBe(reads[0] + HOUR_MS);
    expect(reads.length).toBe(2 * WAYSTONE_CALL_BUDGET.eventReads);
    expect(mostInAnHour(reads)).toBe(WAYSTONE_CALL_BUDGET.eventReads);
    expect(limited).toBe(0);
  });

  it('waits for the earliest moment the bound allows, not longer, for the last event of a burst', async () => {
    const state = await readyWithStream();
    await useUpEvents();
    await advance(reads[0] + HOUR_MS - Date.now() - 1);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads);
    await advance(1);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 1);
    expect(state.current.notice).toBeUndefined();
    await advance(HOUR_MS);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 1);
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
    expect(mostInAnHour(reads)).toBe(WAYSTONE_CALL_BUDGET.eventReads);
    expect(limited).toBe(0);
  });

  it('keeps the safety poll of a broken stream within the same bound', async () => {
    await readyWithStream();
    await useUpEvents();
    act(() => stop?.());
    mockOpenStream.mockImplementation(() => new Promise(() => undefined));
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    await advance(5 * LIVE_FALLBACK_POLL_MS);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads);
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

  it('sends 30 payments with all their reads while events have used up theirs', async () => {
    const state = await readyWithStream();
    state.current.registerReview(async () => undefined);
    await useUpEvents();
    for (let payment = 1; payment <= 30; payment += 1) {
      await pay(state);
      expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 3 * payment);
      expect(state.current.notice).toBeUndefined();
      await changed();
      expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 3 * payment);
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
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 1);
    await advance(1_000);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 2);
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
  it('fills the hour with events, starts the app repeats and payments without one refusal of wallet-api', async () => {
    named = null;
    const wallet = openAdapter();
    expect(await readAll(wallet, 'event')).toBe(WAYSTONE_CALL_BUDGET.eventReads);
    let starts = 0;
    while (await startOf(wallet)) starts += 1;
    expect(starts).toBe(WAYSTONE_CALL_BUDGET.quickRepeats);
    for (let payment = 0; payment < 30; payment += 1) await payWith(wallet);
    expect(reads).toHaveLength(590);
    expect(writes).toHaveLength(110);
    // What is left is the user's, up to wallet-api's own limit.
    expect(await startOf(wallet)).toBe(false);
    expect(await readAll(wallet, 'event')).toBe(0);
    expect(await readAll(wallet, 'payment')).toBe(10);
    expect(await readAll(wallet, 'user')).toBe(0);
    expect(limited).toBe(0);
  });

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

  it.each([
    ['after 350 reads of events and 79 starts with the kept registration', 587],
    ["with the last 6 reads of wallet-api's hour", 594],
  ])('opens Send and completes a payment %s', async (_case, used) => {
    const other = openAdapter();
    expect(await readAll(other, 'event')).toBe(350);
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
    'opens Send 61 times in an hour and sends a payment after events used up theirs: %s',
    async (_case, address, registered) => {
      named = address;
      await readAll(openAdapter(), 'event');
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
      expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads + 61 * 3 + 3);
      expect(reads.length).toBeLessThan(LIVE_READS_PER_HOUR);
      expect(limited).toBe(0);
    },
  );

  it('starts an opened view by itself after the network was away, however much the user opened before', async () => {
    named = null;
    const other = openAdapter();
    await readAll(other, 'event');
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

  it('pauses the starts the app repeats for 5 minutes after 50 of them, never Try again', async () => {
    named = null;
    const other = openAdapter();
    while (await startOf(other));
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
    await advance(WAYSTONE_CALL_BUDGET.repeatEveryMs - 45_000 - 1);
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
      await wallet.account('event');
      await startOf(wallet);
      jest.setSystemTime(Date.now() + 5_000);
    }
    expect(mostInAnHour(reads)).toBeGreaterThan(WAYSTONE_CALL_BUDGET.eventReads);
    expect(mostInAnHour(reads)).toBeLessThanOrEqual(536);
    expect(mostInAnHour(writes)).toBeLessThanOrEqual(62);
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
    const bound = kind === 'reads' ? WAYSTONE_CALL_BUDGET.repeatReads : WAYSTONE_CALL_BUDGET.repeatWrites;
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
    expect(used()).toBe((kind === 'reads' ? LIVE_READS_PER_HOUR : LIVE_WRITES_PER_HOUR) - 10);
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
    for (let read = 0; read < 200; read += 1) await here.account('event');
    const there = openAdapter(accountId, otherWindow());
    expect(await readAll(there, 'event')).toBe(WAYSTONE_CALL_BUDGET.eventReads - 200);
    expect(await readAll(here, 'event')).toBe(0);
    expect(reads).toHaveLength(WAYSTONE_CALL_BUDGET.eventReads);
    // Another account has its own hour.
    expect((await openAdapter(`${accountId}-other`).account('event')).kind).toBe('ok');
  });

  it('tells them the account and the kind and time of each call, nothing else', async () => {
    await openAdapter().account('event');
    openAdapter(accountId, otherWindow());
    expect(FakeChannel.posted.length).toBeGreaterThan(2);
    for (const message of FakeChannel.posted as Record<string, unknown>[]) {
      expect(['account', 'calls']).toEqual(expect.arrayContaining(Object.keys(message)));
      for (const call of (message.calls ?? []) as object[])
        expect(Object.keys(call).sort()).toEqual(['at', 'id', 'kind']);
    }
  });

  it('keeps the bound of its own window in a browser without BroadcastChannel', async () => {
    Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: undefined });
    const alone = openAdapter(accountId, otherWindow());
    expect(await readAll(alone, 'event')).toBe(WAYSTONE_CALL_BUDGET.eventReads);
  });

  it('counts sessions that do not know their account as one', async () => {
    const adapter = otherWindow();
    const first = openAdapter('', adapter);
    expect(await readAll(first, 'event')).toBe(WAYSTONE_CALL_BUDGET.eventReads);
    const opened = adapter.openWaystoneWallet({
      api: API,
      config: mockConfig as unknown as WaystoneConfig,
      keys: KEYS,
      confirm: async () => undefined,
    });
    if (opened.kind !== 'open') throw new Error('not open');
    expect(await readAll(opened.wallet, 'event')).toBe(0);
  });
});

it("forgets calls an hour ahead after the device's clock was set back", async () => {
  const wallet = openAdapter();
  expect(await readAll(wallet, 'event')).toBe(WAYSTONE_CALL_BUDGET.eventReads);
  jest.setSystemTime(Date.now() - 2 * HOUR_MS);
  reads = [];
  expect((await wallet.account('event')).kind).toBe('ok');
});
