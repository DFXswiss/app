const mockSendPayment = jest.fn();
const mockResubmit = jest.fn();
const mockFees = jest.fn();
const mockStatus = jest.fn();
// wallet-api's list of the payments the wallet sent for a swap; without a script of a case it names none.
const mockSwapRows = jest.fn();
jest.mock('../components/home/wallet/passkey-payment', () => ({
  PASSKEY_PAYMENT_IN_FLIGHT: 'Another payment from your account is still being sent.',
  sendPasskeyPayment: (...args: unknown[]) => mockSendPayment(...args),
  resubmitSellPayment: (failure: unknown) => mockResubmit(failure),
}));
jest.mock('../components/home/wallet/passkey-spendable', () => ({
  loadPasskeyPayment: (id: string) => mockStatus(id),
  readPasskeySwapPayments: async () => (await mockSwapRows()) ?? [],
}));
const mockOutcome = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletApi: () => ({ bitcoinFees: (...args: unknown[]) => mockFees(...args) }),
  createWalletClient: () => ({ bitcoinSend: () => ({ outcome: (prepareId: string) => mockOutcome(prepareId) }) }),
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
  bitcoinKeptOutcome,
  bitcoinSwapStatus,
  payBitcoinSwap,
  restoreBitcoinSwap,
  resubmitBitcoinSwap,
} from '../components/home/wallet-swap/wallet-swap-bitcoin';
import { heldSwapPayment } from '../components/home/wallet-swap/wallet-swap-guard';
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
    uid: 'Q5',
    amount: 0.01,
    estimatedAmount: 0.00994,
    depositAddress: DEPOSIT,
    expiryDate: new Date(Date.now() + 600_000),
    ...patch,
  }) as SwapOrder;

const keys = {} as NonNullable<OpenPasskey['keys']>;
const PRF: OpenPasskey = {
  token: 'swap-token',
  credentialId: 'cred',
  accountId: 'account-1',
  keys,
  bitcoinNetwork: 'regtest',
};
const PASSWORD: OpenPasskey = { ...PRF, password: {} as NonNullable<OpenPasskey['password']> };

// wallet-api's prepared payment, as the payment way hands it to the caller's check.
const PREPARED = { prepare: { prepareId: 'prepare-1', txid: TXID } };
// The payment way of the wallet: it hands the caller what the device read from the PSBT and stops when that throws.
type Check = (read: { destination: string; amount: bigint }, prepared?: typeof PREPARED) => void;
type SignCheck = () => unknown;
const paying = (destination: string, amount: bigint) =>
  mockSendPayment.mockImplementation(async (...args: unknown[]) => {
    (args[4] as Check)({ destination, amount }, PREPARED);
    return 'txid-1';
  });
// The same up to the signature (the check before it passed), then `end`: the submit's answer, or what became of it.
const signing = (end: () => Promise<string>) =>
  mockSendPayment.mockImplementationOnce(async (...args: unknown[]) => {
    (args[4] as Check)({ destination: DEPOSIT, amount: BigInt(1_000_000) }, PREPARED);
    if ((await (args[6] as SignCheck)()) !== true) throw new Error('not signed');
    return end();
  });
