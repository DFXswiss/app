// The open Spark wallet (passkey-spark-live.ts) with the real packages: the device session of @dfx.swiss/wallet
// (SparkDeviceSession with its long poll of the sign requests and its own handling of a hidden page) and the wallet store
// of @dfx.swiss/react, which useSparkWallet binds to a component. Not real: wallet-api's answers, the SDK's signer, which
// only names its key here, and the event stream, whose two facts the case sets (passkey-live.test.tsx has the stream).
import { TextDecoder, TextEncoder } from 'util';

const mockEvents = new Set<() => void>();
const mockStreams = new Set<() => void>();
let mockOpen = true;
jest.mock('../components/home/wallet/passkey-live', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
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
    // No other event in these cases.
    subscribeLiveVersion: () => () => undefined,
  };
});

import type { SparkWalletSession } from '@dfx.swiss/core';
import { SparkWalletStore, type SparkWalletInterface } from '@dfx.swiss/react';
import type { SparkDeviceSession } from '@dfx.swiss/wallet';
import { act, renderHook } from '@testing-library/react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  SPARK_FALLBACK_READ_MS,
  SPARK_READ_DEADLINE_MS,
  useSparkLink,
  useSparkLive,
} from '../components/home/wallet/passkey-spark-live';
import { forgetSparkStarts, SPARK_AUTOMATIC_FLOOR_MS } from '../components/home/wallet/passkey-spark-refresh';

type WalletPackage = typeof import('@dfx.swiss/wallet');
type Read = 'sparkState' | 'sparkPayments' | 'sparkSends';

const ACCOUNT = 'account-1';
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

let wallet: WalletPackage;
let session: SparkDeviceSession;
let api: Record<Read, jest.Mock> & Record<string, jest.Mock>;
let request: jest.Mock;
let sats: number;
let statuses: string[];

const event = () => [...mockEvents].forEach((listener) => listener());
function setStream(open: boolean): void {
  mockOpen = open;
  [...mockStreams].forEach((listener) => listener());
}
async function flush(): Promise<void> {
  for (let round = 0; round < 200; round++) await Promise.resolve();
}
// In steps of a second, so that a timer set by the answer to another one runs too.
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await flush();
    for (let left = ms; left > 0; left -= 1000) {
      jest.advanceTimersByTime(Math.min(left, 1000));
      await flush();
    }
  });
}

beforeAll(() => {
  // jsdom has neither; the wallet package needs both when it loads.
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  wallet = require('@dfx.swiss/wallet') as WalletPackage;
});

beforeEach(() => {
  jest.useFakeTimers();
  mockEvents.clear();
  mockStreams.clear();
  mockOpen = true;
  forgetSparkStarts();
  sats = 100;
  statuses = [];

  const state = () => ({
    session: null,
    wallet: { status: 'idle', errorCode: null, balanceSats: sats, syncedAt: null, incoming: null },
    refresh: null,
  });
  api = {
    sparkState: jest.fn(async () => state()),
    sparkPayments: jest.fn(async () => ({ payments: [] })),
    sparkSends: jest.fn(async () => ({ sends: [] })),
    sparkIdentityChallenge: jest.fn(async ({ identityPublicKey, purpose }) => {
      const challenge = 'ab'.repeat(32);
      const message = wallet.sparkIdentityProofMessage({ purpose, accountId: ACCOUNT, identityPublicKey, challenge });
      return { challenge, message, purpose, identityPublicKey };
    }),
    sparkStartSession: jest.fn(async () => undefined),
    sparkEndSession: jest.fn(async () => undefined),
    // wallet-api holds the poll until a request is there, else for as long as the device asks.
    sparkSignRequests: jest.fn(
      (seconds: number) => new Promise((resolve) => setTimeout(() => resolve({ requests: [] }), seconds * 1000)),
    ),
  };
  let comparisons = 0;
  request = jest.fn(async () => {
    comparisons += 1;
    const at = new Date(Date.now()).toISOString();
    const refresh = { id: `r${comparisons}`, status: 'done', requestedAt: at, finishedAt: at, errorCode: null };
    return { refresh, joined: false };
  });

  const keys = wallet.KeyRing.fromMnemonic(WORDS, { bitcoinNetwork: 'mainnet' });
  const identity = { bytes: Array.from(keys.sparkIdentity().publicKey) };
  const signers = { sparkSigner: { getIdentityPublicKey: async () => identity }, breezSigner: {} };
  session = new wallet.SparkDeviceSession({
    enabled: true,
    api: api as never,
    token: 'wallet-token',
    accountId: ACCOUNT,
    loader: { load: async () => ({ defaultExternalSigners: () => signers }) } as never,
  });
  session.on('state', ({ status }) => statuses.push(status));
  void session.connect(keys);
});

