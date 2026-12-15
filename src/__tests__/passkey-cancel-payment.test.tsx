const mockGetConfig = jest.fn();
const mockReceiveAccount = jest.fn();
const mockPrepare = jest.fn();
const mockSend = jest.fn();
const mockSubmit = jest.fn();
const mockRelease = jest.fn();
const mockFees = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));
// The wallet client of the page. cancelPayment behaves as @dfx.swiss/wallet's BitcoinSend.cancelPayment: prepare
// (wallet-api, checked on the device), confirm, then sign and submit; a declined confirm releases the prepared
// cancellation and throws `send-cancelled`, a throwing confirm releases it and throws that error, a failed submit
// throws a BitcoinSubmitError-like error.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    bitcoinSend: () => ({
      receiveAccount: mockReceiveAccount,
      fees: mockFees,
      cancelPayment: async (txid: string, confirm: (prepared: unknown) => Promise<boolean>) => {
        const prepared = (await mockPrepare(txid)) as { prepare: { prepareId: string } };
        let confirmed: boolean;
        try {
          confirmed = await confirm(prepared);
        } catch (error) {
          await mockRelease(prepared.prepare.prepareId);
          throw error;
        }
        if (!confirmed) {
          await mockRelease(prepared.prepare.prepareId);
          throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        }
        return mockSend(prepared);
      },
      submit: mockSubmit,
      cancel: mockRelease,
    }),
  }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));

