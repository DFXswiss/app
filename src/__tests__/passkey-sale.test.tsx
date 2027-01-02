const mockGetConfig = jest.fn();
const mockReceiveAccount = jest.fn();
const mockPrepare = jest.fn();
const mockSend = jest.fn();
const mockRelease = jest.fn();
const mockFees = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));
// The wallet client of the transaction page, as in passkey-cancel-payment.test.tsx: cancelPayment prepares, asks the
// review, then signs and submits (mockSend) or releases (mockRelease). The review first bounds the replacement's fee
// with the fee rates (mockFees, SEC-276), as for a payment.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    bitcoinSend: () => ({
      receiveAccount: mockReceiveAccount,
      fees: mockFees,
      cancelPayment: async (txid: string, confirm: (prepared: unknown) => Promise<boolean>) => {
        const prepared = (await mockPrepare(txid)) as { prepare: { prepareId: string } };
        const confirmed = await confirm(prepared);
        if (!confirmed) {
          await mockRelease(prepared.prepare.prepareId);
          throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        }
        return mockSend(prepared);
      },
      submit: jest.fn(),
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

import { act, fireEvent, render, screen } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { historyItems } from '../components/home/wallet/passkey-bitcoin';
import { confirmTransactionWithPasskey } from '../components/home/wallet/passkey-transaction-gate';
import { businessRow, businessStateText, fiatLegsText } from '../components/home/wallet/passkey-business';
import { displayHistoryRows } from '../components/home/wallet/passkey-offline';
import { historyWithPayments, outgoingTitle, paymentRow } from '../components/home/wallet/passkey-outgoing';
import {
  maskedPayoutAccount,
  SALE_CANCEL,
  SALE_CANCEL_HINT,
  SALE_CANCEL_CHANGED,
  SALE_CANCEL_EXPIRED,
  SALE_CANCEL_KEEP,
  SALE_CANCEL_NOT_SENT,
  SALE_CANCEL_REVIEW_BODY,
  SALE_CANCEL_REVIEW_TITLE,
  SALE_CANCELLATION_TEXTS,
  SALE_CANCELLING,
  SALE_CONFIRMED,
  SALE_CONFIRMED_WITHOUT_SPEED_UP,
  SALE_NOT_FINAL,
  SALE_OUTGOING_TITLES,
  SALE_PAYOUT_ACCOUNT,
  SALE_PROCEEDS,
  SALE_PROCEEDS_ABOUT,
  SALE_ROW_TITLE,
  SALE_SOLD,
  SALE_SPEED_UP_RATE_EVERYTHING,
  SALE_SPEED_UP_REVIEW_BODY,
  SALE_SPEED_UP_REVIEW_TITLE,
  SALE_SPEED_UP_TEXTS,
  SALE_SPEEDING_UP,
  SALE_STATES,
  SALE_TITLE,
  SALE_UNCONFIRMED,
  saleOf,
  saleProceedsText,
  saleRequest,
} from '../components/home/wallet/passkey-sale';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  IMPORT_NOT_FINAL_HINT,
  PAYMENT_NOT_FINAL,
  PAYMENT_NOT_FINAL_HINT,
  PAYMENT_NOT_FINAL_STATUS,
  PAYMENT_OPEN_HINT,
} from '../components/home/wallet/passkey-submit';
import PasskeyTxDetail, { pageSale } from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

// The production case of 15 December 2026: 0.00026 BTC sold for about 10.53 EUR to the IBAN CH93 … 2957; the wallet
// paid 26,000 sats to DFX's deposit address 3BoCqt… with a network fee of 43 sats.
const TXID = '023396f0dd80608b9c5bf1405e753b734a13dbf2ce4599860116993cdd1d451d';
const DEPOSIT = '3BoCqtKWzM6M8FdTmTboWNtwFWdgv37LVx';
const SALE = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
const flags = FeatureFlags as { walletBitcoinCancel: boolean };
const initial = flags.walletBitcoinCancel;
const t = (key: string) => key;

