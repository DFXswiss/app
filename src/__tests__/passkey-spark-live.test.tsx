// The open Spark wallet on wallet-api's events (passkey-spark-live.ts). The stream itself is passkey-live.test.tsx's;
// here its two facts, an event and whether it is open, are set by the case.
const mockEvents = new Set<() => void>();
const mockStreams = new Set<() => void>();
let mockOpen = true;
jest.mock('../components/home/wallet/passkey-live', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  // The sets are read at each call: the imports below run this before the constants above have their value.
  const subscribe = (listeners: () => Set<() => void>) => (listener: () => void) => {
    listeners().add(listener);
    return () => listeners().delete(listener);
  };
  const subscribeLiveStream = subscribe(() => mockStreams);
  return {
    subscribeSparkEvents: subscribe(() => mockEvents),
    subscribeLiveStream,
    isLiveStreamOpen: () => mockOpen,
    useLiveStreamOpen: () => useSyncExternalStore(subscribeLiveStream, () => mockOpen),
  };
});

import type { SparkWalletSession } from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { act, renderHook } from '@testing-library/react';
import {
  linkSparkSession,
  singleFlight,
  SPARK_COMPARE_READ_MS,
  SPARK_FALLBACK_READ_MS,
  SPARK_FALLBACK_RECEIVE_MS,
  SPARK_READ_DEADLINE_MS,
  SPARK_RETRY_READ_MS,
  useQuietSparkWallet,
  useSparkLink,
  useSparkLive,
  type SparkLink,
} from '../components/home/wallet/passkey-spark-live';
import { forgetSparkStarts } from '../components/home/wallet/passkey-spark-refresh';

const RUNNING = {
  id: 'r1',
  status: 'running',
  requestedAt: '2026-12-01T10:00:00.000Z',
  finishedAt: null,
  errorCode: null,
};
const DONE = { ...RUNNING, status: 'done', finishedAt: '2026-12-01T10:00:02.000Z' };

const event = () => [...mockEvents].forEach((listener) => listener());
function setStream(open: boolean): void {
  mockOpen = open;
  [...mockStreams].forEach((listener) => listener());
}

