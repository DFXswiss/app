// The Lightning card follows the live version of the open wallet (passkey-live.ts) like the rest of the desk. The real
// Spark scope runs with the real useSparkWallet of the installed @dfx.swiss/react, so its store, its 15 s timer and the
// identity of its `refresh` are the package's own; only the Spark session (shown as the handbook's session, outside
// production builds) is an object of this test that counts what is read.
import type { SparkWalletSession } from '@dfx.swiss/core';
import { DfxContextProvider } from '@dfx.swiss/react';
import { act, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  PasskeySparkBalance,
  PasskeySparkScope,
  SPARK_BALANCE_FAILED,
  usePasskeySpark,
  type PasskeySpark,
} from '../components/home/wallet/passkey-spark';

// The scope shows the handbook's session instead of building the device's own, so the wallet client builds nothing.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => {
    throw new Error('no device session in this test');
  },
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];
type Status = Wallet['session']['status'];

const SPARK_ON = { families: { spark: true }, sparkNetwork: 'regtest', networks: { Spark: true, Lightning: true } };
const PACKAGE_TIMER_MS = 15_000;
const open: OpenPasskey = {
  token: 'wallet-token',
  accountId: 'account-1',
  bitcoinNetwork: 'regtest',
  keys: { wipe: () => undefined } as unknown as NonNullable<OpenPasskey['keys']>,
};

// The sessions of the three account kinds: a passkey with PRF, a passkey without PRF (its wallet opens with a password)
// and an e-mail address with a password.
const password = {} as NonNullable<OpenPasskey['password']>;
const SESSIONS: [string, OpenPasskey][] = [
  ['PRF session', open],
  ['password session', { ...open, password }],
  ['password session of an e-mail account', { ...open, password, email: { address: 'user@example.com' } }],
];

interface SendRun {
  confirm: (prepared: unknown, approval: unknown) => Promise<unknown>;
  progress: (stage: string) => void;
  finish: () => void;
}

