const mockSendPayment = jest.fn();
const mockResubmit = jest.fn();
const mockFees = jest.fn();
const mockStatus = jest.fn();
jest.mock('../components/home/wallet/passkey-payment', () => ({
  sendPasskeyPayment: (...args: unknown[]) => mockSendPayment(...args),
  resubmitSellPayment: (failure: unknown) => mockResubmit(failure),
}));
jest.mock('../components/home/wallet/passkey-spendable', () => ({
  loadPasskeyPayment: (id: string) => mockStatus(id),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletApi: () => ({ bitcoinFees: (...args: unknown[]) => mockFees(...args) }),
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PAYMENT_MISMATCH } from '../components/home/wallet/passkey-error-text';
import { keptSwapPayment, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { PAYMENT_MAY_HAVE_BEEN_SENT, PAYMENT_REFUSED } from '../components/home/wallet/passkey-submit';
import {
  bitcoinSwapStatus,
  payBitcoinSwap,
  resubmitBitcoinSwap,
} from '../components/home/wallet-swap/wallet-swap-bitcoin';
import type { KeptSwap, SwapOrder, SwapPair } from '../components/home/wallet-swap/wallet-swap-types';

const DEPOSIT = 'bcrt1qorder';
const asset = (network: string, dfxAssetId: number) => ({
  id: `BTC@${network}`,
  symbol: 'BTC',
  network,
  decimals: 8,
  dfxAssetId,
});
const PAIR: SwapPair = {
  source: asset('Bitcoin', 1),
  target: asset('Spark', 3),
  payment: 'bitcoin',
  login: 'spark',
};
const swapOrder = (patch: Partial<SwapOrder> = {}): SwapOrder =>
  ({
    id: 5,
    amount: 0.01,
    depositAddress: DEPOSIT,
    expiryDate: new Date(Date.now() + 600_000),
    ...patch,
  }) as SwapOrder;

const keys = {} as NonNullable<OpenPasskey['keys']>;
const PRF: OpenPasskey = { token: 'swap-token', credentialId: 'cred', keys, bitcoinNetwork: 'regtest' };
const PASSWORD: OpenPasskey = { ...PRF, password: {} as NonNullable<OpenPasskey['password']> };

// The payment way of the wallet: it hands the caller what the device read from the PSBT and stops when that throws.
type Check = (read: { destination: string; amount: bigint }) => void;
const paying = (destination: string, amount: bigint) =>
  mockSendPayment.mockImplementation(async (...args: unknown[]) => {
    (args[4] as Check)({ destination, amount });
    return 'txid-1';
  });

beforeEach(() => {
  jest.resetAllMocks();
  setOpenPasskey(PRF);
});
afterEach(() => setOpenPasskey(undefined));

describe('payBitcoinSwap', () => {
  it.each([
    ['a PRF session', PRF],
    ['a password session', PASSWORD],
  ])('pays exactly the deposit of the order with %s', async (_, session) => {
    setOpenPasskey(session);
    paying(DEPOSIT, BigInt(1_000_000));
    await expect(payBitcoinSwap(PAIR, swapOrder())).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(mockSendPayment).toHaveBeenCalledTimes(1);
    const [address, amount, loadFees, sale] = mockSendPayment.mock.calls[0];
    expect([address, amount, sale]).toEqual([DEPOSIT, 0.01, undefined]);
    // The fee rates come from wallet-api with the token of the session.
    mockFees.mockResolvedValue({ rates: {} });
    await loadFees('BitcoinRegtest');
    expect(mockFees).toHaveBeenCalledWith('BitcoinRegtest', 'swap-token');
    expect(keptSwapPayment(session)).toBeUndefined();
  });

  it('names the order the payment belongs to', async () => {
    paying(DEPOSIT, BigInt(1_000_000));
    await payBitcoinSwap(PAIR, swapOrder({ uid: 'Q1', estimatedAmount: 0.0099 }));
    expect(mockSendPayment.mock.calls[0][5]).toEqual({
      orderUid: 'Q1',
      targetAssetId: 'BTC',
      targetAmount: '0.0099',
    });
  });

  it.each([
    ['another address', 'bcrt1qother', 1_000_000],
    ['another amount', DEPOSIT, 1_000_001],
  ])('signs nothing for %s', async (_, destination, sats) => {
    paying(destination, BigInt(sats));
    await expect(payBitcoinSwap(PAIR, swapOrder())).resolves.toEqual({
      kind: 'failed',
      text: PASSKEY_ERROR_PAYMENT_MISMATCH,
    });
  });

  it('prepares nothing for an order without a deposit or one that ran out', async () => {
    await expect(payBitcoinSwap(PAIR, swapOrder({ depositAddress: undefined }))).resolves.toEqual({
      kind: 'failed',
      text: PASSKEY_ERROR_PAYMENT_MISMATCH,
    });
    await expect(payBitcoinSwap(PAIR, swapOrder({ expiryDate: undefined }))).resolves.toEqual({ kind: 'expired' });
    expect(mockSendPayment).not.toHaveBeenCalled();
  });

  it('signs nothing when the order runs out while the payment is prepared, also when the package wraps the refusal', async () => {
    const clock = jest.spyOn(Date, 'now');
    try {
      const start = 1_800_000_000_000;
      clock.mockReturnValue(start);
      mockSendPayment.mockImplementation(async (...args: unknown[]) => {
        clock.mockReturnValue(start + 1000);
        try {
          (args[4] as Check)({ destination: DEPOSIT, amount: BigInt(1_000_000) });
        } catch {
          throw new Error('wrapped');
        }
      });
      await expect(payBitcoinSwap(PAIR, swapOrder({ expiryDate: new Date(start + 1000) }))).resolves.toEqual({
        kind: 'expired',
      });
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    ['the closed prompt', Object.assign(new Error('x'), { name: 'NotAllowedError' })],
    ['the closed password sheet', Object.assign(new Error('x'), { code: 'confirmation-cancelled' })],
    ['a declined passkey', Object.assign(new Error('x'), { code: 'passkey-declined' })],
  ])('is cancelled by %s', async (_, error) => {
    mockSendPayment.mockRejectedValue(error);
    await expect(payBitcoinSwap(PAIR, swapOrder())).resolves.toEqual({ kind: 'cancelled' });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  it('names why nothing was sent, in the words of wallet-api where it sent some', async () => {
    mockSendPayment.mockRejectedValueOnce(
      Object.assign(new Error('x'), { code: 'Any', userMessage: 'Your balance is too low.', retryable: false }),
    );
    await expect(payBitcoinSwap(PAIR, swapOrder())).resolves.toEqual({
      kind: 'failed',
      text: 'Your balance is too low.',
    });
    mockSendPayment.mockRejectedValueOnce(new Error('some raw message'));
    const { text } = (await payBitcoinSwap(PAIR, swapOrder())) as { text: string };
    expect(text).toBe(PASSKEY_ERROR_NOT_SENT);
  });

  it('keeps a signed payment whose outcome is unknown, and ends one that was refused for good', async () => {
    const order = swapOrder();
    const unknown = Object.assign(new Error('x'), { code: 'submit-unknown' });
    mockSendPayment.mockRejectedValueOnce(unknown);
    const kept = { pair: PAIR, order, text: PAYMENT_MAY_HAVE_BEEN_SENT, failure: unknown };
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'kept', kept });
    expect(keptSwapPayment(PRF)).toEqual(kept);

    mockSendPayment.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'submit-refused' }));
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'failed', text: PAYMENT_REFUSED });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  it('keeps nothing for a wallet that is closed', async () => {
    setOpenPasskey(undefined);
    mockSendPayment.mockRejectedValue(Object.assign(new Error('x'), { code: 'submit-unknown' }));
    await expect(payBitcoinSwap(PAIR, swapOrder())).resolves.toEqual({
      kind: 'failed',
      text: PAYMENT_MAY_HAVE_BEEN_SENT,
    });
  });
});

describe('resubmitBitcoinSwap', () => {
  async function keep(): Promise<KeptSwap> {
    mockSendPayment.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'submit-unknown' }));
    const result = await payBitcoinSwap(PAIR, swapOrder());
    return (result as { kept: KeptSwap }).kept;
  }

  it('submits the same signed payment again, never a new one', async () => {
    const kept = await keep();
    mockSendPayment.mockClear();
    mockResubmit.mockResolvedValue('txid-2');
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-2' });
    expect(mockResubmit).toHaveBeenCalledWith(kept.failure);
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  it('keeps the payment while there is no answer about it', async () => {
    const kept = await keep();
    mockResubmit.mockRejectedValueOnce(new Error('another payment holds the wallet'));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'kept', kept });
    expect(keptSwapPayment(PRF)).toEqual(kept);

    const again = Object.assign(new Error('x'), {
      code: 'submit-refused',
      refusal: { code: 'Busy', userMessage: 'Try later.', retryable: true },
    });
    mockResubmit.mockRejectedValueOnce(again);
    const next = { ...kept, text: 'Try later.', failure: again };
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'kept', kept: next });
    expect(keptSwapPayment(PRF)).toEqual(next);
  });

  it('ends a payment that was refused for good', async () => {
    const kept = await keep();
    mockResubmit.mockRejectedValue(Object.assign(new Error('x'), { code: 'submit-refused' }));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: PAYMENT_REFUSED });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });
});