// What a reload of the tab leaves: the tab's memory is gone (the kept payment, and what the tab knew of the payments
// of the session, which ends with it), and the wallet opens again with its session.
const reloadTab = (session: OpenPasskey = PRF): OpenPasskey => {
  dropKeptSwapPayment(PRF);
  setOpenPasskey(undefined);
  const restored = { ...session };
  setOpenPasskey(restored);
  return restored;
};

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
  // A new session for every case: what the tab knew of the payments of the case before ends with its session.
  setOpenPasskey(undefined);
  setOpenPasskey(PRF);
  // The kept payment lives as long as the session: no case starts with the one of the case before.
  dropKeptSwapPayment(PRF);
  window.sessionStorage.clear();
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

  // The payment names its order to wallet-api, and only by that is it found again after a reload of the tab
  // (restoreBitcoinSwap). An order without a public id would be paid as a payment like any other.
  it.each([
    ['no public id', undefined],
    ['an empty public id', ''],
  ])('prepares nothing for an order with %s', async (_, uid) => {
    paying(DEPOSIT, BigInt(1_000_000));
    await expect(payBitcoinSwap(PAIR, swapOrder({ uid }))).resolves.toEqual({
      kind: 'failed',
      text: PASSKEY_ERROR_PAYMENT_MISMATCH,
    });
    expect(mockSwapRows).not.toHaveBeenCalled();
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
    mockResubmit.mockRejectedValue(submitFailure('submit-refused', { code: 'AmountInvalid', retryable: false }));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: 'AmountInvalid.' });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  // wallet-api's word that the network did not accept the last attempt to send a payment it had taken. The payment way
  // answers it as sent with the payment's row (checkedSubmit of passkey-submit.ts); should the refusal reach this page
  // all the same, the payment is followed and never ended as unsent, also when no answer was ever lost for it: it can
  // still be confirmed.
  it.each(['BroadcastRejected', 'BroadcastFailed'])(
    'follows a payment refused with %s, also when no answer was ever lost for it',
    async (code) => {
      const kept = await keepRefused();
      mockSendPayment.mockClear();
      mockResubmit.mockRejectedValue(submitFailure('submit-refused', { code, retryable: false }));
      const followed = { ...kept, text: `${code}.`, lost: true, follow: TXID };
      await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'followed', kept: followed });
      expect(keptSwapPayment(PRF)).toEqual(followed);
      await expect(payBitcoinSwap(PAIR, swapOrder({ id: 9 }))).resolves.toEqual({ kind: 'followed', kept: followed });
      expect(mockSendPayment).not.toHaveBeenCalled();
    },
  );

  // The order of events: the submit got no answer, and wallet-api may have queued the payment. The next submit is
  // refused for good with a code that speaks of that later attempt alone (a confirmation that is used up, a code this
  // page does not know): it does not say that nothing reaches DFX.
  describe('after a lost answer, a final refusal', () => {
    const refused = (code: string) => submitFailure('submit-refused', { code, retryable: false });
    // Such a refusal, for the cases below that need a followed payment.
    const LATER = 'SomeLaterCode';

    it.each(['TransactionConfirmationInvalid', LATER])(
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

    it('stays followed while wallet-api has it on its way, until it is in a block', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused(LATER));
      await resubmitBitcoinSwap(kept);

      mockStatus.mockResolvedValue({ txid: TXID, status: 'queued' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
      mockStatus.mockResolvedValue({ txid: TXID, status: 'broadcast' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });

      mockStatus.mockResolvedValue({ txid: TXID, status: 'confirmed' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
      expect(keptSwapPayment(PRF)).toBeUndefined();
    });

    // The account answer lists no such payment: wallet-api may never have received it, or its list no longer reaches
    // that far. So wallet-api is asked for the stored outcome of the prepared payment, which it answers for every
    // payment it prepared.
    describe('that the account answer does not list', () => {
      async function follow(): Promise<void> {
        const kept = await keepLost();
        mockResubmit.mockRejectedValueOnce(refused(LATER));
        await resubmitBitcoinSwap(kept);
        mockStatus.mockResolvedValue(undefined);
      }

      it('is on its way when wallet-api has queued it, and stays followed', async () => {
        await follow();
        mockOutcome.mockResolvedValue({ txid: TXID });
        await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
        expect(mockOutcome).toHaveBeenCalledWith('prepare-1');
        expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
      });

      it.each(['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound', 'PaymentCancelled'])(
        'is released with %s: wallet-api says that it ended unpaid',
        async (code) => {
          await follow();
          mockOutcome.mockRejectedValue(Object.assign(new Error(code), { code }));
          await expect(bitcoinSwapStatus(TXID)).resolves.toBe('notSent');
          expect(keptSwapPayment(PRF)).toBeUndefined();
        },
      );

      // The network did not accept the last attempt: the payment can still be confirmed, so it is not "not sent".
      it.each(['BroadcastRejected', 'BroadcastFailed'])(
        'stays followed with %s, its outcome open and never "not sent"',
        async (code) => {
          await follow();
          mockOutcome.mockRejectedValue(Object.assign(new Error(code), { code }));
          await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
          expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
        },
      );

      it('is released as paid when its faster version is in a block', async () => {
        await follow();
        mockOutcome.mockRejectedValue(Object.assign(new Error('x'), { code: 'PaymentSpedUp' }));
        await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
        expect(keptSwapPayment(PRF)).toBeUndefined();
      });

      it('stays followed when the outcome cannot be read, and names the failure as such', async () => {
        await follow();
        const offline = new Error('offline');
        mockOutcome.mockRejectedValue(offline);
        await expect(bitcoinSwapStatus(TXID)).rejects.toBe(offline);
        expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
      });
    });

    // wallet-api's rows `rejected` and `failed` say that the network did not accept the last attempt, which never proves
    // that no node has the transaction: the payment can still be confirmed. It stays followed, no second payment is
    // prepared, and the row that becomes `confirmed` releases it.
    it.each(['rejected', 'failed'])('stays followed while wallet-api lists the original as %s', async (status) => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused(LATER));
      await resubmitBitcoinSwap(kept);
      mockSendPayment.mockClear();
      mockStatus.mockResolvedValue({ txid: TXID, status });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
      await expect(payBitcoinSwap(PAIR, swapOrder({ id: 9 }))).resolves.toMatchObject({ kind: 'followed' });
      expect(mockSendPayment).not.toHaveBeenCalled();

      mockStatus.mockResolvedValue({ txid: TXID, status: 'confirmed' });
      await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
      expect(keptSwapPayment(PRF)).toBeUndefined();
    });

    it('is freed by a completed cancellation of the original, not by one that still waits', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused(LATER));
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
      mockResubmit.mockRejectedValueOnce(refused(LATER));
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
      mockResubmit.mockRejectedValueOnce(refused(LATER));
      await resubmitBitcoinSwap(kept);
      const offline = new Error('offline');
      mockStatus.mockRejectedValue(offline);
      await expect(bitcoinSwapStatus(TXID)).rejects.toBe(offline);
      expect(keptSwapPayment(PRF)).toMatchObject({ follow: TXID });
    });

    it('leaves the kept payment of another txid alone', async () => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused(LATER));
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

    // The network did not accept the last attempt: that is no word that nothing was sent. The payment is followed.
    it.each(['BroadcastRejected', 'BroadcastFailed'])('with %s follows the payment, never ends it', async (code) => {
      const kept = await keepLost();
      mockResubmit.mockRejectedValueOnce(refused(code));
      const followed = { ...kept, text: `${code}.`, lost: true, follow: TXID };
      await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'followed', kept: followed });
      expect(keptSwapPayment(PRF)).toEqual(followed);
    });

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
  // `rejected` and `failed` (the network did not accept the last attempt) do not say whether DFX is paid: the payment
  // can still be confirmed, so they never read "not sent", which would invite a second swap. A `replaced` without a
  // completed cancellation was replaced by its faster version, which paid DFX.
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