// A PRF session, or with `password` a password session (CONTRIBUTING "Password wallets are equal to PRF wallets"): the
// sale needs no key, so both show it alike.
function open(password = false): void {
  setOpenPasskey({
    token: 'wallet-token',
    credentialId: 'cred',
    keys: { wipe: jest.fn() } as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'mainnet',
    ...(password && { password: {} as NonNullable<OpenPasskey['password']> }),
  });
}

// The payment of the sale as wallet-api's account answer lists it (outgoing, unresolvedPayment).
function payment(change: Record<string, unknown> = {}) {
  return {
    txid: TXID,
    prepareId: 'prep',
    status: 'broadcast',
    amount: 26_000,
    fee: 43,
    destination: DEPOSIT,
    createdAt: '2026-12-15T15:57:20.000Z',
    broadcastAt: '2026-12-15T15:57:21.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    sale: SALE,
    ...change,
  };
}

// Its row of the chain view, with the sale wallet-api names on it.
function chainRow(change: Record<string, unknown> = {}) {
  return {
    txid: TXID,
    confirmed: false,
    height: null,
    time: null,
    confirmations: 0,
    netAmount: -26_043,
    fee: 43,
    direction: 'outgoing',
    sale: SALE,
    ...change,
  };
}

async function settle(): Promise<void> {
  await act(async () => undefined);
  await act(async () => undefined);
}

async function renderPage(): Promise<void> {
  render(<PasskeyTxDetail id={TXID} onBack={jest.fn()} onUnknown={jest.fn()} />);
  await settle();
}

function fact(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;
}

const heading = () => screen.getByRole('heading', { level: 1 });

// Nothing on the page presents the sale as a payment to a third party.
function expectNoPaymentWords(): void {
  expect(heading()).not.toHaveTextContent('Sent Bitcoin');
  expect(screen.queryByText('Recipient')).not.toBeInTheDocument();
  expect(screen.queryByTestId('passkey-tx-recipient')).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(DEPOSIT);
  expect(screen.queryByRole('button', { name: 'Cancel payment' })).not.toBeInTheDocument();
}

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
  mockReceiveAccount.mockResolvedValue({ history: [chainRow()], historyComplete: true, outgoing: [payment()] });
  mockFees.mockResolvedValue({ rates: { fast: 3, normal: 2, slow: 1 } });
});

// The cancellation of the sale as the device decodes it from the PSBT: it spends the sale's one input (26,000 sats to
// DFX plus its fee of 43) and pays it back to the wallet, less its new fee of 294 sats.
const CANCEL_SUMMARY = {
  inputs: [{ amount: BigInt(26_043) }],
  outputs: [{ address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }],
  fee: BigInt(294),
};

afterAll(() => {
  flags.walletBitcoinCancel = initial;
  setOpenPasskey(undefined);
});

