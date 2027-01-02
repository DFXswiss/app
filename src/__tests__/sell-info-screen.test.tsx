const mockReceiveFor = jest.fn();
const mockCreateAccount = jest.fn();
const mockValidateIban = jest.fn();
const mockCloseServices = jest.fn();
const mockCanClose = true;
const mockSendTransaction = jest.fn();
const mockCanSendTransaction = jest.fn();
const mockGetTransactionByRequestId = jest.fn();
const mockPaymentOutcome = jest.fn();
let mockSession: { account: number; address: string };
// wallet-api's config and event stream, which only the tests with the real live updates (mockRealLive) reach.
const mockGetConfig = jest.fn();
const mockOpenStream = jest.fn();

const mockEth = { name: 'ETH', blockchain: 'Ethereum' };
const mockChf = { name: 'CHF' };
const mockAssets = [mockEth, { name: 'BTC', blockchain: 'Bitcoin' }];
const mockCurrencies = [mockChf, { name: 'EUR' }];
const mockAllowedCountries: unknown[] = [];
const mockBankAccount = { id: 1, iban: 'CH9300762011623852957' };
let mockBankAccounts: { id: number; iban: string }[] | undefined;
let mockAppParams: Record<string, unknown>;
let mockActiveWallet: string | undefined;

const mockPaymentInfoText = ({ uid, amount, asset, depositAddress }: any): string =>
  [uid, amount, asset.name, asset.blockchain, depositAddress].join(' ');
const paymentInfoText = mockPaymentInfoText;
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
  useAuthContext: () => ({ session: mockSession }),
  useWalletApi: () => ({ getConfig: () => mockGetConfig() }),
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
  // The values the real one shows (showAmount), after the order's own ID.
  PaymentInformationContent: ({ info }: any) => <div data-testid="payment-info">{mockPaymentInfoText(info)}</div>,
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
// The wallet's events (passkey-live.ts): the stream the page opens, and the version every announcement raises. With
// mockRealLive a test runs the page on the real live updates instead, over wallet-api's config and stream above.
const mockUsePasskeyLiveUpdates = jest.fn();
const mockPublishLiveVersion = jest.fn();
let mockLiveVersion = 0;
const mockLiveListeners = new Set<() => void>();
let mockOpenPasskey: { token: string; keys: object } | undefined;
let mockRealLive = false;
jest.mock('src/util/wallet-event-stream', () => ({
  ...jest.requireActual('src/util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
jest.mock('src/components/home/wallet/passkey-live', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const actual = jest.requireActual('src/components/home/wallet/passkey-live');
  const subscribe = (listener: () => void) => {
    mockLiveListeners.add(listener);
    return () => mockLiveListeners.delete(listener);
  };
  const version = () => (mockRealLive ? actual.getLiveVersion() : mockLiveVersion);
  return {
    ...actual,
    publishLiveVersion: () => mockPublishLiveVersion(),
    useLiveVersion: () =>
      useSyncExternalStore(
        (listener: () => void) => (mockRealLive ? actual.subscribeLiveVersion(listener) : subscribe(listener)),
        version,
        version,
      ),
    usePasskeyLiveUpdates: (token: string | undefined) => {
      mockUsePasskeyLiveUpdates(token);
      actual.usePasskeyLiveUpdates(mockRealLive ? token : undefined);
    },
  };
});
jest.mock('src/components/home/wallet/passkey-session', () => ({
  getOpenPasskey: () => mockOpenPasskey,
  subscribeOpenPasskey: () => () => undefined,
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
    paymentOutcome: (...args: unknown[]) => mockPaymentOutcome(...args),
  }),
}));

import { act, cleanup, render, screen } from '@testing-library/react';
import SellInfoScreen from 'src/screens/sell-info.screen';
import { FeatureFlags } from 'src/config/feature-flags';
import { LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS, LIVE_DEBOUNCE_MS } from 'src/components/home/wallet/passkey-live';
import {
  PASSKEY_ERROR_SIGN_CHECK_REFUSED,
  PASSKEY_ERROR_SWAP_CHANGED,
} from 'src/components/home/wallet/passkey-error-text';
import { PAYMENT_MAY_HAVE_BEEN_SENT, PAYMENT_REFUSED } from 'src/components/home/wallet/passkey-submit';
import { SALE_CHANGES } from 'src/__fixtures__/sale-changes';
import {
  SALE_PREPARE_ENDED,
  SALE_QUOTE_CHANGED,
  SELL_FAILED_MANUAL,
  SELL_OFFER_INVALID,
  WALLET_SELL_FAILED,
} from 'src/util/sell-failure';

// An error of the wallet package with its code (the device's refusals before the signature, a failed submit).
function coded(code: string, fields: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(code), { code, ...fields });
}

