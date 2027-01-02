// Try again of a kept swap payment with the wallet's real retry (resubmitSellPayment, passkeyResubmit and
// retryKeptPayment of passkey-submit.ts) and the real read of the payment's row (passkey-spendable.ts): only the
// sender of the package, which talks to wallet-api, is scripted. wallet-swap-bitcoin.test.ts scripts the retry itself.
const mockSubmit = jest.fn();
const mockOutcome = jest.fn();
const mockReceiveAccount = jest.fn();
const mockSend = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    bitcoinSend: () => ({
      send: mockSend,
      submit: mockSubmit,
      outcome: mockOutcome,
      receiveAccount: mockReceiveAccount,
    }),
  }),
  createWalletApi: () => ({ bitcoinFees: jest.fn() }),
}));
jest.mock('../components/home/wallet/passkey-guard', () => ({ holdWalletLock: () => () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import {
  dropKeptSwapPayment,
  keepSwapPayment,
  keptSwapPayment,
  noteSwapPaymentsRead,
  setOpenPasskey,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import { PAYMENT_MAY_HAVE_BEEN_SENT } from '../components/home/wallet/passkey-submit';
import {
  bitcoinSwapStatus,
  payBitcoinSwap,
  resubmitBitcoinSwap,
} from '../components/home/wallet-swap/wallet-swap-bitcoin';
import type { KeptSwap, SwapOrder, SwapPair } from '../components/home/wallet-swap/wallet-swap-types';

const TXID = 'cd'.repeat(32);
const asset = (network: string, dfxAssetId: number) => ({
  id: `BTC@${network}`,
  symbol: 'BTC',
  network,
  decimals: 8,
  dfxAssetId,
});
const PAIR: SwapPair = { source: asset('Bitcoin', 1), target: asset('Spark', 3), payment: 'bitcoin', login: 'spark' };
const order = (patch: Partial<SwapOrder> = {}): SwapOrder =>
  ({
    id: 5,
    amount: 0.01,
    depositAddress: 'bcrt1qorder',
    expiryDate: new Date(Date.now() + 600_000),
    ...patch,
  }) as SwapOrder;

const keys = {} as NonNullable<OpenPasskey['keys']>;
const SESSION: OpenPasskey = { token: 'swap-token', credentialId: 'cred', keys, bitcoinNetwork: 'regtest' };

// wallet-api's answer to a refused request, as the package throws it.
const apiAnswer = (statusCode: number, code: string, userMessage = `${code}.`) =>
  Object.assign(new Error(code), { statusCode, code, userMessage, retryable: false });

// The failure BitcoinSend keeps for a signed payment. `refusal`: wallet-api's answer to the last attempt.
const failure = (code: 'submit-unknown' | 'submit-refused', refusal?: string) =>
  Object.assign(new Error(code), {
    code,
    prepared: { prepare: { prepareId: 'prepare-1', txid: TXID } },
    signed: { hex: '00' },
    ...(refusal && { refusal: { code: refusal, userMessage: `${refusal}.`, retryable: false } }),
  });

// The order of events before every case: the submit of the signed payment got no answer (wallet-api may have queued
// it), and the repeat found the passkey confirmation refused, so the package keeps the outcome unknown.
function keepAfterRefusedConfirmation(): KeptSwap {
  const kept: KeptSwap = {
    pair: PAIR,
    order: order(),
    text: PAYMENT_MAY_HAVE_BEEN_SENT,
    failure: failure('submit-unknown', 'TransactionConfirmationInvalid'),
    lost: true,
  };
  keepSwapPayment(SESSION, kept);
  return kept;
}

// The order of events: the submit got no answer and nothing else is known of it.
function keepLost(): KeptSwap {
  const kept: KeptSwap = {
    pair: PAIR,
    order: order(),
    text: PAYMENT_MAY_HAVE_BEEN_SENT,
    failure: failure('submit-unknown'),
    lost: true,
  };
  keepSwapPayment(SESSION, kept);
  return kept;
}

beforeEach(() => {
  jest.resetAllMocks();
  setOpenPasskey(SESSION);
  dropKeptSwapPayment(SESSION);
  // The tab has read the wallet's swap payments already (wallet-swap-bitcoin.test.ts covers that read): every account
  // read of these cases is one of the payment they follow.
  noteSwapPaymentsRead(SESSION);
});
afterEach(() => setOpenPasskey(undefined));

describe('Try again after a lost answer and a refused confirmation: wallet-api is asked for the outcome', () => {
  it('ends with "sent" when the lost attempt was queued', async () => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockResolvedValue({ txid: TXID });
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    expect(mockOutcome).toHaveBeenCalledWith('prepare-1');
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  // The payment was queued, then cancelled, and the cancellation is in a block: the outcome answers that for good.
  // Try again ends, the payment is kept no longer and the form is free again.
  it('ends with "nothing was sent" when the outcome answers PaymentCancelled, and is not offered again', async () => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockRejectedValue(apiAnswer(409, 'PaymentCancelled', 'This payment was cancelled.'));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: 'This payment was cancelled.' });
    expect(mockOutcome).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  // The payment was queued and sped up, and the faster version is in a block: DFX is paid.
  it('ends with "sent" when the outcome answers PaymentSpedUp, never with a payment to try again', async () => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockRejectedValue(apiAnswer(409, 'PaymentSpedUp'));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    expect(mockOutcome).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  it('names the faster version wallet-api names as the payment that is followed', async () => {
    const kept = keepAfterRefusedConfirmation();
    const faster = 'ef'.repeat(32);
    mockOutcome.mockRejectedValue(Object.assign(apiAnswer(409, 'PaymentSpedUp'), { replacedBy: faster }));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: faster });
  });

  // The stored outcome of the queued payment: the network refused it, or no node took it within 24 hours. wallet-api
  // had taken the payment, so the wallet's retry reads the answer against the payment's row (checkedSubmit of
  // passkey-submit.ts): with the row the payment was sent and is followed by it, and the result page reads its state.
  it.each([
    [422, 'BroadcastRejected', 'rejected'],
    [502, 'BroadcastFailed', 'failed'],
  ])('reads the outcome %s %s against the row of the payment, never with Try again', async (status, code, row) => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockRejectedValue(apiAnswer(status, code, 'Nothing left your wallet.'));
    mockReceiveAccount.mockResolvedValue({ outgoing: [{ txid: TXID, status: row }] });
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    expect(mockOutcome).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(keptSwapPayment(SESSION)).toBeUndefined();
    // The row does not say whether DFX is paid: the payment can still be confirmed, so it never reads "not sent".
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
  });

  // Without the row nothing is known of the payment: the signed payment stays kept, and no second one is paid.
  it.each([
    [422, 'BroadcastRejected'],
    [502, 'BroadcastFailed'],
  ])('keeps the payment when the outcome answers %s %s and its row cannot be read', async (status, code) => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockRejectedValue(apiAnswer(status, code, 'Nothing left your wallet.'));
    mockReceiveAccount.mockRejectedValue(new Error('offline'));
    await expect(resubmitBitcoinSwap(kept)).resolves.toMatchObject({
      kind: 'kept',
      kept: { text: PAYMENT_MAY_HAVE_BEEN_SENT, lost: true },
    });
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(keptSwapPayment(SESSION)).toMatchObject({ pair: PAIR, lost: true });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each([
    [409, 'PaymentNotSubmitted'],
    [410, 'PrepareExpired'],
    [404, 'PrepareNotFound'],
  ])('ends with "nothing was sent" when the outcome answers %s %s', async (statusCode, code) => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockRejectedValue(apiAnswer(statusCode, code));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'failed', text: `${code}.` });
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  it('stays kept while the outcome cannot be read, and ends with the first answer that names it', async () => {
    const kept = keepAfterRefusedConfirmation();
    mockOutcome.mockRejectedValueOnce(new Error('offline'));
    const again = await resubmitBitcoinSwap(kept);
    expect(again).toEqual({ kind: 'kept', kept });
    expect(keptSwapPayment(SESSION)).toEqual(kept);

    mockOutcome.mockRejectedValueOnce(apiAnswer(409, 'PaymentCancelled'));
    await expect(resubmitBitcoinSwap((again as { kept: KeptSwap }).kept)).resolves.toEqual({
      kind: 'failed',
      text: 'PaymentCancelled.',
    });
    expect(keptSwapPayment(SESSION)).toBeUndefined();
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});

describe('Try again after a lost answer: the same signed payment is submitted again', () => {
  it('passes the signed payment on as one whose outcome is unknown, and ends with "sent"', async () => {
    const kept = keepLost();
    mockSubmit.mockResolvedValue({ txid: TXID, alreadySubmitted: true });
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    const { prepared, signed } = kept.failure as ReturnType<typeof failure>;
    expect(mockSubmit).toHaveBeenCalledWith(prepared, signed, { outcomeUnknown: true });
    expect(mockOutcome).not.toHaveBeenCalled();
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  it.each([
    ['PaymentCancelled', { kind: 'failed', text: 'PaymentCancelled.' }],
    ['PaymentSpedUp', { kind: 'sent', paymentId: TXID }],
  ])('ends when the submit is refused with %s', async (code, result) => {
    const kept = keepLost();
    mockSubmit.mockRejectedValue(failure('submit-refused', code));
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual(result);
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  // wallet-api's stored state of the payment's row, answered to the repeat: the network refused the payment, or no
  // node took it. wallet-api had taken the payment, so the answer is read against its row (checkedSubmit): with the
  // row the payment was sent and the result page reads its state; without it the signed payment stays kept.
  it.each([
    ['BroadcastRejected', 'rejected'],
    ['BroadcastFailed', 'failed'],
  ])('reads a submit refused with %s against the row of the payment', async (code, row) => {
    const kept = keepLost();
    mockSubmit.mockRejectedValue(failure('submit-refused', code));
    mockReceiveAccount.mockResolvedValue({ outgoing: [{ txid: TXID, status: row }] });
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'sent', paymentId: TXID });
    expect(keptSwapPayment(SESSION)).toBeUndefined();
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('unknown');
  });

  it.each(['BroadcastRejected', 'BroadcastFailed'])(
    'keeps the payment when the submit is refused with %s and its row is not listed',
    async (code) => {
      const kept = keepLost();
      mockSubmit.mockRejectedValue(failure('submit-refused', code));
      mockReceiveAccount.mockResolvedValue({ outgoing: [] });
      await expect(resubmitBitcoinSwap(kept)).resolves.toMatchObject({
        kind: 'kept',
        kept: { text: PAYMENT_MAY_HAVE_BEEN_SENT, lost: true },
      });
      expect(keptSwapPayment(SESSION)).toMatchObject({ pair: PAIR, lost: true });
      expect(mockSend).not.toHaveBeenCalled();
    },
  );

  // The whole way of a followed payment with the real read of wallet-api's account: the repeat was refused with a code
  // that speaks of that attempt alone, the payment is followed by its txid, a read wallet-api does not answer is told
  // apart from a row that is missing, and the row of the payment replaced by its faster version (no `currentTxid`:
  // bitcoinSpeedUp is off) releases it.
  it('follows the payment after a later refusal, through a failed read, to its end as its faster version', async () => {
    const kept = keepLost();
    mockSubmit.mockRejectedValue(failure('submit-refused', 'SomeLaterCode'));
    const followed = { ...kept, text: 'SomeLaterCode.', follow: TXID };
    await expect(resubmitBitcoinSwap(kept)).resolves.toEqual({ kind: 'followed', kept: followed });

    const offline = new Error('offline');
    mockReceiveAccount.mockRejectedValueOnce(offline);
    await expect(bitcoinSwapStatus(TXID)).rejects.toBe(offline);
    expect(keptSwapPayment(SESSION)).toEqual(followed);

    // wallet-api answers and lists no such payment: it is asked for the stored outcome of the prepared payment, and
    // has it queued.
    mockReceiveAccount.mockResolvedValueOnce({ outgoing: [] });
    mockOutcome.mockResolvedValueOnce({ txid: TXID });
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('sent');
    expect(mockOutcome).toHaveBeenCalledWith('prepare-1');
    expect(keptSwapPayment(SESSION)).toEqual(followed);

    // While it is followed nothing is prepared, signed or submitted.
    await expect(payBitcoinSwap(PAIR, order({ id: 6 }))).resolves.toEqual({ kind: 'followed', kept: followed });
    await expect(resubmitBitcoinSwap(followed)).resolves.toEqual({ kind: 'followed', kept: followed });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    mockReceiveAccount.mockResolvedValueOnce({ outgoing: [{ txid: TXID, status: 'replaced' }] });
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('confirmed');
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });

  it('reads the unresolved payment of the account as the row of the followed payment', async () => {
    const kept = keepLost();
    mockSubmit.mockRejectedValue(failure('submit-refused', 'SomeLaterCode'));
    await resubmitBitcoinSwap(kept);
    mockReceiveAccount.mockResolvedValueOnce({
      outgoing: [],
      unresolvedPayment: { txid: TXID, status: 'broadcast', cancellation: { state: 'cancelled' } },
    });
    await expect(bitcoinSwapStatus(TXID)).resolves.toBe('notSent');
    expect(keptSwapPayment(SESSION)).toBeUndefined();
  });
});
