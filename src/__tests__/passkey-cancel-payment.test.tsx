const mockGetConfig = jest.fn();
const mockReceiveAccount = jest.fn();
const mockPrepare = jest.fn();
const mockSend = jest.fn();
const mockSubmit = jest.fn();
const mockRelease = jest.fn();
const mockFees = jest.fn();
const mockOutcome = jest.fn();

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
      outcome: mockOutcome,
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
import {
  CANCEL_CHANGED,
  CANCEL_CONFIRM,
  CANCEL_EXPIRED,
  CANCEL_KEEP,
  CANCEL_MAY_BE_SENT,
  CANCEL_NEW_FEE_LABEL,
  CANCEL_NOT_SENT,
  CANCEL_REFUSED_AFTER_SENT,
  CANCEL_PAID_FEE_LABEL,
  CANCEL_PAGE_BODY,
  CANCEL_PREPARED_AGAIN,
  CANCEL_PREPARING,
  CANCEL_REFUND_LABEL,
  CANCEL_RETRY,
  CANCEL_REVIEW_TITLE,
  CANCEL_SENDING,
  CANCEL_SENT,
  CANCEL_SPED_UP_HERE,
  liveVersionOf,
} from '../components/home/wallet/passkey-cancel-payment';
import {
  PASSKEY_ERROR_ALREADY_SENT,
  PASSKEY_ERROR_CANCEL_CONFIRMED,
  PASSKEY_ERROR_CANCEL_MISMATCH,
  PASSKEY_ERROR_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_CONFIRMATION_FAILED,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_NOT_SENT,
  WALLET_API_ERROR_TEXTS,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { LOST_LIVE_EVENT, publishLiveVersion } from '../components/home/wallet/passkey-live';
import { confirmTransactionWithPasskey } from '../components/home/wallet/passkey-transaction-gate';
import { CANCEL_PAYMENT } from '../components/home/wallet/passkey-outgoing';
import { FEE_RATE_TOO_HIGH } from '../components/home/wallet/passkey-send-review';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { followWalletConfig } from '../components/home/wallet/passkey-speed-up-state';
import PasskeyTxDetail, { CANCELLATION_TEXTS, TX_LOAD_ERROR } from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const TXID = 'a'.repeat(64);
const flags = FeatureFlags as { walletBitcoinCancel: boolean };
const initial = flags.walletBitcoinCancel;

const refusedBegin = (): Promise<never> =>
  Promise.reject(Object.assign(new Error('PrepareExpired'), { statusCode: 410, code: 'PrepareExpired' }));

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
// `replaced` is the payment the SDK proved from the signed payment wallet-api sends (DFXswiss/wallet-api#173): its fee
// and the lower bound of its vsize; without it the cancellation is in the interim mode.
function prepared(fee: number, change: Record<string, unknown> = {}, replaced?: { fee: bigint; vsize: number }) {
  return {
    blockchain: 'BitcoinRegtest',
    prepare: { prepareId: 'cancel-prep', replacesTxid: TXID, refund: 100_000 - fee, fee, originalFee: 282, ...change },
    summary: {
      inputs: [{ ...INPUT, amount: BigInt(100_000) }],
      outputs: [{ address: REFUND_ADDRESS }],
      fee: BigInt(fee),
    },
    ...(replaced ? { replaced } : {}),
  };
}

// The payment of 40 000 sats and its change, paid from INPUT with `fee` sats of fee, as the SDK proved it: one input,
// two P2WPKH outputs, 140 vB with 68-byte signatures.
function provenPayment(fee: number) {
  return { fee: BigInt(fee), vsize: 140 };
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

async function renderPage(id = TXID) {
  const view = render(<PasskeyTxDetail id={id} onBack={jest.fn()} onUnknown={jest.fn()} />);
  await settle();
  return view;
}

async function openReview(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
  await settle();
}

// Every network wallet-api offers (`networks` of GET /v1/wallet/config), as develop's mocks give them: the transaction
// page shows nothing of a Bitcoin chain wallet-api does not offer.
const NETWORKS_ALL = {
  Bitcoin: true,
  BitcoinMutinynet: true,
  BitcoinTestnet4: true,
  BitcoinRegtest: true,
  Spark: true,
  Lightning: true,
  Ethereum: true,
  Waystone: true,
};

beforeEach(() => {
  jest.clearAllMocks();
  flags.walletBitcoinCancel = true;
  open();
  mockGetConfig.mockResolvedValue({
    networks: {
      Bitcoin: true,
      BitcoinMutinynet: true,
      BitcoinTestnet4: true,
      BitcoinRegtest: true,
      Spark: true,
      Lightning: true,
      Ethereum: true,
      Waystone: true,
    },
    families: { bitcoin: true },
  });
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
  // With wallet-api's switch bitcoinSpeedUp on, the button shows only from an answer read after the review closed. A
  // live event while that reload is still on its way starts a read of its own; when that read fails, the page keeps the
  // answer of before the review, and its button stays hidden until a read succeeds. With the switch off the page offers
  // it as develop does (passkey-cancel-unchanged.test.tsx).
  it.each([
    ['Keep payment', CANCEL_KEEP],
    ['a sent cancellation', CANCEL_CONFIRM],
  ])(
    'offers no Cancel payment from the answer of before the review after %s, while a live read failed (switch on)',
    async (_case, button) => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: true },
      });
      await renderPage();
      await openReview();
      // The reload after the close stays on its way.
      mockReceiveAccount.mockReturnValueOnce(new Promise(() => undefined));
      fireEvent.click(screen.getByRole('button', { name: button }));
      await settle();
      await settle();
      mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
      await act(async () => publishLiveVersion());
      await settle();
      await settle();
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
      // A read that succeeds shows what wallet-api offers now.
      await act(async () => publishLiveVersion());
      await settle();
      await settle();
      expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
    },
  );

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

  it('takes the sentence of a sent cancellation away once wallet-api names it refused', async () => {
    await renderPage();
    await openReview();
    mockReceiveAccount.mockResolvedValue(account(PENDING));
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();

    mockReceiveAccount.mockResolvedValue(
      account(
        payment({
          cancellation: { txid: 'b'.repeat(64), state: 'failed', fee: 392, refund: 99_608, reason: null },
        }),
      ),
    );
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.failed);
    expect(screen.queryByText(CANCEL_SENT)).not.toBeInTheDocument();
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

  describe("after a speed-up (wallet-api's bitcoinSpeedUp, wallet-api#172)", () => {
    const LIVE = 'c'.repeat(64);
    const NEWER = 'd'.repeat(64);
    const spedUp = (currentTxid: string) => account(payment({ currentTxid }));
    afterEach(() => {
      // The page is still mounted here (this hook runs before the cleanup of the rendered page): its re-render is an act.
      act(() => followWalletConfig(undefined));
    });

    it('cancels the live version, and after a refusal that names a newer one reloads and cancels that one', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: true },
      });
      mockReceiveAccount.mockResolvedValue(spedUp(LIVE));
      await renderPage();
      // wallet-api's page data is out of date: a newer speed-up replaced the live version meanwhile.
      mockPrepare.mockRejectedValueOnce(
        Object.assign(new ApiException(409, 'PaymentSpedUp', 'PaymentSpedUp', undefined, false, undefined, 'x'), {
          replacedBy: NEWER,
        }),
      );
      mockReceiveAccount.mockResolvedValue(spedUp(NEWER));
      const reads = mockReceiveAccount.mock.calls.length;
      await openReview();
      expect(mockPrepare).toHaveBeenLastCalledWith(LIVE);
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await settle();
      await openReview();
      expect(mockPrepare).toHaveBeenLastCalledWith(NEWER);
    });

    it('reloads on any refusal that names the live version, on the error, its refusal or its cause', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: true },
      });
      mockReceiveAccount.mockResolvedValue(spedUp(LIVE));
      await renderPage();
      for (const error of [
        Object.assign(new Error('stale'), { code: 'SomethingElse', replacedBy: NEWER }),
        submitError('submit-refused', { code: 'SomethingElse', replacedBy: NEWER }),
        Object.assign(new Error('stale'), { cause: { replacedBy: NEWER } }),
      ]) {
        mockPrepare.mockRejectedValueOnce(error);
        const reads = mockReceiveAccount.mock.calls.length;
        await openReview();
        expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await settle();
      }
      // A refusal with a code of its own and without a transaction ID in `replacedBy` (none, or a number) does not reload.
      for (const error of [
        Object.assign(new Error('other'), { code: 'SomethingElse' }),
        Object.assign(new Error('other'), { code: 'SomethingElse', replacedBy: 7 }),
      ]) {
        mockPrepare.mockRejectedValueOnce(error);
        const reads = mockReceiveAccount.mock.calls.length;
        await openReview();
        expect(mockReceiveAccount.mock.calls.length).toBe(reads);
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await settle();
      }
    });

    it("cancels the payment's own txid for a row without a live version (wallet-api's switch off), as before", async () => {
      for (const features of [{ bitcoinSpeedUp: false }, undefined]) {
        mockGetConfig.mockResolvedValue({
          networks: NETWORKS_ALL,
          families: { bitcoin: true },
          ...(features ? { features } : {}),
        });
        mockReceiveAccount.mockResolvedValue(account(payment()));
        const view = await renderPage();
        await openReview();
        expect(mockPrepare).toHaveBeenLastCalledWith(TXID);
        view.unmount();
        await settle();
      }
    });

    // wallet-api's switch off after a speed-up: the rows carry no `currentTxid`, and the cancel route answers the
    // payment's own txid with PaymentSpedUp. A wallet-api that passes `replacedBy` through (wallet-api develop, since
    // DFXswiss/wallet-api#204) names the live version, and the next click cancels it; a wallet-api before #204 dropped
    // it (below).
    const spedUpRefusal = (replacedBy?: string) =>
      Object.assign(
        new ApiException(409, 'PaymentSpedUp', 'PaymentSpedUp', undefined, false, undefined, 'x'),
        replacedBy ? { replacedBy } : {},
      );
    const reopen = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await settle();
      await openReview();
    };

    it('cancels the version a refusal names when the answer read again names none (switch off)', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: false },
      });
      mockReceiveAccount.mockResolvedValue(account(payment()));
      await renderPage();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal(LIVE));
      const reads = mockReceiveAccount.mock.calls.length;
      await openReview();
      expect(mockPrepare).toHaveBeenLastCalledWith(TXID);
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
      // Nothing is requested without the click.
      expect(mockPrepare).toHaveBeenCalledTimes(1);
      await reopen();
      expect(mockPrepare).toHaveBeenCalledTimes(2);
      expect(mockPrepare).toHaveBeenLastCalledWith(LIVE);
    });

    it('cancels the newer live version the answer read again names, not the one of the refusal', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: true },
      });
      mockReceiveAccount.mockResolvedValue(account(payment()));
      await renderPage();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal(LIVE));
      mockReceiveAccount.mockResolvedValue(spedUp(NEWER));
      await openReview();
      await reopen();
      expect(mockPrepare).toHaveBeenLastCalledWith(NEWER);
    });

    it('follows one named version per refusal, and only on the click: no loop', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: false },
      });
      mockReceiveAccount.mockResolvedValue(account(payment()));
      await renderPage();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal(LIVE)).mockRejectedValueOnce(spedUpRefusal(NEWER));
      await openReview();
      await reopen();
      expect(mockPrepare).toHaveBeenLastCalledWith(LIVE);
      await settle();
      expect(mockPrepare).toHaveBeenCalledTimes(2);
      await reopen();
      expect(mockPrepare).toHaveBeenCalledTimes(3);
      expect(mockPrepare).toHaveBeenLastCalledWith(NEWER);
    });

    it('reads no version from a refusal that is no object (a rejection without an error)', () => {
      expect(liveVersionOf(null)).toBeUndefined();
      expect(liveVersionOf(undefined)).toBeUndefined();
      expect(liveVersionOf({ refusal: { replacedBy: LIVE } })).toBe(LIVE);
      expect(liveVersionOf({ cause: { replacedBy: LIVE } })).toBe(LIVE);
      // Only a text is a txid: a list holding one, or an object that writes itself as one, is none.
      expect(liveVersionOf({ replacedBy: [LIVE] })).toBeUndefined();
      expect(liveVersionOf({ replacedBy: { toString: () => LIVE } })).toBeUndefined();
      // Every hex digit of a txid counts, 0 and upper case as well; 63 or 65 of them, or another letter, are none.
      for (const txid of ['0'.repeat(64), `${'A'.repeat(63)}f`]) expect(liveVersionOf({ replacedBy: txid })).toBe(txid);
      for (const txid of ['0'.repeat(63), '0'.repeat(65), `${'0'.repeat(63)}g`]) {
        expect(liveVersionOf({ replacedBy: txid })).toBeUndefined();
      }
    });

    it('uses a version a refusal named only for the payment it named it for', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: false },
      });
      mockReceiveAccount.mockResolvedValue(account(payment()));
      const view = await renderPage();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal(LIVE));
      await openReview();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await settle();
      // The page shows another payment of the wallet: its Cancel payment cancels that payment.
      const other = 'f'.repeat(64);
      mockReceiveAccount.mockResolvedValue({
        ...account(payment({ txid: other })),
        history: [
          {
            txid: other,
            confirmed: false,
            height: null,
            time: null,
            netAmount: -40_282,
            fee: 282,
            direction: 'outgoing',
          },
        ],
      });
      view.rerender(<PasskeyTxDetail id={other} onBack={jest.fn()} onUnknown={jest.fn()} />);
      await settle();
      await settle();
      await openReview();
      expect(mockPrepare).toHaveBeenLastCalledWith(other);
    });

    // Without `replacedBy` (wallet-api develop drops it) and with the switch off the page cannot request the live
    // version: every click is refused the same way, so the sentence says that the payment cannot be cancelled here now.
    it('names a refusal PaymentSpedUp without a newer version, switch off: cannot be cancelled here now', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: false },
      });
      mockReceiveAccount.mockResolvedValue(account(payment()));
      await renderPage();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal());
      const reads = mockReceiveAccount.mock.calls.length;
      await openReview();
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
      const review = screen.getByTestId('passkey-cancel-payment');
      expect(review).toHaveTextContent(
        'A faster version of this transaction takes its place. This payment cannot be cancelled here now.',
      );
      expect(review).not.toHaveTextContent(CANCEL_NOT_SENT);
    });

    // With a live version named (`replacedBy`), or with the switch on (the row read again names its live version), the
    // next click can cancel it: the sentence says only what takes the payment's place.
    it.each([
      ['switch off, the live version named', false, LIVE],
      ['switch on, none named', true, undefined],
    ] as const)('names a refusal PaymentSpedUp, %s: what takes its place', async (_case, on, named) => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: on },
      });
      mockReceiveAccount.mockResolvedValue(account(payment()));
      await renderPage();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal(named));
      await openReview();
      const review = screen.getByTestId('passkey-cancel-payment');
      expect(review).toHaveTextContent('A faster version of this transaction takes its place.');
      expect(review).not.toHaveTextContent('cannot be cancelled here now');
      act(() => followWalletConfig(undefined));
    });

    // A failed config read switches the offer off but says nothing of wallet-api's switch, which may still be on: the
    // refusal reads wallet-api again, and with the switch on its rows name the live version for the next click.
    it('names only what takes its place after a failed config read, and the next click cancels the live version', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: true },
      });
      mockReceiveAccount.mockResolvedValue(account(payment({ currentTxid: TXID })));
      await renderPage();
      mockGetConfig.mockRejectedValueOnce(new Error('offline'));
      await act(async () => publishLiveVersion());
      await settle();
      mockPrepare.mockRejectedValueOnce(spedUpRefusal());
      mockReceiveAccount.mockResolvedValue(spedUp(LIVE));
      await openReview();
      expect(mockPrepare).toHaveBeenLastCalledWith(TXID);
      const review = screen.getByTestId('passkey-cancel-payment');
      expect(review).toHaveTextContent('A faster version of this transaction takes its place.');
      expect(review).not.toHaveTextContent('cannot be cancelled here now');
      await reopen();
      expect(mockPrepare).toHaveBeenLastCalledWith(LIVE);
      act(() => followWalletConfig(undefined));
    });

    it.each([undefined, 'not-a-txid', 'e'.repeat(63), 'g'.repeat(64)])(
      "keeps the payment's own txid after a refusal that names no txid as the live version (%s)",
      async (named) => {
        mockGetConfig.mockResolvedValue({
          networks: NETWORKS_ALL,
          families: { bitcoin: true },
          features: { bitcoinSpeedUp: false },
        });
        mockReceiveAccount.mockResolvedValue(account(payment()));
        await renderPage();
        mockPrepare.mockRejectedValueOnce(spedUpRefusal(named));
        await openReview();
        await reopen();
        expect(mockPrepare).toHaveBeenCalledTimes(2);
        expect(mockPrepare).toHaveBeenLastCalledWith(TXID);
      },
    );

    it('cancels the live version a row names, whatever the last config read says', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        features: { bitcoinSpeedUp: false },
      });
      mockReceiveAccount.mockResolvedValue(spedUp(LIVE));
      await renderPage();
      await openReview();
      expect(mockPrepare).toHaveBeenLastCalledWith(LIVE);
    });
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

    // The SDK refuses a replacement that does not pay back to this wallet, or whose signed payment does not prove the
    // payment it replaces (and releases it itself).
    mockPrepare.mockRejectedValueOnce(Object.assign(new Error('mismatch'), { code: 'cancel-mismatch' }));
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_MISMATCH);
    expect(mockSend).not.toHaveBeenCalled();
  });

  // DFXswiss/wallet-api#430: the replacement would be exactly a transaction that was sent already, for example the same
  // cancellation from another device: waiting may never end, so the sentence names the ways on.
  it.each(['opened', 'prepared again'])(
    'says that exactly this cancellation was already sent, and prepares nothing by itself (%s)',
    async (when) => {
      const sent = Object.assign(new ApiException(409, 'PaymentUnresolved', 'PaymentUnresolved'), {
        reason: 'alreadySent',
        retryable: false,
      });
      const again = when === 'prepared again';
      if (again) {
        mockPrepare.mockResolvedValueOnce(PREPARED);
        mockSend.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'PrepareExpired' }));
      }
      mockPrepare.mockRejectedValueOnce(sent);
      await renderPage();
      await openReview();
      if (again) {
        fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
        await settle();
        await settle();
      }
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_ALREADY_SENT);
      expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
      expect(mockPrepare).toHaveBeenCalledTimes(again ? 2 : 1);
      expect(mockSend).toHaveBeenCalledTimes(again ? 1 : 0);
    },
  );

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
    const sent = [{ originalFee: 7050 }, provenPayment(7050)] as const;
    mockPrepare.mockResolvedValueOnce(prepared(7061, ...sent));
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
    expect(mockSend).toHaveBeenCalledWith(prepared(7061, ...sent));
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
  });

  it('refuses an unproven cancellation whose reported fee of the payment is no fee, and releases it', async () => {
    // No signed payment, and wallet-api reports a fee of the payment that is no whole number of sats.
    mockPrepare.mockResolvedValueOnce(prepared(392, { originalFee: 282.5 }));
    await renderPage();
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_MISMATCH);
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

  it('submits a kept cancellation again with the passkey confirmation it was signed after (no second ceremony)', async () => {
    const confirmation = { challengeId: 'c', response: { id: 'AQID' } };
    mockSend.mockRejectedValueOnce(Object.assign(submitError('submit-unknown'), { confirmation }));
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenLastCalledWith(PREPARED, SIGNED, { outcomeUnknown: true, confirmation });
    expect(mockPrepare).toHaveBeenCalledTimes(1);
  });

  it('asks wallet-api for the outcome instead of a second submit after a refused confirmation that followed a lost answer', async () => {
    const refused = {
      code: 'TransactionConfirmationInvalid',
      userMessage: 'Not valid. Nothing was sent.',
      retryable: false,
    };
    mockSend.mockRejectedValueOnce(submitError('submit-unknown', refused));
    mockOutcome.mockResolvedValueOnce({ txid: 'replacement', prepareId: 'p', status: 'queued' });
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_MAY_BE_SENT);
    // wallet-api's sentence says nothing was sent, which does not hold after a lost answer.
    expect(screen.queryByText(/Nothing was sent/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
    await settle();
    // The lost attempt was queued: the cancellation was sent, and nothing was submitted a second time.
    expect(mockOutcome).toHaveBeenCalledWith(PREPARED.prepare.prepareId);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
  });

  // A prepared cancellation has no time limit; only an answer that it can no longer be sent ends it. Nothing was sent
  // then, so the page prepares it again, once, and sends the new one only after its own confirmation.
  describe('a cancellation that can no longer be sent', () => {
    const ended = (code: string) => Object.assign(new Error(code), { code });
    const AGAIN = prepared(400, { prepareId: 'cancel-prep-2' });
    const confirmCancellation = async () => {
      fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
      await settle();
      await settle();
    };

    it.each<[string, unknown]>([
      ['wallet-api before the signature (410)', ended('PrepareExpired')],
      ['wallet-api before the signature (404)', ended('PrepareNotFound')],
      ['the wallet package on this device', ended('prepare-expired')],
      [
        'the submit (410)',
        submitError('submit-refused', { statusCode: 410, code: 'PrepareExpired', retryable: false }),
      ],
      [
        'the submit (404)',
        submitError('submit-refused', { statusCode: 404, code: 'PrepareNotFound', retryable: false }),
      ],
    ])('is prepared again with its new fee and sent only after a new confirmation: %s', async (_source, failure) => {
      mockPrepare.mockResolvedValueOnce(PREPARED).mockResolvedValueOnce(AGAIN);
      mockSend.mockRejectedValueOnce(failure);
      await renderPage();
      await openReview();
      expect(screen.queryByTestId('passkey-cancel-prepared-again')).not.toBeInTheDocument();
      await confirmCancellation();
      expect(mockPrepare).toHaveBeenCalledTimes(2);
      expect(mockSend).toHaveBeenCalledTimes(1);
      const note = screen.getByTestId('passkey-cancel-prepared-again');
      expect(note).toHaveTextContent(CANCEL_PREPARED_AGAIN);
      expect(note).toHaveTextContent('The network fee changed from 0.00000392 BTC to 0.000004 BTC.');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      await confirmCancellation();
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockSend).toHaveBeenLastCalledWith(AGAIN);
      expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
    });

    it.each<[string, unknown, string]>([
      [
        'superseded, before the signature',
        Object.assign(ended('PrepareExpired'), { reason: 'superseded' }),
        'A newer payment was prepared in this wallet, for example on another device.',
      ],
      [
        'feeTooLow, by the node at the submit',
        submitError('submit-refused', { code: 'BroadcastRejected', retryable: false, reason: 'feeTooLow' }),
        'The Bitcoin network no longer accepts the previous network fee.',
      ],
    ])('names the cause beside the new fee (%s)', async (_cause, failure, sentence) => {
      mockPrepare.mockResolvedValueOnce(PREPARED).mockResolvedValueOnce(AGAIN);
      mockSend.mockRejectedValueOnce(failure);
      await renderPage();
      await openReview();
      await confirmCancellation();
      expect(screen.getByTestId('passkey-cancel-prepared-again').textContent).toBe(
        `${CANCEL_PREPARED_AGAIN} ${sentence} The network fee changed from 0.00000392 BTC to 0.000004 BTC.`,
      );
      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it('names no change of the fee when the new one has the same', async () => {
      mockSend.mockRejectedValueOnce(ended('PrepareExpired'));
      await renderPage();
      await openReview();
      await confirmCancellation();
      expect(screen.getByTestId('passkey-cancel-prepared-again').textContent).toBe(CANCEL_PREPARED_AGAIN);
    });

    it.each<[string, unknown]>([
      ['410', ended('PrepareExpired')],
      ['404', ended('PrepareNotFound')],
      ['the package', ended('prepare-expired')],
      [
        'the confirmation',
        Object.assign(new Error('x'), { code: 'confirmation-failed', cause: ended('PrepareExpired') }),
      ],
    ])('is not prepared a third time: a second end shows the message (%s)', async (_source, failure) => {
      mockSend.mockRejectedValue(failure);
      await renderPage();
      await openReview();
      await confirmCancellation();
      await confirmCancellation();
      expect(mockPrepare).toHaveBeenCalledTimes(2);
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_EXPIRED);
      expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
    });

    it.each([
      [410, 'PrepareExpired'],
      [404, 'PrepareNotFound'],
    ])(
      'is prepared again when the outcome of a lost answer says it was never sent (%s %s)',
      async (statusCode, code) => {
        const refused = { code: 'TransactionConfirmationInvalid', userMessage: 'Not valid.', retryable: false };
        mockSend.mockRejectedValueOnce(submitError('submit-unknown', refused));
        mockOutcome.mockRejectedValueOnce(Object.assign(new Error(code), { statusCode, code, retryable: false }));
        await renderPage();
        await openReview();
        await confirmCancellation();
        // The outcome is unknown: nothing is prepared again until wallet-api answered it.
        expect(mockPrepare).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
        await settle();
        await settle();
        expect(mockSubmit).not.toHaveBeenCalled();
        expect(mockPrepare).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('passkey-cancel-prepared-again')).toHaveTextContent(CANCEL_PREPARED_AGAIN);
        expect(mockSend).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      ['in the past (an older wallet-api)', { expiresAt: '2020-01-01T00:00:00.000Z' }],
      ['absent', {}],
      ['the compatibility value', { expiresAt: '9999-12-31T23:59:59.999Z' }],
    ])('is no matter of the clock: confirmed hours later, with expiresAt %s', async (_case, change) => {
      const now = Date.now();
      const clock = jest.spyOn(Date, 'now');
      try {
        for (const hours of [5, -5]) {
          clock.mockReturnValue(now);
          mockPrepare.mockResolvedValueOnce(prepared(392, change));
          const view = await renderPage();
          await openReview();
          clock.mockReturnValue(now + hours * 60 * 60 * 1000);
          await confirmCancellation();
          expect(screen.getByText(CANCEL_SENT)).toBeInTheDocument();
          view.unmount();
        }
        expect(mockPrepare).toHaveBeenCalledTimes(2);
        expect(mockSend).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    });
  });

  // wallet-api#176 outcome(): the answer that nothing was ever queued ends the cancellation, without Try again.
  it.each<[number, string, string]>([[409, 'PaymentNotSubmitted', CANCEL_NOT_SENT]])(
    'ends the cancellation when the outcome after a refused confirmation answers %s %s',
    async (statusCode, code, text) => {
      const refused = { code: 'TransactionConfirmationInvalid', userMessage: 'Not valid.', retryable: false };
      mockSend.mockRejectedValueOnce(submitError('submit-unknown', refused));
      mockOutcome.mockRejectedValueOnce(
        Object.assign(new Error(code), {
          statusCode,
          code,
          userMessage: 'Nothing left your wallet.',
          retryable: false,
        }),
      );
      await renderPage();
      await openReview();
      fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
      await settle();
      fireEvent.click(screen.getByRole('button', { name: CANCEL_RETRY }));
      await settle();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
    },
  );

  it.each([PASSKEY_ERROR_CONFIRMATION_CANCELLED, PASSKEY_ERROR_CONFIRMATION_FAILED])(
    'shows "%s" when the passkey gate stops the cancellation, and offers no Try again',
    async (text) => {
      // The gate of BitcoinSend (wallet-api transactionPasskeyConfirmation) failed after the review: nothing was signed and the
      // SDK released the prepared cancellation.
      mockSend.mockRejectedValueOnce(new Error(text));
      await renderPage();
      await openReview();
      fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
      expect(mockSubmit).not.toHaveBeenCalled();
    },
  );

  // @dfx.swiss/wallet 2.0.0-beta.10 (DFXswiss/packages#405) re-checks the prepared cancellation after the review and
  // right before the signature, and runs the app's check after the passkey ceremony: each refusal signed nothing and
  // released the prepared cancellation. The page names it in the words of the cancellation, never in the words of a
  // payment (which is sent and still waits) and never with the general sentence.
  it.each<[string, string]>([
    ['prepare-changed', CANCEL_CHANGED],
    ['sign-check-refused', CANCEL_NOT_SENT],
  ])(
    'answers the refusal %s of the device before the signature in the words of the cancellation',
    async (code, text) => {
      mockSend.mockRejectedValueOnce(Object.assign(new Error(`internal detail of ${code}`), { code }));
      await renderPage();
      await openReview();
      fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.getByRole('alert')).not.toHaveTextContent(PASSKEY_ERROR_FALLBACK);
      expect(screen.getByRole('alert')).not.toHaveTextContent('Please start it again');
      expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
      expect(mockSubmit).not.toHaveBeenCalled();
    },
  );

  // wallet-api ended the prepared cancellation meanwhile and says so at the begin of the confirmation. An e-mail session
  // hands the page wallet-api's own answer, a passkey session the error of its gate.
  it.each<[string, () => Promise<unknown>]>([
    [
      'the passkey gate',
      () =>
        confirmTransactionWithPasskey(
          { featureOn: async () => true, forgetFeature: jest.fn(), confirmTransaction: async () => refusedBegin() },
          { blockchain: 'Bitcoin', prepareId: 'cancel-prep', txid: 'c'.repeat(64) },
        ),
    ],
    ['the password gate', async () => refusedBegin()],
  ])('prepares a cancellation that ended before %s again and names the second end', async (_name, gate) => {
    mockSend.mockImplementationOnce(gate).mockImplementationOnce(gate);
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-cancel-prepared-again')).toHaveTextContent('Nothing was sent.');
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(CANCEL_EXPIRED);
    expect(screen.queryByText(/Please start it again/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
  });

  it('says of a cancellation that changed after its review that nothing was sent and how to start again', () => {
    expect(CANCEL_CHANGED).toBe(
      'This cancellation no longer matches what you confirmed. Nothing was sent. Cancel payment prepares a new one.',
    );
  });

  it.each<[string, Record<string, unknown>, string]>([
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

  // DFXswiss/wallet-api#430: the network had taken the cancellation and now refuses it, so it may still be confirmed.
  it.each(['at the submit', 'before the signature'])(
    'never says of a cancellation the network had taken that it was not sent (%s)',
    async (when) => {
      const refusal = { statusCode: 422, code: 'BroadcastRejected', reason: 'refusedAfterSent', retryable: false };
      mockSend.mockRejectedValueOnce(
        when === 'at the submit'
          ? submitError('submit-refused', refusal)
          : Object.assign(new Error('BroadcastRejected'), refusal),
      );
      await renderPage();
      await openReview();
      const reads = mockReceiveAccount.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
      await settle();
      expect(screen.getByRole('alert').textContent).toBe(CANCEL_REFUSED_AFTER_SENT);
      expect(screen.queryByRole('button', { name: CANCEL_RETRY })).not.toBeInTheDocument();
      expect(mockPrepare).toHaveBeenCalledTimes(1);
      expect(mockSend).toHaveBeenCalledTimes(1);
      // The page reads wallet-api's status again.
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
    },
  );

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

  // wallet-api's bitcoinSpeedUp off: no `currentTxid`, no `replacementKind`, and no cancellation of the payment.
  it('shows a payment whose faster version is in a block as confirmed, on its page and on that version’s', async () => {
    const FASTER = 'f'.repeat(64);
    const paid = payment({ status: 'replaced', cancellable: false, cancellation: null });
    const faster = payment({ txid: FASTER, status: 'confirmed', cancellable: false, replacesTxid: TXID, fee: 900 });
    mockReceiveAccount.mockResolvedValue({
      history: [
        {
          txid: FASTER,
          confirmed: true,
          height: 120,
          time: 1_765_756_800,
          netAmount: -40_900,
          fee: 900,
          direction: 'outgoing',
        },
      ],
      historyComplete: true,
      outgoing: [faster, paid],
    });
    const { unmount } = await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Confirmed');
    expect(document.body).not.toHaveTextContent('Cancelled');
    unmount();
    await renderPage(FASTER);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
    expect(screen.queryByTestId('passkey-cancel-txs')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Cancelled');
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

// The payment once a block holds it: wallet-api's chain view and its outbox both say confirmed, and it cannot be
// cancelled any more.
const CONFIRMED_AT = '2026-12-14T10:00:00.000Z';
function confirmedAccount() {
  return {
    history: [
      {
        txid: TXID,
        confirmed: true,
        confirmations: 1,
        height: 980_198,
        time: Date.parse(CONFIRMED_AT) / 1000,
        netAmount: -40_282,
        fee: 282,
        direction: 'outgoing',
      },
    ],
    historyComplete: true,
    outgoing: [payment({ status: 'confirmed', confirmedAt: CONFIRMED_AT, blockHeight: 980_198, cancellable: false })],
  };
}

const fact = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;

function expectConfirmed(): void {
  expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
  expect(fact('Date')).not.toHaveTextContent('Not yet in a block');
  expect(fact('Date')).toHaveTextContent('2026');
  expect(fact('Block height')).toHaveTextContent('980198');
}

// wallet-api announces a change of the account.
async function announce(): Promise<void> {
  await act(async () => publishLiveVersion());
  await settle();
}

// An hour without an event: no timer of the page reads anything.
async function quietHour(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(60 * 60_000);
  });
  await settle();
}

describe('the transaction page follows wallet-api while the payment waits for a block', () => {
  const onLine = jest.spyOn(window.navigator, 'onLine', 'get');

  beforeEach(() => {
    jest.useFakeTimers();
    onLine.mockReturnValue(true);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(() => {
    onLine.mockRestore();
  });

  it('shows the confirmation once wallet-api announces it, without a reload, and reads nothing on a timer', async () => {
    await renderPage();
    expect(fact('Status')).toHaveTextContent('Unconfirmed');
    expect(fact('Date')).toHaveTextContent('Not yet in a block');
    expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();

    // Still unconfirmed at the first event: the page stays as it is.
    await quietHour();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);
    await announce();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    expect(fact('Status')).toHaveTextContent('Unconfirmed');
    expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();

    // A block holds it now: status, date and block height follow, and Cancel payment is gone.
    mockReceiveAccount.mockResolvedValue(confirmedAccount());
    await announce();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
    expectConfirmed();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();

    // Confirmed: nothing more is asked.
    await quietHour();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
  });

  it('keeps the page when a read in the background fails, and reads again on the next event', async () => {
    await renderPage();
    mockReceiveAccount.mockRejectedValueOnce(new Error('unreachable'));
    await announce();
    expect(screen.queryByText(TX_LOAD_ERROR)).not.toBeInTheDocument();
    expect(fact('Status')).toHaveTextContent('Unconfirmed');
    mockReceiveAccount.mockResolvedValue(confirmedAccount());
    await announce();
    expectConfirmed();
  });

  describe('when the read of a live event fails', () => {
    const wait = async (ms: number) => {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
      await settle();
    };
    const failedRead = async (error: unknown = new Error('unreachable')) => {
      const view = await renderPage();
      mockReceiveAccount.mockRejectedValueOnce(error);
      await announce();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
      return view;
    };

    it('repeats it until it succeeds, without another event', async () => {
      await failedRead();
      mockReceiveAccount.mockRejectedValueOnce(new Error('unreachable'));
      await wait(1_000);
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
      expect(fact('Status')).toHaveTextContent('Unconfirmed');
      mockReceiveAccount.mockResolvedValue(confirmedAccount());
      await wait(2_000);
      expectConfirmed();
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(4);
    });

    it.each([400, 401, 404])('does not repeat a read wallet-api refuses with %s', async (statusCode) => {
      await failedRead(Object.assign(new Error('refused'), { statusCode }));
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    });

    // Review 2 at 13892493: the refusal ended the delivery, so nothing is owed that would hide a lost event.
    it('logs a change only the safety poll finds after a read wallet-api refused', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await failedRead(Object.assign(new Error('refused'), { statusCode: 403 }));
      mockReceiveAccount.mockResolvedValue(confirmedAccount());
      await act(async () => publishLiveVersion(true));
      await settle();
      expectConfirmed();
      expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
      log.mockRestore();
    });

    it('stops after the page was left, with a newer read, and offline', async () => {
      const first = await failedRead();
      first.unmount();
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);

      mockReceiveAccount.mockClear();
      const second = await failedRead();
      await announce();
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
      second.unmount();

      mockReceiveAccount.mockClear();
      await failedRead();
      onLine.mockReturnValue(false);
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    });

    // A reorganisation of the chain takes the block out again: the page shows that the payment waits once more.
    it('repeats it for a transaction in a block', async () => {
      const waiting = await mockReceiveAccount();
      mockReceiveAccount.mockClear();
      mockReceiveAccount.mockResolvedValue(confirmedAccount());
      await failedRead();
      expectConfirmed();
      mockReceiveAccount.mockResolvedValue(waiting);
      await wait(1_000);
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
      expect(fact('Status')).toHaveTextContent('Unconfirmed');
    });

    // An incoming payment can be in a block before the child that pays for it: the page still changes with that child.
    it('repeats it for an incoming payment in a block while the child that pays for it waits', async () => {
      const PARENT = 'd'.repeat(64);
      const received = {
        txid: PARENT,
        confirmed: true,
        confirmations: 1,
        height: 980_198,
        time: Date.parse(CONFIRMED_AT) / 1000,
        netAmount: 50_000,
        fee: 120,
        direction: 'incoming',
      };
      const child = (change: Record<string, unknown> = {}) =>
        payment({ txid: 'e'.repeat(64), prepareId: 'child-prep', parentTxid: PARENT, cancellable: false, ...change });
      const waiting = { history: [received], historyComplete: true, outgoing: [child()] };
      mockReceiveAccount.mockResolvedValue(waiting);
      render(<PasskeyTxDetail id={PARENT} onBack={jest.fn()} onUnknown={jest.fn()} />);
      await settle();
      expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');

      mockReceiveAccount.mockRejectedValueOnce(new Error('unreachable'));
      await announce();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
      await wait(1_000);
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
    });

    it('logs no lost event when the safety poll reads the announced change first', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await failedRead();
      mockReceiveAccount.mockResolvedValue(confirmedAccount());
      await act(async () => publishLiveVersion(true));
      await settle();
      expectConfirmed();
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('does not repeat a failed read of the safety poll, which announced nothing', async () => {
      await renderPage();
      mockReceiveAccount.mockRejectedValueOnce(new Error('unreachable'));
      await act(async () => publishLiveVersion(true));
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    });
  });

  // Point 6 of the hard rule on events (CONTRIBUTING.md): a change only the safety poll found is a lost event.
  it('logs a change only the safety poll found, and nothing while it finds none', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderPage();
    await act(async () => publishLiveVersion(true));
    await settle();
    expect(log).not.toHaveBeenCalled();
    mockReceiveAccount.mockResolvedValue(confirmedAccount());
    await act(async () => publishLiveVersion(true));
    await settle();
    expectConfirmed();
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    log.mockRestore();
  });

  it('logs a cancellation only the safety poll found, with the status of the payment unchanged', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderPage();
    mockReceiveAccount.mockResolvedValue(
      account(
        payment({ cancellation: { txid: 'b'.repeat(64), state: 'pending', fee: 392, refund: 99_608, reason: null } }),
      ),
    );
    await act(async () => publishLiveVersion(true));
    await settle();
    expect(screen.getByTestId('passkey-cancellation')).toBeInTheDocument();
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    log.mockRestore();
  });

  it('reads on an event after the review of Cancel payment closed, and nothing after the page was left', async () => {
    const view = await renderPage();
    await openReview();
    await quietHour();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: CANCEL_KEEP }));
    await settle();
    // Keep payment read wallet-api's answer again.
    expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    await announce();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(3);

    view.unmount();
    await announce();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
  });

  const ended = (status: string) => ({
    history: [],
    historyComplete: true,
    outgoing: [payment({ status, cancellable: false })],
  });

  // It can still be confirmed (outcomeOpen): wallet-api announces each change of it.
  it.each([
    ['rejected', 'failed'],
    ['failed', 'rejected'],
  ])('follows a payment that is %s by its events alone, up to its confirmation', async (status, next) => {
    mockReceiveAccount.mockResolvedValue(ended(status));
    await renderPage();
    await quietHour();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);

    mockReceiveAccount.mockResolvedValue(ended(next));
    await announce();
    expect(screen.getByTestId('passkey-tx-open')).toBeInTheDocument();
    await quietHour();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    mockReceiveAccount.mockResolvedValue(confirmedAccount());
    await announce();
    expectConfirmed();
    expect(screen.queryByTestId('passkey-tx-open')).not.toBeInTheDocument();
  });

  it('shows the confirmation at once when wallet-api refuses the cancellation as already confirmed', async () => {
    // The page read the payment before its block: it offers Cancel payment, but wallet-api has seen the block since.
    mockPrepare.mockRejectedValueOnce(
      new ApiException(409, 'PaymentConfirmed', 'PaymentConfirmed', undefined, false, undefined, 'x'),
    );
    await renderPage();
    expect(fact('Status')).toHaveTextContent('Unconfirmed');
    mockReceiveAccount.mockResolvedValue(confirmedAccount());
    await openReview();
    await settle();

    // Never «Unconfirmed» on top and «already confirmed» below: the page read wallet-api again at once.
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_CONFIRMED);
    expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    expectConfirmed();

    // Closing the review offers no Cancel payment for the confirmed payment.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expectConfirmed();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
  });

  describe('a payment with a cancellation: one status from wallet-api’s answer', () => {
    const REPLACEMENT = 'b'.repeat(64);
    const cancellation = (state: string) => ({ txid: REPLACEMENT, state, fee: 251, refund: 38_181, reason: null });
    // The cancelling replacement as wallet-api's outbox lists it; the app never shows it as a payment of its own.
    const replacement = (status: string) =>
      payment({ txid: REPLACEMENT, prepareId: 'cancel-prep', status, amount: 38_181, fee: 251, replacesTxid: TXID });
    // The replacement is in the mempool and the node evicted the payment: wallet-api's chain view no longer lists it
    // (`history` without it), its outbox keeps it `broadcast` with the cancellation `pending`.
    const pendingAccount = (history: unknown[] = []) => ({
      history,
      historyComplete: true,
      outgoing: [
        payment({ status: 'broadcast', cancellable: false, cancellation: cancellation('pending') }),
        replacement('broadcast'),
      ],
    });
    const heading = () => screen.getByRole('heading', { level: 1 });
    const amount = () => screen.getByText('-0.00040282 BTC', { selector: 'p' });

    function expectCancelling(): void {
      expect(heading()).toHaveTextContent('Cancelling…');
      expect(fact('Status')).toHaveTextContent('Cancelling…');
      expect(fact('Status')).not.toHaveTextContent('Sent, waiting for confirmation');
      expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.pending);
      expect(amount()).toHaveClass('text-[#8A5A00]');
    }

    it('says «Cancelling…» in title and status while the cancellation waits, then «Cancelled» once it is in a block', async () => {
      mockReceiveAccount.mockResolvedValue(pendingAccount());
      await renderPage();
      expectCancelling();
      expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();

      // An event while it still waits.
      await announce();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
      expectCancelling();

      // A block holds the replacement: wallet-api calls the payment `replaced`.
      mockReceiveAccount.mockResolvedValue({
        history: [],
        historyComplete: true,
        outgoing: [
          payment({ status: 'replaced', cancellable: false, cancellation: cancellation('cancelled') }),
          replacement('confirmed'),
        ],
      });
      await announce();
      expect(heading()).toHaveTextContent('Cancelled');
      expect(fact('Status')).toHaveTextContent('Cancelled');
      expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(
        CANCELLATION_TEXTS.cancelled.replace('{{amount}}', '0.00038181 BTC'),
      );
      expect(amount()).not.toHaveClass('text-[#8A5A00]');
      // Over: nothing more is asked.
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
    });

    it('says «Cancelling…» also while the chain view still lists the payment unconfirmed', async () => {
      mockReceiveAccount.mockResolvedValue(pendingAccount(account().history));
      await renderPage();
      expectCancelling();
      expect(fact('Status')).not.toHaveTextContent('Unconfirmed');
    });

    it('says «Cancelled» once the cancellation is in a block, before the payment is marked replaced', async () => {
      mockReceiveAccount.mockResolvedValue({
        history: [],
        historyComplete: true,
        outgoing: [payment({ status: 'broadcast', cancellable: false, cancellation: cancellation('cancelled') })],
      });
      await renderPage();
      expect(heading()).toHaveTextContent('Cancelled');
      expect(fact('Status')).toHaveTextContent('Cancelled');
      expect(amount()).not.toHaveClass('text-[#8A5A00]');
      // The outbox still says `broadcast`; the event of the payment marked replaced follows.
      await announce();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
      mockReceiveAccount.mockResolvedValue({
        history: [],
        historyComplete: true,
        outgoing: [payment({ status: 'replaced', cancellable: false, cancellation: cancellation('cancelled') })],
      });
      await announce();
      expect(fact('Status')).toHaveTextContent('Cancelled');
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
    });

    it('shows the payment as sent and confirmed when it was in a block before its cancellation', async () => {
      mockReceiveAccount.mockResolvedValue(pendingAccount());
      await renderPage();
      expectCancelling();

      // The payment won: wallet-api's chain view lists it confirmed, the cancellation is `confirmedFirst`.
      mockReceiveAccount.mockResolvedValue({
        ...confirmedAccount(),
        outgoing: [
          payment({
            status: 'confirmed',
            confirmedAt: CONFIRMED_AT,
            blockHeight: 980_198,
            cancellable: false,
            cancellation: cancellation('confirmedFirst'),
          }),
          replacement('failed'),
        ],
      });
      await announce();
      expect(heading()).toHaveTextContent('Sent Bitcoin');
      expectConfirmed();
      expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.confirmedFirst);
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    });

    it('never says «Cancelling…» next to a payment in a block while the outbox lags, and follows the outbox by its event', async () => {
      mockReceiveAccount.mockResolvedValue(pendingAccount());
      await renderPage();
      expectCancelling();

      // The chain view has the payment in a block (it won), the outbox still waits for the cancellation.
      mockReceiveAccount.mockResolvedValue({
        ...confirmedAccount(),
        outgoing: [
          payment({ status: 'broadcast', cancellable: false, cancellation: cancellation('pending') }),
          replacement('broadcast'),
        ],
      });
      await announce();
      expect(heading()).toHaveTextContent('Sent Bitcoin');
      expectConfirmed();
      expect(heading()).not.toHaveTextContent('Cancelling…');
      expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
      // The note and both transaction cards say the same: the payment won, the cancellation was never sent, nothing
      // comes back.
      const note = screen.getByTestId('passkey-cancellation');
      expect(note).toHaveTextContent(CANCELLATION_TEXTS.confirmedFirst);
      expect(note).not.toHaveTextContent(CANCELLATION_TEXTS.pending);
      expect(screen.getByTestId('passkey-tx-original-status')).toHaveTextContent('Confirmed');
      expect(screen.getByTestId('passkey-tx-replacement-status')).toHaveTextContent('Could not be sent');
      expect(screen.queryByText(/Cancelling…/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^Unconfirmed$/)).not.toBeInTheDocument();
      expect(screen.queryByText('Refund to your wallet')).not.toBeInTheDocument();
      expect(screen.queryByText(/0\.00038181 BTC/)).not.toBeInTheDocument();
      // An event before the outbox caught up.
      await announce();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);

      mockReceiveAccount.mockResolvedValue({
        ...confirmedAccount(),
        outgoing: [
          payment({
            status: 'confirmed',
            confirmedAt: CONFIRMED_AT,
            blockHeight: 980_198,
            cancellable: false,
            cancellation: cancellation('confirmedFirst'),
          }),
        ],
      });
      await announce();
      expect(heading()).toHaveTextContent('Sent Bitcoin');
      expectConfirmed();
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(4);
    });

    it('offers no Cancel payment next to a payment in a block while the outbox still calls it cancellable', async () => {
      await renderPage();
      expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();

      // The chain view has the payment in a block; the outbox still says `broadcast` and `cancellable`.
      mockReceiveAccount.mockResolvedValue({ ...confirmedAccount(), outgoing: [payment()] });
      await announce();
      expectConfirmed();
      expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
      await announce();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(3);

      mockReceiveAccount.mockResolvedValue(confirmedAccount());
      await announce();
      expectConfirmed();
      await quietHour();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(4);
    });

    it.each<[string, number, boolean]>([
      ['PaymentNotFound', 404, false],
      ['PaymentConfirmed', 409, true],
    ])(
      'keeps the review and its Close after a refusal %s whose fresh answer no longer lists the payment',
      async (code, statusCode, confirmed) => {
        await renderPage();
        mockPrepare.mockRejectedValueOnce(new ApiException(statusCode, code, code, undefined, false, undefined, 'x'));
        // wallet-api's outbox no longer lists the payment; the chain view still has it (in a block, or not yet).
        mockReceiveAccount.mockResolvedValue(
          confirmed ? { ...confirmedAccount(), outgoing: [] } : { ...account(), outgoing: [] },
        );
        await openReview();
        await settle();
        expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
        expect(screen.getByRole('alert')).toHaveTextContent(WALLET_API_ERROR_TEXTS[code] as string);
        expect(screen.getByTestId('passkey-cancel-payment')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await settle();
        expect(screen.queryByTestId('passkey-cancel-payment')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
        expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
        if (confirmed) {
          // In a block and nothing left in the outbox: over, nothing more is asked.
          expectConfirmed();
          await quietHour();
          expect(mockReceiveAccount).toHaveBeenCalledTimes(3);
        } else {
          // Still waiting for a block: the page reads wallet-api again.
          expect(fact('Status')).toHaveTextContent('Unconfirmed');
          await announce();
          expect(mockReceiveAccount).toHaveBeenCalledTimes(4);
        }
      },
    );

    it('shows a payment whose cancellation the network refused as sent and waiting, in title and status alike', async () => {
      mockReceiveAccount.mockResolvedValue({
        history: [],
        historyComplete: true,
        outgoing: [payment({ status: 'broadcast', cancellable: true, cancellation: cancellation('failed') })],
      });
      await renderPage();
      expect(heading()).toHaveTextContent('Sent, waiting for confirmation');
      expect(fact('Status')).toHaveTextContent('Sent, waiting for confirmation');
      expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
    });
  });

  it('reads nothing again for a failure that says nothing about the payment', async () => {
    mockPrepare.mockRejectedValueOnce(Object.assign(new Error('mismatch'), { code: 'cancel-mismatch' }));
    await renderPage();
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_CANCEL_MISMATCH);
    expect(mockReceiveAccount).toHaveBeenCalledTimes(1);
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
    // A faster version of the payment takes its place (wallet-api's bitcoinSpeedUp).
    'PaymentSpedUp',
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
      CANCEL_REFUSED_AFTER_SENT,
      CANCEL_EXPIRED,
      CANCEL_CHANGED,
      CANCEL_CONFIRM,
      CANCEL_KEEP,
      CANCEL_RETRY,
      CANCEL_REFUND_LABEL,
      CANCEL_NEW_FEE_LABEL,
      CANCEL_PAID_FEE_LABEL,
      FEE_RATE_TOO_HIGH,
      CANCEL_SPED_UP_HERE,
      'Cancelled',
      'Cancelling…',
      ...Object.values(CANCELLATION_TEXTS),
      ...CODES.map((code) => WALLET_API_ERROR_TEXTS[code] as string),
      PASSKEY_ERROR_CANCEL_MISMATCH,
      // The passkey gate of a transaction (wallet-api transactionPasskeyConfirmation) and wallet-api's refusals of a submit
      // without a valid confirmation.
      PASSKEY_ERROR_CONFIRMATION_CANCELLED,
      PASSKEY_ERROR_CONFIRMATION_FAILED,
      WALLET_API_ERROR_TEXTS.TransactionConfirmationRequired as string,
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

describe('the cancellation as a page of its own (glass design)', () => {
  const onBack = jest.fn();
  beforeEach(() => onBack.mockReset());

  it('has its buttons at the lower edge after a submit without an answer, Try again first', async () => {
    mockPrepare.mockResolvedValue(PREPARED);
    open();
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTxDetail id={TXID} onBack={onBack} onUnknown={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    await settle();
    await openReview();
    mockSend.mockRejectedValueOnce(submitError('submit-unknown'));
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    const retry = screen.getByRole('button', { name: CANCEL_RETRY });
    expect(retry.parentElement).toHaveClass('passkey-step-actions');
    expect(retry.parentElement?.firstElementChild).toBe(retry);
  });

  it('takes the place of the transaction, keeps the payment with Back and leaves while it is sent', async () => {
    mockPrepare.mockResolvedValue(PREPARED);
    open();
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTxDetail id={TXID} onBack={onBack} onUnknown={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    await settle();
    await openReview();
    const title = screen.getByRole('heading', { level: 1 });
    expect(title).toHaveTextContent(CANCEL_CONFIRM);
    expect(title).toHaveFocus();
    expect(screen.queryByText('Transaction ID')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-review-sum')).toHaveTextContent('0.0004 BTC');
    expect(screen.getByText(CANCEL_REFUND_LABEL)).toBeInTheDocument();
    expect(screen.getByText(CANCEL_PAGE_BODY)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByText('Transaction ID')).toBeInTheDocument();

    mockSend.mockReturnValueOnce(new Promise(() => undefined));
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_CONFIRM }));
    await settle();
    expect(screen.getByText(CANCEL_SENDING)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
