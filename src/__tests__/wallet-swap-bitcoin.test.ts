const mockSendPayment = jest.fn();
const mockResubmit = jest.fn();
const mockFees = jest.fn();
const mockStatus = jest.fn();
jest.mock('../components/home/wallet/passkey-payment', () => ({
  sendPasskeyPayment: (...args: unknown[]) => mockSendPayment(...args),
  resubmitSellPayment: (failure: unknown) => mockResubmit(failure),
}));
jest.mock('../components/home/wallet/passkey-spendable', () => ({
  readPasskeyPayment: (id: string) => mockStatus(id),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletApi: () => ({ bitcoinFees: (...args: unknown[]) => mockFees(...args) }),
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PAYMENT_MISMATCH } from '../components/home/wallet/passkey-error-text';
import {
  dropKeptSwapPayment,
  keepSwapPayment,
  keptSwapPayment,
  setOpenPasskey,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import { PAYMENT_MAY_HAVE_BEEN_SENT, PAYMENT_REFUSED } from '../components/home/wallet/passkey-submit';
import {
  bitcoinSwapStatus,
  payBitcoinSwap,
  resubmitBitcoinSwap,
} from '../components/home/wallet-swap/wallet-swap-bitcoin';
import type { KeptSwap, SwapOrder, SwapPair } from '../components/home/wallet-swap/wallet-swap-types';

const DEPOSIT = 'bcrt1qorder';
// The txid of the payment wallet-api prepared, which the signed transaction has.
const TXID = 'ab'.repeat(32);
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
type SignCheck = () => unknown;
const paying = (destination: string, amount: bigint) =>
  mockSendPayment.mockImplementation(async (...args: unknown[]) => {
    (args[4] as Check)({ destination, amount });
    return 'txid-1';
  });

// A failed submit as BitcoinSend reports it: its code, the prepared payment with the txid and wallet-api's refusal.
const submitFailure = (code: 'submit-unknown' | 'submit-refused', refusal?: { code: string; retryable: boolean }) =>
  Object.assign(new Error(code), {
    code,
    prepared: { prepare: { prepareId: 'prepare-1', txid: TXID } },
    signed: {},
    ...(refusal && { refusal: { ...refusal, userMessage: `${refusal.code}.` } }),
  });

beforeEach(() => {
  jest.resetAllMocks();
  setOpenPasskey(PRF);
  // The kept payment lives as long as the session: no case starts with the one of the case before.
  dropKeptSwapPayment(PRF);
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

  // The order of events: the order still holds when the device has read the prepared payment and the passkey prompt
  // (or the password sheet) opens; the person answers it only after the order ran out. The send asks the check of
  // the signing boundary after the confirmation, as BitcoinSend does (`beforeSign`), and signs only on exactly `true`.
  describe('an order that runs out during the confirmation', () => {
    const START = 1_800_000_000_000;
    let clock: jest.SpyInstance<number, []>;
    let signed: boolean;
    // `confirmationMs`: how long the person takes to answer the prompt.
    const sendWithConfirmation = (confirmationMs: number) =>
      mockSendPayment.mockImplementation(async (...args: unknown[]) => {
        (args[4] as Check)({ destination: DEPOSIT, amount: BigInt(1_000_000) });
        clock.mockReturnValue(START + confirmationMs);
        if ((await (args[6] as SignCheck)()) !== true) {
          throw Object.assign(new Error('nothing was signed'), { code: 'sign-check-refused' });
        }
        signed = true;
        return 'txid-1';
      });

    beforeEach(() => {
      signed = false;
      clock = jest.spyOn(Date, 'now').mockReturnValue(START);
    });
    afterEach(() => clock.mockRestore());

    it('is not signed: the check at the signing boundary refuses it, and the page asks for a new offer', async () => {
      sendWithConfirmation(60_000);
      const order = swapOrder({ expiryDate: new Date(START + 30_000) });
      await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'expired' });
      expect(signed).toBe(false);
      expect(keptSwapPayment(PRF)).toBeUndefined();
    });

    it('is not signed at the very moment it runs out', async () => {
      sendWithConfirmation(30_000);
      await expect(payBitcoinSwap(PAIR, swapOrder({ expiryDate: new Date(START + 30_000) }))).resolves.toEqual({
        kind: 'expired',
      });
      expect(signed).toBe(false);
    });

    it('is signed while the order still holds after the confirmation', async () => {
      sendWithConfirmation(29_999);
      await expect(payBitcoinSwap(PAIR, swapOrder({ expiryDate: new Date(START + 30_000) }))).resolves.toEqual({
        kind: 'sent',
        paymentId: 'txid-1',
      });
      expect(signed).toBe(true);
    });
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

  it('keeps a signed payment whose outcome is unknown, and pays nothing beside it', async () => {
    const order = swapOrder();
    const unknown = submitFailure('submit-unknown');
    mockSendPayment.mockRejectedValueOnce(unknown);
    const kept = { pair: PAIR, order, text: PAYMENT_MAY_HAVE_BEEN_SENT, failure: unknown, lost: true };
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'kept', kept });
    expect(keptSwapPayment(PRF)).toEqual(kept);

    // While it is kept nothing new is prepared or signed, for this order or another one.
    mockSendPayment.mockClear();
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toEqual({ kind: 'kept', kept });
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(keptSwapPayment(PRF)).toEqual(kept);
  });

  it('ends a payment wallet-api refused for good when no answer was lost for it: nothing was sent', async () => {
    mockSendPayment.mockRejectedValueOnce(submitFailure('submit-refused'));
    await expect(payBitcoinSwap(PAIR, swapOrder())).resolves.toEqual({ kind: 'failed', text: PAYMENT_REFUSED });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  it('names no outcome for a wallet that closed while the answer was lost', async () => {
    setOpenPasskey(undefined);
    const unknown = submitFailure('submit-unknown');
    mockSendPayment.mockRejectedValue(unknown);
    // The page reads a rejection as an unknown outcome and does not offer the order again.
    await expect(payBitcoinSwap(PAIR, swapOrder())).rejects.toBe(unknown);
  });
});

describe('resubmitBitcoinSwap', () => {
  // A payment whose first submit got no answer: wallet-api may have queued it.
  async function keepLost(): Promise<KeptSwap> {
    mockSendPayment.mockRejectedValueOnce(submitFailure('submit-unknown'));
    const result = await payBitcoinSwap(PAIR, swapOrder());
    return (result as { kept: KeptSwap }).kept;
  }
  // A payment wallet-api answered with a refusal it allows again: no answer was lost, nothing is queued.
  async function keepRefused(): Promise<KeptSwap> {
    mockSendPayment.mockRejectedValueOnce(submitFailure('submit-refused', { code: 'Busy', retryable: true }));
    const result = await payBitcoinSwap(PAIR, swapOrder());
    return (result as { kept: KeptSwap }).kept;
  }

  it('submits the same signed payment again, never a new one', async () => {
    const kept = await keepLost();
    mockSendPayment.mockClear();
    mockResubmit.mockResolvedValue('txid-2');
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-2' });
    expect(mockResubmit).toHaveBeenCalledWith(kept.failure);
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  it('keeps the payment while there is no answer about it', async () => {
    const kept = await keepLost();
    mockResubmit.mockRejectedValueOnce(new Error('another payment holds the wallet'));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'kept', kept });
    expect(keptSwapPayment(PRF)).toEqual(kept);

    const again = submitFailure('submit-refused', { code: 'Busy', retryable: true });
    mockResubmit.mockRejectedValueOnce(again);
    // It stays a payment an answer was lost for, whatever the later answers are.
    const next = { ...kept, text: 'Busy.', failure: again, lost: true };
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'kept', kept: next });
    expect(keptSwapPayment(PRF)).toEqual(next);
  });

  it('ends a payment that was refused for good when no answer was ever lost for it', async () => {
    const kept = await keepRefused();
    expect(kept.lost).toBeUndefined();
    mockResubmit.mockRejectedValue(submitFailure('submit-refused', { code: 'BroadcastRejected', retryable: false }));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: 'BroadcastRejected.' });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  // The order of events: the submit got no answer, and wallet-api had queued the payment. The next submit is refused
  // for good with the stored answer of the broadcast: the node refused this version. That happens also when the
  // payment, or a faster version of it, is already with the network, so it does not say that nothing reaches DFX.
  describe('after a lost answer, a final refusal', () => {
    const refused = (code: string) => submitFailure('submit-refused', { code, retryable: false });

    it.each(['BroadcastRejected', 'BroadcastFailed', 'SomeLaterCode'])(
      'with %s preserves the original and follows it by its txid, and frees no second payment',
      async (code) => {
        const kept = await keepLost();
        mockSendPayment.mockClear();
        mockResubmit.mockRejectedValueOnce(refused(code));

        const followed = { ...kept, text: `${code}.`, lost: true, follow: TXID };
        await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'followed', kept: followed });
        // The signed payment stays kept for the open wallet: a return to the page shows it, not the form.
        expect(keptSwapPayment(PRF)).toEqual(followed);
        expect(followed.failure).toBe(kept.failure);

        // It is neither submitted nor paid again.
        await expect(resubmitBitcoinSwap(followed)).resolves.toEqual({ kind: 'followed', kept: followed });
        expect(mockResubmit).toHaveBeenCalledTimes(1);
        expect(mockSendPayment).not.toHaveBeenCalled();
      },
    );

    it('stays followed while wallet-api lists it as refused or on its way, until it is in a block', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused('BroadcastRejected'));
      await resubmitBitcoinSwap(kept);

      mockStatus.mockResolvedValue({ txid: TXID, status: 'rejected' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
      mockStatus.mockResolvedValue(undefined);
      await expect(bitcoinSwapStatus(TXID)).resolves.toBeUndefined();
      mockStatus.mockResolvedValue({ txid: TXID, status: 'broadcast' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });

      mockStatus.mockResolvedValue({ txid: TXID, status: 'confirmed' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
      expect(keptSwapPayment(PRF)).toBeUndefined();
    });

    it('is freed by an explicit cancellation of the original, and by nothing less', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused('BroadcastRejected'));
      await resubmitBitcoinSwap(kept);

      mockStatus.mockResolvedValue({ txid: TXID, status: 'broadcast', cancellation: { state: 'pending' } });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
      // Replaced while its cancellation still waits for its block: which of the two replaced it is not said yet.
      mockStatus.mockResolvedValue({ txid: TXID, status: 'replaced', cancellation: { state: 'pending' } });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });

      mockStatus.mockResolvedValue({ txid: TXID, status: 'replaced', cancellation: { state: 'cancelled' } });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('notSent');
      expect(keptSwapPayment(PRF)).toBeUndefined();
    });

    // The order of events: the followed original was sped up, and the faster version is in a block. With wallet-api's
    // bitcoinSpeedUp off the row names no faster version (`currentTxid`), but it still names the cancellation: none, a
    // refused one, or one the payment won against. Such a row is the end of the payment, paid: the kept swap is
    // released, or it would stay unknown for ever.
    it.each([
      ['without a cancellation', {}],
      ['whose cancellation was refused', { cancellation: { state: 'failed' } }],
      ['that won against its cancellation', { cancellation: { state: 'confirmedFirst' } }],
      ['whose faster version is named', { currentTxid: 'txid-faster' }],
    ])('is released when the original is replaced %s: its faster version paid DFX', async (_, row) => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused('BroadcastRejected'));
      await resubmitBitcoinSwap(kept);
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });

      mockStatus.mockResolvedValue({ txid: TXID, status: 'replaced', ...row });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
      expect(keptSwapPayment(PRF)).toBeUndefined();
    });

    // A read wallet-api did not answer says nothing about the payment: it is no answer "no such payment", and the
    // followed payment stays kept.
    it('stays followed when the read of its state fails, and names the failure as such', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused('BroadcastRejected'));
      await resubmitBitcoinSwap(kept);
      const offline = new Error('offline');
      mockStatus.mockRejectedValue(offline);
      await expect(bitcoinSwapStatus(TXID)).rejects.toBe(offline);
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
    });

    it('leaves the kept payment of another txid alone', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused('BroadcastRejected'));
      await resubmitBitcoinSwap(kept);
      mockStatus.mockResolvedValue({ txid: 'other', status: 'confirmed' });
      await expect(bitcoinSwapStatus('other')).resolves.toBe('confirmed');
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
    });

    // wallet-api's 409 PaymentSpedUp: the payment reached its destination as its faster version, which is in a block.
    it('with PaymentSpedUp is a payment that reached DFX, never one that was not sent', async () => {
      const kept = await keepLost();
      mockSendPayment.mockClear();
      mockResubmit.mockRejectedValueOnce(refused('PaymentSpedUp'));
      await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
      expect(keptSwapPayment(PRF)).toBeUndefined();
      expect(mockSendPayment).not.toHaveBeenCalled();
    });

    // wallet-api's own word that the payment ended without paying anybody: it never received the signed transaction
    // (the outcome read of passkey-submit.ts), or its cancelling replacement is in a block.
    it.each(['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound', 'PaymentCancelled'])(
      'with %s ends the payment: wallet-api says that nothing was sent',
      async (code) => {
        const kept = await keepLost();
        mockResubmit.mockRejectedValueOnce(refused(code));
        await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: `${code}.` });
        expect(keptSwapPayment(PRF)).toBeUndefined();
      },
    );

    it('reads the code of the refusal from the answer kept as the cause as well', async () => {
      const kept = await keepLost();
      const failure = Object.assign(submitFailure('submit-refused'), { cause: { code: 'PaymentNotSubmitted' } });
      mockResubmit.mockRejectedValueOnce(failure);
      await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: PAYMENT_REFUSED });
    });

    // Try again would get the same final answer for ever and hold the page: the payment is followed all the same, under
    // no txid, so its result page can be left; wallet-api is not asked for a payment without an id.
    it('is followed also when the payment names no txid, and frees no second payment', async () => {
      const failure = Object.assign(new Error('x'), { code: 'submit-unknown' });
      const kept: KeptSwap = { pair: PAIR, order: swapOrder(), text: PAYMENT_MAY_HAVE_BEEN_SENT, failure, lost: true };
      keepSwapPayment(PRF, kept);
      mockResubmit.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'submit-refused' }));
      const followed = { ...kept, text: PAYMENT_REFUSED, follow: '' };
      await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'followed', kept: followed });
      expect(keptSwapPayment(PRF)).toEqual(followed);
      await expect(bitcoinSwapStatus('')).resolves.toBeUndefined();
      expect(mockStatus).not.toHaveBeenCalled();
      mockSendPayment.mockClear();
      await expect(payBitcoinSwap(PAIR, swapOrder({ id: 9 }))).resolves.toEqual({ kind: 'followed', kept: followed });
      expect(mockSendPayment).not.toHaveBeenCalled();
    });
  });
});