describe('the transaction page of a sale', () => {
  it.each([
    ['a PRF session', false],
    ['a password session', true],
  ])(
    'shows an unconfirmed sale as a sale of BTC for EUR with %s: no recipient, proceeds «about»',
    async (_, password) => {
      open(password);
      await renderPage();
      expect(heading()).toHaveTextContent(SALE_TITLE);
      expect(fact('Status')).toHaveTextContent(SALE_OUTGOING_TITLES.broadcast);
      expect(fact('Status')).toHaveClass('text-[#8A5A00]');
      expect(fact(SALE_SOLD)).toHaveTextContent('0.00026 BTC');
      expect(fact('Network fee')).toHaveTextContent('0.00000043 BTC');
      expect(fact('Total')).toHaveTextContent('0.00026043 BTC');
      expect(fact(SALE_PROCEEDS)).toHaveTextContent('about 10.53 EUR');
      expect(fact(SALE_PAYOUT_ACCOUNT)).toHaveTextContent('CH…2957');
      expect(screen.getByTestId('passkey-sale-proceeds')).toHaveTextContent('≈ +10.53 EUR');
      expect(fact('Transaction ID')).toHaveTextContent(TXID);
      expectNoPaymentWords();
      // Decision: an unconfirmed sale may be cancelled, named as what it does.
      expect(screen.getByTestId('passkey-sale-cancel-hint')).toHaveTextContent(SALE_CANCEL_HINT);
      expect(screen.getByRole('button', { name: SALE_CANCEL })).toBeInTheDocument();
    },
  );

  it('shows a sale wallet-api still sends (not in the chain view yet) as a sale being sent to DFX', async () => {
    const queued = payment({ status: 'queued', broadcastAt: null, cancellable: false });
    mockReceiveAccount.mockResolvedValue({
      history: [],
      historyComplete: true,
      unresolvedPayment: queued,
      outgoing: [queued],
    });
    await renderPage();
    expect(heading()).toHaveTextContent(SALE_TITLE);
    expect(fact('Status')).toHaveTextContent(SALE_OUTGOING_TITLES.queued);
    expect(fact(SALE_PROCEEDS)).toHaveTextContent('about 10.53 EUR');
    expectNoPaymentWords();
    expect(screen.queryByRole('button', { name: SALE_CANCEL })).not.toBeInTheDocument();
  });

  it('shows a confirmed sale DFX has not processed yet as a sale in progress, without Cancel sale', async () => {
    mockReceiveAccount.mockResolvedValue({
      history: [chainRow({ confirmed: true, height: 930_000, time: 1_765_814_400, confirmations: 1 })],
      historyComplete: true,
      outgoing: [payment({ status: 'confirmed', cancellable: false, blockHeight: 930_000 })],
    });
    await renderPage();
    expect(heading()).toHaveTextContent(SALE_TITLE);
    expect(fact('Status')).toHaveTextContent(SALE_CONFIRMED);
    expect(fact(SALE_SOLD)).toHaveTextContent('0.00026 BTC');
    expectNoPaymentWords();
    expect(screen.queryByRole('button', { name: SALE_CANCEL })).not.toBeInTheDocument();
  });

  it('shows a confirmed sale from the chain view alone (a second device, older than the outbox) as a sale', async () => {
    mockReceiveAccount.mockResolvedValue({
      history: [chainRow({ confirmed: true, height: 930_000, time: 1_765_814_400, confirmations: 6 })],
      historyComplete: true,
      outgoing: [],
    });
    await renderPage();
    expect(heading()).toHaveTextContent(SALE_TITLE);
    expect(fact('Status')).toHaveTextContent(SALE_CONFIRMED);
    expect(fact(SALE_PROCEEDS)).toHaveTextContent('about 10.53 EUR');
    expectNoPaymentWords();
  });

  it.each(['rejected', 'failed'])('names a sale wallet-api calls %s as a sale with an open outcome', async (status) => {
    const ended = payment({ status, cancellable: false, reason: 'node said no' });
    mockReceiveAccount.mockResolvedValue({ history: [], historyComplete: true, outgoing: [ended] });
    await renderPage();
    expect(heading()).toHaveTextContent(SALE_TITLE);
    expect(fact('Status')).toHaveTextContent(SALE_NOT_FINAL);
    expect(screen.getByTestId('passkey-tx-open')).toHaveTextContent(PAYMENT_OPEN_HINT);
    expectNoPaymentWords();
  });

  it('names a sale whose cancellation waits or is done as a sale being cancelled, then cancelled', async () => {
    const cancellation = (state: string) => ({ txid: 'b'.repeat(64), state, fee: 251, refund: 25_749, reason: null });
    mockReceiveAccount.mockResolvedValue({
      history: [chainRow()],
      historyComplete: true,
      outgoing: [payment({ cancellable: false, cancellation: cancellation('pending') })],
    });
    await renderPage();
    expect(fact('Status')).toHaveTextContent(SALE_CANCELLING);
    expect(heading()).toHaveTextContent(SALE_TITLE);
    expect(screen.queryByText('Recipient')).not.toBeInTheDocument();
    // The note and the card of the original transaction speak of the sale, not of a payment.
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(SALE_CANCELLATION_TEXTS.pending);
    expect(screen.getByTestId('passkey-tx-original-status')).toHaveTextContent(SALE_CANCELLING);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['without a code', { retryable: false }, SALE_CANCEL_NOT_SENT],
    ['PrepareExpired', { statusCode: 410, code: 'PrepareExpired', retryable: false }, SALE_CANCEL_EXPIRED],
    ['PrepareNotFound', { statusCode: 404, code: 'PrepareNotFound', retryable: false }, SALE_CANCEL_EXPIRED],
  ])('answers a submit of the cancellation of a sale refused %s in the words of a sale', async (_, refusal, text) => {
    const prepared = {
      blockchain: 'Bitcoin',
      prepare: { prepareId: 'cancel-prep', refund: 25_749, fee: 294, originalFee: 43 },
      summary: CANCEL_SUMMARY,
    };
    mockPrepare.mockResolvedValue(prepared);
    mockSend.mockRejectedValue(
      Object.assign(new Error('submit-refused'), {
        code: 'submit-refused',
        prepared,
        signed: { txid: 'c'.repeat(64), hex: '00' },
        refusal,
      }),
    );
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    if (text === SALE_CANCEL_EXPIRED) await confirmPreparedAgain();
    expect(screen.getByRole('alert')).toHaveTextContent(text);
  });

  // A cancellation that can no longer be sent is prepared again once and confirmed anew; here it ends the same way.
  async function confirmPreparedAgain(): Promise<void> {
    await settle();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-cancel-prepared-again')).toHaveTextContent('Nothing was sent.');
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
  }

  // wallet-api ended the prepared cancellation meanwhile and says so at the begin of the passkey confirmation.
  it('answers an expired cancellation of a sale at the passkey gate in the words of a sale', async () => {
    mockPrepare.mockResolvedValue({
      blockchain: 'Bitcoin',
      prepare: { prepareId: 'cancel-prep', refund: 25_749, fee: 294, originalFee: 43 },
      summary: CANCEL_SUMMARY,
    });
    mockSend.mockImplementation(() =>
      confirmTransactionWithPasskey(
        {
          featureOn: async () => true,
          forgetFeature: jest.fn(),
          confirmTransaction: () =>
            Promise.reject(Object.assign(new Error('PrepareExpired'), { statusCode: 410, code: 'PrepareExpired' })),
        },
        { blockchain: 'Bitcoin', prepareId: 'cancel-prep', txid: 'c'.repeat(64) },
      ),
    );
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    await confirmPreparedAgain();
    expect(screen.getByRole('alert')).toHaveTextContent(SALE_CANCEL_EXPIRED);
  });

  // The device's refusals before the signature (@dfx.swiss/wallet 2.0.0-beta.10, DFXswiss/packages#405): nothing was
  // signed, and the cancellation of a sale is named in the words of a sale.
  it.each<[string, string]>([
    ['prepare-expired', SALE_CANCEL_EXPIRED],
    ['prepare-changed', SALE_CANCEL_CHANGED],
    ['sign-check-refused', SALE_CANCEL_NOT_SENT],
  ])('answers the refusal %s of the device before signing the cancellation of a sale', async (code, text) => {
    mockPrepare.mockResolvedValue({
      blockchain: 'Bitcoin',
      prepare: { prepareId: 'cancel-prep', refund: 25_749, fee: 294, originalFee: 43 },
      summary: CANCEL_SUMMARY,
    });
    mockSend.mockRejectedValue(Object.assign(new Error(`internal detail of ${code}`), { code }));
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    if (text === SALE_CANCEL_EXPIRED) await confirmPreparedAgain();
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(SALE_CANCEL_CHANGED).toBe(
      'This cancellation no longer matches what you confirmed. Nothing was sent. Cancel sale prepares a new one.',
    );
  });

  it('shows a sale without a payout account with its proceeds and without the payout account fact', async () => {
    const sale = { currency: 'EUR', amount: '10.53' };
    mockReceiveAccount.mockResolvedValue({
      history: [chainRow({ sale })],
      historyComplete: true,
      outgoing: [payment({ sale })],
    });
    await renderPage();
    expect(heading()).toHaveTextContent(SALE_TITLE);
    expect(fact(SALE_PROCEEDS)).toHaveTextContent('about 10.53 EUR');
    expect(screen.queryByText(SALE_PAYOUT_ACCOUNT)).not.toBeInTheDocument();
    expectNoPaymentWords();
  });

  it('names a refused cancellation of a sale as one of a sale on the card of the original transaction', async () => {
    mockReceiveAccount.mockResolvedValue({
      history: [chainRow()],
      historyComplete: true,
      outgoing: [
        payment({
          cancellable: true,
          cancellation: { txid: 'b'.repeat(64), state: 'failed', fee: 251, refund: 25_749, reason: 'too late' },
        }),
      ],
    });
    await renderPage();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(SALE_CANCELLATION_TEXTS.failed);
    expect(screen.getByTestId('passkey-tx-original-status')).toHaveTextContent(SALE_OUTGOING_TITLES.broadcast);
  });

  it('names the page of the review Cancel sale in the glass design', async () => {
    open(false);
    mockPrepare.mockResolvedValue({
      blockchain: 'Bitcoin',
      prepare: { prepareId: 'cancel-prep', refund: 25_749, fee: 294, originalFee: 43 },
      summary: CANCEL_SUMMARY,
    });
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTxDetail id={TXID} onBack={jest.fn()} onUnknown={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    await settle();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SALE_CANCEL);
    expect(screen.getByTestId('passkey-review-sum')).not.toHaveTextContent('Recipient');
  });

  it.each([
    ['a PRF session', false],
    ['a password session', true],
  ])('offers Cancel sale with the review of a sale with %s, and keeps the sale on Keep', async (_, password) => {
    open(password);
    mockPrepare.mockResolvedValue({
      blockchain: 'Bitcoin',
      prepare: { prepareId: 'cancel-prep', refund: 25_749, fee: 294, originalFee: 43 },
      summary: CANCEL_SUMMARY,
    });
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL }));
    await settle();
    expect(screen.getByRole('heading', { name: SALE_CANCEL_REVIEW_TITLE })).toBeInTheDocument();
    expect(screen.getByText(SALE_CANCEL_REVIEW_BODY)).toBeInTheDocument();
    expect(mockPrepare).toHaveBeenCalledWith(TXID);
    fireEvent.click(screen.getByRole('button', { name: SALE_CANCEL_KEEP }));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('cancel-prep');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('shows an ordinary payment as before: sent, with its recipient and Cancel payment', async () => {
    mockReceiveAccount.mockResolvedValue({
      history: [chainRow({ sale: undefined })],
      historyComplete: true,
      outgoing: [payment({ sale: null })],
    });
    await renderPage();
    expect(heading()).toHaveTextContent('Sent Bitcoin');
    expect(fact('Recipient')).toHaveTextContent('0.00026 BTC');
    expect(screen.getByRole('button', { name: 'Cancel payment' })).toBeInTheDocument();
    expect(screen.queryByText(SALE_PROCEEDS)).not.toBeInTheDocument();
  });

  it('takes the sale from the row or the payment, never from a cancellation of it or an incoming row', () => {
    const row = chainRow({ sale: undefined }) as Parameters<typeof pageSale>[0];
    expect(pageSale(row, payment() as never)).toEqual(SALE);
    expect(pageSale(chainRow() as never)).toEqual(SALE);
    expect(pageSale(row, payment({ replacesTxid: 'c'.repeat(64) }) as never)).toBeUndefined();
    expect(pageSale({ ...row, direction: 'incoming' }, payment() as never)).toBeUndefined();
    expect(pageSale(row)).toBeUndefined();
  });
});