async function flush(): Promise<void> {
  for (let round = 0; round < 10; round++) await Promise.resolve();
}
async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await flush();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockEvents.clear();
  mockStreams.clear();
  mockOpen = true;
  forgetSparkStarts();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('singleFlight', () => {
  it('runs one read at a time and one more for whatever came meanwhile, also after a failure', async () => {
    const ends: { resolve: () => void; reject: () => void }[] = [];
    const read = jest.fn(
      () => new Promise<void>((resolve, reject) => ends.push({ resolve, reject: () => reject(new Error('lost')) })),
    );
    const run = singleFlight(read);
    run();
    run();
    run();
    expect(read).toHaveBeenCalledTimes(1);
    ends[0].reject();
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    ends[1].resolve();
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    run();
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe('linkSparkSession', () => {
  const RECEIVE = { id: 'i1', invoiceExpiresAt: null };
  type Outcome = { outcome: string; receive: typeof RECEIVE };
  const open: Outcome = { outcome: 'stopped', receive: RECEIVE };
  const paid: Outcome = { outcome: 'paid', receive: RECEIVE };

  function linked(patch: object, eventDriven = () => true): SparkLink {
    return linkSparkSession(patch as unknown as SparkWalletSession, eventDriven);
  }

  it('hands everything else to the session as it is, bound to it', () => {
    const session = {
      attempt: 3,
      count() {
        return this.attempt;
      },
    };
    const link = linked(session) as unknown as { session: typeof session };
    expect(link.session.attempt).toBe(3);
    const { count } = link.session;
    expect(count()).toBe(3);
  });

  it('keeps what the newest read of the state says beyond the balance', async () => {
    const answers: ((state: unknown) => void)[] = [];
    const link = linked({ state: () => new Promise((resolve) => answers.push(resolve)) });
    expect(link.extras()).toEqual({});
    const older = link.session.state();
    const newer = link.session.state();
    const state = { wallet: { incoming: { count: 1, amountSats: 5 } }, refresh: DONE };
    answers[1](state);
    await expect(newer).resolves.toBe(state);
    answers[0]({ wallet: null });
    await older;
    expect(link.extras()).toEqual({ incoming: { count: 1, amountSats: 5 }, refresh: DONE });

    // An older wallet-api names neither.
    const last = link.session.state();
    answers[2]({ wallet: {} });
    await last;
    expect(link.extras()).toEqual({ incoming: undefined, refresh: undefined });
  });

  it('reads an invoice on each event and on no timer while the stream works', async () => {
    const followReceive = jest.fn().mockResolvedValue(open);
    const onUpdate = jest.fn();
    const link = linked({ followReceive });
    const end = link.session.followReceive('i1', { onUpdate });
    await flush();
    expect(followReceive).toHaveBeenCalledTimes(1);
    const [id, options] = followReceive.mock.calls[0];
    expect(id).toBe('i1');
    // One read of the session's own follow.
    expect(options).toEqual({ intervalMs: 0, stopped: expect.any(Function), onUpdate: expect.any(Function) });
    expect(options.stopped()).toBe(true);
    await advance(10 * 60_000);
    expect(followReceive).toHaveBeenCalledTimes(1);

    followReceive.mockResolvedValue(paid);
    event();
    await expect(end).resolves.toBe(paid);
    expect(followReceive).toHaveBeenCalledTimes(2);
    expect(mockEvents.size + mockStreams.size).toBe(0);
  });

  it('counts an event during a read for the next one', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const followReceive = jest.fn().mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    followReceive.mockResolvedValue(paid);
    const end = linked({ followReceive }).session.followReceive('i1');
    event();
    answer(open);
    await expect(end).resolves.toBe(paid);
    expect(followReceive).toHaveBeenCalledTimes(2);
  });

  it('reads an invoice once more when it has run out, which no event tells', async () => {
    const receive = { id: 'i1', invoiceExpiresAt: new Date(Date.now() + 60_000).toISOString() };
    const expired = { outcome: 'expired', receive };
    const followReceive = jest.fn().mockResolvedValueOnce({ outcome: 'stopped', receive }).mockResolvedValue(expired);
    const end = linked({ followReceive }).session.followReceive('i1');
    // The first read ends before the clock moves: only then does the wait begin.
    await flush();
    await advance(120_000);
    expect(followReceive).toHaveBeenCalledTimes(1);
    await advance(1_000);
    await expect(end).resolves.toBe(expired);
  });

  it('reads an invoice by the clock without events, and stops when asked', async () => {
    let stopped = false;
    const followReceive = jest.fn().mockResolvedValue(open);
    const link = linked({ followReceive }, () => false);
    const end = link.session.followReceive('i1', { stopped: () => stopped });
    await flush();
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(2);
    stopped = true;
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    await expect(end).resolves.toBe(open);
    expect(followReceive).toHaveBeenCalledTimes(2);
  });

  it('reads an invoice by the clock once wallet-api turns out to be an older one, although the stream is open', async () => {
    const followReceive = jest.fn().mockResolvedValue(open);
    const link = linked({ followReceive });
    const told = jest.fn();
    const leave = link.subscribeOlder(told);
    const end = link.session.followReceive('i1');
    await flush();
    await advance(10 * SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(1);

    link.markOlder();
    link.markOlder();
    expect(link.isOlder()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    await flush();
    expect(followReceive).toHaveBeenCalledTimes(2);
    followReceive.mockResolvedValue(paid);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    await expect(end).resolves.toBe(paid);
    leave();
  });

  it('takes a state without the comparison as an older wallet-api, until a state names it again', async () => {
    const state = jest.fn().mockResolvedValue({ wallet: {}, refresh: null });
    const link = linked({ state });
    const told = jest.fn();
    const leave = link.subscribeOlder(told);
    await link.session.state();
    expect(link.isOlder()).toBe(false);
    state.mockResolvedValue({ wallet: {} });
    await link.session.state();
    expect(link.isOlder()).toBe(true);
    state.mockResolvedValue({ wallet: {}, refresh: DONE });
    await link.session.state();
    expect(link.isOlder()).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);

    // A missing route counts for the whole session.
    leave();
    link.markOlder();
    await link.session.state();
    expect(link.isOlder()).toBe(true);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('lets go of an invoice the user left at once, also while it is read', async () => {
    let stopped = false;
    const followReceive = jest.fn().mockResolvedValueOnce(open);
    const link = linked({ followReceive });
    const end = link.session.followReceive('i1', { stopped: () => stopped });
    await flush();
    // The invoice is still on the screen: nothing changes.
    link.leaveStopped();
    expect([mockEvents.size, mockStreams.size]).toEqual([1, 1]);
    stopped = true;
    link.leaveStopped();
    expect([mockEvents.size, mockStreams.size]).toEqual([0, 0]);
    await expect(end).resolves.toBe(open);
    expect(followReceive).toHaveBeenCalledTimes(1);

    stopped = false;
    let answer: (value: unknown) => void = () => undefined;
    followReceive.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const next = link.session.followReceive('i2', { stopped: () => stopped });
    stopped = true;
    link.leaveStopped();
    expect([mockEvents.size, mockStreams.size]).toEqual([0, 0]);
    answer(open);
    await expect(next).resolves.toBe(open);
    expect(followReceive).toHaveBeenCalledTimes(2);
  });

  it('reads nothing while the page is hidden', async () => {
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const followReceive = jest.fn().mockResolvedValue(open);
    const end = linked({ followReceive }, () => false).session.followReceive('i1');
    await flush();
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
    followReceive.mockResolvedValue(paid);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    await expect(end).resolves.toBe(paid);
  });

  it('asks again after a read that did not arrive, and ends on any other failure', async () => {
    const lost = Object.assign(new Error('lost'), { statusCode: 0 });
    const refused = Object.assign(new Error('gone'), { statusCode: 404 });
    const followReceive = jest
      .fn()
      .mockResolvedValueOnce(open)
      .mockRejectedValueOnce(lost)
      .mockRejectedValueOnce(refused);
    const end = linked({ followReceive }).session.followReceive('i1');
    const ended = end.catch((error: unknown) => error);
    await flush();
    event();
    await flush();
    expect(followReceive).toHaveBeenCalledTimes(2);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    await expect(ended).resolves.toBe(refused);
    expect(mockEvents.size).toBe(0);
  });

  it('gives up a read without an answer after 15 s, and hands its late answer to nobody', async () => {
    const late: ((answer: unknown) => void)[] = [];
    const never = () => new Promise((resolve) => late.push(resolve));
    const link = linked({ state: never, payments: never, sends: never });
    const ended = jest.fn();
    const reads = [link.session.state(), link.session.payments(), link.session.sends()];
    const lost = Promise.all(reads.map((read) => (read as Promise<unknown>).catch((error: unknown) => error)));
    void lost.then(ended);
    await advance(SPARK_READ_DEADLINE_MS - 1);
    expect(ended).not.toHaveBeenCalled();
    await advance(1);
    expect(await lost).toEqual(reads.map(() => expect.objectContaining({ statusCode: 0 })));
    late.forEach((answer) => answer({ wallet: {}, refresh: DONE }));
    await flush();
    expect(link.extras()).toEqual({});
  });

  it('gives up the read of an invoice too, asks again, and hands on nothing it says later', async () => {
    const followReceive = jest.fn().mockImplementationOnce(async (_id, { onUpdate }) => {
      onUpdate(RECEIVE);
      return open;
    });
    followReceive.mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue(paid);
    const onUpdate = jest.fn();
    const end = linked({ followReceive }).session.followReceive('i1', { onUpdate });
    await flush();
    expect(onUpdate).toHaveBeenCalledTimes(1);
    event();
    await flush();
    await advance(SPARK_READ_DEADLINE_MS);
    followReceive.mock.calls[1][1].onUpdate(RECEIVE);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    await expect(end).resolves.toBe(paid);
  });
});

describe('useQuietSparkWallet', () => {
  const PARTS = ['balance', 'payments', 'sends'] as const;
  type Failing = Partial<Record<(typeof PARTS)[number], string>>;
  const loadMorePayments = jest.fn();
  const declineOpenSend = jest.fn();

  function read(failing: Failing = {}, loadedAt: number | null = 1): SparkWalletInterface {
    const part = (name: (typeof PARTS)[number]) => ({ loadedAt, loading: false, errorCode: failing[name] });
    return {
      balance: { sats: 7, ...part('balance') },
      payments: { items: ['p'], ...part('payments') },
      sends: { open: ['s'], recent: [], ...part('sends') },
      loadMorePayments,
      declineOpenSend,
    } as unknown as SparkWalletInterface;
  }
  const show = (wallet: SparkWalletInterface) =>
    renderHook((props: { wallet: SparkWalletInterface }) => useQuietSparkWallet(props.wallet), {
      initialProps: { wallet },
    });
  const codes = (wallet: SparkWalletInterface) => PARTS.map((name) => wallet[name].errorCode);
  const ALL: Failing = { balance: 'lost', payments: 'lost', sends: 'lost' };

  it('says nothing of a background read that failed and keeps what was read before', () => {
    const view = show(read());
    view.rerender({ wallet: read(ALL) });
    expect(codes(view.result.current)).toEqual([undefined, undefined, undefined]);
    expect(view.result.current.balance.sats).toBe(7);
    expect(view.result.current.payments.items).toEqual(['p']);
    expect(view.result.current.sends.open).toEqual(['s']);
  });

  it('says that the first read failed, as there is nothing to show yet', () => {
    expect(codes(show(read(ALL, null)).result.current)).toEqual(['lost', 'lost', 'lost']);
  });

  it.each([
    ['payments', 'a further page of payments', loadMorePayments, (w: SparkWalletInterface) => w.loadMorePayments()],
    ['sends', 'the decline of a payment', declineOpenSend, (w: SparkWalletInterface) => w.declineOpenSend('s1')],
  ] as const)(
    'says that an action of the user failed (%s: %s), until a read succeeds',
    async (part, _what, mock, start) => {
      const view = show(read());
      let end: () => void = () => undefined;
      mock.mockReturnValue(new Promise<void>((resolve) => (end = resolve)));
      const action = start(view.result.current);
      expect(mock.mock.calls).toEqual([part === 'sends' ? ['s1'] : []]);
      // The package reads the wallet during the action and names its failure after that.
      view.rerender({ wallet: read() });
      view.rerender({ wallet: read({ [part]: 'refused' }) });
      end();
      await action;
      expect(view.result.current[part].errorCode).toBe('refused');
      // A background read that fails takes the message away as little as it brings one for the other parts.
      view.rerender({ wallet: read(ALL) });
      expect(codes(view.result.current)).toEqual(PARTS.map((name) => (name === part ? 'lost' : undefined)));

      view.rerender({ wallet: read() });
      view.rerender({ wallet: read(ALL) });
      expect(codes(view.result.current)).toEqual([undefined, undefined, undefined]);
    },
  );
});

describe('useSparkLive', () => {
  let state: jest.Mock;
  let refresh: jest.Mock;
  let request: jest.Mock;
  let wallet: SparkWalletInterface;
  let session: SparkWalletSession;

  function walletWith(
    patch: { status?: string; loading?: boolean; failed?: 'balance' | 'payments' | 'sends' } = {},
  ): SparkWalletInterface {
    const { status = 'running', loading = false, failed } = patch;
    const part = (name: string) => ({ loadedAt: 1, loading, errorCode: failed === name ? 'lost' : undefined });
    return {
      session: { status, attempt: 0 },
      balance: { sats: 1, ...part('balance') },
      payments: { items: [], ...part('payments') },
      sends: { open: [], recent: [], ...part('sends') },
      refresh,
    } as unknown as SparkWalletInterface;
  }

  beforeEach(() => {
    state = jest.fn().mockResolvedValue({ wallet: {}, refresh: null });
    // As the package's hook: a refresh reads the state through the session.
    refresh = jest.fn(async () => void (await link?.session.state()));
    request = jest.fn().mockReturnValue(new Promise(() => undefined));
    session = { state } as unknown as SparkWalletSession;
    wallet = walletWith();
  });

  let link: SparkLink | undefined;
  function show(offered: boolean, given: SparkWalletSession | undefined = session) {
    return renderHook(
      (props: { offered: boolean; session?: SparkWalletSession }) => {
        link = useSparkLink(props.session, props.offered);
        return useSparkLive(link, wallet, props.offered, 'account-1', request);
      },
      { initialProps: { offered, session: given } },
    );
  }
  type View = ReturnType<typeof show>;

  // The hook reports the read that ended with a new state object.
  async function report(view: View, offered = true, patch: Parameters<typeof walletWith>[0] = {}): Promise<void> {
    await act(flush);
    wallet = walletWith(patch);
    view.rerender({ offered, session });
    await act(flush);
  }

  it('reads at once on every event, one read at a time, and on no timer while the stream works', async () => {
    const view = show(true);
    await act(flush);
    await advance(10 * 60_000);
    expect(refresh).not.toHaveBeenCalled();

    let answer: (value: unknown) => void = () => undefined;
    state.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    act(event);
    expect(refresh).toHaveBeenCalledTimes(1);
    act(event);
    act(event);
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer({ wallet: {}, refresh: null });
      await flush();
    });
    expect(refresh).toHaveBeenCalledTimes(2);

    view.unmount();
    expect(mockEvents.size + mockStreams.size).toBe(0);
  });

  it('shows what is incoming with the read that names it, and drops it when it is credited', async () => {
    const view = show(true);
    state.mockResolvedValue({ wallet: { incoming: { count: 2, amountSats: 800 } }, refresh: null });
    act(event);
    await report(view);
    expect(view.result.current.incoming).toEqual({ count: 2, amountSats: 800 });
    const { incoming } = view.result.current;
    // A read under way changes nothing yet.
    await report(view, true, { loading: true });
    expect(view.result.current.incoming).toBe(incoming);
    act(event);
    await report(view);
    expect(view.result.current.incoming).toBe(incoming);
    state.mockResolvedValue({ wallet: { incoming: null }, refresh: null });
    act(event);
    await report(view);
    expect(view.result.current.incoming).toBeUndefined();
  });

  it.each([
    ['an older wallet-api', false, true],
    ['the stream down', true, false],
  ])('reads every 15 s with %s, as before', async (_name, offered, open) => {
    setStream(open);
    const view = show(offered);
    await advance(SPARK_FALLBACK_READ_MS - 1);
    expect(refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await report(view, offered);
    await advance(SPARK_FALLBACK_READ_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(view.result.current.compare !== undefined).toBe(offered);
  });

  it('reads by the clock again once the route is missing (404), with the stream open: the wallet and the invoice', async () => {
    request.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 404 }));
    const receive = { id: 'i1', invoiceExpiresAt: null };
    const followReceive = jest.fn().mockResolvedValue({ outcome: 'stopped', receive });
    session = { state, followReceive } as unknown as SparkWalletSession;
    // The invoice waits for an event before the refusal arrives.
    wallet = walletWith({ status: 'starting' });
    const view = show(true);
    void link?.session.followReceive('i1');
    await act(flush);
    expect(followReceive).toHaveBeenCalledTimes(1);

    await report(view);
    expect(request).toHaveBeenCalledTimes(1);
    expect(view.result.current).toEqual({ comparing: false });
    expect(followReceive).toHaveBeenCalledTimes(2);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(3);
    expect(refresh).not.toHaveBeenCalled();
    await advance(SPARK_FALLBACK_READ_MS - SPARK_FALLBACK_RECEIVE_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('reads by the clock again when wallet-api goes back to an older one while the wallet is open', async () => {
    const view = show(true);
    await act(flush);
    expect(view.result.current.compare).toBeDefined();
    // The first event of the stream the older wallet-api opened, and its state.
    state.mockResolvedValue({ wallet: {} });
    act(event);
    await report(view);
    expect(view.result.current).toEqual({ comparing: false });
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(SPARK_FALLBACK_READ_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('reads an open invoice by the clock once a later config names no events any more', async () => {
    const receive = { id: 'i1', invoiceExpiresAt: null };
    const followReceive = jest.fn().mockResolvedValue({ outcome: 'stopped', receive });
    session = { state, followReceive } as unknown as SparkWalletSession;
    const view = show(true);
    void link?.session.followReceive('i1');
    await act(flush);
    await advance(10 * SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(1);
    view.rerender({ offered: false, session });
    await act(flush);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(3);
  });

  it('reads nothing by the clock while the session does not run', async () => {
    wallet = walletWith({ status: 'paused' });
    setStream(false);
    show(true);
    await advance(10 * SPARK_FALLBACK_READ_MS);
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each(['balance', 'payments', 'sends'] as const)('repeats a read whose %s alone failed', async (failed) => {
    const view = show(true);
    await report(view, true, { failed });
    await advance(SPARK_RETRY_READ_MS - 1);
    expect(refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('repeats a read that failed, at growing distances, although the stream works', async () => {
    const view = show(true);
    let pause = SPARK_RETRY_READ_MS;
    for (let round = 1; round <= 5; round++) {
      await report(view, true, { failed: 'balance' });
      await advance(pause - 1);
      expect(refresh).toHaveBeenCalledTimes(round - 1);
      await advance(1);
      expect(refresh).toHaveBeenCalledTimes(round);
      pause = Math.min(pause * 2, SPARK_FALLBACK_READ_MS);
    }
    await report(view);
    await advance(10 * SPARK_FALLBACK_READ_MS);
    expect(refresh).toHaveBeenCalledTimes(5);
  });

  it('counts a failed read once, whatever else changes before the next one', async () => {
    const view = show(true);
    await report(view, true, { failed: 'balance' });
    // The stream goes and comes back, and a further page of payments loads: none of it is the end of a read.
    for (const open of [false, true, false, true]) await act(async () => setStream(open));
    wallet = { ...wallet, payments: { ...wallet.payments } };
    view.rerender({ offered: true, session });
    await advance(SPARK_RETRY_READ_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    await report(view, true, { failed: 'balance' });
    await advance(2 * SPARK_RETRY_READ_MS - 1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it.each(['payments', 'sends'] as const)(
    'repeats nothing for an action of the user that failed (%s), whose message a read would take away',
    async (part) => {
      const view = show(true);
      await act(flush);
      wallet = { ...wallet, [part]: { ...wallet[part], errorCode: 'refused' } };
      view.rerender({ offered: true, session });
      await advance(10 * SPARK_FALLBACK_READ_MS);
      expect(refresh).not.toHaveBeenCalled();
    },
  );

  it('lets go of an invoice when the screen drops it and when the wallet closes', async () => {
    const receive = { id: 'i1', invoiceExpiresAt: null };
    const followReceive = jest.fn().mockResolvedValue({ outcome: 'stopped', receive });
    session = { state, followReceive } as unknown as SparkWalletSession;
    const view = show(true);
    await act(flush);
    const idle = [mockEvents.size, mockStreams.size];
    let stopped = false;
    const follow = () => link?.session.followReceive('i1', { stopped: () => stopped });
    const following = [mockEvents.size + 1, mockStreams.size + 1];
    let end = follow();
    await act(flush);
    expect([mockEvents.size, mockStreams.size]).toEqual(following);

    // The package marks the follow as stopped and reports another state of the invoice on the screen.
    stopped = true;
    wallet = { ...wallet, receiving: { status: 'idle' } } as SparkWalletInterface;
    view.rerender({ offered: true, session });
    expect([mockEvents.size, mockStreams.size]).toEqual(idle);
    await expect(end).resolves.toMatchObject({ outcome: 'stopped' });

    stopped = false;
    end = follow();
    await act(flush);
    expect([mockEvents.size, mockStreams.size]).toEqual(following);
    stopped = true;
    view.unmount();
    expect(mockEvents.size + mockStreams.size).toBe(0);
    await expect(end).resolves.toMatchObject({ outcome: 'stopped' });
  });

  it('follows an invoice by the events while the stream is open, and by the clock once it is down', async () => {
    const receive = { id: 'i1', invoiceExpiresAt: null };
    const followReceive = jest.fn().mockResolvedValue({ outcome: 'stopped', receive });
    session = { state, followReceive } as unknown as SparkWalletSession;
    show(true);
    void link?.session.followReceive('i1');
    await act(flush);
    await advance(10 * SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(1);
    // The end of the stream itself is a reason to read, then the clock takes over.
    act(() => setStream(false));
    await act(flush);
    expect(followReceive).toHaveBeenCalledTimes(2);
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(3);
  });

  it('starts the comparison with the running session, shows it and ends it with the state', async () => {
    request.mockResolvedValue({ refresh: RUNNING, joined: false });
    const view = show(true);
    await act(flush);
    expect(request).toHaveBeenCalledTimes(1);
    expect(view.result.current.comparing).toBe(true);
    const asked = view.result.current.compare?.();
    // With the stream open the end arrives as an event, never by a timer.
    await advance(10_000);
    expect(refresh).not.toHaveBeenCalled();

    state.mockResolvedValue({ wallet: {}, refresh: DONE });
    act(event);
    await report(view);
    await expect(asked).resolves.toEqual({ kind: 'done' });
    expect(view.result.current.comparing).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reads the state alone once a second while a comparison runs without the stream, and the wallet at its end', async () => {
    setStream(false);
    request.mockResolvedValue({ refresh: RUNNING, joined: false });
    state.mockResolvedValue({ wallet: {}, refresh: RUNNING });
    const view = show(true);
    await act(flush);
    await advance(SPARK_COMPARE_READ_MS);
    await advance(SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(2);
    // One that did not arrive is asked for again.
    state.mockRejectedValueOnce(new Error('lost'));
    await advance(SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(3);
    expect(refresh).not.toHaveBeenCalled();
    expect(view.result.current.comparing).toBe(true);

    state.mockResolvedValue({ wallet: {}, refresh: DONE });
    await advance(SPARK_COMPARE_READ_MS);
    expect(view.result.current.comparing).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    // The state of the question and the one of the read of the wallet.
    expect(state).toHaveBeenCalledTimes(5);
    await advance(SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(5);
    await report(view);
    await advance(SPARK_FALLBACK_READ_MS - 1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('reads the wallet once at the end of a comparison that the state tells before the request answers', async () => {
    setStream(false);
    let answer: (value: unknown) => void = () => undefined;
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const view = show(true);
    await act(flush);
    let asked: Promise<unknown> | undefined;
    act(() => {
      asked = view.result.current.compare?.();
    });
    state.mockResolvedValue({ wallet: {}, refresh: DONE });
    await advance(SPARK_COMPARE_READ_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer({ refresh: RUNNING, joined: false });
      await flush();
    });
    await expect(asked).resolves.toEqual({ kind: 'done' });
    expect(view.result.current.comparing).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'offline',
      () => jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false),
      () => window.dispatchEvent(new Event('online')),
    ],
    [
      'hidden',
      () => jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden'),
      () => document.dispatchEvent(new Event('visibilitychange')),
    ],
  ])('asks nothing for the end of a comparison while the page is %s, and at once after', async (_name, away, back) => {
    setStream(false);
    request.mockResolvedValue({ refresh: RUNNING, joined: false });
    state.mockResolvedValue({ wallet: {}, refresh: RUNNING });
    const view = show(true);
    await act(flush);
    const spy = away();
    await advance(5 * SPARK_COMPARE_READ_MS);
    // An event that does not bring the page back changes nothing.
    act(() => void back());
    expect(state).not.toHaveBeenCalled();

    spy.mockRestore();
    act(() => void back());
    act(() => void back());
    expect(state).toHaveBeenCalledTimes(1);
    await act(flush);
    await advance(SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(2);

    view.unmount();
    act(() => void back());
    await advance(SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(2);
  });

  it('asks no more for the end of a comparison once the stream is back, also with an answer still on its way', async () => {
    setStream(false);
    request.mockResolvedValue({ refresh: RUNNING, joined: false });
    show(true);
    await act(flush);
    let answer: (value: unknown) => void = () => undefined;
    state.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await advance(SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(1);
    act(() => setStream(true));
    await act(async () => {
      answer({ wallet: {}, refresh: DONE });
      await flush();
    });
    await advance(10 * SPARK_COMPARE_READ_MS);
    expect(state).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('offers no comparison without a session or with an older wallet-api, and none after the wallet closed', async () => {
    const older = show(false);
    await act(flush);
    expect(older.result.current).toEqual({ comparing: false });
    expect(request).not.toHaveBeenCalled();
    older.unmount();

    const view = show(true);
    await act(flush);
    let asked: Promise<unknown> | undefined;
    act(() => {
      asked = view.result.current.compare?.();
    });
    view.rerender({ offered: true, session: undefined });
    await expect(asked).resolves.toEqual({ kind: 'none' });
    expect(view.result.current).toEqual({ comparing: false });
  });
});