// The order of events: the payment is signed and its submit is on its way, or failed and is kept, and the tab is
// loaded again. The tab's memory (the signed payment, the kept swap) is gone, and nothing about the payment is stored
// on the device. wallet-api's list of the account names every payment the wallet sent for a swap, so the payment is
// found again there, and no second order is paid until wallet-api names the end of the first.
describe('a reload of the tab with a payment on its way', () => {
  const order = swapOrder();
  const lostAnswer = () => signing(() => Promise.reject(submitFailure('submit-unknown')));
  // wallet-api's row of the payment, with the swap its prepare named.
  const row = (patch: Record<string, unknown> = {}) => ({
    txid: TXID,
    prepareId: 'prepare-1',
    status: 'broadcast',
    amount: 1_000_000,
    swap: { orderUid: 'Q1', targetAssetId: 'BTC', targetAmount: '0.00994' },
    ...patch,
  });
  const restored = {
    pair: PAIR,
    order: {
      uid: 'Q1',
      sourceAsset: { id: 1 },
      targetAsset: { id: 3 },
      amount: 0.01,
      estimatedAmount: 0.00994,
      isValid: false,
    },
    text: PAYMENT_MAY_HAVE_BEEN_SENT,
    failure: undefined,
    lost: true,
    follow: TXID,
    prepareId: 'prepare-1',
  };

  it('stores nothing about a payment on the device, whatever becomes of it', async () => {
    lostAnswer();
    await expect(payBitcoinSwap(PAIR, order)).resolves.toMatchObject({ kind: 'kept' });
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);

    dropKeptSwapPayment(PRF);
    signing(() => Promise.resolve('txid-1'));
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  it('finds the payment again in wallet-api`s list and pays no second order', async () => {
    lostAnswer();
    await expect(payBitcoinSwap(PAIR, order)).resolves.toMatchObject({ kind: 'kept' });

    const session = reloadTab();
    expect(heldSwapPayment(session)).toBeUndefined();
    mockSwapRows.mockResolvedValue([row()]);
    mockSendPayment.mockClear();
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toEqual({ kind: 'followed', kept: restored });
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(heldSwapPayment(session)).toEqual(restored);
    // It has no signed transaction any more: it is followed, never submitted again.
    await expect(resubmitBitcoinSwap(restored as KeptSwap)).resolves.toEqual({ kind: 'followed', kept: restored });
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it.each(['queued', 'broadcast'])('hands the page a payment wallet-api lists as %s, and keeps it', async (status) => {
    reloadTab();
    mockSwapRows.mockResolvedValue([row({ status })]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toEqual(restored);
    // Kept from then on: the list is not read a second time for it.
    await expect(restoreBitcoinSwap([PAIR])).resolves.toEqual(restored);
    expect(mockSwapRows).toHaveBeenCalledTimes(1);
  });

  it('stays guarded while the payment is on its way, until it is in a block', async () => {
    const session = reloadTab();
    mockSwapRows.mockResolvedValue([row()]);
    await restoreBitcoinSwap([PAIR]);

    mockStatus.mockResolvedValue({ txid: TXID, status: 'broadcast' });
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toMatchObject({ kind: 'followed' });
    expect(mockSendPayment).not.toHaveBeenCalled();

    mockStatus.mockResolvedValue({ txid: TXID, status: 'confirmed' });
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
    expect(heldSwapPayment(session)).toBeUndefined();
    // Also after a further reload nothing is held any more: wallet-api lists it as confirmed.
    mockSwapRows.mockResolvedValue([row({ status: 'confirmed' })]);
    reloadTab();
    paying(DEPOSIT, BigInt(1_000_000));
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toMatchObject({ kind: 'sent' });
  });

  it('asks for the outcome of the prepared payment when the account no longer lists it', async () => {
    const session = reloadTab();
    mockSwapRows.mockResolvedValue([row()]);
    await restoreBitcoinSwap([PAIR]);
    mockStatus.mockResolvedValue(undefined);
    mockOutcome.mockRejectedValue(Object.assign(new Error('x'), { code: 'PaymentNotSubmitted' }));
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('notSent');
    expect(mockOutcome).toHaveBeenCalledWith('prepare-1');
    expect(heldSwapPayment(session)).toBeUndefined();
  });

  it('leaves the form free when wallet-api never received the payment', async () => {
    lostAnswer();
    await payBitcoinSwap(PAIR, order);
    reloadTab();
    mockSwapRows.mockResolvedValue([]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toBeUndefined();
    paying(DEPOSIT, BigInt(1_000_000));
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toMatchObject({ kind: 'sent' });
  });

  it('prepares nothing while wallet-api does not answer for its list', async () => {
    const session = reloadTab();
    mockSwapRows.mockRejectedValue(new Error('offline'));
    await expect(restoreBitcoinSwap([PAIR])).rejects.toThrow('offline');
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'failed', text: PASSKEY_ERROR_NOT_SENT });
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(heldSwapPayment(session)).toBeUndefined();

    // The first answer decides: a payment on its way is followed.
    mockSwapRows.mockResolvedValue([row()]);
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'followed', kept: restored });
    expect(mockSendPayment).not.toHaveBeenCalled();
  });

  it('does not hand back a payment this tab saw go out, and asks before every payment', async () => {
    paying(DEPOSIT, BigInt(1_000_000));
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(mockSwapRows).toHaveBeenCalledTimes(1);

    mockSwapRows.mockResolvedValue([row({ txid: 'txid-1' })]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toBeUndefined();
    expect(mockSwapRows).toHaveBeenCalledTimes(2);
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(mockSwapRows).toHaveBeenCalledTimes(3);

    // The tab loaded again does not know it: the same row is a payment on its way.
    reloadTab();
    await expect(restoreBitcoinSwap([PAIR])).resolves.toMatchObject({ follow: 'txid-1' });
  });

  // The order of events: a tab signs a payment and is loaded again while its submit is on its way. The page of the new
  // tab reads wallet-api's list before the submit arrives there, so the list names nothing. Then wallet-api takes the
  // payment. The next payment reads the list again, directly before it prepares anything, and finds it.
  it('finds a payment that reached wallet-api only after the page had read its list', async () => {
    const session = reloadTab();
    mockSwapRows.mockResolvedValueOnce([]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toBeUndefined();

    mockSwapRows.mockResolvedValueOnce([row()]);
    await expect(payBitcoinSwap(PAIR, swapOrder({ id: 6 }))).resolves.toEqual({ kind: 'followed', kept: restored });
    expect(mockSwapRows).toHaveBeenCalledTimes(2);
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(heldSwapPayment(session)).toEqual(restored);
  });

  // With two pairs a payment can be on its way to the target of the other pair. The payment asks with its own pair
  // alone and cannot show that one as the kept payment; it pays nothing beside it all the same.
  it('prepares nothing beside a payment on its way to another target', async () => {
    const session = reloadTab();
    const other = row({ txid: 'e', swap: { orderUid: 'Q2', targetAssetId: 'USDT', targetAmount: '9' } });
    mockSwapRows.mockResolvedValue([other]);
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({
      kind: 'failed',
      text: 'Another payment from your account is still being sent.',
    });
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(heldSwapPayment(session)).toBeUndefined();

    // A payment of the paid pair that is on its way as well is the one the page shows.
    mockSwapRows.mockResolvedValue([other, row()]);
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'followed', kept: restored });
    expect(mockSendPayment).not.toHaveBeenCalled();
  });

  it.each([
    ['confirmed', { status: 'confirmed' }],
    ['cancelled', { status: 'replaced', cancellation: { state: 'cancelled' } }],
    ['rejected', { status: 'rejected' }],
  ])('pays beside a payment to another target that wallet-api lists as %s', async (_, state) => {
    reloadTab();
    mockSwapRows.mockResolvedValue([
      row({ txid: 'e', swap: { orderUid: 'Q2', targetAssetId: 'USDT', targetAmount: '9' }, ...state }),
    ]);
    paying(DEPOSIT, BigInt(1_000_000));
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
  });

  // The order of events: the payment asks wallet-api for the list of the open session; before the answer comes, that
  // session ends and another one opens. The answer says nothing about the payments of the new session.
  it('prepares nothing when another session opened while wallet-api was asked', async () => {
    reloadTab();
    let answer: (rows: unknown[]) => void = () => undefined;
    mockSwapRows.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const payment = payBitcoinSwap(PAIR, order);
    const other = { ...PRF, token: 'other-token', accountId: 'account-2' };
    setOpenPasskey(other);
    answer([]);
    await expect(payment).resolves.toEqual({ kind: 'failed', text: PASSKEY_ERROR_NOT_SENT });
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(heldSwapPayment(other)).toBeUndefined();
  });

  // The kept signed payment is memory of its session. A session that opens later with the same token and passkey does
  // not get it back with its Try again: it finds the payment in wallet-api's list and follows it.
  it('keeps no signed payment beyond its session, also for a session with the same token', async () => {
    lostAnswer();
    await expect(payBitcoinSwap(PAIR, order)).resolves.toMatchObject({ kind: 'kept' });
    expect(heldSwapPayment(PRF)).toBeDefined();

    setOpenPasskey(undefined);
    const again = { ...PRF };
    setOpenPasskey(again);
    expect(heldSwapPayment(again)).toBeUndefined();
    mockSwapRows.mockResolvedValue([row()]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toEqual(restored);
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  // The order of events: the submit is on its way when the session ends and another one opens; then it fails.
  it('keeps nothing for a session that ended while the payment was submitted', async () => {
    const other = { ...PRF, token: 'other-token', accountId: 'account-2' };
    signing(async () => {
      setOpenPasskey(other);
      throw submitFailure('submit-refused', { code: 'Busy', retryable: true });
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'failed', text: 'Busy.' });
    expect(heldSwapPayment(other)).toBeUndefined();
    expect(heldSwapPayment(PRF)).toBeUndefined();
  });

  // The same with a session that is opened again with the same token and passkey (a lock and the next sign-in): it is
  // equal to the one before it and still another session, which does not keep what the earlier one signed.
  const openAgain = (): OpenPasskey => {
    setOpenPasskey(undefined);
    const again = { ...PRF };
    setOpenPasskey(again);
    return again;
  };

  it('keeps nothing for a session opened again with the same token while the payment was submitted', async () => {
    let again: OpenPasskey | undefined;
    signing(async () => {
      again = openAgain();
      throw submitFailure('submit-refused', { code: 'Busy', retryable: true });
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'failed', text: 'Busy.' });
    expect(heldSwapPayment(again)).toBeUndefined();

    // After a lost answer the outcome is unknown, and the page says so.
    signing(async () => {
      again = openAgain();
      throw submitFailure('submit-unknown');
    });
    await expect(payBitcoinSwap(PAIR, order)).rejects.toThrow('submit-unknown');
    expect(heldSwapPayment(again)).toBeUndefined();
  });

  it('leaves the session opened again alone when the submit of the session before it is answered', async () => {
    let again: OpenPasskey | undefined;
    signing(async () => {
      again = openAgain();
      // The new session found a payment in wallet-api's list meanwhile.
      keepSwapPayment(again, restored);
      return 'txid-1';
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(heldSwapPayment(again)).toEqual(restored);
    // It does not know the payment as one it saw go out either: wallet-api's list names it to the new session.
    mockSwapRows.mockResolvedValue([row({ txid: 'txid-1' })]);
    dropKeptSwapPayment(again);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toMatchObject({ follow: 'txid-1' });
  });

  // The order of events: the payment asks wallet-api for the fees; before the answer comes, the session ends. The
  // payment way would prepare and sign with the keys of the session that is open by then.
  it.each([
    ['another session', () => setOpenPasskey({ ...PRF, token: 'other-token', accountId: 'account-2' })],
    ['the same token again', () => void openAgain()],
    ['no session', () => setOpenPasskey(undefined)],
  ])('prepares nothing when the session ended while the fees were read (%s)', async (_, end) => {
    const prepared = jest.fn();
    mockSendPayment.mockImplementationOnce(async (...args: unknown[]) => {
      await (args[2] as (blockchain: string) => Promise<unknown>)('BitcoinRegtest');
      prepared();
      return 'txid-1';
    });
    mockFees.mockImplementation(async () => {
      end();
      return { rates: {} };
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'failed', text: PASSKEY_ERROR_NOT_SENT });
    expect(prepared).not.toHaveBeenCalled();
  });

  it.each([
    ['before the confirmation', 4],
    ['directly before the signature', 6],
  ])('signs nothing when the session ended %s', async (_, step) => {
    const signed = jest.fn();
    mockSendPayment.mockImplementationOnce(async (...args: unknown[]) => {
      if (step === 6) (args[4] as Check)({ destination: DEPOSIT, amount: BigInt(1_000_000) }, PREPARED);
      openAgain();
      if (step === 4) (args[4] as Check)({ destination: DEPOSIT, amount: BigInt(1_000_000) }, PREPARED);
      if ((await (args[6] as SignCheck)()) !== true) throw new Error('not signed');
      signed();
      return 'txid-1';
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'failed', text: PASSKEY_ERROR_NOT_SENT });
    expect(signed).not.toHaveBeenCalled();
  });

  // The order of events: the payment read wallet-api's list, which named nothing. While it reads the fees, prepares or
  // waits for the confirmation, the page reads the list as well (restoreBitcoinSwap), finds a payment that reached
  // wallet-api meanwhile and keeps it. The new payment signs nothing beside it and does not release it.
  it.each([
    ['while the fees were read', 2],
    ['before the confirmation', 4],
    ['directly before the signature', 6],
  ])('signs nothing beside a payment the page found %s, and leaves it kept', async (_, step) => {
    const signed = jest.fn();
    const find = () => keepSwapPayment(PRF, restored);
    mockFees.mockImplementation(async () => {
      if (step === 2) find();
      return { rates: {} };
    });
    mockSendPayment.mockImplementationOnce(async (...args: unknown[]) => {
      await (args[2] as (blockchain: string) => Promise<unknown>)('BitcoinRegtest');
      if (step === 4) find();
      (args[4] as Check)({ destination: DEPOSIT, amount: BigInt(1_000_000) }, PREPARED);
      if (step === 6) find();
      if ((await (args[6] as SignCheck)()) !== true) throw new Error('not signed');
      signed();
      return 'txid-1';
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'followed', kept: restored });
    expect(signed).not.toHaveBeenCalled();
    expect(heldSwapPayment(PRF)).toEqual(restored);
  });

  // A payment the page finds while the signed one is submitted is another payment, unless it is this very one.
  it('keeps a payment the page found while this one was submitted, unless it is the same', async () => {
    const other = { ...restored, follow: 'cd'.repeat(32) };
    signing(async () => {
      keepSwapPayment(PRF, other);
      return 'txid-1';
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(heldSwapPayment(PRF)).toEqual(other);

    dropKeptSwapPayment(PRF);
    signing(async () => {
      keepSwapPayment(PRF, { ...restored, follow: 'txid-1' });
      return 'txid-1';
    });
    await expect(payBitcoinSwap(PAIR, order)).resolves.toEqual({ kind: 'sent', paymentId: 'txid-1' });
    expect(heldSwapPayment(PRF)).toBeUndefined();
  });

  it('leaves to the history what ended, what is no swap and what the page cannot show', async () => {
    const session = reloadTab();
    mockSwapRows.mockResolvedValue([
      row({ status: 'confirmed' }),
      row({ txid: 'b', status: 'replaced', cancellation: { state: 'cancelled' } }),
      row({ txid: 'c', status: 'rejected' }),
      row({ txid: 'd', status: 'failed' }),
      row({ txid: 'e', swap: { orderUid: 'Q2', targetAssetId: 'USDT', targetAmount: '9' } }),
      row({ txid: 'f', swap: null }),
    ]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toBeUndefined();
    expect(heldSwapPayment(session)).toBeUndefined();
    // A payment whose cancellation still waits for its block may still reach DFX.
    mockSwapRows.mockResolvedValue([row({ status: 'replaced', cancellation: { state: 'pending' } })]);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toEqual(restored);
  });

  it('keeps nothing for a session that ended before wallet-api answered', async () => {
    reloadTab();
    let answer: (rows: unknown[]) => void = () => undefined;
    mockSwapRows.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const reading = restoreBitcoinSwap([PAIR]);
    const other = { ...PRF, token: 'other-token', accountId: 'account-2' };
    setOpenPasskey(other);
    answer([row()]);
    await expect(reading).resolves.toBeUndefined();
    expect(heldSwapPayment(other)).toBeUndefined();
    expect(heldSwapPayment(PRF)).toBeUndefined();
  });

  it('asks nothing without an open wallet', async () => {
    setOpenPasskey(undefined);
    await expect(restoreBitcoinSwap([PAIR])).resolves.toBeUndefined();
    expect(mockSwapRows).not.toHaveBeenCalled();
  });
});

// A kept payment that waits for Try again: the attempt whose answer was lost may have queued it, so wallet-api's row of
// it is read with every event, and a definitive state settles it without a click.
describe('bitcoinKeptOutcome', () => {
  async function keepLost(): Promise<KeptSwap> {
    mockSendPayment.mockRejectedValueOnce(submitFailure('submit-unknown'));
    return ((await payBitcoinSwap(PAIR, swapOrder())) as { kept: KeptSwap }).kept;
  }

  it.each(['queued', 'broadcast', 'confirmed'])('is a sent payment once wallet-api lists it as %s', async (status) => {
    const kept = await keepLost();
    mockStatus.mockResolvedValue({ txid: TXID, status });
    await expect(bitcoinKeptOutcome(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    expect(mockStatus).toHaveBeenCalledWith(TXID);
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  it('ends a payment wallet-api lists as cancelled: nothing was sent', async () => {
    const kept = await keepLost();
    mockStatus.mockResolvedValue({ txid: TXID, status: 'replaced', cancellation: { state: 'cancelled' } });
    await expect(bitcoinKeptOutcome(kept)).resolves.toEqual({ kind: 'failed', text: PASSKEY_ERROR_NOT_SENT });
    expect(keptSwapPayment(PRF)).toBeUndefined();
  });

  // wallet-api took the payment and the network did not accept the last attempt: nothing is left to submit, and the
  // payment can still be confirmed. It is never ended as "nothing was sent"; the result page follows its row, which
  // reads as an open outcome.
  it.each(['rejected', 'failed'])('is a payment to follow once wallet-api lists it as %s', async (status) => {
    const kept = await keepLost();
    mockStatus.mockResolvedValue({ txid: TXID, status });
    await expect(bitcoinKeptOutcome(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    expect(keptSwapPayment(PRF)).toBeUndefined();
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
  });

  it('stays kept while wallet-api lists no such payment or names no end of it', async () => {
    const kept = await keepLost();
    mockStatus.mockResolvedValue(undefined);
    await expect(bitcoinKeptOutcome(kept)).resolves.toBeUndefined();
    mockStatus.mockResolvedValue({ txid: TXID, status: 'replaced', cancellation: { state: 'pending' } });
    await expect(bitcoinKeptOutcome(kept)).resolves.toBeUndefined();
    expect(keptSwapPayment(PRF)).toEqual(kept);
  });

  it('rejects when wallet-api did not answer, and the payment stays kept', async () => {
    const kept = await keepLost();
    const offline = new Error('offline');
    mockStatus.mockRejectedValue(offline);
    await expect(bitcoinKeptOutcome(kept)).rejects.toBe(offline);
    expect(keptSwapPayment(PRF)).toEqual(kept);
  });

  it('leaves a payment alone that a Try again settled meanwhile, and one that is followed', async () => {
    const kept = await keepLost();
    let answer: (row: unknown) => void = () => undefined;
    mockStatus.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const reading = bitcoinKeptOutcome(kept);
    dropKeptSwapPayment(PRF);
    answer({ txid: TXID, status: 'broadcast' });
    await expect(reading).resolves.toBeUndefined();

    mockStatus.mockClear();
    await expect(bitcoinKeptOutcome({ ...kept, follow: TXID })).resolves.toBeUndefined();
    expect(mockStatus).not.toHaveBeenCalled();
  });
});