describe('the history list of a sale', () => {
  it('lists a sale wallet-api still sends as «Sold» with the coins and the proceeds, waiting as a sale', () => {
    const row = paymentRow(payment({ status: 'queued' }) as never, 'id-1', t);
    expect(row).toMatchObject({
      type: 'sell',
      title: SALE_ROW_TITLE,
      amount: '-0.00026 BTC',
      fiatValue: '≈ +10.53 EUR',
      pending: true,
      pendingLabel: SALE_OUTGOING_TITLES.queued,
    });
    expect(paymentRow(payment({ sale: null }) as never, 'id-2', t)).toMatchObject({
      type: 'send',
      title: 'Sent Bitcoin',
      fiatValue: '',
    });
  });

  it('turns the pending row of its payment into a sale, also when the row said «Sent»', () => {
    const sentRow = {
      txid: 'c-x',
      type: 'send' as const,
      title: 'Sent',
      date: '',
      amount: '−0.00026 BTC',
      direction: 'out' as const,
      fiatValue: '',
      pending: true,
      pendingLabel: 'Pending',
    };
    const refs = [{ id: 'c-x', txids: [TXID] }];
    const [row] = historyWithPayments([sentRow], refs, [payment() as never], () => 'c-x', t);
    expect(row).toMatchObject({
      type: 'sell',
      title: SALE_ROW_TITLE,
      fiatValue: '≈ +10.53 EUR',
      pendingLabel: SALE_OUTGOING_TITLES.broadcast,
    });
    // A merged row of a sale keeps its own fiat side.
    const [merged] = historyWithPayments(
      [{ ...sentRow, type: 'sell', title: SALE_ROW_TITLE, fiatValue: '≈ +10.50 EUR' }],
      refs,
      [payment() as never],
      () => 'c-x',
      t,
    );
    expect(merged.fiatValue).toBe('≈ +10.50 EUR');
    // An ordinary payment keeps the row it has.
    const [plain] = historyWithPayments([sentRow], refs, [payment({ sale: null }) as never], () => 'c-x', t);
    expect(plain).toMatchObject({ type: 'send', title: 'Sent' });
  });

  it('names the state of the payment of a sale as a sale in every outbox state and cancellation', () => {
    for (const status of ['queued', 'broadcast', 'confirmed'] as const) {
      expect(outgoingTitle(payment({ status }) as never)).toBe(SALE_OUTGOING_TITLES[status]);
    }
    // Replaced without a named cancellation: the faster version reached DFX.
    expect(outgoingTitle(payment({ status: 'replaced' }) as never)).toBe(SALE_OUTGOING_TITLES.confirmed);
    for (const status of ['rejected', 'failed'] as const) {
      expect(outgoingTitle(payment({ status }) as never)).toBe(SALE_NOT_FINAL);
      // A faster version of it: refused itself.
      expect(outgoingTitle(payment({ status, replacesTxid: 'a' }) as never)).toBe(SALE_OUTGOING_TITLES[status]);
    }
    const cancellation = (state: string) => ({ txid: 'b'.repeat(64), state, fee: 1, refund: 1, reason: null });
    expect(outgoingTitle(payment({ cancellation: cancellation('pending') }) as never)).toBe(SALE_CANCELLING);
    expect(outgoingTitle(payment({ cancellation: cancellation('cancelled') }) as never)).toBe(
      SALE_OUTGOING_TITLES.replaced,
    );
    expect(outgoingTitle(payment({ sale: null }) as never)).toBe('Sent, waiting for confirmation');
  });

  it('lists a sale of the Bitcoin history (and its offline copy) as «Sold», unconfirmed and confirmed', () => {
    const rows = [chainRow(), chainRow({ confirmed: true, time: 1_765_814_400 })];
    for (const shown of [rows, displayHistoryRows(rows as never)]) {
      const [unconfirmed, confirmed] = historyItems(shown as never, t, 'en-US');
      expect(unconfirmed).toMatchObject({
        type: 'sell',
        title: SALE_ROW_TITLE,
        amount: '-0.00026043 BTC',
        fiatValue: '≈ +10.53 EUR',
        pending: true,
        pendingLabel: SALE_UNCONFIRMED,
      });
      expect(confirmed).toMatchObject({ type: 'sell', title: SALE_ROW_TITLE, pending: false });
    }
    // The offline copy keeps what the row shows, never the payout account.
    expect(displayHistoryRows(rows as never)[0]).toEqual({
      confirmed: false,
      time: null,
      netAmount: -26_043,
      direction: 'outgoing',
      sale: { currency: 'EUR', amount: '10.53' },
    });
    // An ordinary payment and an incoming row are no sale.
    const [sent, received] = historyItems(
      [chainRow({ sale: undefined }), chainRow({ direction: 'incoming', netAmount: 5_000 })] as never,
      t,
      'en-US',
    );
    expect(sent).toMatchObject({ type: 'send', title: 'Sent Bitcoin', fiatValue: '', pendingLabel: 'Unconfirmed' });
    expect(received).toMatchObject({ type: 'receive', title: 'Received Bitcoin', fiatValue: '' });
  });

  it.each([
    ['pending', SALE_STATES.pending, true],
    ['processing', SALE_STATES.processing, true],
    ['completed', 'Completed', false],
    ['failed', 'Failed', false],
    ['returned', 'Returned', false],
  ] as const)('lists a sell entry of the merged history %s as a sale with its state', (state, text, pending) => {
    const estimated = state === 'pending' || state === 'processing';
    const proceeds = estimated
      ? { currency: 'EUR', amount: '10.53', direction: 'in' as const, estimated: true as const }
      : { currency: 'EUR', amount: '10.49', direction: 'in' as const };
    const entry = {
      id: 'c-Bitcoin-x',
      kind: 'sell' as const,
      state,
      time: '2026-12-15T15:57:30.000Z',
      legs: [{ assetId: 'Bitcoin:BTC', amount: '0.00026', direction: 'out' as const }],
      fiatLegs: [proceeds],
    };
    const row = businessRow(entry, t, 'en-US');
    expect(row).toMatchObject({ type: 'sell', title: SALE_ROW_TITLE, amount: '−0.00026 BTC', pending });
    expect(row.fiatValue).toBe(estimated ? '≈ +10.53 EUR' : state === 'completed' ? '+10.49 EUR' : '');
    expect(businessStateText(entry)).toBe(text);
    if (pending) expect(row.pendingLabel).toBe(text);
    else expect(row.statusLabel ?? 'Completed').toBe(text);
  });

  it('marks only a quoted fiat amount with «≈»', () => {
    expect(fiatLegsText([{ currency: 'EUR', amount: '10.53', direction: 'in', estimated: true }])).toBe('≈ +10.53 EUR');
    expect(fiatLegsText([{ currency: 'EUR', amount: '25', direction: 'out' }])).toBe('−25 EUR');
    expect(businessStateText({ kind: 'buy', state: 'pending' })).toBe('Pending');
  });
});

