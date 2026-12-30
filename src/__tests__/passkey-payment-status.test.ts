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
  useSubmittedPayment,
} from '../components/home/wallet/passkey-payment-status';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  isRefusedStatus,
  paymentFailure,
  refusedAfterSubmit,
  sentNotFinal,
} from '../components/home/wallet/passkey-submit';

const REFUSED = 'The Bitcoin network refused this payment. Nothing left your wallet. Please start a new payment.';
const NOT_SENT =
  'This payment could not be sent within 24 hours. Nothing left your wallet. Please start a new payment.';
const SENT_AT = '2026-12-30T10:00:00.000Z';

// wallet-api's row of the payment; `broadcastAt` stays null until the network took it.
const row = (status: string, broadcastAt: string | null = null, txid = 'txid') => ({ txid, status, broadcastAt });

const onRefused = jest.fn();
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
const follow = (txid?: string) =>
  renderHook(({ id }: { id?: string }) => useSubmittedPayment(id, onRefused), { initialProps: { id: txid } });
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

describe('a refusal after the submit', () => {
  it.each([
    ['rejected', 'BroadcastRejected', REFUSED],
    ['failed', 'BroadcastFailed', NOT_SENT],
  ] as const)('reads %s as a final refusal of the submit', (status, code, text) => {
    expect(isRefusedStatus(status)).toBe(true);
    const error = refusedAfterSubmit(status);
    expect(error).toMatchObject({ code: 'submit-refused', refusal: { code, userMessage: text, retryable: false } });
    expect(paymentFailure(error)).toEqual({ text, retry: false });
  });

  it('is none of the other states', () => {
    for (const status of [undefined, 'queued', 'broadcast', 'confirmed', 'replaced', 'toString']) {
      expect(isRefusedStatus(status)).toBe(false);
    }
  });
});

describe('useSubmittedPayment', () => {
  it('reads nothing without a payment', async () => {
    const { result } = follow();
    await advance(PAYMENT_STATUS_MAX_MS);
    expect(result.current).toBeUndefined();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('reads at once and, while the outcome is open, again with a growing distance up to its bound', async () => {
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
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('stops reading once the network took the payment, and reads again with a live update', async () => {
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    const { result } = follow('txid');
    await advance(10 * PAYMENT_STATUS_MAX_MS);
    expect(result.current).toEqual(row('broadcast', SENT_AT));
    expect(mockLoad).toHaveBeenCalledTimes(1);
    mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
    await act(async () => publishLiveVersion());
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('reports a refusal that comes later, and reads no more', async () => {
    mockLoad.mockResolvedValueOnce(row('queued')).mockResolvedValueOnce(row('rejected'));
    follow('txid');
    await advance(PAYMENT_STATUS_MIN_MS);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onRefused.mock.calls[0][0]).toMatchObject({ message: REFUSED });
    await advance(10 * PAYMENT_STATUS_MAX_MS);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('reports no refusal of a payment the network had taken, and follows it on when it is confirmed after all', async () => {
    mockLoad.mockResolvedValue(row('broadcast', SENT_AT));
    const { result } = follow('txid');
    await advance(0);
    mockLoad.mockResolvedValue(row('rejected', SENT_AT));
    await act(async () => publishLiveVersion());
    expect(result.current).toEqual(row('rejected', SENT_AT));
    await advance(10 * PAYMENT_STATUS_MAX_MS);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    mockLoad.mockResolvedValue(row('confirmed', SENT_AT));
    await setOnline(false);
    await setOnline(true);
    expect(result.current).toEqual(row('confirmed', SENT_AT));
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('keeps the last known row while an answer does not name the payment', async () => {
    mockLoad.mockResolvedValueOnce(row('queued')).mockResolvedValue(undefined);
    const { result } = follow('txid');
    await advance(PAYMENT_STATUS_MIN_MS);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual(row('queued'));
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

  it('drops an answer that arrives after the page was left', async () => {
    let answer: (payment: unknown) => void = () => undefined;
    mockLoad.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = follow('txid');
    unmount();
    await act(async () => answer(row('rejected')));
    await advance(PAYMENT_STATUS_MAX_MS);
    expect(onRefused).not.toHaveBeenCalled();
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it('reads nothing offline and at once again online', async () => {
    mockLoad.mockResolvedValue(row('queued'));
    follow('txid');
    await advance(0);
    await setOnline(false);
    await advance(10 * PAYMENT_STATUS_MAX_MS);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await setOnline(true);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('asks the loader of the page where it has its own', async () => {
    const own = jest.fn().mockResolvedValue(row('failed', null, 'import-txid'));
    renderHook(() => useSubmittedPayment('import-txid', onRefused, own));
    await advance(0);
    expect(own).toHaveBeenCalledWith('import-txid');
    expect(mockLoad).not.toHaveBeenCalled();
    expect(onRefused.mock.calls[0][0]).toMatchObject({ message: NOT_SENT });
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

  it.each([
    ['rejected', REFUSED],
    ['failed', NOT_SENT],
  ])('reads the account answer and reports the later refusal %s', async (status, message) => {
    const receiveAccount = jest
      .fn()
      .mockResolvedValueOnce({ outgoing: [row('queued')] })
      .mockResolvedValueOnce({ outgoing: [row(status)] });
    mockBitcoinSend.mockReturnValue({ receiveAccount });
    const { result } = follow('txid');
    await advance(0);
    expect(result.current).toEqual(row('queued'));
    expect(onRefused).not.toHaveBeenCalled();
    await advance(PAYMENT_STATUS_MIN_MS);
    expect(mockBitcoinSend).toHaveBeenLastCalledWith(session, keys);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onRefused.mock.calls[0][0]).toMatchObject({ code: 'submit-refused', message });
    await advance(10 * PAYMENT_STATUS_MAX_MS);
    expect(receiveAccount).toHaveBeenCalledTimes(2);
  });

  it('reports no refusal of a payment the network had taken: its row says that the outcome is open', async () => {
    const receiveAccount = jest.fn().mockResolvedValue({ outgoing: [row('rejected', SENT_AT)] });
    mockBitcoinSend.mockReturnValue({ receiveAccount });
    const { result } = follow('txid');
    await advance(0);
    expect(sentNotFinal(result.current)).toBe(true);
    expect(onRefused).not.toHaveBeenCalled();
  });
});
