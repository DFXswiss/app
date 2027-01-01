const mockReceiveFor = jest.fn();
const mockCreateAccount = jest.fn();
const mockValidateIban = jest.fn();
const mockCloseServices = jest.fn();
const mockCanClose = true;
const mockSendTransaction = jest.fn();
const mockCanSendTransaction = jest.fn();
const mockGetTransactionByRequestId = jest.fn();

const mockEth = { name: 'ETH', blockchain: 'Ethereum' };
const mockChf = { name: 'CHF' };
const mockAssets = [mockEth, { name: 'BTC', blockchain: 'Bitcoin' }];
const mockCurrencies = [mockChf, { name: 'EUR' }];
const mockAllowedCountries: unknown[] = [];
const mockBankAccount = { id: 1, iban: 'CH9300762011623852957' };
let mockBankAccounts: { id: number; iban: string }[] | undefined;
let mockAppParams: Record<string, unknown>;
let mockActiveWallet: string | undefined;
let mockFollowed: { txid?: string };
let mockRow: Record<string, unknown> | undefined;

const mockGetAssets = () => mockAssets;
const mockFindByName = (list: { name: string }[], name?: string) => list.find((i) => i.name === name);
const mockGetAccount = (accounts: { iban: string }[], iban: string) => accounts.find((a) => a.iban === iban);

jest.mock('@dfx.swiss/react', () => ({
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    LIMIT_EXCEEDED: 'LimitExceeded',
    KYC_REQUIRED: 'KycRequired',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    KYC_REQUIRED_INSTANT: 'KycRequiredInstant',
    BANK_TRANSACTION_MISSING: 'BankTransactionMissing',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
  },
  TransactionType: { SELL: 'Sell' },
  Utils: {
    formatAmount: (n: number) => String(n),
    formatAmountCrypto: (n: number) => String(n),
    formatIban: (iban: string) => iban,
  },
  Validations: { Iban: () => ({ validate: (iban: string) => mockValidateIban(iban) }) },
  useAsset: () => ({ getAsset: mockFindByName }),
  useAssetContext: () => ({ getAssets: mockGetAssets }),
  useBankAccount: () => ({ getAccount: mockGetAccount }),
  useBankAccountContext: () => ({
    bankAccounts: mockBankAccounts,
    createAccount: (...args: unknown[]) => mockCreateAccount(...args),
  }),
  useFiat: () => ({ getCurrency: mockFindByName }),
  useSell: () => ({
    get currencies() {
      return mockCurrencies;
    },
    receiveFor: (...args: unknown[]) => mockReceiveFor(...args),
  }),
  useTransaction: () => ({
    getTransactionByRequestId: (...args: unknown[]) => mockGetTransactionByRequestId(...args),
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: {},
  CopyButton: () => null,
  DfxIcon: () => null,
  IconColor: {},
  IconSize: {},
  IconVariant: {},
  SpinnerSize: {},
  SpinnerVariant: {},
  StyledButton: ({ label, onClick, isLoading }: any) => (
    <button
      type="button"
      aria-busy={isLoading}
      onClick={() => {
        Promise.resolve(onClick()).catch(() => undefined);
      }}
    >
      {label}
    </button>
  ),
  StyledButtonColor: {},
  StyledButtonWidth: {},
  StyledDataTable: ({ children }: any) => <div>{children}</div>,
  StyledDataTableRow: ({ label, children }: any) => (
    <div>
      {label}
      {children}
    </div>
  ),
  StyledHorizontalStack: ({ children }: any) => <div>{children}</div>,
  StyledInfoText: ({ children }: any) => <div>{children}</div>,
  StyledInfoTextSize: {},
  StyledLink: ({ label }: any) => <div>{label}</div>,
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('src/components/payment/payment-info-sell', () => ({
  PaymentInformationContent: ({ info }: any) => <div data-testid="payment-info">{info.uid}</div>,
}));
jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('../components/quote-error-hint', () => ({
  QuoteErrorHint: ({ error }: any) => <div data-testid="quote-error">{error}</div>,
}));
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { SELL: 'sell', CANCEL: 'cancel' },
  // a partner redirect: Close hands the customer back to the partner (shown only then)
  useAppHandlingContext: () => ({ closeServices: mockCloseServices, canClose: mockCanClose, isEmbedded: false }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    allowedCountries: mockAllowedCountries,
    translate: (_namespace: string, key: string) => key,
  }),
}));
jest.mock('src/contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey' },
  useWalletContext: () => ({ activeWallet: mockActiveWallet }),
}));
// passkey-submit reads its texts from passkey-host, which loads the wallet SDK; the screen needs only the codes.
jest.mock('src/components/home/wallet/passkey-host', () => ({
  PASSKEY_GENERIC_ERROR: 'Something went wrong. Please try again.',
  passkeyMessage: (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.'),
}));
jest.mock('src/components/home/wallet/passkey-payment-status', () => ({
  useSubmittedPayment: (txid: string | undefined) => {
    mockFollowed = { txid };
    return txid && mockRow;
  },
}));
jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: 800 }),
}));
jest.mock('../hooks/app-params.hook', () => ({ useAppParams: () => mockAppParams }));
jest.mock('../hooks/guard.hook', () => ({ useAddressGuard: () => undefined }));
jest.mock('../hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({
    sendTransaction: (...args: unknown[]) => mockSendTransaction(...args),
    canSendTransaction: () => mockCanSendTransaction(),
  }),
}));