describe('the sale the Sell page names', () => {
  it('names the payout currency, the quoted proceeds in cents and the masked payout account', () => {
    expect(saleRequest({ currency: 'EUR', estimatedAmount: 10.5312, iban: 'CH93 0076 2011 6238 5295 7' })).toEqual(
      SALE,
    );
    expect(saleRequest({ currency: 'chf', estimatedAmount: 1000 })).toEqual({
      currency: 'CHF',
      amount: '1000.00',
      payoutAccount: null,
    });
  });

  it.each([
    ['no currency', { estimatedAmount: 10 }],
    ['a currency that is no ISO code', { currency: 'EURO', estimatedAmount: 10 }],
    ['no proceeds', { currency: 'EUR' }],
    ['proceeds of zero', { currency: 'EUR', estimatedAmount: 0.001 }],
    ['proceeds that are no number', { currency: 'EUR', estimatedAmount: Number.NaN }],
    ['proceeds out of range', { currency: 'EUR', estimatedAmount: 1e13 }],
  ])('names no sale for %s', (_, quote) => {
    expect(saleRequest(quote)).toBeUndefined();
  });

  it('never keeps more of the IBAN than its country code and its last four characters', () => {
    expect(maskedPayoutAccount('de89 3704 0044 0532 0130 00')).toBe('DE…3000');
    for (const value of [undefined, null, '', 'CH93', 'not an iban', '9300762011623852957']) {
      expect(maskedPayoutAccount(value)).toBeNull();
    }
  });

  it('reads a sale of an answer only when wallet-api names one', () => {
    expect(saleOf({ sale: SALE })).toEqual(SALE);
    expect(saleOf({ sale: { currency: 'EUR', amount: '1' } })).toEqual({
      currency: 'EUR',
      amount: '1',
      payoutAccount: null,
    });
    for (const row of [undefined, null, {}, { sale: null }, { sale: 'EUR' }, { sale: { currency: 'EUR' } }]) {
      expect(saleOf(row)).toBeUndefined();
    }
    expect(saleProceedsText(SALE)).toBe('≈ +10.53 EUR');
  });
});

