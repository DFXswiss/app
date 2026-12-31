import { act, renderHook } from '@testing-library/react';

const mockLoad = jest.fn();
const mockGetConfig = jest.fn();
const mockOpenStream = jest.fn();
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => ({ getConfig: () => mockGetConfig() }) }));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));
jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
jest.mock('../components/home/wallet/passkey-spendable', () => ({
  loadPasskeyPayment: (...args: unknown[]) => mockLoad(...args),
}));
const mockBitcoinSend = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ bitcoinSend: (...args: unknown[]) => mockBitcoinSend(...args) }),
}));

import {
  LIVE_DEBOUNCE_MS,
  LIVE_FALLBACK_POLL_MS,
  LOST_LIVE_EVENT,
  publishLiveVersion,
} from '../components/home/wallet/passkey-live';
import { useSubmittedPayment } from '../components/home/wallet/passkey-payment-status';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { sentNotFinal } from '../components/home/wallet/passkey-submit';

const SENT_AT = '2026-12-30T10:00:00.000Z';
const HOUR = 60 * 60_000;

// wallet-api's row of the payment; `broadcastAt` stays null until wallet-api stored that the network took it.
const row = (status: string, broadcastAt: string | null = null, txid = 'txid') => ({ txid, status, broadcastAt });

const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const session: OpenPasskey = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'testnet4' };

interface Stream {
  token: string;
  handlers: { signal: AbortSignal; onOpen: () => void; onEvent: (event: { event: string; data: string }) => void };
  fail: (error: unknown) => void;
}
let streams: Stream[] = [];
const stream = () => streams[streams.length - 1];
let online = true;

const settle = async () => {
  for (let step = 0; step < 10; step += 1) await Promise.resolve();
};
const advance = (ms: number) =>
  act(async () => {
    await settle();
    jest.advanceTimersByTime(ms);
    await settle();
  });
const follow = (txid?: string) =>
  renderHook(({ id }: { id?: string }) => useSubmittedPayment(id), { initialProps: { id: txid } });
const setOnline = (next: boolean) =>
  act(async () => {
    online = next;
    window.dispatchEvent(new Event(next ? 'online' : 'offline'));
    await settle();
  });