import { act, cleanup, render, screen } from '@testing-library/react';
import SellInfoScreen from 'src/screens/sell-info.screen';
import {
  PASSKEY_ERROR_EXPIRED,
  PASSKEY_ERROR_SIGN_CHECK_REFUSED,
  PASSKEY_ERROR_SWAP_CHANGED,
} from 'src/components/home/wallet/passkey-error-text';
import { PAYMENT_MAY_HAVE_BEEN_SENT, PAYMENT_REFUSED } from 'src/components/home/wallet/passkey-submit';
import { SELL_FAILED_MANUAL, WALLET_SELL_FAILED } from 'src/util/sell-failure';

// An error of the wallet package with its code (the device's refusals before the signature, a failed submit).
function coded(code: string, fields: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(code), { code, ...fields });
}

const completionText = 'Nice! You are all set! Give us a minute to handle your transaction.';
const confirmLabel = 'Complete transaction in your wallet';

function baseAppParams(overrides: Record<string, unknown> = {}) {
  return {
    assetIn: 'ETH',
    assetOut: 'CHF',
    amountIn: '0.1',
    amountOut: undefined,
    bankAccount: mockBankAccount.iban,
    externalTransactionId: 'ext-1',
    availableBlockchains: ['Ethereum'],
    ...overrides,
  };
}

function quote(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    uid: `uid-${id}`,
    timestamp: new Date().toISOString(),
    amount: 0.1,
    estimatedAmount: 250,
    currency: mockChf,
    asset: mockEth,
    beneficiary: { iban: mockBankAccount.iban, name: 'DFX AG' },
    minVolume: 0.001,
    maxVolume: 100,
    rate: 2500,
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
  });
}

async function renderScreen() {
  const view = render(<SellInfoScreen />);
  await flush();
  return view;
}

async function advance(milliseconds: number) {
  await act(async () => {
    jest.advanceTimersByTime(milliseconds);
  });
  await flush();
}

// The order with its countdown running, as a customer sees it before the click: before the first tick the countdown
// reads as ended, and the screen loads a new quote as soon as a send ends.
async function renderRunningQuote() {
  await renderScreen();
  await advance(1000);
}

// The first tick renders the running countdown before the rest of the 15 minutes passes.
async function expireQuote() {
  await advance(1000);
  await advance(15 * 60 * 1000);
}

async function clickButton(name: string) {
  await act(async () => {
    screen.getByRole('button', { name }).click();
  });
  await flush();
}

async function expectCloseWithFirstOrder() {
  await clickButton('Close');
  expect(mockCloseServices).toHaveBeenCalledTimes(1);
  expect(mockCloseServices).toHaveBeenCalledWith(
    { type: 'sell', isComplete: true, sell: expect.objectContaining({ uid: 'uid-1' }) },
    false,
  );
}