function notFound(): Error {
  return Object.assign(new Error('Not Found'), { statusCode: 404 });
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
    depositAddress: 'bcrt1qdeposit',
    isValid: true,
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

// One announcement of the wallet's events, as passkey-live.ts publishes it for `ready` and `changed`.
function raiseLiveVersion() {
  mockLiveVersion += 1;
  mockLiveListeners.forEach((listener) => listener());
}

async function announce() {
  await act(async () => raiseLiveVersion());
  await flush();
}

// A call whose answer the test gives later.
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
    sessionStorage.clear();
    mockSession = { account: 7, address: 'bcrt1qlogin' };
    mockPaymentOutcome.mockReset();
    mockPaymentOutcome.mockResolvedValue({});
    mockBankAccounts = [mockBankAccount];
    mockAppParams = baseAppParams();
    mockActiveWallet = 'mm';
    mockOpenPasskey = undefined;
    mockLiveVersion = 0;
    mockLiveListeners.clear();
    mockRealLive = false;
    FeatureFlags.walletLiveUpdates = true;
    mockGetConfig.mockReset();
    mockGetConfig.mockRejectedValue(new Error('down'));
    mockOpenStream.mockReset();
    mockOpenStream.mockImplementation(
      (_token: string, handlers: { signal: AbortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          handlers.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    mockCanSendTransaction.mockReturnValue(true);
    mockValidateIban.mockReturnValue(true);
    // The DFX API's answer while it has no sale of the order: 404, as @dfx.swiss/core hands it on (statusCode).
    mockGetTransactionByRequestId.mockRejectedValue(notFound());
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
      mockOpenPasskey = { token: 'wallet-session', keys: {} };
    });

    it.each([
      ['prepare-expired', SALE_PREPARE_ENDED],
      ['PrepareExpired', SALE_PREPARE_ENDED],
      ['PrepareNotFound', SALE_PREPARE_ENDED],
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
      // The confirmation asked the DFX API for the quote again; the page follows the order that is paid.
      expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-2');
      expect(mockSendTransaction).toHaveBeenLastCalledWith(
        expect.objectContaining({ uid: 'uid-2' }),
        expect.objectContaining({ review: expect.anything() }),
      );
      expect(mockReceiveFor).toHaveBeenCalledTimes(2);

      // The next click prepares a new payment of the same sale and clears the text.
      await clickButton(confirmLabel);
      expect(mockSendTransaction).toHaveBeenCalledTimes(2);
      expect(mockSendTransaction.mock.calls[1][0]).toMatchObject({ uid: 'uid-3' });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText(completionText)).toBeInTheDocument();
    });

    // The same changed answer to every request: at the first click, and again after the page showed it.
    it.each(SALE_CHANGES)('signs no order with %s (%s) the page does not show', async (name, kind, change) => {
      mockSendTransaction.mockResolvedValue('txid-3');
      await renderRunningQuote();
      const changed = change(quote(1));
      let id = 1;
      mockReceiveFor.mockImplementation(() => Promise.resolve(quote((id += 1), changed)));
      await clickButton(confirmLabel);
      expect(mockSendTransaction).not.toHaveBeenCalled();
      // One request: the page shows the compared order or none, never a third one.
      expect(mockReceiveFor).toHaveBeenCalledTimes(2);
      if (kind === 'changed') {
        expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(SALE_QUOTE_CHANGED);
      } else {
        expect(screen.getByTestId('error-hint')).toHaveTextContent(
          kind === 'other' ? SALE_QUOTE_CHANGED : SELL_OFFER_INVALID,
        );
        expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        await clickButton('Retry');
      }
      if (kind === 'refused') {
        // Asked again, the same answer is still a failure: no order and no button to confirm it.
        expect(screen.getByTestId('error-hint')).toHaveTextContent(SELL_OFFER_INVALID);
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        return;
      }

      const shown = quote(id, changed);
      expect(screen.getByTestId('payment-info').textContent).toBe(paymentInfoText(shown));
      expect(screen.getByText(new RegExp(`${shown.estimatedAmount}\\.00 ${shown.currency.name}`))).toBeInTheDocument();
      expect(screen.getByText(new RegExp(shown.beneficiary.iban))).toBeInTheDocument();
      await clickButton(confirmLabel);
      if (name === 'another payout account') {
        // Not the account of this sale: shown or not, it is never paid.
        expect(mockSendTransaction).not.toHaveBeenCalled();
      } else {
        const { id: _id, uid: _uid, timestamp: _timestamp, ...terms } = shown;
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(mockSendTransaction.mock.calls[0][0]).toMatchObject(terms);
        expect(screen.getByText(completionText)).toBeInTheDocument();
      }
    });

    it("shows the DFX API's own error when it gives no quote at the confirmation, and loads the order again", async () => {
      mockSendTransaction.mockResolvedValue('txid');
      await renderRunningQuote();
      mockReceiveFor.mockRejectedValueOnce({ statusCode: 500, message: 'Price service down' });
      await clickButton(confirmLabel);
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Price service down');
      expect(screen.queryByTestId('sell-info-payment-error')).not.toBeInTheDocument();

      await clickButton('Retry');
      await clickButton(confirmLabel);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('shows why the sale cannot be paid when the new quote names an error', async () => {
      await renderRunningQuote();
      mockReceiveFor.mockResolvedValueOnce(quote(2, { isValid: false, error: 'AmountTooLow' }));
      await clickButton(confirmLabel);
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(screen.getByText(/Entered amount is below minimum deposit/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
    });

    it('asks for a sale of a payout by that payout again, so the same price pays on the first click', async () => {
      mockAppParams = baseAppParams({ amountIn: undefined, amountOut: '250' });
      mockSendTransaction.mockResolvedValue('txid-2');
      await renderRunningQuote();
      await clickButton(confirmLabel);
      expect(mockReceiveFor).toHaveBeenCalledTimes(2);
      for (const [request] of mockReceiveFor.mock.calls) {
        expect(request).toMatchObject({ targetAmount: 250, exactPrice: true });
        expect(request).not.toHaveProperty('amount');
      }
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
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

    // DFXswiss/wallet-api#430: the payment of this order is out already, before the signature or at the submit.
    it.each([
      ['PrepareAlreadySubmitted', (refusal: Record<string, unknown>) => coded('PrepareAlreadySubmitted', refusal)],
      [
        'PaymentUnresolved',
        (refusal: Record<string, unknown>) => coded('PaymentUnresolved', { ...refusal, reason: 'alreadySent' }),
      ],
      ['PaymentSpedUp', (refusal: Record<string, unknown>) => coded('submit-refused', { refusal })],
      // The network had taken the payment and now refuses it: it may still be confirmed.
      [
        'BroadcastRejected',
        (refusal: Record<string, unknown>) =>
          coded('submit-refused', { refusal: { ...refusal, reason: 'refusedAfterSent' } }),
      ],
    ])('shows the sentence of %s and offers no second payment', async (code, failure) => {
      const userMessage = `wallet-api says ${code}`;
      mockSendTransaction.mockRejectedValueOnce(failure({ code, userMessage, retryable: false }));
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(userMessage);
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      // Neither the deposit address nor the instructions of a transfer by hand.
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('asks nobody to try again without a button for it, after a submit that stopped at stale chain data', async () => {
      const cause = coded('ChainSyncStale', { userMessage: 'Please try again in a few seconds.', retryable: true });
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown', { cause }));
      await renderRunningQuote();
      await clickButton(confirmLabel);

      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(PAYMENT_MAY_HAVE_BEEN_SENT);
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
    });

    // The event rule (CONTRIBUTING.md): a payment that may be on its way is followed by the wallet's events, never by
    // a timer. The page opens the wallet's stream, asks for the sale of the paid order once, and again only when the
    // wallet announces a change.
    it.each([
      ['may have been sent', () => coded('submit-unknown'), PAYMENT_MAY_HAVE_BEEN_SENT],
      [
        'is out already',
        () =>
          coded('PaymentUnresolved', {
            code: 'PaymentUnresolved',
            reason: 'alreadySent',
            userMessage: 'It is out.',
            retryable: false,
          }),
        'It is out.',
      ],
    ])(
      'follows a payment that %s by the events of the wallet and completes once its sale arrived',
      async (_name, failure, sentence) => {
        mockSendTransaction.mockRejectedValueOnce(failure());
        await renderScreen();
        await advance(1000);
        expect(mockUsePasskeyLiveUpdates).toHaveBeenCalled();
        // No stream before a payment may be on its way.
        expect(mockUsePasskeyLiveUpdates.mock.calls.every(([token]) => token === undefined)).toBe(true);
        await clickButton(confirmLabel);

        expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(sentence);
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();
        // The stream of the open wallet, and one question for the order that was paid.
        expect(mockUsePasskeyLiveUpdates).toHaveBeenLastCalledWith('wallet-session');
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);

        // The order stays while the payment may be on its way, and no timer asks: not in 15 minutes.
        await expireQuote();
        expect(mockReceiveFor).toHaveBeenCalledTimes(2);
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);

        // An announcement without the sale yet asks once and changes nothing.
        await announce();
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2], [2]]);
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();

        mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xin' });
        await announce();
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.getByText('0xin')).toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);

        // Completed: the stream closes, and neither an announcement nor a timer asks again.
        expect(mockUsePasskeyLiveUpdates).toHaveBeenLastCalledWith(undefined);
        await announce();
        await advance(60_000);
        expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(3);
        await clickButton('Close');
        expect(mockCloseServices).toHaveBeenCalledWith(
          { type: 'sell', isComplete: true, sell: expect.objectContaining({ uid: 'uid-2' }) },
          false,
        );
      },
    );

    // Two announcements in a row: the first answer completes, the second one changes nothing any more.
    it('completes once when two questions for the followed order are answered', async () => {
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      const first = deferred<{ inputTxId: string }>();
      const second = deferred<{ inputTxId: string }>();
      await renderScreen();
      await advance(1000);
      mockGetTransactionByRequestId.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      await clickButton(confirmLabel);
      await announce();
      expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2], [2]]);

      await act(async () => {
        second.resolve({ inputTxId: '0xsecond' });
      });
      await flush();
      expect(screen.getByText('0xsecond')).toBeInTheDocument();
      await act(async () => {
        first.resolve({ inputTxId: '0xfirst' });
      });
      await flush();
      expect(screen.getByText('0xsecond')).toBeInTheDocument();
      expect(screen.queryByText('0xfirst')).not.toBeInTheDocument();
    });

    // The wallet's events do not reach every such page (no stream of wallet-api, a config that has not answered yet, a
    // locked wallet). A sale that appears after the first 404 must not stay unseen then: the page asks once whenever
    // the customer comes back to it and on "Check again", never by a timer, and the payment stays away meanwhile.
    // The first case runs the real live updates (passkey-live.ts) over a wallet-api whose config does not offer the
    // stream, so there is none: they announce each return themselves, and the page must not ask a second time for it.
    it.each([
      ['an open wallet whose live updates have no stream', { token: 'wallet-session', keys: {} }, true],
      ['a locked wallet, which has no live updates', undefined, false],
    ])('finds a sale that arrives late with %s', async (_name, passkey, realLive) => {
      mockOpenPasskey = passkey;
      mockRealLive = realLive;
      mockGetConfig.mockResolvedValue({ networks: {}, families: {}, features: {} });
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      let visibility = 'visible';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      const questions = () => mockGetTransactionByRequestId.mock.calls.length;
      // The live updates announce a return after their debounce; the page's own listener asks at once.
      const settle = async () => {
        await advance(realLive ? LIVE_DEBOUNCE_MS : 0);
      };
      const paymentAway = () => {
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();
      };
      try {
        await renderScreen();
        await advance(1000);
        expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument();
        await clickButton(confirmLabel);

        // The first question is answered with 404, and no announcement follows.
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);
        expect(mockUsePasskeyLiveUpdates).toHaveBeenLastCalledWith(passkey?.token);
        paymentAway();
        expect(screen.getByRole('button', { name: 'Check again' })).toHaveAttribute('aria-busy', 'false');

        // Nothing asks at an interval: not in 15 minutes.
        await expireQuote();
        expect(questions()).toBe(1);
        paymentAway();

        // Each return to the page asks once.
        await act(async () => {
          window.dispatchEvent(new Event('focus'));
        });
        await settle();
        expect(questions()).toBe(2);
        await act(async () => {
          window.dispatchEvent(new Event('online'));
        });
        await settle();
        expect(questions()).toBe(3);
        await act(async () => {
          visibility = 'hidden';
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await settle();
        expect(questions()).toBe(3);
        await act(async () => {
          visibility = 'visible';
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await settle();
        expect(questions()).toBe(4);
        paymentAway();

        // The sale arrives: the customer's click finds it in a tab that kept the focus all the time.
        const answer = deferred<{ inputTxId: string }>();
        mockGetTransactionByRequestId.mockReturnValueOnce(answer.promise);
        await clickButton('Check again');
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2], [2], [2], [2], [2]]);
        expect(screen.getByRole('button', { name: 'Check again' })).toHaveAttribute('aria-busy', 'true');
        paymentAway();
        await act(async () => {
          answer.resolve({ inputTxId: '0xlate' });
        });
        await flush();
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.getByText('0xlate')).toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);

        // Completed: a return to the page asks no more.
        await act(async () => {
          window.dispatchEvent(new Event('focus'));
          window.dispatchEvent(new Event('online'));
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await advance(60_000);
        expect(questions()).toBe(5);
      } finally {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    });

    // The real live updates with wallet-api's stream: they announce a return to the page and every event of the
    // stream, and each announcement is exactly one question. The page's own listeners stay away, or one return would
    // be two questions.
    it('asks once for each return and each event of an open wallet with the stream', async () => {
      mockRealLive = true;
      mockGetConfig.mockResolvedValue({ networks: {}, families: {}, features: { liveUpdates: true } });
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      const questions = () => mockGetTransactionByRequestId.mock.calls.length;
      await renderScreen();
      await advance(1000);
      expect(mockOpenStream).not.toHaveBeenCalled();
      await clickButton(confirmLabel);
      expect(mockOpenStream).toHaveBeenCalledTimes(1);
      expect(mockOpenStream.mock.calls[0][0]).toBe('wallet-session');
      const { onOpen, onEvent } = mockOpenStream.mock.calls[0][1];
      expect(questions()).toBe(1);

      // The first event of the stream is the catch-up read.
      await act(async () => {
        onOpen();
        onEvent({ event: 'ready', data: '{}' });
      });
      await advance(LIVE_DEBOUNCE_MS);
      expect(questions()).toBe(2);

      for (const back of [
        () => window.dispatchEvent(new Event('focus')),
        () => window.dispatchEvent(new Event('online')),
        () => document.dispatchEvent(new Event('visibilitychange')),
      ]) {
        const before = questions();
        await act(async () => {
          back();
        });
        await advance(LIVE_DEBOUNCE_MS);
        expect(questions()).toBe(before + 1);
      }

      // A return and an event of the stream at the same moment are one question too.
      const asked = questions();
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        onEvent({ event: 'changed', data: '{"kinds":["history"]}' });
      });
      await advance(LIVE_DEBOUNCE_MS);
      expect(questions()).toBe(asked + 1);

      // The sale arrived: the announcement of the stream completes the order, and the stream closes.
      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xin' });
      await act(async () => {
        onEvent({ event: 'changed', data: '{"kinds":["history"]}' });
      });
      await advance(LIVE_DEBOUNCE_MS);
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(screen.getByText('0xin')).toBeInTheDocument();
      expect(mockOpenStream.mock.calls[0][1].signal.aborted).toBe(true);
    });

    // The real live updates while wallet-api's config has not answered yet: the page does not listen itself for an
    // open wallet, so the live updates must announce a return from the first moment, or the return is lost and a
    // sale that arrived meanwhile stays unseen.
    it('finds a late sale on a return before the config of the wallet answered, and after it answered without the stream', async () => {
      mockRealLive = true;
      let answerConfig: (config: unknown) => void = () => undefined;
      mockGetConfig.mockReset();
      mockGetConfig.mockImplementation(() => new Promise((resolve) => (answerConfig = resolve)));
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      const questions = () => mockGetTransactionByRequestId.mock.calls.length;
      await renderScreen();
      await advance(1000);
      await clickButton(confirmLabel);
      // The first question is answered with 404, and the config is still out.
      expect(mockGetConfig).toHaveBeenCalledTimes(1);
      expect(questions()).toBe(1);

      for (const back of [
        () => window.dispatchEvent(new Event('focus')),
        () => window.dispatchEvent(new Event('online')),
        () => document.dispatchEvent(new Event('visibilitychange')),
      ]) {
        const before = questions();
        await act(async () => {
          back();
        });
        await advance(LIVE_DEBOUNCE_MS);
        expect(questions()).toBe(before + 1);
      }
      expect(screen.queryByText(completionText)).not.toBeInTheDocument();

      // The sale arrives, the customer returns, and the config answers without the stream before the load runs.
      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xlate' });
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        answerConfig({ networks: {}, families: {}, features: {} });
      });
      await advance(LIVE_DEBOUNCE_MS);
      expect(mockOpenStream).not.toHaveBeenCalled();
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(screen.getByText('0xlate')).toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    // A question the DFX API does not answer changes nothing: the page waits on, and the next return to it asks again.
    it('keeps waiting after a question that fails, with the button free again', async () => {
      // A locked wallet: no live updates, the page listens for the return itself.
      mockOpenPasskey = undefined;
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      await renderScreen();
      await advance(1000);
      await clickButton(confirmLabel);
      mockGetTransactionByRequestId.mockRejectedValueOnce(new Error('Failed to fetch'));
      await clickButton('Check again');
      expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2], [2]]);
      expect(screen.getByRole('button', { name: 'Check again' })).toHaveAttribute('aria-busy', 'false');
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(PAYMENT_MAY_HAVE_BEEN_SENT);

      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xin' });
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      await flush();
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(screen.getByText('0xin')).toBeInTheDocument();
    });

    // A question that fails (no network, a 5xx) is no answer: the sale it was asked for may be there, and without a known
    // transaction nothing else would find it until another event, return or click. The page repeats the question with
    // the growing delay of the live updates until it is answered; a 404 is an answer and is not repeated, and neither
    // is a refusal of the session.
    it.each([
      ['a failed request', new Error('Failed to fetch')],
      ['a 503', Object.assign(new Error('Service Unavailable'), { statusCode: 503 })],
    ])(
      'repeats a question that ended with %s until it is answered, and none that was answered',
      async (_name, failure) => {
        // A locked wallet and no transaction: nothing but the order says that the payment arrived.
        mockOpenPasskey = undefined;
        mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
        const questions = () => mockGetTransactionByRequestId.mock.calls.length;
        mockGetTransactionByRequestId.mockRejectedValue(failure);
        await renderScreen();
        await advance(1000);
        await clickButton(confirmLabel);
        expect(questions()).toBe(1);
        expect(screen.getByRole('button', { name: 'Check again' })).toHaveAttribute('aria-busy', 'false');

        // Repeated with a growing delay, one question at a time.
        await advance(LIVE_BACKOFF_MIN_MS);
        expect(questions()).toBe(2);
        await advance(LIVE_BACKOFF_MIN_MS * 2);
        expect(questions()).toBe(3);
        await advance(LIVE_BACKOFF_MIN_MS * 4);
        expect(questions()).toBe(4);
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();

        // An answer ends the repetitions: 404 says that there is no sale yet, and nothing asks at an interval.
        mockGetTransactionByRequestId.mockRejectedValue(notFound());
        await advance(LIVE_BACKOFF_MIN_MS * 8);
        expect(questions()).toBe(5);
        await advance(LIVE_BACKOFF_MAX_MS * 4);
        expect(questions()).toBe(5);

        // A refusal of the session is not repeated either.
        mockGetTransactionByRequestId.mockRejectedValueOnce(
          Object.assign(new Error('Unauthorized'), { statusCode: 401 }),
        );
        await clickButton('Check again');
        expect(questions()).toBe(6);
        await advance(LIVE_BACKOFF_MAX_MS * 4);
        expect(questions()).toBe(6);

        // The question fails again, and its repetition finds the sale that arrived meanwhile: no event, return or click.
        mockGetTransactionByRequestId.mockRejectedValueOnce(failure);
        await clickButton('Check again');
        expect(questions()).toBe(7);
        mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xlate' });
        await advance(LIVE_BACKOFF_MIN_MS);
        expect(questions()).toBe(8);
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.getByText('0xlate')).toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);

        // Completed: nothing is repeated any more.
        await advance(LIVE_BACKOFF_MAX_MS * 4);
        expect(questions()).toBe(8);
      },
    );

    // The repetition does not run in a hidden tab or offline (the return asks anyway), and it ends with the page.
    it('repeats no failed question while the tab is hidden, and none after the page is gone', async () => {
      mockOpenPasskey = undefined;
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      const questions = () => mockGetTransactionByRequestId.mock.calls.length;
      let visibility = 'visible';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      try {
        mockGetTransactionByRequestId.mockRejectedValue(new Error('Failed to fetch'));
        await renderScreen();
        await advance(1000);
        visibility = 'hidden';
        await clickButton(confirmLabel);
        expect(questions()).toBe(1);
        await advance(LIVE_BACKOFF_MAX_MS * 4);
        expect(questions()).toBe(1);

        // The tab shows again: the return asks, and its failure is repeated now.
        await act(async () => {
          visibility = 'visible';
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await flush();
        expect(questions()).toBe(2);
        await advance(LIVE_BACKOFF_MIN_MS);
        expect(questions()).toBe(3);

        cleanup();
        await advance(LIVE_BACKOFF_MAX_MS * 4);
        expect(questions()).toBe(3);
      } finally {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    });

    // The question failed while the page was shown and online, and the customer leaves during the delay: the repetition
    // is checked and ended then, not only when it was scheduled.
    it.each([
      ['the tab is hidden', 'visibilityState', 'visible', 'hidden', document, 'visibilitychange', 'visibilitychange'],
      ['the network is lost', 'onLine', true, false, navigator, 'offline', 'online'],
    ] as const)(
      'ends a waiting repetition when %s during the delay, and the return asks once',
      async (_name, property, there, away, target, leaves, returns) => {
        mockOpenPasskey = undefined;
        mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
        const questions = () => mockGetTransactionByRequestId.mock.calls.length;
        let state: unknown = there;
        Object.defineProperty(target, property, { configurable: true, get: () => state });
        const tell = async (next: unknown, event: string) => {
          await act(async () => {
            state = next;
            (property === 'onLine' ? window : document).dispatchEvent(new Event(event));
          });
          await flush();
        };
        try {
          mockGetTransactionByRequestId.mockRejectedValue(new Error('Failed to fetch'));
          await renderRunningQuote();
          await clickButton(confirmLabel);
          expect(questions()).toBe(1);

          // Away at the time the repetition is due: it does not ask.
          await tell(away, leaves);
          await advance(LIVE_BACKOFF_MAX_MS * 4);
          expect(questions()).toBe(1);

          // The return asks once; a repetition that was left over from before would ask a second time.
          await tell(there, returns);
          expect(questions()).toBe(2);
          const answer = deferred<never>();
          mockGetTransactionByRequestId.mockReturnValue(answer.promise);
          await tell(away, leaves);
          await tell(there, returns);
          expect(questions()).toBe(3);
          await advance(LIVE_BACKOFF_MAX_MS * 4);
          expect(questions()).toBe(3);
        } finally {
          delete (target as unknown as Record<string, unknown>)[property];
        }
      },
    );

    // Without an event of the browser the state itself counts at the moment the repetition is due.
    it('asks nothing when the repetition is due in a tab that is hidden by then', async () => {
      mockOpenPasskey = undefined;
      mockSendTransaction.mockRejectedValueOnce(coded('submit-unknown'));
      let visibility = 'visible';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      try {
        mockGetTransactionByRequestId.mockRejectedValue(new Error('Failed to fetch'));
        await renderRunningQuote();
        await clickButton(confirmLabel);
        visibility = 'hidden';
        await advance(LIVE_BACKOFF_MAX_MS * 4);
        expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(1);
      } finally {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    });

    // A quote with the same terms can be a new order: the question for the order shown before may be answered late.
    it('keeps the paid order and its transaction when a question for the order shown before is answered late', async () => {
      const late = deferred<{ inputTxId: string }>();
      mockGetTransactionByRequestId.mockReturnValueOnce(late.promise);
      mockSendTransaction.mockResolvedValue('txid-2');
      await renderScreen();
      await advance(5000);
      expect(mockGetTransactionByRequestId.mock.calls).toEqual([[1]]);

      await clickButton(confirmLabel);
      expect(mockSendTransaction.mock.calls[0][0]).toMatchObject({ uid: 'uid-2' });
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(screen.getByText('txid-2')).toBeInTheDocument();

      await act(async () => {
        late.resolve({ inputTxId: '0xold' });
      });
      await flush();
      expect(screen.getByText('txid-2')).toBeInTheDocument();
      expect(screen.queryByText('0xold')).not.toBeInTheDocument();

      // Completed: nothing asks any more.
      const asked = mockGetTransactionByRequestId.mock.calls.length;
      await advance(60_000);
      expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(asked);
      await clickButton('Close');
      expect(mockCloseServices).toHaveBeenCalledWith(
        { type: 'sell', isComplete: true, sell: expect.objectContaining({ uid: 'uid-2' }) },
        false,
      );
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
        expect(mockReceiveFor).toHaveBeenCalledTimes(2);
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

    // Review 2 at 289a2d3b: wallet-api refused the submit of a payment it had taken and the read of its row failed
    // (checkedSubmit keeps it as unknown, with the prepared transaction). The page follows that transaction at
    // wallet-api from this moment; the order never answers in these cases unless they say so.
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
        expect(mockReceiveFor).toHaveBeenCalledTimes(2);
        await clickButton('Close');
        expect(mockCloseServices).toHaveBeenCalledWith(
          { type: 'sell', isComplete: true, sell: expect.objectContaining({ uid: 'uid-2' }) },
          false,
        );
      } finally {
        mockRow = undefined;
      }
    });

    // Review 2 at 292cb89e: an answer of the order that was on its way before the payment neither opens the completion
    // nor replaces the followed transaction, and no timer asks the order. It is asked once when the page starts to follow
    // the payment, next to wallet-api's row, and then for every event, return and click only.
    it('asks the order by no timer once it follows the prepared transaction, and drops a late answer of it', async () => {
      const before = deferred<{ inputTxId: string }>();
      await renderRunningQuote();
      mockGetTransactionByRequestId.mockReturnValue(before.promise);
      await advance(5000);
      expect(mockGetTransactionByRequestId).toHaveBeenCalled();

      mockGetTransactionByRequestId.mockRejectedValue(notFound());
      mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
      const earlier = mockGetTransactionByRequestId.mock.calls.length;
      await clickButton(confirmLabel);
      const asked = mockGetTransactionByRequestId.mock.calls.length;
      expect(asked).toBe(earlier + 1);
      expect(mockFollowed.txid).toBe('txid-9');
      // The waiting page offers neither the button nor the manual transfer.
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();

      // The late answer of the order, before wallet-api named the transaction.
      await act(async () => {
        before.resolve({ inputTxId: '0xother' });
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
      // And the order is not asked again while the wallet sends, however long that takes.
      const asked = mockGetTransactionByRequestId.mock.calls.length;
      await advance(30_000);
      expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(asked);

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

    it('reads the row of a known transaction and asks its order once for each click on "Check again" and each event', async () => {
      mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
      await renderRunningQuote();
      await clickButton(confirmLabel);
      expect(mockFollowed.txid).toBe('txid-9');
      const questions = () => mockGetTransactionByRequestId.mock.calls.length;
      expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);
      // The hook that follows the row runs the live updates itself: the page runs none of its own.
      expect(mockUsePasskeyLiveUpdates).toHaveBeenLastCalledWith(undefined);

      // The click raises the live version: the hook reads the row with it, and the page asks the order once, not twice.
      mockPublishLiveVersion.mockImplementationOnce(raiseLiveVersion);
      await clickButton('Check again');
      expect(mockPublishLiveVersion).toHaveBeenCalledTimes(1);
      expect(questions()).toBe(2);
      // A return is announced by the live updates of the open wallet; the page itself does not ask for it as well.
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      await flush();
      expect(questions()).toBe(2);
      await announce();
      expect(questions()).toBe(3);
      await expireQuote();
      expect(questions()).toBe(3);
      expect(mockPublishLiveVersion).toHaveBeenCalledTimes(1);
      expect(mockReceiveFor).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    // The row of wallet-api can stay without news while the sale has arrived: an open wallet finds the sale as well.
    it.each(['an event or a return', 'the click on "Check again"'])(
      'finds the late sale of a known transaction in an open wallet by %s and keeps that transaction',
      async (by) => {
        mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
        await renderRunningQuote();
        await clickButton(confirmLabel);
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);
        expect(screen.queryByText(completionText)).not.toBeInTheDocument();

        mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xother' });
        mockPublishLiveVersion.mockImplementationOnce(raiseLiveVersion);
        if (by === 'an event or a return') await announce();
        else await clickButton('Check again');
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2], [2]]);
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.getByText('txid-9')).toBeInTheDocument();
        expect(screen.queryByText('0xother')).not.toBeInTheDocument();
        expect(mockFollowed.txid).toBe('txid-9');
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        mockPublishLiveVersion.mockReset();
      },
    );

    // A locked wallet has no session to read the row with: the order is the source that is left.
    it.each(['a return to the page', 'the click on "Check again"'])(
      'finds the late sale of a known transaction in a locked wallet by %s and keeps that transaction',
      async (by) => {
        mockOpenPasskey = undefined;
        mockSendTransaction.mockRejectedValueOnce(unknownWithTxid());
        await renderRunningQuote();
        await clickButton(confirmLabel);
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);
        await expireQuote();
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);
        expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();

        mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xother' });
        if (by === 'a return to the page') {
          await act(async () => {
            window.dispatchEvent(new Event('focus'));
          });
          await flush();
        } else {
          await clickButton('Check again');
        }
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2], [2]]);
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.getByText('txid-9')).toBeInTheDocument();
        expect(screen.queryByText('0xother')).not.toBeInTheDocument();
        expect(mockFollowed.txid).toBe('txid-9');
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('a passkey payment that was prepared again', () => {
    beforeEach(() => {
      mockActiveWallet = 'Passkey';
      mockOpenPasskey = { token: 'wallet-session', keys: {} };
    });

    it('shows the new fee with the order and pays only after a new confirmation', async () => {
      const signed = jest.fn();
      mockSendTransaction.mockImplementation(async (_order, { review }) => {
        if (!(await review.confirm({ fee: '400', before: '282' }))) throw coded('send-cancelled');
        signed();
        return 'txid-1';
      });
      await renderRunningQuote();
      await clickButton(confirmLabel);
      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(
        /This payment had to be prepared again\..*The network fee changed from/,
      );
      expect(screen.getByTestId('payment-info')).toHaveTextContent('uid-2');
      expect(signed).not.toHaveBeenCalled();

      await clickButton(confirmLabel);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(signed).toHaveBeenCalledTimes(1);
      expect(screen.getByText(completionText)).toBeInTheDocument();
      // The newest order is the one that was paid.
      await clickButton('Close');
      expect(mockCloseServices.mock.calls[0][0].sell).toMatchObject({ uid: 'uid-3' });
    });

    it('signs nothing for an order that changed meanwhile', async () => {
      const decided = jest.fn();
      mockSendTransaction.mockImplementation(async (_order, { review }) => {
        decided(await review.confirm({ fee: '400' }));
        throw coded('send-cancelled');
      });
      await renderRunningQuote();
      await clickButton(confirmLabel);
      mockReceiveFor.mockResolvedValue(quote(3, { estimatedAmount: 249 }));
      await clickButton(confirmLabel);
      expect(decided).toHaveBeenCalledWith(false);
      expect(screen.getByTestId('sell-info-payment-error')).toHaveTextContent(SALE_QUOTE_CHANGED);
    });
  });

  // The page is loaded again: everything in memory is gone, the tab's sessionStorage is not.
  describe('a passkey payment after a reload', () => {
    const IDS = { prepareId: 'p-1', txid: 'txid-9' };

    beforeEach(() => {
      mockActiveWallet = 'Passkey';
      mockOpenPasskey = { token: 'wallet-session', keys: {} };
    });

    // A reload runs no cleanup of React: the page just goes, and the note stays as it was at that moment.
    async function reload(): Promise<void> {
      const stored = { ...sessionStorage };
      cleanup();
      sessionStorage.clear();
      Object.entries(stored).forEach(([key, value]) => sessionStorage.setItem(key, value as string));
      mockReceiveFor.mockClear();
      mockGetTransactionByRequestId.mockClear();
      // The wallet is closed after a reload, so the page would offer the transfer by hand.
      mockOpenPasskey = undefined;
      mockCanSendTransaction.mockReturnValue(false);
      await renderScreen();
    }

    function expectNoSecondPayment(): void {
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: confirmLabel })).not.toBeInTheDocument();
      expect(mockReceiveFor).not.toHaveBeenCalled();
    }

    async function payThenReload(end: 'unknown' | 'running' | 'sent'): Promise<void> {
      mockSendTransaction.mockImplementation(async (_order, { onSigning }) => {
        onSigning(IDS);
        if (end === 'sent') return 'txid-9';
        if (end === 'running') return new Promise(() => undefined);
        throw coded('submit-unknown', { prepared: { prepare: IDS }, signed: {} });
      });
      await renderRunningQuote();
      await clickButton(confirmLabel);
      await reload();
    }

    it.each(['unknown', 'running'] as const)(
      'offers neither the address nor the button again when its outcome was %s',
      async (end) => {
        await payThenReload(end);
        expect(screen.getByTestId('sell-info-open-payment')).toHaveTextContent(PAYMENT_MAY_HAVE_BEEN_SENT);
        expect(screen.getByTestId('sell-info-open-payment')).toHaveTextContent('0.1 ETH → 250 CHF');
        expect(screen.getByTestId('sell-info-open-payment')).toHaveTextContent('Please do not pay again.');
        expectNoSecondPayment();
        expect(mockFollowed.txid).toBe('txid-9');
        // The order that was paid is asked for its sale.
        expect(mockGetTransactionByRequestId.mock.calls).toEqual([[2]]);
        // No clock ends the note.
        await advance(60 * 60 * 1000);
        expectNoSecondPayment();
      },
    );

    it('completes once the sale arrived, and keeps the completion over another reload until it is closed', async () => {
      await payThenReload('unknown');
      mockGetTransactionByRequestId.mockResolvedValue({ inputTxId: '0xin' });
      await clickButton('Check again');
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(screen.getByText('txid-9')).toBeInTheDocument();

      await reload();
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expectNoSecondPayment();
      await clickButton('Close');
      expect(mockCloseServices).toHaveBeenCalledWith(
        { type: 'sell', isComplete: true, sell: expect.objectContaining({ uid: 'uid-2', amount: 0.1 }) },
        false,
      );

      // Closed: the link is a new sale.
      await reload();
      expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    });

    it('shows the completion of a payment that was sent', async () => {
      await payThenReload('sent');
      expect(screen.getByText(completionText)).toBeInTheDocument();
      expect(screen.getByText('txid-9')).toBeInTheDocument();
      expectNoSecondPayment();
    });

    it('ends with the page when its completion was seen', async () => {
      mockSendTransaction.mockResolvedValue('txid-9');
      await renderRunningQuote();
      await clickButton(confirmLabel);
      cleanup();
      expect(sessionStorage).toHaveLength(0);
    });

    it('stays noted while the network can still confirm a payment it refused', async () => {
      mockSendTransaction.mockResolvedValue('txid-9');
      mockRow = { txid: 'txid-9', status: 'rejected', broadcastAt: null };
      try {
        await renderRunningQuote();
        await clickButton(confirmLabel);
        await clickButton('Close');
        await reload();
        expect(screen.getByTestId('sell-not-final')).toBeInTheDocument();
        expectNoSecondPayment();
      } finally {
        mockRow = undefined;
      }
    });

    it.each([
      ['PaymentUnresolved', coded('PaymentUnresolved', { reason: 'alreadySent' })],
      ['PrepareAlreadySubmitted', coded('PrepareAlreadySubmitted')],
    ])('keeps a payment that is out already (%s)', async (_name, failure) => {
      mockSendTransaction.mockRejectedValue(failure);
      await renderRunningQuote();
      await clickButton(confirmLabel);
      await reload();
      expect(screen.getByTestId('sell-info-open-payment')).toBeInTheDocument();
      expectNoSecondPayment();
    });

    it.each([
      ['a rejection in the wallet', { code: 4001 }],
      ['a payment that ended', coded('PrepareExpired')],
      ['a refused submit', coded('submit-refused')],
    ])('offers the sale again after %s, which sent nothing', async (_name, failure) => {
      mockSendTransaction.mockImplementation(async (_order, { onSigning }) => {
        onSigning(IDS);
        throw failure;
      });
      await renderRunningQuote();
      await clickButton(confirmLabel);
      expect(sessionStorage).toHaveLength(0);
      await reload();
      expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    });

    it('holds up neither another sale nor another account', async () => {
      await payThenReload('unknown');
      mockAppParams = baseAppParams({ amountIn: '0.2' });
      await reload();
      expect(screen.getByTestId('payment-info')).toBeInTheDocument();
      mockAppParams = baseAppParams();
      mockSession = { account: 8, address: 'bcrt1qother' };
      await reload();
      expect(screen.getByTestId('payment-info')).toBeInTheDocument();
      mockSession = { account: 7, address: 'bcrt1qlogin' };
      await reload();
      expect(screen.getByTestId('sell-info-open-payment')).toBeInTheDocument();
    });

    describe('in an open wallet', () => {
      async function openedAgain(outcome: object): Promise<void> {
        await payThenReload('unknown');
        cleanup();
        mockOpenPasskey = { token: 'wallet-session', keys: {} };
        mockCanSendTransaction.mockReturnValue(true);
        mockPaymentOutcome.mockResolvedValue(outcome);
        await renderScreen();
      }

      it('offers the sale again once wallet-api says that nothing was sent', async () => {
        await openedAgain({ unsent: true });
        expect(mockPaymentOutcome).toHaveBeenCalledWith('p-1');
        expect(screen.queryByTestId('sell-info-open-payment')).not.toBeInTheDocument();
        expect(screen.getByTestId('payment-info')).toBeInTheDocument();
        expect(sessionStorage).toHaveLength(0);
      });

      it('completes with the transaction wallet-api names', async () => {
        await openedAgain({ txid: 'txid-faster' });
        expect(screen.getByText(completionText)).toBeInTheDocument();
        expect(screen.getByText('txid-faster')).toBeInTheDocument();
      });

      it('stays without an answer and asks again with every event, never by a timer', async () => {
        await openedAgain({});
        expect(screen.getByTestId('sell-info-open-payment')).toBeInTheDocument();
        expect(screen.queryByText(/Please do not pay again/)).not.toBeInTheDocument();
        expect(mockPaymentOutcome).toHaveBeenCalledTimes(1);
        await advance(60 * 60 * 1000);
        expect(mockPaymentOutcome).toHaveBeenCalledTimes(1);
        await announce();
        expect(mockPaymentOutcome).toHaveBeenCalledTimes(2);
        expectNoSecondPayment();
      });

      // Another wallet of the same DFX account does not know the payment: its "not found" would prove nothing.
      it('asks no other wallet than the one that paid', async () => {
        mockSession = { account: 7, address: 'bcrt1qlogin' };
        await payThenReload('unknown');
        cleanup();
        mockSession = { account: 7, address: 'bcrt1qsecond' };
        mockOpenPasskey = { token: 'wallet-session', keys: {} };
        mockCanSendTransaction.mockReturnValue(true);
        await renderScreen();
        expect(mockPaymentOutcome).not.toHaveBeenCalled();
        expect(screen.getByTestId('sell-info-open-payment')).toBeInTheDocument();
      });
    });
  });

  it('asks no more once a wallet payment completed the order', async () => {
    mockSendTransaction.mockResolvedValue('0xtx');
    await renderScreen();
    await advance(1000);
    await clickButton(confirmLabel);
    expect(screen.getByText(completionText)).toBeInTheDocument();

    const asked = mockGetTransactionByRequestId.mock.calls.length;
    await advance(60_000);
    expect(mockGetTransactionByRequestId).toHaveBeenCalledTimes(asked);
  });

  it('ignores a late answer of the status poll once the order completed', async () => {
    const late = deferred<{ inputTxId: string }>();
    mockGetTransactionByRequestId.mockReturnValueOnce(late.promise);
    mockSendTransaction.mockResolvedValue('0xtx');
    await renderScreen();
    await advance(5000);
    await clickButton(confirmLabel);
    expect(screen.getByText('0xtx')).toBeInTheDocument();

    await act(async () => {
      late.resolve({ inputTxId: '0xlate' });
    });
    await flush();
    expect(screen.getByText('0xtx')).toBeInTheDocument();
    expect(screen.queryByText('0xlate')).not.toBeInTheDocument();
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