// wallet-api announces a change of the account (the trigger of its outbox table).
const announce = async () => {
  await act(async () => stream().handlers.onEvent({ event: 'changed', data: '{"kinds":["chain"]}' }));
  await advance(LIVE_DEBOUNCE_MS);
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.spyOn(Math, 'random').mockReturnValue(0);
  online = true;
  streams = [];
  jest.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  mockLoad.mockReset();
  mockGetConfig.mockReset().mockResolvedValue({ features: { liveUpdates: true } });
  mockOpenStream.mockReset().mockImplementation(
    (token: string, handlers: Stream['handlers']) =>
      new Promise<void>((_resolve, reject) => {
        streams.push({ token, handlers, fail: reject });
        handlers.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  );
  setOpenPasskey(session);
});

afterEach(() => {
  act(() => setOpenPasskey(undefined));
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useSubmittedPayment', () => {
  it('reads nothing and opens no stream without a payment', async () => {
    const { result } = follow();
    await advance(HOUR);
    expect(result.current).toBeUndefined();
    expect(mockLoad).not.toHaveBeenCalled();
    expect(mockGetConfig).not.toHaveBeenCalled();
    expect(streams).toHaveLength(0);
  });

  // Also on a page outside the wallet, where nothing else runs the live updates (/sell, /sell/info, fiat balance).
  it('reads at once and follows the event stream of the open session', async () => {
    mockLoad.mockResolvedValue(row('queued'));
    const { result } = follow('txid');
    await advance(0);
    expect(mockLoad).toHaveBeenCalledWith('txid');
    expect(result.current).toEqual(row('queued'));
    expect(streams).toHaveLength(1);
    expect(stream().token).toBe('wallet-token');
  });

  it.each(['queued', 'broadcast', 'rejected', 'failed'])(
    'reads a payment that is %s on an event within a second, and never on a timer',
    async (status) => {
      mockGetConfig.mockResolvedValue({ features: { liveUpdates: false } });
      mockLoad.mockResolvedValue(row(status));
      const silent = follow('txid');
      await advance(0);
      for (let minute = 0; minute < 60; minute += 1) await advance(60_000);
      expect(mockLoad).toHaveBeenCalledTimes(1);
      silent.unmount();

      mockGetConfig.mockResolvedValue({ features: { liveUpdates: true } });
      const { result } = follow('txid');
      await advance(0);
      mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
      await announce();
      expect(LIVE_DEBOUNCE_MS).toBeLessThan(1_000);
      expect(result.current).toEqual(row('confirmed', SENT_AT));
    },
  );

  it.each(['confirmed', 'replaced'])('ends the live updates of its page once the payment is %s', async (status) => {
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    const { result } = follow('txid');
    await advance(0);
    expect(stream().handlers.signal.aborted).toBe(false);
    mockLoad.mockResolvedValue(row(status, SENT_AT));
    await announce();
    expect(result.current).toEqual(row(status, SENT_AT));
    expect(stream().handlers.signal.aborted).toBe(true);
    expect(streams).toHaveLength(1);
  });

  // The network took the first attempt, its answer was lost (the row stays queued), the next attempt was refused.
  it('follows a payment from a lost answer over a refusal to its confirmation', async () => {
    mockLoad.mockResolvedValue(row('queued'));
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue(row('rejected'));
    await announce();
    expect(sentNotFinal(result.current)).toBe(true);
    mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
    await announce();
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    expect(sentNotFinal(result.current)).toBe(false);
  });

  it('opens a broken stream again by itself and reads what was missed with its first event', async () => {
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue(row('rejected', SENT_AT));
    await act(async () => stream().fail(new TypeError('Failed to fetch')));
    await advance(500);
    expect(streams).toHaveLength(2);
    await act(async () => stream().handlers.onEvent({ event: 'ready', data: '{}' }));
    await advance(LIVE_DEBOUNCE_MS);
    expect(sentNotFinal(result.current)).toBe(true);
  });

  // The safety net (CONTRIBUTING.md, hard rule, point 6): only while the stream is down, and what it finds is a defect.
  it('logs a change only the safety poll found, without the payment, and nothing where it finds none', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    mockOpenStream.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    const { result } = follow('txid');
    await advance(0);
    await advance(LIVE_FALLBACK_POLL_MS + LIVE_DEBOUNCE_MS);
    await advance(0);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(log).not.toHaveBeenCalled();
    mockLoad.mockResolvedValue(row('rejected', SENT_AT));
    await advance(LIVE_FALLBACK_POLL_MS + LIVE_DEBOUNCE_MS);
    await advance(0);
    expect(result.current).toEqual(row('rejected', SENT_AT));
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  it('keeps the last known row while an answer does not name the payment', async () => {
    mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockResolvedValue(undefined);
    const { result } = follow('txid');
    await advance(0);
    await announce();
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual(row('broadcast', SENT_AT));
  });

  it('forgets the row with the payment, also when the same transaction is paid again', async () => {
    mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockReturnValue(new Promise(() => undefined));
    const { result, rerender } = follow('txid');
    await advance(0);
    expect(result.current).toEqual(row('broadcast', SENT_AT));
    rerender({ id: undefined });
    expect(result.current).toBeUndefined();
    rerender({ id: 'txid' });
    expect(result.current).toBeUndefined();
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('drops an answer that arrives after the page was left, and ends its stream', async () => {
    let answer: (payment: unknown) => void = () => undefined;
    mockLoad.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = follow('txid');
    await advance(0);
    unmount();
    expect(stream().handlers.signal.aborted).toBe(true);
    await act(async () => answer(row('broadcast')));
    await act(async () => publishLiveVersion());
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it('reads nothing offline, and at once with a new stream when it is online again', async () => {
    mockLoad.mockResolvedValue(row('broadcast'));
    follow('txid');
    await advance(0);
    await setOnline(false);
    await advance(HOUR);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(streams).toHaveLength(1);
    await setOnline(true);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(streams).toHaveLength(2);
  });

  it('asks the loader of the page where it has its own', async () => {
    const own = jest.fn().mockResolvedValue(row('failed', null, 'import-txid'));
    const { result } = renderHook(() => useSubmittedPayment('import-txid', own));
    await advance(0);
    expect(own).toHaveBeenCalledWith('import-txid');
    expect(mockLoad).not.toHaveBeenCalled();
    expect(result.current).toEqual(row('failed', null, 'import-txid'));
  });
});

// The same follow for each way an account keeps its seed, with the loader of the app and the open session.
const password = { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>;

describe.each<[string, OpenPasskey]>([
  ['a PRF session', session],
  ['a password session', { ...session, password }],
  ['an e-mail session', { ...session, credentialId: undefined, password, email: {} }],
])('useSubmittedPayment in %s', (_name, opened) => {
  beforeEach(() => {
    const { loadPasskeyPayment } = jest.requireActual('../components/home/wallet/passkey-spendable');
    mockLoad.mockImplementation(loadPasskeyPayment);
    setOpenPasskey(opened);
  });

  it.each(['rejected', 'failed'])(
    'reads the account answer and leaves the outcome of a later %s open until the payment is confirmed',
    async (status) => {
      const receiveAccount = jest
        .fn()
        .mockResolvedValueOnce({ outgoing: [row('queued')] })
        .mockResolvedValueOnce({ outgoing: [row(status)] })
        .mockResolvedValue({ outgoing: [row('confirmed', SENT_AT)] });
      mockBitcoinSend.mockReturnValue({ receiveAccount });
      const { result } = follow('txid');
      await advance(0);
      expect(result.current).toEqual(row('queued'));
      await announce();
      expect(mockBitcoinSend).toHaveBeenLastCalledWith(opened, keys);
      expect(sentNotFinal(result.current)).toBe(true);
      await announce();
      expect(result.current).toEqual(row('confirmed', SENT_AT));
      expect(sentNotFinal(result.current)).toBe(false);
      expect(receiveAccount).toHaveBeenCalledTimes(3);
    },
  );
});