// A Spark session of the shape the package's hook takes. `held` keeps the answers of the reads back until release().
function sparkSession(status: Status) {
  const reads = { state: 0, payments: 0, sends: 0 };
  const listeners = new Set<(state: unknown) => void>();
  let sats = 2100;
  let payments: string[] = ['payment-1'];
  let held: (() => void)[] | undefined;
  let failing: (keyof typeof reads)[] = [];
  const answer = <T,>(read: keyof typeof reads, value: () => T): Promise<T> =>
    new Promise((resolve, reject) => {
      const settleRead = () => (failing.includes(read) ? reject({ code: 'ServiceUnavailable' }) : resolve(value()));
      if (held) held.push(settleRead);
      else settleRead();
    });
  const sendRuns: SendRun[] = [];
  const session = {
    sessionState: { status, attempt: 0 },
    on: (_event: string, listener: (state: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    state: () => {
      reads.state += 1;
      return answer('state', () => ({
        wallet: { balanceSats: sats, balanceFiat: null, status: 'ready', errorCode: null, syncedAt: null },
      }));
    },
    payments: ({ offset, limit }: { offset: number; limit: number }) => {
      reads.payments += 1;
      return answer('payments', () => ({ payments: payments.slice(offset, offset + limit).map((id) => ({ id })) }));
    },
    sends: () => {
      reads.sends += 1;
      return answer('sends', () => ({ sends: [] }));
    },
    declineSend: () => Promise.reject({ code: 'ServiceUnavailable' }),
    send: (_request: unknown, confirm: SendRun['confirm'], options: { onProgress: (progress: unknown) => void }) =>
      new Promise((resolve) => {
        sendRuns.push({
          confirm,
          progress: (stage) => options.onProgress({ stage, clientRequestId: 'request-1', sendId: 'send-1' }),
          finish: () => resolve({ send: { id: 'send-1' } }),
        });
      }),
  };
  return {
    session: session as unknown as SparkWalletSession,
    reads,
    sendRuns,
    arrive: (ids = ['payment-2', 'payment-1']) => {
      sats = 3100;
      payments = ids;
    },
    fail: (...parts: (keyof typeof reads)[]) => {
      failing = parts;
    },
    hold: () => {
      held = [];
    },
    release: () => {
      const waiting = held ?? [];
      held = undefined;
      waiting.forEach((resolve) => resolve());
    },
    turn: (next: Status) => {
      session.sessionState = { status: next, attempt: 0 };
      listeners.forEach((listener) => listener(session.sessionState));
    },
  };
}

let shown: PasskeySpark | undefined;
function Probe(): null {
  shown = usePasskeySpark();
  return null;
}

function wallet(): Wallet {
  if (shown?.status !== 'open') throw new Error('Lightning is not open');
  return shown.wallet;
}

const paymentIds = (): string[] => wallet().payments.items.map((payment) => payment.id);

// Several rounds, so a refresh that caused the next one would be counted.
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await act(async () => undefined);
}

async function liveEvent(): Promise<void> {
  act(() => publishLiveVersion());
  await settle();
}

async function timerTick(): Promise<void> {
  act(() => {
    jest.advanceTimersByTime(PACKAGE_TIMER_MS);
  });
  await settle();
}

async function mount(status: Status = 'running', account = open): Promise<ReturnType<typeof sparkSession>> {
  const spark = sparkSession(status);
  window.__dfxHandbookSpark = spark.session;
  const desk: JSX.Element = (
    <DfxContextProvider api={{}} data={{}}>
      <PasskeySparkScope open={account} config={SPARK_ON}>
        <Probe />
        <PasskeySparkBalance currency="CHF" />
      </PasskeySparkScope>
    </DfxContextProvider>
  );
  render(desk);
  await settle();
  return spark;
}

beforeEach(() => {
  jest.useFakeTimers();
  shown = undefined;
});

afterEach(() => {
  jest.useRealTimers();
  delete window.__dfxHandbookSpark;
});

describe('the Lightning card and the live version', () => {
  it.each(SESSIONS)('reads once for a live event and shows the old values until then: %s', async (_kind, account) => {
    const spark = await mount('running', account);
    spark.arrive();
    spark.hold();

    await liveEvent();
    expect(spark.reads).toEqual({ state: 2, payments: 2, sends: 2 });
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
    expect(paymentIds()).toEqual(['payment-1']);

    act(() => spark.release());
    await settle();
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('3100 sats');
    expect(paymentIds()).toEqual(['payment-2', 'payment-1']);
    // The answer renders the scope again and starts no further read; the next event reads once more.
    expect(spark.reads).toEqual({ state: 2, payments: 2, sends: 2 });
    await liveEvent();
    expect(spark.reads).toEqual({ state: 3, payments: 3, sends: 3 });
  });

  it("reads nothing on mount beyond the store's own first read, also after earlier live events", async () => {
    act(() => publishLiveVersion());
    const spark = await mount();
    expect(spark.reads).toEqual({ state: 1, payments: 1, sends: 1 });
  });

  it.each(['starting', 'paused', 'retrying', 'stopped'] as Status[])(
    'reads nothing for a live event while the session is %s, and once by itself when it runs again',
    async (status) => {
      const spark = await mount();
      act(() => spark.turn(status));
      await settle();

      await liveEvent();
      expect(spark.reads).toEqual({ state: 1, payments: 1, sends: 1 });

      act(() => spark.turn('running'));
      await settle();
      expect(spark.reads).toEqual({ state: 2, payments: 2, sends: 2 });
    },
  );

  it('keeps no live event for later when the session pauses while a read is under way', async () => {
    const spark = await mount();
    spark.hold();
    await liveEvent();
    // One event waits for that read before the pause, one arrives during it.
    await liveEvent();
    act(() => spark.turn('paused'));
    await liveEvent();
    act(() => spark.turn('running'));
    await settle();
    expect(spark.reads).toEqual({ state: 3, payments: 3, sends: 3 });

    // The session read by itself when it ran again, so nothing is left to read.
    act(() => spark.release());
    await settle();
    expect(spark.reads).toEqual({ state: 3, payments: 3, sends: 3 });
  });

  it("keeps the package's timer as the fallback without a live event", async () => {
    const spark = await mount();
    await timerTick();
    expect(spark.reads).toEqual({ state: 2, payments: 2, sends: 2 });
  });

  it('keeps the page "Show more" is loading and reads for the live event once that page is in', async () => {
    const spark = await mount();
    const ids = Array.from({ length: 25 }, (_, index) => `payment-${25 - index}`);
    spark.arrive(ids);
    await liveEvent();
    // The package shows its first page of 20.
    expect(paymentIds()).toEqual(ids.slice(0, 20));

    spark.hold();
    act(() => void wallet().loadMorePayments());
    await liveEvent();
    expect(wallet().payments.loadingMore).toBe(true);
    expect(spark.reads).toEqual({ state: 2, payments: 3, sends: 2 });

    act(() => spark.release());
    await settle();
    expect(paymentIds()).toEqual(ids);
    expect(spark.reads).toEqual({ state: 3, payments: 4, sends: 3 });
  });

  it('loads the page "Show more" asks for during a live load, before the next live event is read', async () => {
    const spark = await mount();
    const ids = Array.from({ length: 25 }, (_, index) => `payment-${25 - index}`);
    spark.arrive(ids);
    await liveEvent();

    spark.hold();
    await liveEvent();
    act(() => void wallet().loadMorePayments());
    // The button says at once that it loads; the package would have ignored the click.
    expect(wallet().payments.loadingMore).toBe(true);
    await liveEvent();
    expect(spark.reads).toEqual({ state: 3, payments: 3, sends: 3 });

    act(() => spark.release());
    await settle();
    expect(paymentIds()).toEqual(ids);
    expect(wallet().payments.loadingMore).toBe(false);
    expect(spark.reads).toEqual({ state: 4, payments: 5, sends: 4 });
  });

  it('lets a load end before it reads for the events that came meanwhile, so quick events hide no answer', async () => {
    const spark = await mount();
    spark.arrive();
    spark.hold();
    await liveEvent();
    await liveEvent();
    await liveEvent();
    expect(spark.reads).toEqual({ state: 2, payments: 2, sends: 2 });

    act(() => spark.release());
    await settle();
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('3100 sats');
    expect(spark.reads).toEqual({ state: 3, payments: 3, sends: 3 });
  });

  it('shows no failure of a live load and keeps what it shows; a failure of the timer shows and stays until a load succeeds', async () => {
    const spark = await mount();
    const codes = () => [wallet().balance.errorCode, wallet().payments.errorCode, wallet().sends.errorCode];
    const none = [undefined, undefined, undefined];
    const failed = ['ServiceUnavailable', 'ServiceUnavailable', 'ServiceUnavailable'];
    spark.fail('state', 'payments', 'sends');

    await liveEvent();
    expect(spark.reads.state).toBe(2);
    expect(codes()).toEqual(none);
    expect(screen.getByRole('status')).not.toHaveTextContent(SPARK_BALANCE_FAILED);
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
    expect(paymentIds()).toEqual(['payment-1']);
    // Another change of the wallet brings the failure no more than the next live event does.
    act(() => wallet().resetReceive());
    await liveEvent();
    expect(codes()).toEqual(none);

    // While the timer's load runs nothing changes; its own failure shows, and a failed live load does not remove it.
    spark.hold();
    await timerTick();
    expect(codes()).toEqual(none);
    act(() => spark.release());
    await settle();
    expect(codes()).toEqual(failed);
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_BALANCE_FAILED);
    await liveEvent();
    expect(codes()).toEqual(failed);

    spark.fail();
    await liveEvent();
    expect(codes()).toEqual(none);
  });

  it('shows a failure of "Try again" also when a live load is still under way', async () => {
    const spark = await mount();
    spark.fail('payments');
    await timerTick();
    expect(wallet().payments.errorCode).toBe('ServiceUnavailable');
    expect(wallet().balance.errorCode).toBeUndefined();

    spark.hold();
    await liveEvent();
    act(() => void wallet().refresh());
    expect(spark.reads.state).toBe(4);
    spark.fail('state');
    act(() => spark.release());
    await settle();
    // The answer of the visitor's own load: the payments are in, and the balance could not be read.
    expect(wallet().payments.errorCode).toBeUndefined();
    expect(wallet().balance.errorCode).toBe('ServiceUnavailable');
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_BALANCE_FAILED);
  });

  it('shows a failure of the timer also when its load overtakes a live load', async () => {
    const spark = await mount();
    spark.hold();
    await liveEvent();
    await timerTick();
    expect(spark.reads.state).toBe(3);
    spark.fail('state', 'payments', 'sends');
    act(() => spark.release());
    await settle();
    expect(wallet().balance.errorCode).toBe('ServiceUnavailable');
    expect(wallet().payments.errorCode).toBe('ServiceUnavailable');
    expect(wallet().sends.errorCode).toBe('ServiceUnavailable');
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_BALANCE_FAILED);
  });

  it('keeps the notice of a failed decline over live events until another load succeeds', async () => {
    const spark = await mount();
    spark.hold();
    await liveEvent();
    act(() => void wallet().declineOpenSend('send-1'));
    await settle();
    // The decline reads the list again; the event that arrives meanwhile waits for its end.
    await liveEvent();
    expect(spark.reads.sends).toBe(3);

    act(() => spark.release());
    await settle();
    expect(spark.reads.sends).toBe(4);
    expect(wallet().sends.errorCode).toBe('ServiceUnavailable');
    await liveEvent();
    expect(spark.reads.sends).toBe(5);
    expect(wallet().sends.errorCode).toBe('ServiceUnavailable');

    await timerTick();
    expect(wallet().sends.errorCode).toBeUndefined();
  });

  it('drops the notice of a failed decline when the timer overtakes a live load and reads the list', async () => {
    const spark = await mount();
    act(() => void wallet().declineOpenSend('send-1'));
    await settle();
    expect(wallet().sends.errorCode).toBe('ServiceUnavailable');

    spark.hold();
    await liveEvent();
    await timerTick();
    // The decline's own read, the live load and the timer's load.
    expect(spark.reads.sends).toBe(4);
    act(() => spark.release());
    await settle();
    expect(wallet().sends.errorCode).toBeUndefined();
  });

  it('reads for a live event only once a decline has ended', async () => {
    const spark = await mount();
    let refuse: (failure: unknown) => void = () => undefined;
    spark.session.declineSend = () => new Promise((_resolve, reject) => (refuse = reject));
    spark.fail('state');
    spark.hold();
    await liveEvent();
    act(() => void wallet().declineOpenSend('send-1'));
    // The live load under way ends during the decline: its failure stays unnamed.
    act(() => spark.release());
    await settle();
    expect(wallet().balance.errorCode).toBeUndefined();
    spark.fail();
    await liveEvent();
    expect(spark.reads.sends).toBe(2);

    // The decline reads the list, names its failure, and the event is read after that.
    act(() => refuse({ code: 'ServiceUnavailable' }));
    await settle();
    expect(spark.reads.sends).toBe(4);
    expect(wallet().sends.errorCode).toBe('ServiceUnavailable');
  });

  it('reads for a live event only once the last of two overlapping declines has ended', async () => {
    const spark = await mount();
    const refusals: (() => void)[] = [];
    spark.session.declineSend = () =>
      new Promise((_resolve, reject) => refusals.push(() => reject({ code: 'ServiceUnavailable' })));
    act(() => void wallet().declineOpenSend('send-1'));
    act(() => void wallet().declineOpenSend('send-2'));
    await liveEvent();
    expect(refusals).toHaveLength(2);
    expect(spark.reads.state).toBe(1);

    // Each decline ends with a read of its own; the event waits for the second one.
    act(() => refusals[0]());
    await settle();
    expect(spark.reads.state).toBe(2);

    act(() => refusals[1]());
    await settle();
    expect(spark.reads.state).toBe(4);
  });

  it('keeps no failure of a later load over a live event after a decline that went through', async () => {
    const spark = await mount();
    spark.session.declineSend = (() => Promise.resolve({})) as unknown as SparkWalletSession['declineSend'];
    act(() => void wallet().declineOpenSend('send-1'));
    await settle();
    spark.fail('sends');
    await timerTick();
    expect(wallet().sends.errorCode).toBe('ServiceUnavailable');

    spark.fail();
    await liveEvent();
    expect(wallet().sends.errorCode).toBeUndefined();
  });

  it('leaves a payment in progress as it is in every stage, up to its end', async () => {
    const spark = await mount();
    let reads = spark.reads.state;
    // The refresh happens, and the payment is the very same state as before it.
    const unaffected = async (stage: Wallet['sending']['stage']): Promise<void> => {
      await settle();
      const before = wallet().sending;
      expect(before.stage).toBe(stage);
      await liveEvent();
      reads += 1;
      expect(spark.reads.state).toBe(reads);
      expect(wallet().sending).toBe(before);
      expect(spark.sendRuns).toHaveLength(1);
    };

    act(() => {
      void wallet().send({ destination: 'lnbcrt1invoice' } as Parameters<Wallet['send']>[0]);
    });
    const [run] = spark.sendRuns;
    await unaffected('checking');
    act(() => run.progress('preparing'));
    await unaffected('preparing');

    const decided: unknown[] = [];
    const approve = jest.fn();
    act(() => {
      void run
        .confirm({ id: 'send-1', clientRequestId: 'request-1' }, { passkeyRequired: true, approve })
        .then((decision) => decided.push(decision));
    });
    await unaffected('confirming');
    expect(decided).toEqual([]);
    expect(approve).not.toHaveBeenCalled();

    // The offer is still the one the user confirms.
    act(() => wallet().confirmSend());
    await settle();
    expect(approve).toHaveBeenCalledTimes(1);
    expect(decided).toEqual([true]);

    for (const stage of ['verifying', 'swapping', 'signing', 'following'] as const) {
      act(() => run.progress(stage));
      await unaffected(stage);
    }
    act(() => run.finish());
    await settle();
    expect(wallet().sending).toMatchObject({ stage: 'done', sendId: 'send-1' });
  });
});
