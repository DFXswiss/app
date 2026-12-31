import { act, renderHook } from '@testing-library/react';

const mockLoad = jest.fn();
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: jest.fn() }));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));
jest.mock('../components/home/wallet/passkey-spendable', () => ({
  loadPasskeyPayment: (...args: unknown[]) => mockLoad(...args),
}));
const mockBitcoinSend = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ bitcoinSend: (...args: unknown[]) => mockBitcoinSend(...args) }),
}));

import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import {
  PAYMENT_STATUS_MAX_MS,
  PAYMENT_STATUS_MIN_MS,
  PAYMENT_WATCH_BOUND_MS,
  PAYMENT_WATCH_MS,
  useSubmittedPayment,
} from '../components/home/wallet/passkey-payment-status';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { sentNotFinal } from '../components/home/wallet/passkey-submit';

const SENT_AT = '2026-12-30T10:00:00.000Z';

// wallet-api's row of the payment; `broadcastAt` stays null until wallet-api stored that the network took it.
const row = (status: string, broadcastAt: string | null = null, txid = 'txid') => ({ txid, status, broadcastAt });

let online = true;

// The answers that are due are in before the time passes and after it.
const settle = async () => {
  for (let step = 0; step < 10; step += 1) await Promise.resolve();
};
const advance = (ms: number) =>
  act(async () => {
    await settle();
    jest.advanceTimersByTime(ms);
    await settle();
  });
const minutes = async (count: number) => {
  for (let minute = 0; minute < count; minute += 1) await advance(PAYMENT_WATCH_MS);
};
const follow = (txid?: string) =>
  renderHook(({ id }: { id?: string }) => useSubmittedPayment(id), { initialProps: { id: txid } });
