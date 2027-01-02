// The open Spark wallet on wallet-api's events (passkey-spark-live.ts). The stream itself is passkey-live.test.tsx's;
// here its facts, an event, a new live version and whether the stream is open, are set by the case.
const mockEvents = new Set<() => void>();
const mockStreams = new Set<() => void>();
const mockVersions = new Set<() => void>();
let mockOpen = true;
let mockPolled = false;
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
    subscribeLiveVersion: subscribe(() => mockVersions),
    liveVersionPolled: () => mockPolled,
  };
});

import type { SparkWalletSession } from '@dfx.swiss/core';
import { SPARK_WALLET_PAYMENTS_LIMIT, SparkWalletStore, type SparkWalletInterface } from '@dfx.swiss/react';
import { act, renderHook } from '@testing-library/react';
import { useMemo, useSyncExternalStore } from 'react';
import {
  linkSparkSession,
  singleFlight,
  SPARK_COMPARE_READ_MS,
  SPARK_FALLBACK_READ_MS,
  SPARK_FALLBACK_RECEIVE_MS,
  SPARK_PAGE_SIZE,
  SPARK_READ_DEADLINE_MS,
  SPARK_RETRY_READ_MS,
  SPARK_SECOND_REQUEST_MS,
  useKeptShowMore,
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
// Every other reason to load the open wallet: an event of another kind, the return to the page, or the load by the clock.
function raiseVersion(polled = false): void {
  mockPolled = polled;
  [...mockVersions].forEach((listener) => listener());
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
  mockVersions.clear();
  mockOpen = true;
  mockPolled = false;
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

  it('asks again for a first read without an answer, so an invoice paid meanwhile still shows paid', async () => {
    let late: (answer: Outcome) => void = () => undefined;
    const followReceive = jest.fn().mockReturnValueOnce(new Promise<Outcome>((resolve) => (late = resolve)));
    followReceive.mockResolvedValue(paid);
    const onUpdate = jest.fn();
    const end = linked({ followReceive }).session.followReceive('i1', { onUpdate });
    const ended = jest.fn();
    void end.then(ended, ended);
    await advance(SPARK_READ_DEADLINE_MS);
    // The follow goes on: it still hears the events, and nothing ended it.
    expect(ended).not.toHaveBeenCalled();
    expect(mockEvents.size).toBe(1);
    expect(followReceive).toHaveBeenCalledTimes(1);
    // The answer of the first read arrives after all; nobody needs it.
    late(paid);
    followReceive.mock.calls[0][1].onUpdate(RECEIVE);
    await flush();
    expect(ended).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(2);
    await expect(end).resolves.toBe(paid);
    expect(mockEvents.size).toBe(0);
  });

  it('asks again for a first read that was lost on the way, also on an event, and then follows as always', async () => {
    const lost = Object.assign(new Error('lost'), { statusCode: 0 });
    const followReceive = jest.fn().mockRejectedValueOnce(lost).mockResolvedValueOnce(open).mockResolvedValue(paid);
    const end = linked({ followReceive }).session.followReceive('i1');
    await flush();
    expect(followReceive).toHaveBeenCalledTimes(1);
    // An event asks at once, before the pause of a lost read is over.
    event();
    await flush();
    expect(followReceive).toHaveBeenCalledTimes(2);
    await advance(10 * SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(2);
    event();
    await flush();
    await expect(end).resolves.toBe(paid);
  });

  it('ends on any other failure of the first read, and for who left before a first read arrived', async () => {
    const lost = Object.assign(new Error('lost'), { statusCode: 0 });
    const refused = Object.assign(new Error('gone'), { statusCode: 404 });
    const first = linked({ followReceive: jest.fn().mockRejectedValue(refused) });
    await expect(first.session.followReceive('i1')).rejects.toBe(refused);
    expect(mockEvents.size).toBe(0);

    let stopped = false;
    const followReceive = jest.fn().mockRejectedValue(lost);
    const link = linked({ followReceive });
    const end = link.session.followReceive('i1', { stopped: () => stopped });
    const ended = end.catch((error: unknown) => error);
    await flush();
    stopped = true;
    link.leaveStopped();
    await expect(ended).resolves.toBe(lost);
    expect(followReceive).toHaveBeenCalledTimes(1);
    expect(mockEvents.size).toBe(0);
  });

  it('holds the repeat of a first read that was lost while the page is hidden', async () => {
    const lost = Object.assign(new Error('lost'), { statusCode: 0 });
    const followReceive = jest.fn().mockRejectedValueOnce(lost).mockResolvedValue(paid);
    const end = linked({ followReceive }).session.followReceive('i1');
    await flush();
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    expect(followReceive).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
    await advance(SPARK_FALLBACK_RECEIVE_MS);
    await expect(end).resolves.toBe(paid);
  });

  describe('the pages of payments', () => {
    type Payment = { id: string; status: string };
    const READ_MS = 400;
    const pay = (id: string, status = 'completed'): Payment => ({ id, status });
    const many = (count: number): Payment[] => Array.from({ length: count }, (_, index) => pay(`p${index + 1}`));

    // wallet-api as the package asks it: a page of the list as it is when the request arrives, answered READ_MS later,
    // or not at all while `lost`. `fate` says another time, or that it is lost, for the request of one page.
    function api(list: Payment[]) {
      const fate = undefined as ((offset: number) => { wait?: number; lost?: boolean }) | undefined;
      const server = { list, lost: false, calls: [] as string[], fate };
      const payments = jest.fn(({ offset, limit }: { offset: number; limit: number }) => {
        server.calls.push(`${offset}:${limit}`);
        const page = server.list.slice(offset, offset + limit);
        const { wait = READ_MS, lost = server.lost } = server.fate?.(offset) ?? {};
        return new Promise((resolve, reject) =>
          setTimeout(
            () => (lost ? reject(Object.assign(new Error('lost'), { statusCode: 0 })) : resolve({ payments: page })),
            wait,
          ),
        );
      });
      const link = linked({ payments });
      const changed = jest.fn();
      link.subscribePayments(changed);
      // The wallet is open and its session runs, as the hook tells the link.
      link.sessionRuns(true);
      // One read of the wallet as the package's store does it: page after page, each after the answer of the one before.
      const read = async (count: number, size: number): Promise<string[]> => {
        const ids: string[] = [];
        for (let offset = 0; offset < count; offset += size) {
          const page = await link.session.payments({ offset, limit: Math.min(size, count - offset) });
          ids.push(...page.payments.map(({ id }) => id));
          if (page.payments.length < Math.min(size, count - offset)) break;
        }
        return ids;
      };
      return { server, link, changed, read };
    }
    const names = (list: Payment[]): string[] => list.map(({ id }) => id);

    // The answer of `promise` after `reads` reads of wallet-api in a row; it fails where that is not enough.
    async function settled<T>(promise: Promise<T>, reads: number): Promise<T> {
      let value: { answer: T } | undefined;
      void promise.then((answer) => (value = { answer }));
      for (let read = 0; read < reads; read++) {
        await advance(READ_MS);
        await act(flush);
      }
      if (!value) throw new Error(`no answer after ${reads} reads`);
      return value.answer;
    }

    it('waits for the newest page only with 220 payments loaded, and reads the older pages behind the answer', async () => {
      const { server, changed, read } = api(many(220));
      // Nothing is known yet: every page is waited for.
      expect(await settled(read(220, 100), 3)).toEqual(names(many(220)));
      expect(server.calls).toEqual(['0:100', '100:100', '200:20']);

      // A payment arrives: the wallet has its list after one read, moved by the new payment.
      server.list = [pay('new'), ...many(220)];
      const shown = await settled(read(220, 100), 1);
      expect(shown).toEqual(['new', ...names(many(219))]);
      expect(server.calls.slice(3)).toEqual(['0:100', '100:100', '200:20']);
      // The older pages arrive behind it and say what was shown: nothing is read again.
      await advance(READ_MS);
      expect(changed).not.toHaveBeenCalled();
      expect(server.calls).toHaveLength(6);
    });

    it('has the wallet read again when an older page says something else than what was shown', async () => {
      const { server, link, changed, read } = api(many(5));
      await settled(read(6, 2), 3);
      // The last page was not full, so the list ends there: it is answered from what is known too.
      server.list = [...many(3), pay('p4', 'failed'), pay('p5')];
      expect(await settled(read(6, 2), 1)).toEqual(names(many(5)));
      expect(changed).not.toHaveBeenCalled();
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      // The read that follows shows it, and asks again behind it.
      const calls = server.calls.length;
      await settled(read(6, 2), 1);
      expect(server.calls.slice(calls)).toEqual(['0:2', '2:2', '4:2']);
      // The older pages arrive and say what was shown; a read after them says the same.
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4', 'failed')]);
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('drops an older page that answers after a newer read of the newest page, and has the wallet read again', async () => {
      const { server, link, changed, read } = api(many(4));
      await settled(read(4, 2), 2);
      // Two reads of the newest page are on their way, the second a little later and with a new payment.
      const first = read(4, 2);
      await advance(100);
      server.list = [pay('new'), ...many(4)];
      void link.session.payments({ offset: 0, limit: 2 });
      // The first arrives: the older page is answered and asked for behind that.
      await advance(READ_MS - 100);
      await first;
      // The second arrives before the older page does.
      await advance(100);
      expect(changed).not.toHaveBeenCalled();
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      // What the older page said of the list before moved nothing: the next read shows the list of now.
      expect(await settled(read(4, 2), 1)).toEqual(['new', 'p1', 'p2', 'p3']);
    });

    // Four payments in two pages, both read, and then a read of the older page behind its answer that does not arrive.
    async function olderPageLost() {
      const all = api(many(4));
      await settled(all.link.session.payments({ offset: 0, limit: 2 }), 1);
      await settled(all.link.session.payments({ offset: 2, limit: 2 }), 1);
      all.server.lost = true;
      await all.link.session.payments({ offset: 2, limit: 2 });
      return all;
    }
    const OLDER = ['0:2', '2:2', '2:2'];

    it('repeats a read of an older page that did not arrive after 1, 2, 4 up to 15 s, one request at a time', async () => {
      const { server, changed } = await olderPageLost();
      await advance(READ_MS);
      // Each repeat starts its pause after the answer of the read before did not arrive.
      const pauses = [1, 2, 4, 8, 15, 15].map((seconds) => seconds * SPARK_RETRY_READ_MS);
      expect(pauses[4]).toBe(SPARK_FALLBACK_READ_MS);
      for (let repeat = 0; repeat < pauses.length; repeat++) {
        await advance(pauses[repeat] - 1);
        expect(server.calls).toHaveLength(OLDER.length + repeat);
        await advance(1);
        expect(server.calls).toHaveLength(OLDER.length + repeat + 1);
        await advance(READ_MS);
        expect(server.calls).toHaveLength(OLDER.length + repeat + 1);
      }
      expect(server.calls.slice(OLDER.length)).toEqual(pauses.map(() => '2:2'));
      expect(changed).not.toHaveBeenCalled();
    });

    // Four payments in two pages, both read: the requests of `START`.
    async function twoPages() {
      const all = api(many(4));
      await settled(all.link.session.payments({ offset: 0, limit: 2 }), 1);
      await settled(all.link.session.payments({ offset: 2, limit: 2 }), 1);
      return all;
    }
    const START = ['0:2', '2:2'];
    const CHANGED = [...many(3), pay('p4', 'failed')];
    const NEVER = 10 * SPARK_READ_DEADLINE_MS;
    // The older page as the link knows it, without a request.
    const older = (link: SparkLink) => link.paymentsAfter(pay('p2') as never, 2);

    it('sends a second request one second after one that never settles, for a read of the wallet that came after it', async () => {
      const { server, link, changed } = await twoPages();
      // The event's read of the newest page is on its way when the older page is asked for; that request never settles.
      const newest = link.session.payments({ offset: 0, limit: 2 });
      await advance(200);
      server.fate = () => ({ wait: NEVER });
      await link.session.payments({ offset: 2, limit: 2 });
      server.fate = undefined;
      server.list = CHANGED;
      // 200 ms later the newest page is there and the wallet reads the older page: nothing goes out beside the request.
      await advance(200);
      await newest;
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4')]);
      expect(server.calls).toEqual([...START, '0:2', '2:2']);
      // One second after the request was sent it is still on its way: a second one goes out, and shows the change.
      await advance(SPARK_SECOND_REQUEST_MS - 200 - 1);
      expect(server.calls).toHaveLength(START.length + 2);
      await advance(1);
      expect(server.calls).toEqual([...START, '0:2', '2:2', '2:2']);
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(older(link)).toEqual([pay('p3'), pay('p4', 'failed')]);
      // The first request runs out after its 15 s: after the answer of the second, its failure needs no repeat.
      await advance(SPARK_READ_DEADLINE_MS);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(START.length + 3);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('sends the second request at once for a read that comes later than a second after a request, and tells a change once', async () => {
      const { server, link, changed } = await twoPages();
      server.fate = () => ({ wait: NEVER });
      await link.session.payments({ offset: 2, limit: 2 });
      server.fate = undefined;
      server.list = CHANGED;
      await advance(SPARK_SECOND_REQUEST_MS + 500);
      expect(server.calls).toHaveLength(START.length + 1);
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toHaveLength(START.length + 2);
      // A further read while both are on their way is remembered only.
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toHaveLength(START.length + 2);
      // The second request shows the change, and the remembered read gets its request: it says the same, to nobody.
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(server.calls).toHaveLength(START.length + 3);
      await advance(READ_MS);
      await advance(SPARK_READ_DEADLINE_MS + 4 * SPARK_FALLBACK_READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(server.calls).toHaveLength(START.length + 3);
    });

    it('sends no third request when the clock is late: a read sent the second, and the wait by the clock ends with it', async () => {
      const { server, link, changed } = await twoPages();
      server.fate = () => ({ wait: NEVER });
      await link.session.payments({ offset: 2, limit: 2 });
      // A read 500 ms later sets the wait by the clock for the second request, 500 ms ahead.
      await advance(500);
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toHaveLength(START.length + 1);
      // The task of that timer runs late: 600 ms pass and it has not run when the wallet reads again.
      jest.setSystemTime(Date.now() + 600);
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toHaveLength(START.length + 2);
      // Now the timers run: the one that waited sends nothing beside the two on their way.
      await advance(600);
      expect(server.calls).toHaveLength(START.length + 2);
      await advance(2 * SPARK_SECOND_REQUEST_MS);
      expect(server.calls).toHaveLength(START.length + 2);
      expect(changed).not.toHaveBeenCalled();
    });

    it('shows a change that an event brought while a request was on its way, after one more request', async () => {
      const { server, link, changed } = await twoPages();
      // A request that takes 900 ms, with the page as it is now.
      server.fate = () => ({ wait: 900 });
      await link.session.payments({ offset: 2, limit: 2 });
      server.fate = undefined;
      // An older payment changes, and the event has the wallet read: the newest page, then the older one.
      await advance(100);
      server.list = CHANGED;
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4')]);
      expect(server.calls).toEqual([...START, '2:2', '0:2']);
      // The request answers with the page from before: nobody is told, and the page is asked for once more at once.
      await advance(400);
      expect(server.calls).toEqual([...START, '2:2', '0:2', '2:2']);
      expect(changed).not.toHaveBeenCalled();
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(older(link)).toEqual([pay('p3'), pay('p4', 'failed')]);
      // One request followed that read, and no second one a second after the first was sent.
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(START.length + 3);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('takes nothing from an older request once a request sent after it answered', async () => {
      const { server, link, changed } = await twoPages();
      // A request that answers after 3 s, with the page as it is now.
      server.fate = () => ({ wait: 3_000 });
      await link.session.payments({ offset: 2, limit: 2 });
      server.fate = undefined;
      server.list = CHANGED;
      await advance(500);
      await link.session.payments({ offset: 2, limit: 2 });
      await advance(500);
      expect(server.calls).toHaveLength(START.length + 2);
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      // The first request answers with the page from before the change: it is not kept, and nobody is told.
      await advance(3_000);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(older(link)).toEqual([pay('p3'), pay('p4', 'failed')]);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(START.length + 2);
    });

    it('leaves it to the request sent later where an older one answers of the list before the newest page', async () => {
      const { server, link, changed } = await twoPages();
      server.fate = () => ({ wait: 1_300 });
      await link.session.payments({ offset: 2, limit: 2 });
      server.fate = undefined;
      await advance(100);
      server.list = CHANGED;
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      await link.session.payments({ offset: 2, limit: 2 });
      // The second request goes out a second after the first, which answers 300 ms later: nobody is told by that.
      await advance(500);
      expect(server.calls).toEqual([...START, '2:2', '0:2', '2:2']);
      await advance(300);
      expect(changed).not.toHaveBeenCalled();
      await advance(100);
      expect(changed).toHaveBeenCalledTimes(1);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(START.length + 3);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('remembers many reads of the wallet during one request as one: one request follows it, then the pause', async () => {
      const { server, link, changed } = await olderPageLost();
      // Five more reads of the wallet, 50 ms apart, while the request is on its way: none is sent beside it.
      for (let read = 0; read < 5; read++) {
        await advance(50);
        await link.session.payments({ offset: 2, limit: 2 });
      }
      expect(server.calls).toEqual(OLDER);
      // The request fails: the reads that came after it get one request, at once.
      await advance(READ_MS - 250);
      expect(server.calls).toHaveLength(OLDER.length + 1);
      // That one fails too, and no read came during it: the repeat by the clock follows after its pause.
      await advance(READ_MS);
      await advance(SPARK_RETRY_READ_MS - 1);
      expect(server.calls).toHaveLength(OLDER.length + 1);
      await advance(1);
      expect(server.calls).toHaveLength(OLDER.length + 2);
      expect(changed).not.toHaveBeenCalled();
    });

    it('asks once more after a request during which the wallet read, and says nothing where the page is the same', async () => {
      const { server, link, changed } = await twoPages();
      await link.session.payments({ offset: 2, limit: 2 });
      await advance(100);
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toEqual(OLDER);
      await advance(READ_MS - 100);
      expect(server.calls).toEqual([...OLDER, '2:2']);
      // Both answer what the wallet was answered: no read of the wallet follows, and no request.
      await advance(READ_MS);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(changed).not.toHaveBeenCalled();
      expect(server.calls).toEqual([...OLDER, '2:2']);
    });

    it('has never more than two requests for a page on their way, however often the wallet reads', async () => {
      const { server, link, changed } = await twoPages();
      // The page does not settle, and the wallet reads every 100 ms for ten seconds.
      server.fate = () => ({ wait: NEVER });
      for (let read = 0; read < 100; read++) {
        await link.session.payments({ offset: 2, limit: 2 });
        expect(server.calls.length - START.length).toBeLessThanOrEqual(2);
        await advance(100);
      }
      expect(server.calls).toHaveLength(START.length + 2);
      // The first request runs out after its 15 s: the reads that came after the second get one request. Two again.
      await advance(SPARK_READ_DEADLINE_MS - 10_000);
      expect(server.calls).toHaveLength(START.length + 3);
      // The second runs out a second later. No read came after the third was sent: nothing goes out beside it.
      await advance(SPARK_SECOND_REQUEST_MS);
      expect(server.calls).toHaveLength(START.length + 3);
      // The third runs out 15 s after it was sent, with nothing else on its way: the repeat by the clock follows.
      await advance(SPARK_READ_DEADLINE_MS - SPARK_SECOND_REQUEST_MS);
      await advance(SPARK_RETRY_READ_MS - 1);
      expect(server.calls).toHaveLength(START.length + 3);
      await advance(1);
      expect(server.calls).toHaveLength(START.length + 4);
      expect(changed).not.toHaveBeenCalled();
    });

    // The wallet as useSparkLive reads it: told to read by the link, one read at a time, page after page as the
    // package's store reads, and showing its list when every page answered.
    function walletOf(link: SparkLink) {
      const wallet = { shown: [] as unknown[], reads: 0, read: (): void => undefined };
      wallet.read = singleFlight(async () => {
        wallet.reads += 1;
        const list: unknown[] = [];
        for (const offset of [0, 2, 4]) list.push(...(await link.session.payments({ offset, limit: 2 })).payments);
        wallet.shown = list;
      });
      link.subscribePayments(wallet.read);
      return wallet;
    }
    // Time in steps of 50 ms, so that every answer is taken before the next one arrives.
    async function run(ms: number): Promise<void> {
      for (let passed = 0; passed < ms; passed += 50) {
        await advance(50);
        await act(flush);
      }
    }
    const BOTH_CHANGED = [pay('p1'), pay('p2'), pay('p3', 'failed'), pay('p4'), pay('p5', 'failed'), pay('p6')];

    it('comes to rest with two older pages that answer apart, the wallet read by its listener as the store reads', async () => {
      const { server, link, changed } = api(many(6));
      const wallet = walletOf(link);
      wallet.read();
      await run(3 * READ_MS);
      expect(wallet.shown).toEqual(many(6));

      // The newest page answers after 50 ms, the page behind it after 250 ms and the last after 450 ms.
      let lost = true;
      server.fate = (offset) => ({ wait: [50, 0, 250, 0, 450][offset], lost: offset === 2 && lost });
      // A read of the wallet whose request for the middle page is lost: its repeat is due 1 s after that.
      wallet.read();
      await run(500);
      expect(wallet.reads).toBe(2);
      // A payment of each older page changes. The repeat of the middle page is sent, and 100 ms later the event has
      // the wallet read: the newest page arrives 150 ms after the repeat started, which is on its way then.
      lost = false;
      server.list = BOTH_CHANGED;
      await run(800);
      expect(server.calls.slice(-1)).toEqual(['2:2']);
      await run(100);
      wallet.read();
      await run(4_000);
      // The event's read, one read for the change of the middle page and one for that of the last page: then rest.
      expect(wallet.reads).toBe(5);
      expect(changed).toHaveBeenCalledTimes(2);
      expect(wallet.shown).toEqual(BOTH_CHANGED);
      const calls = server.calls.length;
      await run(SPARK_FALLBACK_READ_MS + 1_000);
      expect(server.calls).toHaveLength(calls);
      expect(wallet.reads).toBe(5);
      expect(changed).toHaveBeenCalledTimes(2);
    });

    it('leaves the request of the other page alone when one changed page has the wallet read: both show no later than before', async () => {
      const { server, link, changed } = api(many(6));
      const wallet = walletOf(link);
      wallet.read();
      await run(3 * READ_MS);
      const last = (): number => server.calls.filter((call) => call === '4:2').length;
      const before = last();
      // A payment of each older page changed while the stream was down. The newest page answers after 50 ms, the page
      // behind it after 200 ms and the last after 500 ms; the first event of the new stream has the wallet read.
      server.fate = (offset) => ({ wait: [50, 0, 200, 0, 500][offset] });
      server.list = BOTH_CHANGED;
      wallet.read();
      // 250 ms: the middle page answers and has the wallet read, which shows it at 300 ms.
      await run(300);
      expect(wallet.reads).toBe(3);
      expect(wallet.shown).toEqual([...BOTH_CHANGED.slice(0, 4), pay('p5'), pay('p6')]);
      // That read sent no request for the last page beside the one that is on its way until 550 ms.
      await run(200);
      expect(last()).toBe(before + 1);
      // 550 ms: that answer is of the list before the read of the newest page. On `develop` it has the wallet read
      // (600 ms), which asks again (an answer at 1100 ms, shown at 1150 ms). Here the page is asked for at once, with
      // no read of the wallet between: the answer at 1050 ms is shown at 1100 ms.
      await run(50);
      expect(last()).toBe(before + 2);
      await run(550);
      expect(wallet.shown).toEqual(BOTH_CHANGED);
      expect(wallet.reads).toBe(4);
      expect(changed).toHaveBeenCalledTimes(2);
      // Then rest: the read that showed it asks behind its answer once, and nothing follows.
      await run(1_000);
      const calls = server.calls.length;
      await run(SPARK_FALLBACK_READ_MS + 1_000);
      expect(server.calls).toHaveLength(calls);
      expect(wallet.reads).toBe(4);
    });

    it('lets no read of the wallet wait behind a request of the repeat by the clock that never answers', async () => {
      const { server, link, changed } = api(many(6));
      const wallet = walletOf(link);
      wallet.read();
      await run(3 * READ_MS);
      const last = (): number => server.calls.filter((call) => call === '4:2').length;
      const before = last();
      // The newest page answers after 50 ms, the page behind it after 100 ms and the last after 300 ms. The first
      // request for the last page is lost, and the one after it, its repeat by the clock, never answers.
      const fates = [{ wait: 300, lost: true }, { wait: NEVER }];
      const ofLast = () => fates.shift() ?? { wait: 300 };
      server.fate = (offset) => (offset === 4 ? ofLast() : { wait: offset ? 100 : 50 });
      wallet.read();
      // The request of the last page fails 350 ms later, and its repeat is sent a second after that.
      await run(350);
      await advance(SPARK_RETRY_READ_MS - 1);
      expect(last()).toBe(before + 1);
      await advance(1);
      expect(last()).toBe(before + 2);
      // 10 ms later the stream is back, a payment of each older page changed meanwhile, and the wallet reads.
      await advance(10);
      server.list = BOTH_CHANGED;
      wallet.read();
      // 50 ms: the newest page answers, and the last page is asked for beside the repeat's request, not a second
      // after it.
      await run(50);
      expect(last()).toBe(before + 3);
      // 150 ms: the page in the middle answers and has the wallet read, which shows it at 200 ms.
      await run(150);
      expect(wallet.shown).toEqual([...BOTH_CHANGED.slice(0, 4), pay('p5'), pay('p6')]);
      // 350 ms: the answer for the last page is of the list before that read, so the page is asked for at once. Its
      // answer at 650 ms has the wallet read, which shows it at 700 ms: `develop`, without a repeat, shows it at 750 ms.
      await run(550);
      expect(wallet.shown).toEqual(BOTH_CHANGED);
      expect(changed).toHaveBeenCalledTimes(2);
      // Then rest, also when the repeat's request runs out: a request sent after it answered.
      await run(1_000);
      const calls = server.calls.length;
      const reads = wallet.reads;
      await run(SPARK_READ_DEADLINE_MS + SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(calls);
      expect(wallet.reads).toBe(reads);
      expect(changed).toHaveBeenCalledTimes(2);
    });

    it('starts the repeat when a request that runs out late ends and a request sent after it had failed', async () => {
      const { server, link, changed } = await twoPages();
      // The first request never settles. A read 100 ms later is followed by a second request a second after the
      // first, which answers 100 ms later with the page as it is.
      server.fate = () => ({ wait: NEVER });
      await link.session.payments({ offset: 2, limit: 2 });
      await advance(100);
      server.fate = () => ({ wait: 100 });
      await link.session.payments({ offset: 2, limit: 2 });
      await advance(SPARK_SECOND_REQUEST_MS - 100);
      expect(server.calls).toHaveLength(START.length + 2);
      await advance(100);
      // 1200 ms: an older payment changed and an event has the wallet read. Its request, the third, fails at 1300 ms.
      await advance(100);
      server.list = CHANGED;
      server.fate = () => ({ wait: 100, lost: true });
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toHaveLength(START.length + 3);
      server.fate = undefined;
      await advance(100);
      // The first request is still on its way: no repeat beside it, until it runs out 15 s after it was sent.
      await advance(SPARK_READ_DEADLINE_MS - 1_300 - 1);
      expect(server.calls).toHaveLength(START.length + 3);
      expect(changed).not.toHaveBeenCalled();
      // Nothing is on its way then, and the newest request that ended failed: the repeat follows after its pause.
      await advance(1);
      await advance(SPARK_RETRY_READ_MS - 1);
      expect(server.calls).toHaveLength(START.length + 3);
      await advance(1);
      expect(server.calls).toHaveLength(START.length + 4);
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(older(link)).toEqual([pay('p3'), pay('p4', 'failed')]);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(START.length + 4);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('shows what the repeat of a failed read of an older page says, without an event, and repeats no more', async () => {
      const { server, link, changed } = await olderPageLost();
      await advance(READ_MS);
      // The older payment changed; the stream is open and no event tells it.
      server.list = [...many(3), pay('p4', 'failed')];
      server.lost = false;
      await advance(SPARK_RETRY_READ_MS - 1);
      expect(server.calls).toEqual(OLDER);
      await advance(1 + READ_MS);
      expect(server.calls).toEqual([...OLDER, '2:2']);
      expect(changed).toHaveBeenCalledTimes(1);
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4', 'failed')]);
      // That read of the wallet asked behind its answer once more; it answered, and nothing follows it.
      await advance(READ_MS + SPARK_FALLBACK_READ_MS);
      expect(server.calls).toEqual([...OLDER, '2:2', '2:2']);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('asks for an older page at once when the wallet reads during the pause, and compares with its last answer', async () => {
      const { server, link, changed } = await olderPageLost();
      await advance(READ_MS);
      server.lost = false;
      // The wallet reads during the pause: a new payment moved the older page, and the wallet is answered with that.
      server.list = [pay('new'), ...many(4)];
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p2'), pay('p3')]);
      // That read does not wait for the pause to end: the page is asked for behind its answer now.
      expect(server.calls).toEqual([...OLDER, '0:2', '2:2']);
      // The answer is the moved page, which is not the one the read that failed stood behind.
      await advance(READ_MS);
      expect(changed).not.toHaveBeenCalled();
      // The repeat whose pause that read ended is not made after it.
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toEqual([...OLDER, '0:2', '2:2']);
    });

    it('shows a changed older payment at once when an event has the wallet read during the pause of 15 s', async () => {
      const { server, link, changed } = await olderPageLost();
      await advance(READ_MS);
      // The read fails again and again, until its repeat waits for the longest pause.
      for (const seconds of [1, 2, 4, 8]) {
        await advance(seconds * SPARK_RETRY_READ_MS);
        await advance(READ_MS);
      }
      const failed = OLDER.length + 4;
      expect(server.calls).toHaveLength(failed);
      await advance(SPARK_FALLBACK_READ_MS / 3);
      expect(server.calls).toHaveLength(failed);
      // wallet-api answers again and an older payment changed: the event has the wallet read, long before the repeat.
      server.list = [...many(3), pay('p4', 'failed')];
      server.lost = false;
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4')]);
      expect(server.calls.slice(failed)).toEqual(['0:2', '2:2']);
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      expect((await link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4', 'failed')]);
      // That read asked behind its answer once more; the repeat of before is not made.
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls.slice(failed)).toEqual(['0:2', '2:2', '2:2']);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('has the wallet read again when the newest page was read during the repeat of an older page', async () => {
      const { server, link, changed } = await olderPageLost();
      await advance(READ_MS);
      server.lost = false;
      // The newest page is asked for shortly before the repeat, with a new payment, and arrives before it.
      await advance(SPARK_RETRY_READ_MS - 100);
      server.list = [pay('new'), ...many(4)];
      const newest = link.session.payments({ offset: 0, limit: 2 });
      await advance(100);
      expect(server.calls).toEqual([...OLDER, '0:2', '2:2']);
      await advance(READ_MS - 100);
      await newest;
      expect(changed).not.toHaveBeenCalled();
      // The repeat is of the list before it: the wallet asks once more, and the repeat is over.
      await advance(100);
      expect(changed).toHaveBeenCalledTimes(1);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(OLDER.length + 2);
    });

    it('ends the repeat of an older page when a newer read of that page answered', async () => {
      const { server, link, changed } = await olderPageLost();
      await advance(READ_MS);
      server.lost = false;
      // The list is shorter now than the page lies deep, so the wallet waits for the page itself.
      server.list = many(1);
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      expect((await settled(link.session.payments({ offset: 2, limit: 2 }), 1)).payments).toEqual([]);
      const calls = server.calls.length;
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(calls);
      expect(changed).not.toHaveBeenCalled();
    });

    it('ends the repeat of an older page when the wallet closed, also for a read that is on its way', async () => {
      const lost = await olderPageLost();
      await advance(READ_MS);
      // During the pause: the repeat is not made.
      lost.link.subscribePayments(lost.changed)();
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(lost.server.calls).toEqual(OLDER);

      // During a read that then fails: no repeat follows it.
      const failing = await olderPageLost();
      failing.link.subscribePayments(failing.changed)();
      await advance(READ_MS + 4 * SPARK_FALLBACK_READ_MS);
      expect(failing.server.calls).toEqual(OLDER);

      // During a read that then answers with another page: nobody is told, and the page is not kept.
      const answered = api(many(4));
      await settled(answered.link.session.payments({ offset: 0, limit: 2 }), 1);
      await settled(answered.link.session.payments({ offset: 2, limit: 2 }), 1);
      const other = jest.fn();
      const leave = answered.link.subscribePayments(other);
      answered.server.list = [...many(3), pay('p4', 'failed')];
      await answered.link.session.payments({ offset: 2, limit: 2 });
      // One listener stays when the other leaves, so the wallet is still open; then that one leaves too.
      answered.link.subscribePayments(answered.changed)();
      leave();
      await advance(READ_MS);
      expect(other).not.toHaveBeenCalled();
      expect(answered.changed).not.toHaveBeenCalled();
      expect((await answered.link.session.payments({ offset: 2, limit: 2 })).payments).toEqual([pay('p3'), pay('p4')]);
    });

    it('starts no repeat for an older page that is asked for after the wallet closed', async () => {
      const { server, link, changed } = api(many(4));
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      await settled(link.session.payments({ offset: 2, limit: 2 }), 1);
      link.subscribePayments(changed)();
      // A read of the wallet that was under way when it closed still asks for the older page, and that read fails.
      server.lost = true;
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toEqual(OLDER);
      await advance(READ_MS);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toEqual(OLDER);
      // Nothing waits for that page any more: a later read of the wallet asks behind its answer again, once.
      await link.session.payments({ offset: 2, limit: 2 });
      expect(server.calls).toEqual([...OLDER, '2:2']);
      await advance(READ_MS);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toEqual([...OLDER, '2:2']);
      expect(changed).not.toHaveBeenCalled();
    });

    const AWAY: [string, () => jest.SpyInstance, () => boolean][] = [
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
    ];

    it.each(AWAY)(
      'holds the repeat of an older page back while the page is %s, and makes it at once after',
      async (_name, away, back) => {
        const { server, changed } = await olderPageLost();
        await advance(READ_MS);
        const spy = away();
        await advance(4 * SPARK_FALLBACK_READ_MS);
        // An event that does not bring the page back changes nothing.
        back();
        expect(server.calls).toEqual(OLDER);

        spy.mockRestore();
        back();
        back();
        expect(server.calls).toEqual([...OLDER, '2:2']);
        // It failed again: the next repeat follows after the doubled pause, as without the time away.
        await advance(READ_MS);
        await advance(2 * SPARK_RETRY_READ_MS - 1);
        expect(server.calls).toHaveLength(OLDER.length + 1);
        await advance(1);
        expect(server.calls).toHaveLength(OLDER.length + 2);
        expect(changed).not.toHaveBeenCalled();
      },
    );

    it.each(AWAY)(
      'asks for an older page at once when the wallet reads while its repeat holds back with the page %s',
      async (_name, away, back) => {
        const { server, link, changed } = await olderPageLost();
        await advance(READ_MS);
        const spy = away();
        await advance(4 * SPARK_FALLBACK_READ_MS);
        expect(server.calls).toEqual(OLDER);
        // Only the repeat by the clock holds back: a read of the wallet asks behind its answer as ever.
        await link.session.payments({ offset: 2, limit: 2 });
        expect(server.calls).toEqual([...OLDER, '2:2']);
        // Nothing holds back any more, so the page coming back starts no request beside that one.
        spy.mockRestore();
        back();
        expect(server.calls).toEqual([...OLDER, '2:2']);
        // It failed too: the pause goes on doubling from where it was.
        await advance(READ_MS);
        await advance(2 * SPARK_RETRY_READ_MS - 1);
        expect(server.calls).toHaveLength(OLDER.length + 1);
        await advance(1);
        expect(server.calls).toHaveLength(OLDER.length + 2);
        expect(changed).not.toHaveBeenCalled();
      },
    );

    it.each(AWAY)(
      'makes no repeat that held back while the page was %s once the wallet closed',
      async (_name, away, back) => {
        const { server, link, changed } = await olderPageLost();
        await advance(READ_MS);
        const spy = away();
        await advance(SPARK_RETRY_READ_MS);
        link.subscribePayments(changed)();
        spy.mockRestore();
        back();
        await advance(4 * SPARK_FALLBACK_READ_MS);
        expect(server.calls).toEqual(OLDER);
      },
    );

    it('holds the repeat of an older page back while the session does not run, and makes it at once when it does', async () => {
      const { server, link, changed } = await olderPageLost();
      await advance(READ_MS);
      link.sessionRuns(false);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toEqual(OLDER);
      // The page is there, which is not enough without the session.
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
      expect(server.calls).toEqual(OLDER);

      // The session runs again and the page is hidden: the repeat waits for the page.
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      link.sessionRuns(true);
      expect(server.calls).toEqual(OLDER);
      visibility.mockRestore();
      document.dispatchEvent(new Event('visibilitychange'));
      expect(server.calls).toEqual([...OLDER, '2:2']);

      // A repeat on its way when the session stops is not ended; the one after it holds back.
      link.sessionRuns(false);
      await advance(READ_MS);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toEqual([...OLDER, '2:2']);
      server.list = [...many(3), pay('p4', 'failed')];
      server.lost = false;
      link.sessionRuns(true);
      expect(server.calls).toEqual([...OLDER, '2:2', '2:2']);
      await advance(READ_MS);
      expect(changed).toHaveBeenCalledTimes(1);
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(server.calls).toHaveLength(OLDER.length + 2);
    });

    it('holds the repeat of an older page back until it is told that the session runs', async () => {
      const lost = Object.assign(new Error('lost'), { statusCode: 0 });
      const payments = jest
        .fn()
        .mockResolvedValueOnce({ payments: [pay('p1')] })
        .mockResolvedValueOnce({ payments: [pay('p2')] })
        .mockRejectedValue(lost);
      const link = linked({ payments });
      link.subscribePayments(jest.fn());
      await link.session.payments({ offset: 0, limit: 1 });
      await link.session.payments({ offset: 1, limit: 1 });
      await link.session.payments({ offset: 1, limit: 1 });
      await flush();
      await advance(4 * SPARK_FALLBACK_READ_MS);
      expect(payments).toHaveBeenCalledTimes(3);
      link.sessionRuns(true);
      expect(payments).toHaveBeenCalledTimes(4);
    });

    it('waits for a page that is not known to its end, and keeps none that lies behind a gap', async () => {
      const { server, link } = api(many(6));
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      // One of its two payments is known, and whether the list ends there is not.
      const partly = await settled(link.session.payments({ offset: 1, limit: 2 }), 1);
      expect(partly.payments).toEqual([pay('p2'), pay('p3')]);
      // Behind a gap: read, answered, and not kept.
      const apart = await settled(link.session.payments({ offset: 5, limit: 2 }), 1);
      expect(apart.payments).toEqual([pay('p6')]);
      await settled(link.session.payments({ offset: 5, limit: 2 }), 1);
      expect(server.calls).toEqual(['0:2', '1:2', '5:2', '5:2']);
    });

    it('names the payments behind one it read, and nothing while no read said what follows', async () => {
      const { link } = api(many(4));
      const after = (id: string, count = 2) => link.paymentsAfter(pay(id) as never, count);
      expect(after('p2')).toBeUndefined();
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      expect(after('p1', 1)).toEqual([pay('p2')]);
      // One payment where two are asked for, and the end of the list is not known: no answer.
      expect(after('p1')).toBeUndefined();
      expect(after('p2')).toBeUndefined();
      await settled(link.session.payments({ offset: 2, limit: 2 }), 1);
      expect(after('p2')).toEqual([pay('p3'), pay('p4')]);
      expect(after('p1')).toEqual([pay('p2'), pay('p3')]);
      expect(after('p4')).toBeUndefined();
      // The page behind the last payment is empty: the list ends there.
      await settled(link.session.payments({ offset: 4, limit: 2 }), 1);
      expect(after('p3')).toEqual([pay('p4')]);
      expect(after('p4')).toEqual([]);
      expect(after('other')).toBeUndefined();
    });

    it('puts an older page behind the payment it follows, whatever moved the list while it was on its way', async () => {
      const ids = (link: SparkLink, count: number) =>
        link.paymentsAfter(pay('p1') as never, count)?.map(({ id }) => id);
      // The newest page moves the known payments before the older page, which wallet-api read before that, arrives.
      const first = api(many(4));
      await settled(first.link.session.payments({ offset: 0, limit: 2 }), 1);
      first.server.list = [pay('new'), ...many(4)];
      void first.link.session.payments({ offset: 0, limit: 2 });
      first.server.list = many(4);
      await advance(100);
      void first.link.session.payments({ offset: 2, limit: 2 });
      await advance(READ_MS);
      expect(ids(first.link, 3)).toEqual(['p2', 'p3', 'p4']);

      // wallet-api has the new payment already, and no read of the newest page told it yet.
      const second = api(many(4));
      await settled(second.link.session.payments({ offset: 0, limit: 2 }), 1);
      second.server.list = [pay('new'), ...many(4)];
      await settled(second.link.session.payments({ offset: 2, limit: 2 }), 1);
      expect(ids(second.link, 2)).toEqual(['p2', 'p3']);
      expect(ids(second.link, 3)).toBeUndefined();
    });

    it('says when the page at an offset answered last, and nothing of a page that did not', async () => {
      const { server, link } = api(many(4));
      const at = (count: number) => link.answeredAt(count);
      await settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      server.lost = true;
      const lost = link.session.payments({ offset: 2, limit: 2 }).catch(() => 'lost');
      await expect(settled(lost, 1)).resolves.toBe('lost');
      expect(at(2)).toBe(0);
      server.lost = false;
      await settled(link.session.payments({ offset: 2, limit: 2 }), 1);
      const answered = Date.now();
      expect(at(2)).toBe(answered);
      expect(at(4)).toBe(0);
      // Known by now, so the wallet waits for it no more: a read behind the answer is none it waited for.
      await link.session.payments({ offset: 2, limit: 2 });
      await advance(READ_MS);
      expect(at(2)).toBe(answered);
    });

    it('remembers the end of a list of exactly one page, until a page brings none of it', async () => {
      const { server, link } = api(many(2));
      const newest = () => settled(link.session.payments({ offset: 0, limit: 2 }), 1);
      await newest();
      expect(link.paymentsAfter(pay('p2') as never, 2)).toBeUndefined();
      await settled(link.session.payments({ offset: 2, limit: 2 }), 1);
      await newest();
      expect(link.paymentsAfter(pay('p2') as never, 2)).toEqual([]);
      // The list grew by more than a page: the page behind the known ones is full and does not reach its old end.
      server.list = [pay('a'), pay('b'), pay('c'), pay('d'), ...many(2)];
      await settled(link.session.payments({ offset: 2, limit: 2 }), 1);
      expect(link.paymentsAfter(pay('d') as never, 2)).toBeUndefined();
    });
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

// With the wallet store of the package, which ignores a page asked for during a read and drops one a read overtakes.
describe('useKeptShowMore', () => {
  const all = Array.from({ length: 25 }, (_, index) => `p${index + 1}`);

  async function show(ids = all) {
    const asked: number[] = [];
    let held: (() => void)[] | undefined;
    let failing = false;
    let hanging = false;
    let delay = 0;
    let pageDelay = 0;
    const session = {
      sessionState: { status: 'running', attempt: 0 },
      on: () => () => undefined,
      state: () => Promise.resolve({ wallet: { balanceSats: 1, status: 'idle', errorCode: null, syncedAt: null } }),
      sends: () => Promise.resolve({ sends: [] }),
      payments: ({ offset, limit }: { offset: number; limit: number }) => {
        asked.push(offset);
        if (hanging && offset > 0) return new Promise(() => undefined);
        return new Promise((resolve, reject) => {
          // The list as it is when wallet-api answers, which may be after a payment that arrived meanwhile.
          const page = () => ids.slice(offset, offset + limit).map((id) => ({ id }));
          const answer = () => (failing ? reject({ code: 'lost' }) : resolve({ payments: page() }));
          const wait = offset > 0 ? pageDelay : delay;
          if (held) held.push(answer);
          else if (wait) setTimeout(answer, wait);
          else answer();
        });
      },
    } as unknown as SparkWalletSession;
    // The state names no comparison, so the wallet is read by the clock.
    const link = linkSparkSession(session, () => false);
    const store = new SparkWalletStore({
      session: link.session,
      checkDestination: () => Promise.reject(new Error()),
      refreshMs: 0,
    });
    store.start();
    const view = renderHook(() => {
      const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
      const { refresh, loadMorePayments, declineOpenSend } = store;
      const wallet = useMemo(
        () => ({ ...state, refresh, loadMorePayments, declineOpenSend }) as unknown as SparkWalletInterface,
        [state],
      );
      useSparkLive(link, wallet, false, 'a1', () => Promise.resolve());
      return useKeptShowMore(useQuietSparkWallet(wallet), link);
    });
    await act(flush);
    const payments = () => view.result.current.payments;
    expect(payments().items).toHaveLength(20);
    asked.length = 0;
    return {
      asked,
      payments,
      click: () => act(() => void view.result.current.loadMorePayments()),
      retry: () => act(() => void view.result.current.refresh()),
      read: () => act(() => void store.refresh()),
      slow: (ms: number, page = ms) => {
        delay = ms;
        pageDelay = page;
      },
      hold: () => void (held = []),
      fail: (now: boolean) => void (failing = now),
      hang: (now: boolean) => void (hanging = now),
      release: async () => {
        const waiting = held ?? [];
        held = undefined;
        await act(async () => {
          waiting.forEach((answer) => answer());
          await flush();
        });
        await act(flush);
      },
    };
  }

  it('keeps a click during a read: the list says at once that it loads, and the page is asked for after the read', async () => {
    const list = await show();
    list.hold();
    list.read();
    expect(list.payments().loadingMore).toBe(false);
    list.click();
    expect(list.payments().loadingMore).toBe(true);
    await act(flush);
    expect(list.asked).toEqual([0]);

    await list.release();
    expect(list.asked).toEqual([0, 20]);
    expect(list.payments().items.map(({ id }) => id)).toEqual(all);
    expect(list.payments().loadingMore).toBe(false);
  });

  it('asks again for a page that a read overtakes, and lets no read wait for it', async () => {
    const list = await show();
    list.hold();
    list.click();
    await act(flush);
    list.read();
    expect(list.asked).toEqual([20, 0]);
    expect(list.payments().loadingMore).toBe(true);
    await list.release();
    expect(list.asked).toEqual([20, 0, 20]);
    expect(list.payments().items.map(({ id }) => id)).toEqual(all);
    expect(list.payments().loadingMore).toBe(false);
  });

  // Each read takes a second and an event comes every half second, so the next read starts as soon as one ends. The page
  // takes 3 s, which no gap between two reads gives it.
  it.each([
    ['a further page', all],
    ['an empty page behind exactly 20 payments', all.slice(0, 20)],
  ])('shows a page that answered while events keep the wallet reading, and never as failed: %s', async (_name, ids) => {
    const list = await show(ids);
    list.slow(1_000, 3_000);
    act(event);
    list.click();
    const shown: number[] = [];
    for (let half = 0; half < 50; half += 1) {
      await advance(500);
      act(event);
      expect(list.payments().errorCode).toBeUndefined();
      expect(list.payments().loadingMore).toBe(true);
      shown.push(list.payments().items.length);
    }
    // Shown with the end of a read once it answered, and not taken away again: here well before the deadline of 15 s.
    expect(shown.slice(12)).toEqual(shown.slice(12).map(() => ids.length));
    expect(shown).toEqual([...shown].sort((a, b) => a - b));

    // The events pause: the package gets the page too.
    for (let second = 0; second < 6; second += 1) await advance(1_000);
    expect(list.payments().loadingMore).toBe(false);
    expect(list.payments().errorCode).toBeUndefined();
    expect(list.payments().items.map(({ id }) => id)).toEqual(ids);
  });

  it('shows no more than the package gets when a payment arrives after a further page answered', async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `p${index + 1}`);
    const list = await show(ids);
    list.slow(1_000, 1_500);
    act(event);
    list.click();
    for (let half = 0; half < 12; half += 1) {
      if (half === 8) ids.unshift('new');
      await advance(500);
      act(event);
    }
    expect(list.payments().items.map(({ id }) => id)).toEqual(ids.slice(0, 40));
    for (let second = 0; second < 6; second += 1) await advance(1_000);
    expect(list.payments().loadingMore).toBe(false);
    expect(list.payments().items.map(({ id }) => id)).toEqual(ids.slice(0, 40));
  });

  it('gives up a page that never answers also when a payment arrives meanwhile', async () => {
    const ids = [...all];
    const list = await show(ids);
    list.slow(100);
    list.hang(true);
    list.click();
    await act(flush);
    // The new payment pushes one out of the newest page: it is known, and no answer for the page behind the list.
    ids.unshift('new');
    for (let read = 0; read < 3; read += 1) {
      await advance(SPARK_FALLBACK_READ_MS);
      await advance(100);
    }
    expect(list.payments()).toMatchObject({ loadingMore: false, errorCode: 'page_timeout' });
    expect(list.payments().items.map(({ id }) => id)).toEqual(ids.slice(0, 20));
  });

  it('counts a page as the package does', () => {
    expect(SPARK_PAGE_SIZE).toBe(SPARK_WALLET_PAYMENTS_LIMIT);
  });

  it('ends the loading at the known end of the list, also when that page never answers again', async () => {
    const list = await show(all.slice(0, 20));
    list.click();
    await act(flush);
    await advance(SPARK_FALLBACK_READ_MS);
    list.hang(true);
    list.click();
    await act(flush);
    await act(flush);
    expect(list.payments().loadingMore).toBe(false);
    expect(list.payments().errorCode).toBeUndefined();
    expect(list.payments().items).toHaveLength(20);
  });

  // The timers run as in the app: the wallet is read by the clock every 15 s, each read takes 100 ms, and the page that
  // does not answer has its own deadline of 15 s, which each read comes just before.
  it.each([
    ['Show more', 'click'],
    ['Try again', 'retry'],
  ] as const)(
    'gives up a page that never answers although every read by the clock overtakes it, says so, and loads it on %s',
    async (_button, again) => {
      const list = await show();
      const says = () => [list.payments().loadingMore, list.payments().errorCode];
      list.slow(100);
      list.hang(true);
      await advance(5_000);
      list.click();
      await act(flush);
      expect(list.asked).toEqual([20]);
      await advance(SPARK_FALLBACK_READ_MS - 5_000);
      await advance(100);
      expect(list.asked).toEqual([20, 0, 20]);
      await advance(SPARK_FALLBACK_READ_MS - 1);
      expect(says()).toEqual([true, undefined]);

      // The next read and the deadline of the page asked for again fall on the same moment.
      await advance(1);
      await advance(100);
      expect(says()).toEqual([false, 'page_timeout']);
      // Reads that succeed bring no page, so the failure stays, and nothing asks for the page again.
      for (let read = 0; read < 3; read += 1) {
        await advance(SPARK_FALLBACK_READ_MS);
        await advance(100);
      }
      expect(list.asked).toEqual([20, 0, 20, 0, 0, 0, 0]);
      expect(says()).toEqual([false, 'page_timeout']);
      expect(list.payments().items).toHaveLength(20);

      list.hang(false);
      list[again]();
      expect(says()).toEqual([true, undefined]);
      await advance(100);
      await advance(100);
      expect(says()).toEqual([false, undefined]);
      expect(list.payments().items.map(({ id }) => id)).toEqual(all);
    },
  );

  // The page is asked for behind p20 and answers after two new payments, of which the newest page named one so far: the
  // list ends with p19 by then, and the link holds one payment too few behind it to show the page.
  it('counts the time of a page from its last answer, also of one that new payments moved', async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `p${index + 1}`);
    const list = await show(ids);
    const shown = () => list.payments().items.map(({ id }) => id);
    list.slow(100, SPARK_READ_DEADLINE_MS - 800);
    list.click();
    await act(flush);
    await advance(SPARK_READ_DEADLINE_MS - 1_000);
    ids.unshift('new1');
    act(event);
    await act(flush);
    await advance(100);
    expect(shown()).toEqual(['new1', ...ids.slice(1, 20)]);
    ids.unshift('new2');
    await advance(100);
    expect(list.asked).toEqual([20, 0, 20]);

    // 15 s after the click the next read overtakes the page asked for again.
    await advance(1_000);
    act(event);
    await act(flush);
    expect(list.payments()).toMatchObject({ loadingMore: true });
    expect(list.payments().errorCode).toBeUndefined();
    expect(shown()).toHaveLength(20);

    // That read names the second payment too: the page shows, and the package gets it.
    await advance(100);
    await act(flush);
    expect(list.payments()).toMatchObject({ loadingMore: false });
    expect(list.payments().errorCode).toBeUndefined();
    expect(shown()).toEqual(ids.slice(0, 40));
  });

  it('gives up a page that answered once and then no more, with the first read 15 s after that answer', async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `p${index + 1}`);
    const list = await show(ids);
    list.slow(100, SPARK_READ_DEADLINE_MS - 800);
    list.click();
    await act(flush);
    await advance(SPARK_READ_DEADLINE_MS - 1_000);
    ids.unshift('new1');
    act(event);
    await act(flush);
    list.hang(true);
    await advance(100);
    ids.unshift('new2');
    await advance(100);
    // From here on wallet-api names the second payment in no newest page, so the answer stays one that cannot show.
    ids.shift();
    // The read by the clock, 14.9 s after the answer, and the one after it.
    await advance(SPARK_FALLBACK_READ_MS - 100);
    await advance(100);
    expect(list.payments()).toMatchObject({ loadingMore: true });
    expect(list.payments().errorCode).toBeUndefined();
    await advance(SPARK_FALLBACK_READ_MS);
    await advance(100);
    expect(list.payments()).toMatchObject({ loadingMore: false, errorCode: 'page_timeout' });
    expect(list.payments().items).toHaveLength(20);
  });

  // The first request of the earlier click hangs, its repeat answers only after the next click, whose own request hangs.
  it('counts no answer to an earlier click for the next one', async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `p${index + 1}`);
    const list = await show(ids);
    list.slow(100, SPARK_READ_DEADLINE_MS - 800);
    list.hang(true);
    list.click();
    await act(flush);
    await advance(SPARK_READ_DEADLINE_MS - 1_000);
    act(event);
    await act(flush);
    list.hang(false);
    await advance(100);
    await advance(1_400);
    act(event);
    await act(flush);
    await advance(100);
    expect(list.payments()).toMatchObject({ loadingMore: false, errorCode: 'page_timeout' });
    expect(list.asked).toEqual([20, 0, 20, 0]);

    list.hang(true);
    list.click();
    await act(flush);
    expect(list.asked).toEqual([20, 0, 20, 0, 20]);
    // The repeat answers after a new payment, which leaves one payment too few behind the list to show the page.
    await advance(12_000);
    ids.unshift('new');
    await advance(1_000);
    expect(list.payments()).toMatchObject({ loadingMore: true });
    expect(list.payments().items).toHaveLength(20);
    // The read by the clock comes 15 s after the second click.
    await advance(SPARK_READ_DEADLINE_MS - 13_000);
    await advance(100);
    expect(list.payments()).toMatchObject({ loadingMore: false, errorCode: 'page_timeout' });
  });

  it('drops the failure with the wallet it belongs to', () => {
    const walletWith = (loadedAt: number | null, loadingMore: boolean) =>
      ({ payments: { items: [], loadedAt, loading: true, loadingMore } }) as unknown as SparkWalletInterface;
    const view = renderHook((props: { wallet: SparkWalletInterface }) => useKeptShowMore(props.wallet, undefined), {
      initialProps: { wallet: walletWith(1, true) },
    });
    expect(view.result.current.payments.errorCode).toBe('page_timeout');
    view.rerender({ wallet: walletWith(null, false) });
    expect(view.result.current.payments.errorCode).toBeUndefined();
  });

  it('asks once for a page without a read, and says that it failed without asking again', async () => {
    const list = await show();
    list.fail(true);
    list.click();
    await act(flush);
    expect(list.asked).toEqual([20]);
    expect(list.payments()).toMatchObject({ loadingMore: false, errorCode: 'lost' });
    expect(list.payments().items).toHaveLength(20);
  });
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

  it('reads the wallet once more when an older page of payments says something else than what was shown', async () => {
    const older = { id: 'p2', status: 'pending' };
    const payments = jest.fn(({ offset }: { offset: number }) =>
      Promise.resolve({ payments: [offset ? { ...older } : { id: 'p1', status: 'completed' }] }),
    );
    session = { state, payments } as unknown as SparkWalletSession;
    const view = show(true);
    await act(flush);
    await link?.session.payments({ offset: 0, limit: 1 });
    await link?.session.payments({ offset: 1, limit: 1 });
    // The older page is answered with what was read, and read again behind that: it says the same.
    await link?.session.payments({ offset: 1, limit: 1 });
    await act(flush);
    expect(refresh).not.toHaveBeenCalled();
    // Now it says something else.
    older.status = 'completed';
    await link?.session.payments({ offset: 1, limit: 1 });
    await act(flush);
    expect(refresh).toHaveBeenCalledTimes(1);

    view.unmount();
    older.status = 'failed';
    await link?.session.payments({ offset: 1, limit: 1 });
    await act(flush);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('repeats a failed read of an older page of payments only while the session runs', async () => {
    const lost = Object.assign(new Error('lost'), { statusCode: 0 });
    const payments = jest
      .fn()
      .mockResolvedValueOnce({ payments: [{ id: 'p1', status: 'completed' }] })
      .mockResolvedValueOnce({ payments: [{ id: 'p2', status: 'completed' }] })
      .mockRejectedValue(lost);
    session = { state, payments } as unknown as SparkWalletSession;
    wallet = walletWith({ status: 'starting' });
    const view = show(true);
    await act(flush);
    await link?.session.payments({ offset: 0, limit: 1 });
    await link?.session.payments({ offset: 1, limit: 1 });
    await link?.session.payments({ offset: 1, limit: 1 });
    await act(flush);
    await advance(4 * SPARK_FALLBACK_READ_MS);
    expect(payments).toHaveBeenCalledTimes(3);
    // The session runs: the repeat that held back is made at once, and the next one after its pause.
    await report(view);
    expect(payments).toHaveBeenCalledTimes(4);
    await advance(2 * SPARK_RETRY_READ_MS);
    expect(payments).toHaveBeenCalledTimes(5);

    view.unmount();
    await advance(4 * SPARK_FALLBACK_READ_MS);
    expect(payments).toHaveBeenCalledTimes(5);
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

  it('reads with every other live event too with an older wallet-api, and not with the load by the clock', async () => {
    const view = show(false);
    await act(flush);
    act(() => raiseVersion());
    expect(refresh).toHaveBeenCalledTimes(1);
    await report(view, false);
    act(() => raiseVersion(true));
    expect(refresh).toHaveBeenCalledTimes(1);

    // wallet-api was updated and sends the events of the Spark wallet: the other ones are no reason to read it.
    view.rerender({ offered: true, session });
    await act(flush);
    act(() => raiseVersion());
    expect(refresh).toHaveBeenCalledTimes(1);
    act(event);
    expect(refresh).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(mockVersions.size).toBe(0);
  });

  it('reads with every other live event once wallet-api turns out to be an older one', async () => {
    const view = show(true);
    await act(flush);
    act(() => raiseVersion());
    expect(refresh).not.toHaveBeenCalled();
    act(() => link?.markOlder());
    act(() => raiseVersion());
    expect(refresh).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(mockVersions.size).toBe(0);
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