describe('SellInfoScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockBankAccounts = [mockBankAccount];
    mockAppParams = baseAppParams();
    mockActiveWallet = 'mm';
    mockCanSendTransaction.mockReturnValue(true);
    mockValidateIban.mockReturnValue(true);
    mockGetTransactionByRequestId.mockRejectedValue(new Error('Not Found'));
    let quotes = 0;
    mockReceiveFor.mockImplementation(() => {
      quotes += 1;
      return Promise.resolve(quote(quotes));
    });
  });

  afterEach(() => {
    cleanup();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('keeps the confirmed order when the quote expires on the completion view', async () => {
    mockSendTransaction.mockResolvedValue('0xtx');
    await renderScreen();
    await advance(1000);
    await clickButton(confirmLabel);
    expect(screen.getByText(completionText)).toBeInTheDocument();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    // Only a payment of the passkey wallet has a row at wallet-api to follow.
    expect(mockFollowed.txid).toBeUndefined();

    await expireQuote();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    await expectCloseWithFirstOrder();
  });

  it('does not refresh the quote while the wallet send is pending and closes with the confirmed order', async () => {
    let resolveSend: (value: unknown) => void = () => undefined;
    mockSendTransaction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    await renderScreen();
    await advance(1000);
    await clickButton(confirmLabel);
    expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ uid: 'uid-1' }));

    await expireQuote();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSend('0xtx');
    });
    await flush();
    expect(screen.getByText(completionText)).toBeInTheDocument();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    await expectCloseWithFirstOrder();
  });

  it('refreshes a quote that expired during a wallet send once the send fails', async () => {
    let rejectSend: (error: unknown) => void = () => undefined;
    mockSendTransaction.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectSend = reject;
        }),
    );
    await renderScreen();
    await advance(1000);
    await clickButton(confirmLabel);
    await expireQuote();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectSend({ code: 4001 });
    });
    await flush();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-2');
    expect(screen.queryByText(completionText)).not.toBeInTheDocument();
  });

  describe('a failed passkey payment', () => {
    beforeEach(() => {
      mockActiveWallet = 'Passkey';
    });

    it.each([
      ['prepare-expired', PASSKEY_ERROR_EXPIRED],
      ['prepare-changed', PASSKEY_ERROR_SWAP_CHANGED],
      ['sign-check-refused', PASSKEY_ERROR_SIGN_CHECK_REFUSED],
    ])('names the refusal %s under the button and keeps the order', async (code, text) => {
      mockSendTransaction.mockRejectedValueOnce(coded(code)).mockResolvedValueOnce('txid-2');
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(text);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-1');
      expect(mockReceiveFor).toHaveBeenCalledTimes(1);

      // The next click prepares a new payment of the same order and clears the text.
      await clickButton(confirmLabel);
      expect(mockSendTransaction).toHaveBeenCalledTimes(2);
      expect(mockSendTransaction).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'uid-1' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText(completionText)).toBeInTheDocument();
    });

    it('shows the general failure for an error without a known cause', async () => {
      mockSendTransaction.mockRejectedValueOnce(new Error('boom'));
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(WALLET_SELL_FAILED);
      expect(screen.queryByText('boom')).not.toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: confirmLabel })).toBeInTheDocument();
    });

    it("shows wallet-api's sentence of a refused prepare", async () => {
      mockSendTransaction.mockRejectedValueOnce(
        coded('AmountInvalid', { statusCode: 422, userMessage: 'Your balance is too low.', retryable: false }),
      );
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent('Your balance is too low.');
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();
    });

    it('keeps the button for a refused submit, which sent nothing', async () => {
      mockSendTransaction.mockRejectedValueOnce(coded('submit-refused'));
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(PAYMENT_REFUSED);
      expect(screen.getByRole('button', { name: confirmLabel })).toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('follows the payment after its submit', async () => {
      mockSendTransaction.mockResolvedValueOnce('txid-1');
      await renderRunningQuote();
      expect(mockFollowed.txid).toBeUndefined();
      await clickButton(confirmLabel);
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(mockFollowed.txid).toBe('txid-1');

      // Review 2 at 292cb89e: wallet-api's row is the one source of this payment, the order is not asked any more.
      const asked = mockGetTransactionByRequestId.mock.calls.length;
      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xother' });
      await advance(15000);
      expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(asked);
      expect(mockFollowed.txid).toBe('txid-1');
    });

    it.each([
      ['rejected', '2026-12-30T10:00:00.000Z'],
      ['rejected', null],
      ['failed', null],
    ])('brings no order back for a %s payment (broadcast at %s): the outcome is open', async (status, broadcastAt) => {
      mockSendTransaction.mockResolvedValueOnce('txid-1');
      mockRow = { txid: 'txid-1', status, broadcastAt };
      try {
        await renderRunningQuote();
        await clickButton(confirmLabel);
        // The expired order loads no new quote either.
        await expireQuote();
        expect(mockReceiveFor).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('sell-not-final')).toHaveTextContent('Sale sent, outcome open');
        expect(screen.getByTestId('sell-not-final')).toHaveTextContent('please do not pay again');
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();
        expect(screen.queryByText(/Nothing left your wallet/)).not.toBeInTheDocument();
        expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      } finally {
        mockRow = undefined;
      }
    });

    // A payment without a known transaction has no row to follow at wallet-api: only this one still waits for the order.
    it('hides the button for a payment that may have been sent and completes once it arrives', async () => {
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      await renderScreen();
      await advance(1000);
      await clickButton(confirmLabel);

      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(PAYMENT_MAY_HAVE_BEEN_SENT);
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      // The manual transfer with its address goes too: it would be a second payment.
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();

      // The order stays while the payment may be on its way: no new quote replaces the one the poll waits for.
      await expireQuote();
      expect(mockReceiveFor).toHaveBeenCalledTimes(1);
      expect(mockGetTransactionByRequestId).toHaveBeenLastCalledWith(1);

      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xin' });
      await advance(5000);
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    // Review 2 at 289a2d3b: wallet-api refused the submit of a payment it had taken and the read of its row failed
    // (checkedSubmit keeps it as unknown, with the prepared transaction). The page follows that transaction at
    // wallet-api from this moment; the poll of the order never answers here.
    const unknownWithTxid = () =>
      coded('submit-unknown', { prepared: { prepare: { prepareId: 'p-1', txid: 'txid-9' } }, signed: {} });

    it('follows the prepared transaction of an unknown outcome at once and completes when wallet-api names it', async () => {
      mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(mockFollowed.txid).toBe('txid-9');
      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(PAYMENT_MAY_HAVE_BEEN_SENT);
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();

      // The transaction is confirmed later: the row reaches the page through the hook, and the completion opens.
      mockRow = { txid: 'txid-9', status: 'confirmed', broadcastAt: '2026-12-30T10:00:00.000Z' };
      try {
        await advance(1000);
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.queryByTestId('sell-info-payment-error')).not.toBeInTheDocument();
        expect(mockFollowed.txid).toBe('txid-9');
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(mockReceiveFor).toHaveBeenCalledTimes(1);
      } finally {
        mockRow = undefined;
      }
    });

    // Review 2 at 292cb89e: the followed transaction has one source. The order is not asked once the page follows it,
    // and an answer of the order that was on its way neither opens the completion nor replaces the transaction.
    it('asks the order no more once it follows the prepared transaction, and drops a late answer of it', async () => {
      let answerOrder: (tx: unknown) => void = () => undefined;
      await renderRunningQuote();
      mockGetTransactionByRequestId.mockImplementation(
        () =>
          new Promise((resolve) => {
            answerOrder = resolve;
          }),
      );
      await advance(5000);
      const asked = mockGetTransactionByRequestId.mock.calls.length;
      expect(asked).toBeGreaterThan(0);

      mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
      await clickButton(confirmLabel);
      expect(mockFollowed.txid).toBe('txid-9');
      // The waiting page offers neither the button nor the manual transfer.
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();

      // The late answer of the order, before wallet-api named the transaction.
      await act(async () => {
        answerOrder({ inputTxId: '0xother' });
      });
      await flush();
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();
      expect(mockFollowed.txid).toBe('txid-9');

      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xother' });
      await advance(15000);
      expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(asked);
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();
      expect(mockFollowed.txid).toBe('txid-9');

      // wallet-api names the transaction as refused: the open outcome of that transaction, and still no order.
      mockRow = { txid: 'txid-9', status: 'rejected', broadcastAt: null };
      try {
        await advance(15000);
        expect(screen.getByTestId('sell-not-final')).toHaveTextContent('Sale sent, outcome open');
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();
        expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(asked);
        expect(mockFollowed.txid).toBe('txid-9');
      } finally {
        mockRow = undefined;
      }
    });

    it('drops an answer of the order that arrives while the wallet sends', async () => {
      let answerOrder: (tx: unknown) => void = () => undefined;
      let resolveSend: (value: unknown) => void = () => undefined;
      await renderRunningQuote();
      mockGetTransactionByRequestId.mockImplementation(
        () =>
          new Promise((resolve) => {
            answerOrder = resolve;
          }),
      );
      await advance(5000);
      mockSendTransaction.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSend = resolve;
          }),
      );
      await clickButton(confirmLabel);
      await act(async () => {
        answerOrder({ inputTxId: '0xother' });
      });
      await flush();
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();

      await act(async () => {
        resolveSend('txid-1');
      });
      await flush();
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(mockFollowed.txid).toBe('txid-1');
    });

    it('shows the open outcome when wallet-api names the followed transaction as refused', async () => {
      mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
      await renderRunningQuote();
      await clickButton(confirmLabel);
      mockRow = { txid: 'txid-9', status: 'rejected', broadcastAt: null };
      try {
        await advance(1000);
        expect(screen.getByTestId('sell-not-final')).toHaveTextContent('Sale sent, outcome open');
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      } finally {
        mockRow = undefined;
      }
    });

    // Review 2 at b82aa665: the row that ends a lost submit can say that the payment is being or was cancelled. DFX
    // receives nothing from it, so the page shows that state and never its success.
    it.each([
      ['replaced', 'cancelled', 'Sale cancelled'],
      ['broadcast', 'cancelled', 'Sale cancelled'],
      ['rejected', 'cancelled', 'Sale cancelled'],
      ['broadcast', 'pending', 'Sale is being cancelled…'],
    ])(
      'shows the cancellation, not a success, when the row of a lost submit is %s with a cancellation %s',
      async (status, state, title) => {
        mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
        await renderRunningQuote();
        await clickButton(confirmLabel);
        mockRow = { txid: 'txid-9', status, broadcastAt: '2026-12-30T10:00:00.000Z', cancellation: { state } };
        try {
          await advance(1000);
          expect(screen.getByTestId('sell-cancelled')).toHaveTextContent(title);
          expect(screen.queryByText(completionText)).not.toBeInTheDocument();
          expect(screen.queryByText(/We will inform you by email/)).not.toBeInTheDocument();
          expect(screen.queryByTestId('sell-not-final')).not.toBeInTheDocument();
          expect(screen.queryByTestId('sell-info-payment-error')).not.toBeInTheDocument();
          expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
          expect(mockFollowed.txid).toBe('txid-9');
          expect(mockSendTransaction).toHaveBeenCalledTimes(1);

          // Review 2 at 292cb89e: the page that called the service learns of no sale, neither an executed one nor one
          // it has to pay.
          await clickButton('Close');
          expect(mockCloseServices).toHaveBeenCalledTimes(1);
          expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel' }, false);
        } finally {
          mockRow = undefined;
        }
      },
    );

    it.each([
      ['cancelled', 'Sale cancelled'],
      ['pending', 'Sale is being cancelled…'],
    ])('replaces the success of a submitted payment once its cancellation is %s', async (state, title) => {
      mockSendTransaction.mockResolvedValueOnce('txid-1');
      await renderRunningQuote();
      await clickButton(confirmLabel);
      expect(screen.getByText(completionText)).toBeInTheDocument();
      mockRow = {
        txid: 'txid-1',
        status: 'broadcast',
        broadcastAt: '2026-12-30T10:00:00.000Z',
        cancellation: { state },
      };
      try {
        await advance(1000);
        expect(screen.getByTestId('sell-cancelled')).toHaveTextContent(title);
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();
      } finally {
        mockRow = undefined;
      }
    });
  });

  it('offers the manual transfer after a failed payment of another wallet', async () => {
    mockSendTransaction.mockRejectedValueOnce(new Error('chain switch failed'));
    await renderRunningQuote();
    await clickButton(confirmLabel);

    expect(screen.getByTestId('error-hint')).toHaveTextContent(SELL_FAILED_MANUAL);
    expect(screen.queryByTestId('sell-info-payment-error')).not.toBeInTheDocument();
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(completionText)).not.toBeInTheDocument();

    // Retry loads the order again; it submits nothing.
    await clickButton('Retry');
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-2');
  });

  it('keeps the order without a text when the user rejects the payment in the wallet', async () => {
    mockSendTransaction.mockRejectedValueOnce({ code: 4001 });
    await renderRunningQuote();
    await clickButton(confirmLabel);

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-1');
    expect(screen.getByRole('button', { name: confirmLabel })).toBeInTheDocument();
  });

  it('completes with the order the status poll resolved', async () => {
    await renderScreen();
    await advance(5000);
    expect(mockGetTransactionByRequestId).toHaveBeenCalledWith(1);
    expect(screen.queryByText(completionText)).not.toBeInTheDocument();

    mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xin' });
    await advance(5000);
    expect(screen.getByText(completionText)).toBeInTheDocument();
    expect(screen.getByText('0xin')).toBeInTheDocument();

    await expireQuote();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    await expectCloseWithFirstOrder();
  });

  it('refreshes an expired quote on the form', async () => {
    await renderScreen();
    expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-1');
    await advance(1000);

    let resolveQuote: (value: unknown) => void = () => undefined;
    mockReceiveFor.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveQuote = resolve;
        }),
    );
    await advance(15 * 60 * 1000);
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    await act(async () => {
      resolveQuote(quote(2));
    });
    await flush();
    expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-2');
  });

  it('closes as not complete when no wallet is connected', async () => {
    mockActiveWallet = undefined;
    await renderScreen();
    await clickButton(confirmLabel);
    expect(mockSendTransaction).not.toHaveBeenCalled();
    expect(mockCloseServices).toHaveBeenCalledWith(
      { type: 'sell', isComplete: false, sell: expect.objectContaining({ uid: 'uid-1' }) },
      false,
    );

    await expireQuote();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-2');
  });

  it('completes without sending when the wallet can no longer send', async () => {
    await renderScreen();
    mockCanSendTransaction.mockReturnValue(false);
    await clickButton(confirmLabel);
    expect(mockSendTransaction).not.toHaveBeenCalled();
    expect(screen.getByText(completionText)).toBeInTheDocument();
  });

  it('offers no wallet button when the wallet cannot send', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    await renderScreen();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
  });

  it('requests the spend amount', async () => {
    await renderScreen();
    expect(mockReceiveFor).toHaveBeenCalledWith({
      asset: mockEth,
      currency: mockChf,
      iban: mockBankAccount.iban,
      externalTransactionId: 'ext-1',
      exactPrice: true,
      amount: 0.1,
    });
  });

  it('requests the target amount when only amount-out is present', async () => {
    mockAppParams = baseAppParams({ amountIn: undefined, amountOut: '250', availableBlockchains: undefined });
    await renderScreen();
    expect(mockReceiveFor).toHaveBeenCalledWith(expect.objectContaining({ targetAmount: 250 }));
    expect(mockReceiveFor.mock.calls[0][0]).not.toHaveProperty('amount');
  });

  it('keeps the selected asset and currency when the parameters change', async () => {
    const { rerender } = await renderScreen();
    mockAppParams = baseAppParams({ assetIn: 'BTC', assetOut: 'EUR', amountIn: '0.2' });
    rerender(<SellInfoScreen />);
    await flush();
    expect(mockReceiveFor).toHaveBeenLastCalledWith(
      expect.objectContaining({ asset: mockEth, currency: mockChf, amount: 0.2 }),
    );
  });

  it('omits the beneficiary name when there is none', async () => {
    mockReceiveFor.mockResolvedValue(quote(1, { beneficiary: { iban: mockBankAccount.iban } }));
    await renderScreen();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByText('Beneficiary name')).not.toBeInTheDocument();
  });

  it('reports missing route information', async () => {
    mockAppParams = baseAppParams({
      assetIn: undefined,
      assetOut: undefined,
      amountIn: undefined,
      bankAccount: undefined,
    });
    await renderScreen();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Missing required information');
    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  it('waits for the bank accounts', async () => {
    mockBankAccounts = undefined;
    await renderScreen();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  // SEC-077: the unsigned bank-account link parameter never adds an IBAN without the customer's confirmation.
  it('does not create an unknown bank account from the link without a user action', async () => {
    mockBankAccounts = [];
    const { rerender } = await renderScreen();
    mockBankAccounts = [];
    rerender(<SellInfoScreen />);
    await flush();
    expect(mockCreateAccount).not.toHaveBeenCalled();
    expect(mockReceiveFor).not.toHaveBeenCalled();
    expect(screen.getByTestId('bank-account-param-iban')).toHaveTextContent(mockBankAccount.iban);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('creates the bank account once the user confirms it and quotes with it', async () => {
    let resolveAccount: (value: unknown) => void = () => undefined;
    mockCreateAccount.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAccount = resolve;
        }),
    );
    mockBankAccounts = [];
    await renderScreen();
    await clickButton('Add bank account');
    expect(mockCreateAccount).toHaveBeenCalledTimes(1);
    expect(mockCreateAccount).toHaveBeenCalledWith({ iban: mockBankAccount.iban });
    expect(mockReceiveFor).not.toHaveBeenCalled();

    await act(async () => {
      resolveAccount(mockBankAccount);
    });
    await flush();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(mockReceiveFor).toHaveBeenCalledWith(expect.objectContaining({ iban: mockBankAccount.iban }));
  });

  it('shows an error when the confirmed bank account cannot be created', async () => {
    mockCreateAccount.mockRejectedValue({ message: 'not supported' });
    mockBankAccounts = [];
    await renderScreen();
    await clickButton('Add bank account');
    expect(mockCreateAccount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('not supported');
    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  it('shows an error for an invalid IBAN', async () => {
    mockValidateIban.mockReturnValue('iban_invalid');
    mockBankAccounts = [];
    await renderScreen();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid IBAN: iban_invalid');
    expect(mockCreateAccount).not.toHaveBeenCalled();
  });

  it.each([
    { error: {}, expectedMessage: 'Unknown error' },
    { error: { message: 'Quote failed' }, expectedMessage: 'Quote failed' },
  ])('shows the quote error $expectedMessage and retries', async ({ error, expectedMessage }) => {
    mockReceiveFor.mockRejectedValueOnce(error);
    await renderScreen();
    expect(screen.getByTestId('error-hint')).toHaveTextContent(expectedMessage);
    await clickButton('Retry');
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  it.each([
    'AmountTooLow',
    'AmountTooHigh',
    'LimitExceeded',
    'KycRequired',
    'KycDataRequired',
    'KycRequiredInstant',
    'BankTransactionMissing',
    'BankTransactionOrVideoMissing',
    'VideoIdentRequired',
    'NationalityNotAllowed',
    'IbanCurrencyMismatch',
    'PaymentMethodNotAllowed',
    'TradingNotAllowed',
    'RecommendationRequired',
    'EmailRequired',
  ])('offers no payment for a quote with the error %s', async (error) => {
    mockReceiveFor.mockResolvedValue(quote(1, { error }));
    await renderScreen();
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
  });

  describe('the quote error TaxResidenceRequired (sent only while the API switch kycTaxResidence is on)', () => {
    it('offers no payment for it when the API sends it', async () => {
      mockReceiveFor.mockResolvedValue(quote(1, { error: 'TaxResidenceRequired' }));
      await renderScreen();
      expect(mockReceiveFor).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    });

    it('offers the payment when the API does not send it', async () => {
      mockReceiveFor.mockResolvedValue(quote(1));
      await renderScreen();
      expect(mockReceiveFor).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    });
  });

  it('shows the minimum amount for a quote below it and cancels on close', async () => {
    mockReceiveFor.mockResolvedValue(quote(1, { error: 'AmountTooLow' }));
    await renderScreen();
    expect(screen.getByText('Entered amount is below minimum deposit of {{amount}} {{currency}}')).toBeInTheDocument();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();

    await clickButton('Close');
    expect(mockCloseServices).toHaveBeenCalledTimes(1);
    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel' }, false);
  });

  it('shows the maximum amount for a quote above it', async () => {
    mockReceiveFor.mockResolvedValue(quote(1, { error: 'AmountTooHigh' }));
    await renderScreen();
    expect(screen.getByText('Entered amount is above maximum deposit of {{amount}} {{currency}}')).toBeInTheDocument();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  it('shows the quote error hint for a quote that requires KYC', async () => {
    mockReceiveFor.mockResolvedValue(quote(1, { error: 'KycRequired' }));
    await renderScreen();
    expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  it('replaces the minimum amount with the quote error hint when the next quote requires KYC', async () => {
    const minimumText = 'Entered amount is below minimum deposit of {{amount}} {{currency}}';
    mockReceiveFor.mockResolvedValueOnce(quote(1, { error: 'AmountTooLow' }));
    const { rerender } = await renderScreen();
    expect(screen.getByText(minimumText)).toBeInTheDocument();

    mockReceiveFor.mockResolvedValueOnce(quote(2, { error: 'KycRequired' }));
    mockAppParams = baseAppParams({ amountIn: '0.2' });
    rerender(<SellInfoScreen />);
    await flush();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
    expect(screen.queryByText(minimumText)).not.toBeInTheDocument();
  });
});