describe('the texts of a sale', () => {
  const TEXTS = [
    SALE_TITLE,
    SALE_ROW_TITLE,
    SALE_SOLD,
    SALE_PROCEEDS,
    SALE_PROCEEDS_ABOUT,
    SALE_PAYOUT_ACCOUNT,
    ...Object.values(SALE_OUTGOING_TITLES),
    SALE_CANCELLING,
    SALE_NOT_FINAL,
    PAYMENT_NOT_FINAL,
    PAYMENT_NOT_FINAL_HINT,
    PAYMENT_NOT_FINAL_STATUS,
    PAYMENT_OPEN_HINT,
    IMPORT_NOT_FINAL_HINT,
    SALE_UNCONFIRMED,
    SALE_CONFIRMED,
    ...Object.values(SALE_STATES),
    SALE_CANCEL,
    SALE_CANCEL_HINT,
    SALE_CANCEL_REVIEW_TITLE,
    SALE_CANCEL_REVIEW_BODY,
    SALE_CANCEL_KEEP,
    ...Object.values(SALE_CANCELLATION_TEXTS),
    SALE_CANCEL_EXPIRED,
    SALE_CANCEL_CHANGED,
    SALE_CANCEL_NOT_SENT,
    // A sale sped up.
    SALE_SPEEDING_UP,
    SALE_CONFIRMED_WITHOUT_SPEED_UP,
    ...Object.values(SALE_SPEED_UP_TEXTS),
    SALE_SPEED_UP_RATE_EVERYTHING,
    SALE_SPEED_UP_REVIEW_TITLE,
    SALE_SPEED_UP_REVIEW_BODY,
  ];

  it.each([
    ['de', de],
    ['fr', fr],
    ['it', italian],
  ])('has every text in %s', (_, language) => {
    const home = (language as Record<string, Record<string, string>>)['screens/home'];
    for (const text of TEXTS) {
      expect(home[text]).toEqual(expect.any(String));
      expect(home[text]).not.toBe('');
    }
    expect(home[SALE_PROCEEDS_ABOUT]).toContain('{{amount}} {{currency}}');
  });
});