import { ApiException } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { RawTx } from '@scure/btc-signer';
import { sha256x2 } from '@scure/btc-signer/utils';
import {
  CANCEL_CONFIRM,
  CANCEL_EXPIRED,
  CANCEL_KEEP,
  CANCEL_MAY_BE_SENT,
  CANCEL_NEW_FEE_LABEL,
  CANCEL_NOT_SENT,
  CANCEL_PAID_FEE_LABEL,
  CANCEL_PREPARING,
  CANCEL_REFUND_LABEL,
  CANCEL_RETRY,
  CANCEL_REVIEW_TITLE,
  CANCEL_SENDING,
  CANCEL_SENT,
} from '../components/home/wallet/passkey-cancel-payment';
import {
  PASSKEY_ERROR_CANCEL_CONFIRMED,
  PASSKEY_ERROR_CANCEL_MISMATCH,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_NOT_SENT,
  WALLET_API_ERROR_TEXTS,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import { CANCEL_PAYMENT } from '../components/home/wallet/passkey-outgoing';
import { CANCEL_PAYMENT_UNPROVEN, FEE_RATE_TOO_HIGH } from '../components/home/wallet/passkey-send-review';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTxDetail, { CANCELLATION_TEXTS } from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const TXID = 'a'.repeat(64);
const flags = FeatureFlags as { walletBitcoinCancel: boolean };
const initial = flags.walletBitcoinCancel;

function open(): void {
  setOpenPasskey({
    token: 'wallet-token',
    credentialId: 'cred',
    keys: { wipe: jest.fn() } as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest',
  });
}

function payment(change: Record<string, unknown> = {}) {
  return {
    txid: TXID,
    prepareId: 'prep',
    status: 'broadcast',
    amount: 40_000,
    fee: 282,
    destination: 'bcrt1qdestination',
    createdAt: '2026-12-08T00:00:00.000Z',
    broadcastAt: '2026-12-08T00:00:01.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    ...change,
  };
}

// The account answer: the payment in the chain view (unconfirmed) and in wallet-api's outgoing list.
function account(row = payment()) {
  return {
    history: [
      { txid: TXID, confirmed: false, height: null, time: null, netAmount: -40_282, fee: 282, direction: 'outgoing' },
    ],
    historyComplete: true,
    outgoing: [row],
  };
}

// The replacement as the SDK decodes it: one own input, one P2WPKH output back to the wallet (110 vB), fee 392 sats.
// At the fast rate of 3 sat/vB the device allows at most 3 × (110 + 43) + 110 = 569 sats (checkCancelFee); the
// payment's reported fee of 282 sats allows less: max(282 + 11, ⌊282 × 110 ÷ 109⌋ + 1) + 110 = 403.
const REFUND_ADDRESS = `bcrt1q${'r'.repeat(38)}`;
const INPUT = { txid: 'c'.repeat(64), vout: 1 };
function prepared(fee: number, change: Record<string, unknown> = {}) {
  return {
    blockchain: 'BitcoinRegtest',
    prepare: { prepareId: 'cancel-prep', replacesTxid: TXID, refund: 100_000 - fee, fee, originalFee: 282, ...change },
    summary: {
      inputs: [{ ...INPUT, amount: BigInt(100_000) }],
      outputs: [{ address: REFUND_ADDRESS }],
      fee: BigInt(fee),
    },
  };
}

// The signed payment wallet-api sends with the prepared cancellation (DFXswiss/wallet-api#173): it spends INPUT, pays
// 40 000 sats and the change and `fee` sats of fee; the prepared cancellation names its txid.
function signedPayment(fee: number) {
  const tx = {
    version: 2,
    segwitFlag: true,
    inputs: [
      {
        txid: Uint8Array.from(Buffer.from(INPUT.txid, 'hex')),
        index: INPUT.vout,
        finalScriptSig: new Uint8Array(),
        sequence: 0xfffffffd,
      },
    ],
    outputs: [
      { amount: BigInt(40_000), script: Uint8Array.from([0x00, 0x14, ...Array<number>(20).fill(1)]) },
      { amount: BigInt(60_000 - fee), script: Uint8Array.from([0x00, 0x14, ...Array<number>(20).fill(2)]) },
    ],
    witnesses: [[new Uint8Array(72).fill(0x30), new Uint8Array(33).fill(0x02)]],
    lockTime: 0,
  };
  const stripped = RawTx.encode({ ...tx, segwitFlag: false, witnesses: undefined });
  return {
    replacesTxid: Buffer.from(sha256x2(stripped).reverse()).toString('hex'),
    originalFee: fee,
    originalTransaction: Buffer.from(RawTx.encode(tx)).toString('hex'),
  };
}
const PREPARED = prepared(392);
const FEES = { rates: { fast: 3, normal: 2, slow: 1 } };
const SIGNED = { txid: 'b'.repeat(64), hex: '00' };
const PENDING = payment({
  cancellable: false,
  cancellation: { txid: 'b'.repeat(64), state: 'pending', fee: 392, refund: 99_608, reason: null },
});

// A BitcoinSubmitError as @dfx.swiss/wallet throws it after signing.
function submitError(code: 'submit-unknown' | 'submit-refused', refusal?: Record<string, unknown>) {
  return Object.assign(new Error(code), { code, prepared: PREPARED, signed: SIGNED, refusal });
}

async function settle(): Promise<void> {
  await act(async () => undefined);
  await act(async () => undefined);
}

async function renderPage() {
  const view = render(<PasskeyTxDetail id={TXID} onBack={jest.fn()} onUnknown={jest.fn()} />);
  await settle();
  return view;
}

async function openReview(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
  await settle();
}

beforeEach(() => {
  jest.clearAllMocks();
  flags.walletBitcoinCancel = true;
  open();
  mockGetConfig.mockResolvedValue({ families: { bitcoin: true } });
  mockReceiveAccount.mockResolvedValue(account());
  mockPrepare.mockResolvedValue(PREPARED);
  mockSend.mockResolvedValue({ txid: SIGNED.txid, prepareId: 'cancel-prep', alreadySubmitted: false });
  mockSubmit.mockResolvedValue({ txid: SIGNED.txid, prepareId: 'cancel-prep', alreadySubmitted: true });
  mockRelease.mockResolvedValue(undefined);
  mockFees.mockResolvedValue(FEES);
});

afterAll(() => {
  flags.walletBitcoinCancel = initial;
});

describe('Cancel payment on the transaction page', () => {
  it('shows the refund and the fees wallet-api prepared, then lets the device sign and submit', async () => {
    let prepare: (value: unknown) => void = () => undefined;
    mockPrepare.mockReturnValueOnce(new Promise((done) => (prepare = done)));
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    expect(screen.getByRole('heading', { name: CANCEL_REVIEW_TITLE })).toBeInTheDocument();
    expect(screen.getByText(CANCEL_PREPARING)).toHaveAttribute('role', 'status');
    await act(async () => prepare(PREPARED));
    expect(mockPrepare).toHaveBeenCalledWith(TXID);
    const value = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(value(CANCEL_REFUND_LABEL)).toHaveTextContent('0.00099608 BTC');
    expect(value(CANCEL_NEW_FEE_LABEL)).toHaveTextContent('0.00000392 BTC');
    // Without the signed payment the fee of the cancelled payment is wallet-api's figure only: not shown.
    expect(within(screen.getByTestId('passkey-cancel-payment')).getAllByRole('definition')).toHaveLength(2);
    expect(screen.queryByText(CANCEL_PAID_FEE_LABEL)).not.toBeInTheDocument();

    // wallet-api reports the replacement as pending after the submit; the page reloads its answer.
    mockReceiveAccount.mockResolvedValue(account(PENDING));
    let sent: (value: unknown) => void = () => undefined;
    mockSend.mockReturnValueOnce(new Promise((done) => (sent = done)));
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    expect(screen.getByText(CANCEL_SENDING)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_CONFIRM })).not.toBeInTheDocument();
    // The submit was made before its answer is given.
    await act(async () => undefined);
    expect(mockSend).toHaveBeenCalledWith(PREPARED);
    await act(async () => sent({ txid: SIGNED.txid }));
    await settle();
    expect(mockRelease).not.toHaveBeenCalled();
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.pending);
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
  });

  it('Keep payment closes the review at once and releases the prepared cancellation', async () => {
    await renderPage();
    // The review never starts by itself: the page shows Cancel payment, and the review opens on it.
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    expect(mockPrepare).not.toHaveBeenCalled();
    await openReview();
    expect(screen.getByRole('button', { name: CANCEL_KEEP })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_KEEP }));
    // Closed before the release is answered, so nothing can confirm it any more.
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSend).not.toHaveBeenCalled();
    // Focus comes back to Cancel payment, not to the page body.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CANCEL_PAYMENT }));
  });

  it('reads wallet-api again when the review closes, and prepares anew before a held release is answered', async () => {
    let released: () => void = () => undefined;
    mockRelease.mockReturnValueOnce(new Promise<void>((done) => (released = done)));
    await renderPage();
    await openReview();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: CANCEL_KEEP }));
    await settle();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    // The release of the kept one is not answered yet; wallet-api ends that one itself on the new prepare.
    mockPrepare.mockResolvedValueOnce({ ...PREPARED, prepare: { ...PREPARED.prepare, prepareId: 'cancel-prep-2' } });
    await openReview();
    expect(mockPrepare).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: CANCEL_CONFIRM })).toBeInTheDocument();
    await act(async () => released());

    // A submit without an answer queued the cancellation after all: closing reads that, and Cancel payment is gone.
    mockSend.mockRejectedValueOnce(submitError('submit-unknown'));
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    mockReceiveAccount.mockResolvedValue(account(PENDING));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.pending);
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('offers no Cancel payment from the answer before a sent cancellation while the reload is on its way', async () => {
    await renderPage();
    await openReview();
    let reloaded: (value: unknown) => void = () => undefined;
    mockReceiveAccount.mockReturnValueOnce(new Promise((done) => (reloaded = done)));
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    await act(async () => reloaded(account(PENDING)));
    await settle();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.pending);
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
  });

  it('puts focus on the heading when the closed review leaves no Cancel payment', async () => {
    mockPrepare.mockRejectedValueOnce(
      new ApiException(409, 'PaymentConfirmed', 'PaymentConfirmed', undefined, false, undefined, 'x'),
    );
    await renderPage();
    await openReview();
    mockReceiveAccount.mockResolvedValue(account(payment({ cancellable: false })));
    flags.walletBitcoinCancel = false;
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('leaving the page releases a cancellation in review, and one that arrives after it was left', async () => {
    const view = await renderPage();
    await openReview();
    expect(screen.getByRole('button', { name: CANCEL_CONFIRM })).toBeInTheDocument();
    view.unmount();
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');

    mockRelease.mockClear();
    let prepare: (value: unknown) => void = () => undefined;
    mockPrepare.mockReturnValueOnce(new Promise((done) => (prepare = done)));
    const again = await renderPage();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    again.unmount();
    await act(async () => prepare(PREPARED));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('a confirmed cancellation whose submit answers after the page was left reloads nothing', async () => {
    let sent: (value: unknown) => void = () => undefined;
    mockSend.mockReturnValueOnce(new Promise((done) => (sent = done)));
    const view = await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    // The submit is in flight when the page is left.
    await act(async () => undefined);
    expect(mockSend).toHaveBeenCalledWith(PREPARED);
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => sent({ txid: SIGNED.txid }));
    await settle();
    // The submitted cancellation is not released, and the left page does not reload wallet-api's answer.
    expect(mockRelease).not.toHaveBeenCalled();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CANCEL_SENT)).not.toBeInTheDocument();
  });

  it('shows wallet-api’s refusal and the device’s own refusal in the words of the wallet', async () => {
    mockPrepare.mockRejectedValueOnce(
      new ApiException(409, 'PaymentConfirmed', 'PaymentConfirmed', undefined, false, undefined, 'x'),
    );
    await renderPage();
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_CONFIRMED);
    expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    await settle();

    // The SDK refuses a replacement that does not pay back to this wallet (and releases it itself).
    mockPrepare.mockRejectedValueOnce(Object.assign(new Error('mismatch'), { code: 'cancel-mismatch' }));
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_MISMATCH);
    expect(mockSend).not.toHaveBeenCalled();
  });

  // SEC-276: the device bounds the replacement's fee by the higher of the fast limit and the replacement limit of the
  // payment it replaces (checkCancelFee).
  it('refuses a replacement fee above the device’s limit before it is shown, and releases it', async () => {
    mockPrepare.mockResolvedValueOnce(prepared(570));
    await renderPage();
    await openReview();
    expect(mockFees).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(FEE_RATE_TOO_HIGH);
    expect(screen.queryByText(CANCEL_NEW_FEE_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_CONFIRM })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settle();

    // The highest fee inside the limit is shown and can be confirmed.
    mockPrepare.mockResolvedValueOnce(prepared(569));
    await openReview();
    expect(screen.getByText(CANCEL_NEW_FEE_LABEL, { selector: 'dt' }).nextElementSibling).toHaveTextContent(
      '0.00000569 BTC',
    );
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(mockSend).toHaveBeenCalledWith(prepared(569));
  });

  it('cancels a payment sent far above Fast and shows the fee it paid, proven from the signed payment', async () => {
    // Sent at 50 sat/vB (7050 sats over 141 vB) while Fast is 3: wallet-api asks 7050 + 11 = 7061 for the replacement.
    const sent = signedPayment(7050);
    mockPrepare.mockResolvedValueOnce(prepared(7061, sent));
    await renderPage();
    await openReview();
    const value = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(value(CANCEL_NEW_FEE_LABEL)).toHaveTextContent('0.00007061 BTC');
    expect(value(CANCEL_PAID_FEE_LABEL)).toHaveTextContent('0.0000705 BTC');
    expect(within(screen.getByTestId('passkey-cancel-payment')).getAllByRole('definition')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    // The row stays while the cancellation is sent.
    expect(value(CANCEL_PAID_FEE_LABEL)).toHaveTextContent('0.0000705 BTC');
    await settle();
    expect(mockSend).toHaveBeenCalledWith(prepared(7061, sent));
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
  });

  it('refuses a cancellation whose signed payment does not prove the payment, and releases it', async () => {
    // wallet-api reports a higher fee for the payment than its signed transaction pays.
    mockPrepare.mockResolvedValueOnce(prepared(7061, { ...signedPayment(7050), originalFee: 9000 }));
    await renderPage();
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_PAYMENT_UNPROVEN);
    expect(screen.queryByText(CANCEL_NEW_FEE_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_CONFIRM })).not.toBeInTheDocument();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('refuses the replacement when the fee rates cannot be read, and releases it', async () => {
    mockFees.mockRejectedValueOnce(
      new ApiException(503, 'FeeEstimatesUnavailable', 'FeeEstimatesUnavailable', undefined, true, undefined, 'x'),
    );
    await renderPage();
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(WALLET_API_ERROR_TEXTS.FeeEstimatesUnavailable as string);
    expect(screen.queryByRole('button', { name: CANCEL_CONFIRM })).not.toBeInTheDocument();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('keeps a signed cancellation whose submit got no answer and submits that same one again', async () => {
    mockSend.mockRejectedValueOnce(submitError('submit-unknown'));
    mockReceiveAccount.mockResolvedValueOnce(account()).mockResolvedValue(account(PENDING));
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_MAY_BE_SENT);

    // A second failure without an answer keeps it again; then it goes through.
    mockSubmit.mockRejectedValueOnce(submitError('submit-unknown'));
    fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenLastCalledWith(PREPARED, SIGNED, { outcomeUnknown: true });
    expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_MAY_BE_SENT);
    fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockPrepare).toHaveBeenCalledTimes(1);
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['PrepareExpired', { statusCode: 410, code: 'PrepareExpired', retryable: false }, CANCEL_EXPIRED],
    ['PrepareNotFound', { statusCode: 404, code: 'PrepareNotFound', retryable: false }, CANCEL_EXPIRED],
    ['BroadcastRejected', { statusCode: 422, code: 'BroadcastRejected', retryable: false }, CANCEL_NOT_SENT],
    [
      'CancelPending',
      { statusCode: 409, code: 'CancelPending', retryable: false },
      WALLET_API_ERROR_TEXTS.CancelPending,
    ],
  ])('answers a submit refused with %s in the words of the cancellation', async (_code, refusal, text) => {
    mockSend.mockRejectedValueOnce(submitError('submit-refused', refusal));
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(text);
  });

  it('offers Try again after a refused submit only where wallet-api calls it retryable', async () => {
    mockSend.mockRejectedValueOnce(submitError('submit-refused', { retryable: false }));
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    // The payment is sent: the text speaks of the cancellation, never asks to send the payment again.
    expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_NOT_SENT);
    expect(screen.getByRole('alert')).not.toHaveTextContent(PASSKEY_ERROR_NOT_SENT);
    expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settle();

    mockSend.mockRejectedValueOnce(submitError('submit-refused', { retryable: true }));
    mockSubmit.mockRejectedValueOnce(new Error('boom'));
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenLastCalledWith(PREPARED, SIGNED, { outcomeUnknown: false });
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_FALLBACK);
    expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
  });

  it.each<[string, Record<string, unknown>]>([
    ['pending', { state: 'pending' }],
    ['cancelled', { state: 'cancelled' }],
    ['confirmedFirst', { state: 'confirmedFirst' }],
    ['failed', { state: 'failed' }],
  ])('shows wallet-api’s state %s of the cancellation', async (state, change) => {
    mockReceiveAccount.mockResolvedValue(
      account(
        payment({
          status: state === 'cancelled' ? 'replaced' : state === 'confirmedFirst' ? 'confirmed' : 'broadcast',
          cancellable: state === 'failed',
          cancellation: { txid: 'b'.repeat(64), fee: 392, refund: 99_608, reason: null, ...change },
        }),
      ),
    );
    await renderPage();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(
      CANCELLATION_TEXTS[state as keyof typeof CANCELLATION_TEXTS].replace('{{amount}}', '0.00099608 BTC'),
    );
    expect(screen.queryAllByRole('button', { name: CANCEL_PAYMENT })).toHaveLength(state === 'failed' ? 1 : 0);
  });

  it('offers nothing with the switch off', async () => {
    flags.walletBitcoinCancel = false;
    await renderPage();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('offers no Cancel payment when wallet-api says the payment cannot be cancelled', async () => {
    mockReceiveAccount.mockResolvedValue(account(payment({ cancellable: false })));
    await renderPage();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('shows a cancelled payment that is no longer in the chain view as cancelled', async () => {
    mockReceiveAccount.mockResolvedValue({
      history: [],
      historyComplete: true,
      outgoing: [
        payment({
          status: 'replaced',
          cancellable: false,
          cancellation: { txid: 'b'.repeat(64), state: 'cancelled', fee: 392, refund: 99_608, reason: null },
        }),
      ],
    });
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cancelled');
    expect(screen.getByText('Status', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Cancelled');
    // It will never be in a block: its date is when it was made.
    const date = screen.getByText('Date', { selector: 'dt' }).nextElementSibling;
    expect(date).not.toHaveTextContent('Not yet in a block');
    expect(date).toHaveTextContent('2026');
    // A finished payment: its amount is not marked as pending.
    expect(screen.getByText('-0.00040282 BTC', { selector: 'p' })).not.toHaveClass('text-[#8A5A00]');
  });
});

describe('the texts of Cancel payment', () => {
  const CODES = [
    'PaymentNotFound',
    'PaymentConfirmed',
    'PaymentNotBroadcast',
    'PaymentNotCancellable',
    'CancelPending',
    'PaymentHasDescendants',
    'CancelNotAffordable',
    'PaymentCancelled',
  ];

  it('has a text for every code of the cancellation', () => {
    for (const code of CODES) expect(WALLET_API_ERROR_TEXTS[code]).toEqual(expect.any(String));
    expect(WALLET_PACKAGE_ERROR_TEXTS['cancel-mismatch']).toBe(PASSKEY_ERROR_CANCEL_MISMATCH);
  });

  it('translates every text of Cancel payment into German, French and Italian', () => {
    const texts = [
      CANCEL_PAYMENT,
      CANCEL_REVIEW_TITLE,
      CANCEL_PREPARING,
      CANCEL_SENDING,
      CANCEL_SENT,
      CANCEL_MAY_BE_SENT,
      CANCEL_NOT_SENT,
      CANCEL_EXPIRED,
      CANCEL_CONFIRM,
      CANCEL_KEEP,
      CANCEL_RETRY,
      CANCEL_REFUND_LABEL,
      CANCEL_NEW_FEE_LABEL,
      CANCEL_PAID_FEE_LABEL,
      CANCEL_PAYMENT_UNPROVEN,
      FEE_RATE_TOO_HIGH,
      'Cancelled',
      'Cancelling…',
      ...Object.values(CANCELLATION_TEXTS),
      ...CODES.map((code) => WALLET_API_ERROR_TEXTS[code] as string),
      PASSKEY_ERROR_CANCEL_MISMATCH,
    ];
    for (const translation of [de, fr, italian]) {
      const home = translation['screens/home'] as Record<string, string>;
      for (const text of texts) expect([text, home[text]]).toEqual([text, expect.any(String)]);
    }
    expect((de['screens/home'] as Record<string, string>)[CANCEL_PAYMENT]).toBe('Zahlung stornieren');
    // French addresses the user with vous, like the rest of the wallet.
    for (const text of texts)
      expect((fr['screens/home'] as Record<string, string>)[text]).not.toMatch(/\b(ton|ta|tes|toi)\b/);
  });
});