describe('bitcoinSwapStatus', () => {
  // Only an explicit cancellation reads as not sent: `rejected` and `failed` do not say that nothing reaches DFX, and a
  // `replaced` without a completed cancellation was replaced by its faster version, which paid DFX.
  it.each([
    ['confirmed', 'confirmed'],
    ['queued', 'sent'],
    ['broadcast', 'sent'],
    ['rejected', 'unknown'],
    ['failed', 'unknown'],
    ['replaced', 'confirmed'],
  ])('reads %s of wallet-api as %s', async (status, shown) => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe(shown);
    expect(mockStatus).toHaveBeenCalledWith('txid-1');
  });

  it('names no state without a row of wallet-api', async () => {
    mockStatus.mockResolvedValue(undefined);
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBeUndefined();
  });

  // No answer is not "no such payment": the caller is told, and repeats the read.
  it('rejects when wallet-api did not answer the read', async () => {
    const offline = new Error('offline');
    mockStatus.mockRejectedValue(offline);
    await expect(bitcoinSwapStatus('txid-1')).rejects.toBe(offline);
  });

  // wallet-api's bitcoinSpeedUp: the payment is `replaced`, its live version is another transaction and pays DFX.
  it('reads a payment whose faster version is in a block as confirmed, never as not sent', async () => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'replaced', currentTxid: 'txid-2' });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('confirmed');
    // While the faster version waits for its block the payment is on its way.
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'broadcast', currentTxid: 'txid-2' });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('sent');
  });

  // The order of events: the payment was sped up and the faster version is in a block, so DFX is paid. wallet-api
  // names the faster version (`currentTxid`) only while its bitcoinSpeedUp is on, but it names the cancellation in
  // both positions: a replaced row without a completed cancellation is the payment's end as its faster version. It
  // must not read "did not go out", which would invite a second swap, and not stay unknown for ever either.
  it.each([
    ['without a live version', { status: 'replaced' }],
    ['whose live version is itself', { status: 'replaced', currentTxid: 'txid-1' }],
    ['whose cancellation was refused', { status: 'replaced', cancellation: { state: 'failed' } }],
    ['that won against its cancellation', { status: 'replaced', cancellation: { state: 'confirmedFirst' } }],
  ])('reads a replaced payment %s as confirmed', async (_, row) => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', ...row });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('confirmed');
  });

  it('reads a replaced payment whose cancellation still waits for its block as unknown, never as not sent', async () => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'replaced', cancellation: { state: 'pending' } });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('unknown');
  });

  it.each([
    ['that was replaced by its cancellation', { status: 'replaced', cancellation: { state: 'cancelled' } }],
    [
      'that was cancelled after a speed-up',
      { status: 'replaced', currentTxid: 'txid-2', cancellation: { state: 'cancelled' } },
    ],
    ['whose cancellation is in a block', { status: 'broadcast', cancellation: { state: 'cancelled' } }],
  ])('reads a payment %s as not sent: wallet-api names the cancellation', async (_, row) => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', ...row });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('notSent');
  });

  it('keeps a payment whose cancellation still waits for its block as sent', async () => {
    mockStatus.mockResolvedValue({ txid: 'txid-1', status: 'broadcast', cancellation: { state: 'pending' } });
    await expect(bitcoinSwapStatus('txid-1')).resolves.toBe('sent');
  });
});