const setOnline = (next: boolean) =>
  act(async () => {
    online = next;
    window.dispatchEvent(new Event(next ? 'online' : 'offline'));
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  online = true;
  jest.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  mockLoad.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useSubmittedPayment', () => {
  it('reads nothing without a payment', async () => {
    const { result } = follow();
    await advance(PAYMENT_WATCH_MS);
    expect(result.current).toBeUndefined();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('reads at once and, while wallet-api waits for the network, again with a growing distance up to its bound', async () => {
    mockLoad.mockResolvedValue(row('queued'));
    const { result } = follow('txid');
    await advance(0);
    expect(mockLoad).toHaveBeenCalledWith('txid');
    expect(result.current).toEqual(row('queued'));
    let reads = 1;
    for (const delay of [PAYMENT_STATUS_MIN_MS, 4_000, 8_000, 16_000, PAYMENT_STATUS_MAX_MS, PAYMENT_STATUS_MAX_MS]) {
      await advance(delay - 1);
      expect(mockLoad).toHaveBeenCalledTimes(reads);
      await advance(1);
      reads += 1;
      expect(mockLoad).toHaveBeenCalledTimes(reads);
    }
  });

  it.each([
    ['broadcast', SENT_AT],
    ['rejected', null],
    ['failed', null],
  ])('reads a payment that is %s once a minute, for an hour at most', async (status, broadcastAt) => {
    mockLoad.mockResolvedValue(row(status, broadcastAt));
    follow('txid');
    await advance(PAYMENT_WATCH_MS - 1);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    const hour = PAYMENT_WATCH_BOUND_MS / PAYMENT_WATCH_MS;
    await minutes(hour - 1);
    expect(mockLoad).toHaveBeenCalledTimes(hour + 1);
    await minutes(5);
    expect(mockLoad).toHaveBeenCalledTimes(hour + 1);
  });

  it.each([
    ['queued', row('queued')],
    ['not in the answer', undefined],
  ])('reads a payment that is %s for an hour at most, and once more with a live update', async (_name, answer) => {
    mockLoad.mockResolvedValue(answer);
    follow('txid');
    await advance(0);
    const steps = PAYMENT_WATCH_BOUND_MS / PAYMENT_STATUS_MAX_MS;
    for (let step = 0; step < steps; step += 1) await advance(PAYMENT_STATUS_MAX_MS);
    await advance(PAYMENT_STATUS_MAX_MS);
    expect(mockLoad.mock.calls.length).toBeGreaterThan(steps);
    mockLoad.mockClear();
    await minutes(10);
    expect(mockLoad).not.toHaveBeenCalled();
    await act(async () => publishLiveVersion());
    await minutes(10);
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it('starts the hour anew with each change of the state', async () => {
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    follow('txid');
    await minutes(59);
    mockLoad.mockResolvedValue(row('rejected', SENT_AT));
    await minutes(1);
    mockLoad.mockClear();
    await minutes(70);
    expect(mockLoad).toHaveBeenCalledTimes(60);
  });

  it.each(['confirmed', 'replaced'])(
    'shows without a live update that a broadcast payment is %s, and reads no more',
    async (status) => {
      mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockResolvedValue(row(status, SENT_AT));
      const { result } = follow('txid');
      await advance(0);
      expect(result.current).toEqual(row('broadcast', SENT_AT));
      await minutes(1);
      expect(result.current).toEqual(row(status, SENT_AT));
      await minutes(10);
      expect(mockLoad).toHaveBeenCalledTimes(2);
    },
  );

  it('shows without a live update that a broadcast payment was refused later', async () => {
    mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockResolvedValue(row('rejected', SENT_AT));
    const { result } = follow('txid');
    await advance(0);
    expect(sentNotFinal(result.current)).toBe(false);
    await minutes(1);
    expect(sentNotFinal(result.current)).toBe(true);
  });

  // The network took the first attempt, its answer was lost (the row stays queued), the next attempt was refused.
  it('follows a payment from a lost answer over a refusal to its confirmation', async () => {
    mockLoad
      .mockResolvedValueOnce(row('queued'))
      .mockResolvedValueOnce(row('rejected'))
      .mockResolvedValue(row('confirmed', SENT_AT));
    const { result } = follow('txid');
    await advance(PAYMENT_STATUS_MIN_MS);
    expect(result.current).toEqual(row('rejected'));
    expect(sentNotFinal(result.current)).toBe(true);
    await minutes(1);
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    expect(sentNotFinal(result.current)).toBe(false);
  });

  it('reads at once with a live update', async () => {
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
    await act(async () => publishLiveVersion());
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('keeps the last known row and its distance while an answer does not name the payment', async () => {
    mockLoad.mockResolvedValueOnce(row('broadcast', SENT_AT)).mockResolvedValue(undefined);
    const { result } = follow('txid');
    await minutes(3);
    expect(mockLoad).toHaveBeenCalledTimes(4);
    expect(result.current).toEqual(row('broadcast', SENT_AT));
  });

  it('reads on with a growing distance while no answer named the payment yet', async () => {
    mockLoad.mockResolvedValue(undefined);
    const { result } = follow('txid');
    await advance(PAYMENT_STATUS_MIN_MS);
    await advance(4_000);
    expect(mockLoad).toHaveBeenCalledTimes(3);
    expect(result.current).toBeUndefined();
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

  it('drops an answer that arrives after the page was left, and reads no more', async () => {
    let answer: (payment: unknown) => void = () => undefined;
    mockLoad.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = follow('txid');
    unmount();
    await act(async () => answer(row('broadcast')));
    await minutes(2);
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it.each(['queued', 'broadcast'])('reads nothing offline and a %s payment at once again online', async (status) => {
    mockLoad.mockResolvedValue(row(status));
    follow('txid');
    await advance(0);
    await setOnline(false);
    await minutes(5);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await setOnline(true);
    expect(mockLoad).toHaveBeenCalledTimes(2);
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
const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const password = { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>;
const prfSession: OpenPasskey = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'testnet4' };

describe.each<[string, OpenPasskey]>([
  ['a PRF session', prfSession],
  ['a password session', { ...prfSession, password }],
  ['an e-mail session', { ...prfSession, credentialId: undefined, password, email: {} }],
])('useSubmittedPayment in %s', (_name, session) => {
  beforeEach(() => {
    const { loadPasskeyPayment } = jest.requireActual('../components/home/wallet/passkey-spendable');
    mockLoad.mockImplementation(loadPasskeyPayment);
    setOpenPasskey(session);
  });

  afterEach(() => {
    act(() => setOpenPasskey(undefined));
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
      await advance(PAYMENT_STATUS_MIN_MS);
      expect(mockBitcoinSend).toHaveBeenLastCalledWith(session, keys);
      expect(sentNotFinal(result.current)).toBe(true);
      await minutes(1);
      expect(result.current).toEqual(row('confirmed', SENT_AT));
      expect(sentNotFinal(result.current)).toBe(false);
      await minutes(10);
      expect(receiveAccount).toHaveBeenCalledTimes(3);
    },
  );
});