afterEach(async () => {
  await session.disconnect();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// useSparkWallet of the package without the DFX API context its destination check needs.
function useStore(given: SparkWalletSession | undefined): SparkWalletInterface {
  const store = useMemo(
    () => new SparkWalletStore({ session: given, checkDestination: () => Promise.reject(new Error()), refreshMs: 0 }),
    [given],
  );
  useEffect(() => {
    store.start();
    return () => store.dispose();
  }, [store]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return useMemo(() => ({ ...state, refresh: store.refresh }) as unknown as SparkWalletInterface, [state, store]);
}

async function open() {
  const view = renderHook(() => {
    const link = useSparkLink(session as unknown as SparkWalletSession, true);
    const shown = useStore(link?.session);
    useSparkLive(link, shown, true, ACCOUNT, request);
    return shown;
  });
  await advance(0);
  expect(session.sessionState.status).toBe('running');
  expect(view.result.current.balance.sats).toBe(100);
  return view;
}

describe.each<[Read, unknown]>([
  ['sparkState', { wallet: { balanceSats: 1, incoming: null }, refresh: null }],
  ['sparkPayments', { payments: [{ id: 'old' }] }],
  ['sparkSends', { sends: [] }],
])('a read of the wallet whose %s never ends', (part, old) => {
  let late: (answer: unknown) => void;

  // The wallet rests; then an event starts a read that hangs, and wallet-api's balance changes after it.
  async function hang() {
    const view = await open();
    api[part].mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    act(event);
    await advance(0);
    expect(view.result.current.balance.loading).toBe(true);
    sats = 200;
    return view;
  }

  it.each([
    ['the next event', event],
    [
      '`ready` of a stream that was opened again',
      () => {
        setStream(false);
        setStream(true);
        event();
      },
    ],
  ])('holds up %s for 15 s at most, and its late answer changes nothing', async (_name, tell) => {
    const view = await hang();
    act(tell);
    await advance(SPARK_READ_DEADLINE_MS);
    expect(view.result.current.balance.sats).toBe(200);
    late(old);
    await advance(0);
    expect(view.result.current.balance.sats).toBe(200);
    expect(view.result.current.payments.items).toEqual([]);
  });

  it('does not hold up the reads by the clock while the stream is down', async () => {
    const view = await hang();
    act(() => setStream(false));
    await advance(SPARK_READ_DEADLINE_MS + SPARK_FALLBACK_READ_MS);
    expect(view.result.current.balance.sats).toBe(200);
  });
});

it('compares when the page shows again, although the device session never stopped running', async () => {
  await open();
  expect(request).toHaveBeenCalledTimes(1);
  await advance(SPARK_AUTOMATIC_FLOOR_MS);
  statuses = [];

  const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await advance(2_000);
  expect(request).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue('visible');
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await advance(0);

  // The long poll was on its way all the time: the session knows of no pause.
  expect(statuses).toEqual([]);
  expect(session.sessionState.status).toBe('running');
  expect(request).toHaveBeenCalledTimes(2);

  // Once more right after: the floor of 10 s holds.
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await advance(0);
  expect(request).toHaveBeenCalledTimes(2);
});
