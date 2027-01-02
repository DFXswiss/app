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
import { checkedSubmit, keptPaymentTxid, sentNotFinal } from '../components/home/wallet/passkey-submit';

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
// wallet-api announces a change of the account (the trigger of its outbox table), LIVE_DEBOUNCE_MS after the last load
// or later: such an event loads at once.
const announce = async () => {
  await advance(LIVE_DEBOUNCE_MS);
  await act(async () => stream().handlers.onEvent({ event: 'changed', data: '{"kinds":["chain"]}' }));
  await advance(0);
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
    'reads a payment that is %s at once on an event, and never on a timer',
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
      expect(result.current).toEqual(row('confirmed', SENT_AT));
    },
  );

  // A reorganisation of the chain takes the block of the payment, or of the version that took its place, out again.
  it.each(['confirmed', 'replaced'])(
    'follows a payment that is %s further, and shows that it waits for a block again',
    async (status) => {
      mockLoad.mockResolvedValue(row(status, SENT_AT));
      const { result } = follow('txid');
      await advance(0);
      expect(result.current).toEqual(row(status, SENT_AT));
      await advance(LIVE_DEBOUNCE_MS);
      expect(streams).toHaveLength(1);
      expect(stream().handlers.signal.aborted).toBe(false);
      mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
      await announce();
      expect(result.current).toEqual(row('broadcast', SENT_AT));
    },
  );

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
    await advance(0);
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

  // The sale's page changes its title and drops the payout on these, with the status unchanged (`broadcast`).
  it.each([
    ['a pending cancellation', {}, { cancellation: { txid: 'c', state: 'pending' } }],
    ['a cancellation that failed', { cancellation: { state: 'pending' } }, { cancellation: { state: 'failed' } }],
    ['a faster version', { currentTxid: 'txid' }, { currentTxid: 'faster' }],
  ])('logs %s only the safety poll found, and not one an event announced', async (_name, before, after) => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const sent = (fields: object) => ({ ...row('broadcast', SENT_AT), ...fields });
    mockLoad.mockResolvedValue(sent(before));
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue(sent(after));
    await announce();
    expect(result.current).toEqual(sent(after));
    mockLoad.mockResolvedValue(sent(before));
    await setOnline(false);
    await setOnline(true);
    await advance(LIVE_DEBOUNCE_MS);
    expect(result.current).toEqual(sent(before));
    await act(async () => publishLiveVersion(true));
    await advance(0);
    expect(log).not.toHaveBeenCalled();
    mockLoad.mockResolvedValue(sent(after));
    await act(async () => publishLiveVersion(true));
    await advance(0);
    expect(result.current).toEqual(sent(after));
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  it('logs no change of what the visitor may ask for', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoad.mockResolvedValue({ ...row('broadcast', SENT_AT), cancellable: true, speedUp: { possible: true } });
    follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue({ ...row('broadcast', SENT_AT), cancellable: false, speedUp: { possible: false } });
    await act(async () => publishLiveVersion(true));
    await advance(0);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs a row only the safety poll found after an answer without it', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoad.mockResolvedValue(undefined);
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue(row('rejected'));
    await act(async () => publishLiveVersion(true));
    await advance(0);
    expect(sentNotFinal(result.current)).toBe(true);
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  // The version of an older safety poll says nothing about a read the returned connection asked for.
  it('logs no change it reads because the browser is online again', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    const { result } = follow('txid');
    await advance(0);
    await act(async () => publishLiveVersion(true));
    await advance(0);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    await setOnline(false);
    mockLoad.mockResolvedValue(row('rejected', SENT_AT));
    await setOnline(true);
    await advance(LIVE_DEBOUNCE_MS);
    expect(result.current).toEqual(row('rejected', SENT_AT));
    expect(log).not.toHaveBeenCalled();
  });

  // The order of Review 2 at 289a2d3b: wallet-api refuses the submit of a payment it had taken, the read of its row
  // fails, and the transaction is confirmed later. The prepared transaction is followed from the first moment.
  it('follows the prepared transaction of a taken refusal whose row could not be read, to its confirmation', async () => {
    const down = new TypeError('Failed to fetch');
    const refused = Object.assign(new Error('BroadcastRejected'), {
      code: 'submit-refused',
      prepared: { prepare: { prepareId: 'p-1', txid: 'txid' } },
      signed: { hex: '00' },
      refusal: { code: 'BroadcastRejected', userMessage: 'Nothing left your wallet.', retryable: false },
    });
    mockLoad.mockRejectedValue(down);
    const failure = await checkedSubmit(Promise.reject(refused), mockLoad).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'submit-unknown' });
    expect(mockLoad).toHaveBeenCalledTimes(1);

    // The page keeps the payment and follows its transaction at once: a read and the stream, no timer of its own.
    const { result } = follow(keptPaymentTxid(failure));
    await advance(0);
    expect(mockLoad).toHaveBeenLastCalledWith('txid');
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(streams).toHaveLength(1);
    expect(result.current).toBeUndefined();

    // The failed read is repeated with a growing pause until it succeeds, without an event.
    await advance(499);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(mockLoad).toHaveBeenCalledTimes(3);
    mockLoad.mockResolvedValue(row('rejected'));
    await advance(999);
    expect(mockLoad).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(mockLoad).toHaveBeenCalledTimes(4);
    expect(sentNotFinal(result.current)).toBe(true);
    // Longer than the longest pause of a repetition (30 s), and shorter than the 45 s after which a stream without a
    // byte counts as dead and is opened again: the event below arrives on the stream that is open.
    await advance(40_000);
    expect(mockLoad).toHaveBeenCalledTimes(4);

    // The transaction is confirmed later: wallet-api announces it, and the page has it with that event.
    mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
    await announce();
    expect(result.current).toEqual(row('confirmed', SENT_AT));
  });

  describe('when the read of an announced change fails', () => {
    const down = new TypeError('Failed to fetch');
    // Follows a payment the network took, and lets the read of the next event fail with `error`.
    const failedRead = async (error: unknown = down) => {
      mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockRejectedValueOnce(error);
      const view = follow('txid');
      await advance(0);
      await announce();
      expect(mockLoad).toHaveBeenCalledTimes(2);
      expect(view.result.current).toEqual(row('broadcast', SENT_AT));
      mockLoad.mockResolvedValue(row('rejected', SENT_AT));
      return view;
    };

    it('repeats it with a growing delay until it succeeds, without another event', async () => {
      const { result } = await failedRead();
      mockLoad.mockRejectedValueOnce(down);
      await advance(499);
      expect(mockLoad).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(mockLoad).toHaveBeenCalledTimes(3);
      await advance(999);
      expect(mockLoad).toHaveBeenCalledTimes(3);
      await advance(1);
      expect(sentNotFinal(result.current)).toBe(true);
      await advance(30_000);
      expect(mockLoad).toHaveBeenCalledTimes(4);
    });

    it.each([400, 401, 403, 404])('does not repeat a read wallet-api refuses with %s', async (statusCode) => {
      await failedRead(Object.assign(new Error('refused'), { statusCode }));
      await advance(30_000);
      expect(mockLoad).toHaveBeenCalledTimes(2);
    });

    // Review 2 at 292cb89e: the refusal ended the delivery, so nothing is owed that would hide a later lost event.
    it('logs a change only the safety poll finds after a read wallet-api refused', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { result } = await failedRead(Object.assign(new Error('refused'), { statusCode: 403 }));
      await act(async () => publishLiveVersion(true));
      await advance(0);
      expect(result.current).toEqual(row('rejected', SENT_AT));
      expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    });

    it.each([0, 408, 429, 500, 503])('repeats a read that failed with %s, which can pass', async (statusCode) => {
      const { result } = await failedRead(Object.assign(new Error('later'), { statusCode }));
      await advance(500);
      expect(mockLoad).toHaveBeenCalledTimes(3);
      expect(result.current).toEqual(row('rejected', SENT_AT));
    });

    it('stops after the page was left', async () => {
      const { unmount } = await failedRead();
      unmount();
      await advance(30_000);
      expect(mockLoad).toHaveBeenCalledTimes(2);
    });

    it('stops with a newer read', async () => {
      const { result } = await failedRead();
      await announce();
      expect(result.current).toEqual(row('rejected', SENT_AT));
      await advance(30_000);
      expect(mockLoad).toHaveBeenCalledTimes(3);
    });

    it('waits while the browser is offline, and reads once within a second when it is online again', async () => {
      const { result } = await failedRead();
      await setOnline(false);
      await advance(30_000);
      expect(mockLoad).toHaveBeenCalledTimes(2);
      await setOnline(true);
      await advance(LIVE_DEBOUNCE_MS);
      expect(mockLoad).toHaveBeenCalledTimes(3);
      expect(result.current).toEqual(row('rejected', SENT_AT));
    });

    it.each(['confirmed', 'replaced'])('repeats it for a payment that is %s as well', async (status) => {
      mockLoad.mockResolvedValueOnce(row(status, SENT_AT)).mockRejectedValueOnce(down);
      const { result } = follow('txid');
      await advance(0);
      mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
      await act(async () => publishLiveVersion());
      await advance(0);
      expect(mockLoad).toHaveBeenCalledTimes(2);
      await advance(500);
      expect(mockLoad).toHaveBeenCalledTimes(3);
      expect(result.current).toEqual(row('broadcast', SENT_AT));
    });

    it('logs no lost event when the safety poll reads the announced change first', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { result } = await failedRead();
      await act(async () => publishLiveVersion(true));
      await advance(0);
      expect(result.current).toEqual(row('rejected', SENT_AT));
      expect(log).not.toHaveBeenCalled();
    });

    it('does not repeat a failed read of the safety poll, which announced nothing', async () => {
      mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockRejectedValue(down);
      follow('txid');
      await advance(0);
      await act(async () => publishLiveVersion(true));
      await advance(30_000);
      expect(mockLoad).toHaveBeenCalledTimes(2);
    });
  });

  // Review 2 at 13892493: events that follow each other faster than a read answers must not hold every answer back.
  it('shows the answer of a read a newer event overtook, and never an older answer over a newer one', async () => {
    const answers: ((value: unknown) => void)[] = [];
    mockLoad.mockResolvedValueOnce(row('queued'));
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await announce();
    await announce();
    expect(answers).toHaveLength(2);
    // The first of the two reads answers while the second still runs: it is shown.
    await act(async () => answers[0](row('broadcast', SENT_AT)));
    await advance(0);
    expect(result.current).toEqual(row('broadcast', SENT_AT));

    await announce();
    expect(answers).toHaveLength(3);
    await act(async () => answers[2](row('confirmed', SENT_AT)));
    await advance(0);
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    // The read before it answers last: the newer answer stays.
    await act(async () => answers[1](row('rejected', SENT_AT)));
    await advance(0);
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    expect(mockLoad).toHaveBeenCalledTimes(4);
  });

  it('keeps the last known row while an answer does not name the payment', async () => {
    mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockResolvedValue(undefined);
    const { result } = follow('txid');
    await advance(0);
    await announce();
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual(row('broadcast', SENT_AT));
  });

  it('forgets the row when the same transaction is paid again', async () => {
    mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockReturnValue(new Promise(() => undefined));
    const { result, rerender } = follow('txid');
    await advance(0);
    expect(result.current).toEqual(row('broadcast', SENT_AT));
    rerender({ id: undefined });
    expect(result.current).toBeUndefined();
    await checkedSubmit(Promise.resolve({ txid: 'txid' }), mockLoad);
    rerender({ id: 'txid' });
    expect(result.current).toBeUndefined();
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  // The submit was refused, and its answer came with the payment's row (checkedSubmit): the page starts from it.
  describe('with a row known from the submit', () => {
    const refusal = Object.assign(new Error('refused'), {
      code: 'submit-refused',
      prepared: { prepare: { prepareId: 'p', txid: 'txid' } },
      signed: { txid: 'txid', hex: '00' },
      refusal: { code: 'BroadcastRejected', userMessage: 'Nothing left your wallet.', retryable: false },
    });
    const refusedSubmit = (status = 'rejected') =>
      checkedSubmit(Promise.reject(refusal), async () => row(status) as never);

    it.each<[string, () => unknown, boolean]>([
      ['the next answer does not name the payment', async () => undefined, true],
      ['the next read fails', () => Promise.reject(new TypeError('Failed to fetch')), true],
      ['the browser is offline', async () => undefined, false],
    ])('keeps the outcome open from the first render on while %s', async (_name, answer, connected) => {
      await refusedSubmit();
      online = connected;
      // The loader of the app, and the own one of an imported wallet.
      const own = jest.fn(answer as () => Promise<undefined>);
      mockLoad.mockImplementation(answer);
      for (const load of [undefined, own]) {
        const outcomes: boolean[] = [];
        const { unmount } = renderHook(() => {
          outcomes.push(sentNotFinal(useSubmittedPayment('txid', load)));
        });
        await advance(0);
        await advance(1_000);
        expect(new Set(outcomes)).toEqual(new Set([true]));
        unmount();
      }
      expect(mockLoad.mock.calls.length > 0).toBe(connected);
      expect(own.mock.calls.length > 0).toBe(connected);
    });

    it('takes the newer row of a read, also when the page is opened again offline', async () => {
      await refusedSubmit();
      mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
      const first = follow('txid');
      expect(sentNotFinal(first.result.current)).toBe(true);
      await advance(0);
      expect(first.result.current).toEqual(row('confirmed', SENT_AT));
      first.unmount();
      await setOnline(false);
      expect(follow('txid').result.current).toEqual(row('confirmed', SENT_AT));
    });

    it('keeps it on the open page after a lock, and starts another session without it', async () => {
      await refusedSubmit();
      mockLoad.mockResolvedValue(undefined);
      const { result, unmount } = follow('txid');
      await advance(0);
      act(() => setOpenPasskey(undefined));
      expect(sentNotFinal(result.current)).toBe(true);
      unmount();
      setOpenPasskey({ ...session, token: 'next-token' });
      expect(follow('txid').result.current).toBeUndefined();
    });

    it('logs a change of it only the safety poll found, and none its first read found', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await refusedSubmit();
      mockLoad.mockResolvedValue(undefined);
      const { result, unmount } = follow('txid');
      await advance(0);
      mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
      await act(async () => publishLiveVersion(true));
      await advance(0);
      expect(result.current).toEqual(row('confirmed', SENT_AT));
      expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
      unmount();

      log.mockClear();
      await refusedSubmit('failed');
      follow('txid');
      await advance(0);
      expect(log).not.toHaveBeenCalled();
    });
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

  it('reads nothing offline, and once with a new stream when it is online again', async () => {
    mockLoad.mockResolvedValue(row('broadcast'));
    follow('txid');
    await advance(0);
    await setOnline(false);
    await advance(HOUR);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(streams).toHaveLength(1);
    await setOnline(true);
    expect(streams).toHaveLength(2);
    // The return of the network and the live update it raises are one read, not two.
    await advance(LIVE_DEBOUNCE_MS);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    await advance(1_000);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('reads the payment it follows since the network was lost once it is back', async () => {
    mockLoad.mockResolvedValue(row('broadcast'));
    const { rerender } = follow('txid');
    await advance(0);
    await setOnline(false);
    rerender({ id: 'txid-2' });
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await setOnline(true);
    await advance(LIVE_DEBOUNCE_MS);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(mockLoad).toHaveBeenLastCalledWith('txid-2');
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