describe('bitcoinSwapStatus', () => {
  it.each([
    ['confirmed', 'confirmed'],
    ['queued', 'sent'],
    ['broadcast', 'sent'],
    ['rejected', 'notSent'],
    ['failed', 'notSent'],
    ['replaced', 'notSent'],
  ])('reads %s of wallet-api as %s', async (status, shown) => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe(shown);
    expect(mockStatus).toHaveBeenCalledWith('txid-1');
  });

  it('names no state without a row of wallet-api', async () => {
    mockStatus.mockResolvedValue(undefined);
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBeUndefined();
  });

  // wallet-api's bitcoinSpeedUp: the payment is `replaced`, its live version is another transaction and pays DFX.
  it('reads a payment whose faster version is in a block as confirmed, never as not sent', async () => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'replaced', currentTxid: 'txid-2' });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('confirmed');
    // While the faster version waits for its block the payment is on its way.
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'broadcast', currentTxid: 'txid-2' });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('sent');
  });

  it.each([
    ['without a live version', { status: 'replaced' }],
    ['whose live version is itself', { status: 'replaced', currentTxid: 'txid-1' }],
    [
      'that was cancelled after a speed-up',
      { status: 'replaced', currentTxid: 'txid-2', cancellation: { state: 'cancelled' } },
    ],
    ['whose cancellation is in a block', { status: 'broadcast', cancellation: { state: 'cancelled' } }],
  ])('reads a replaced payment %s as not sent', async (_, row) => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', ...row });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('notSent');
  });

  it('keeps a payment whose cancellation still waits for its block as sent', async () => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'broadcast', cancellation: { state: 'pending' } });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('sent');
  });
});
