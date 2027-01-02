import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mockQuote = jest.fn();
const mockPayment = jest.fn();
const mockReport = jest.fn();
const mockSetBack = jest.fn();
let mockPageStep: { report: jest.Mock; setBack: jest.Mock } | undefined;
let mockIsComplete = false;
let mockLikelyReturn = false;
let mockOpenPasskey: { email?: { address?: string }; token?: string; keys?: object; password?: object } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum', BASE: 'Base' },
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    KYC_REQUIRED: 'KycRequired',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    LIMIT_EXCEEDED: 'LimitExceeded',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    KYC_REQUIRED_INSTANT: 'KycRequiredInstant',
    BANK_TRANSACTION_MISSING: 'BankTransactionMissing',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
  },
  KycStepName: { RECOMMENDATION: 'Recommendation', CONTACT_DATA: 'ContactData', IDENT: 'Ident' },
  KycStepType: { SUMSUB_VIDEO: 'SumsubVideo' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  // The live updates of a kept payment (useFollowedPayment) hold it; the sessions here name no token, so none run.
  useWalletApi: () => ({}),
  Utils: {
    formatAmount: (value: number) => value.toFixed(2),
    formatAmountCrypto: (value: number) => String(value),
    formatIban: (iban?: string) => (!iban || iban.startsWith('XX') ? null : iban.replace(/(.{4})/g, '$1 ').trim()),
  },
}));

// The real classifier and sentences of the app's quote errors (quote-error-hint.tsx), not a stand-in that takes another
// branch; only the modules around them that render or navigate are stood in. The KYC helper answers for a complete
// account or not (mockIsComplete): the sale's notice must not follow it.
jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    canRequestLimitIncrease: mockIsComplete,
    limit: '50 000 CHF',
    defaultLimit: '1 000 CHF',
    limitToString: (limit: string) => limit,
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: jest.fn() }));
jest.mock('../contexts/wallet-design.context', () => ({ useWalletDesign: () => true }));
jest.mock('../components/already-verified-link', () => ({ AlreadyVerifiedLink: () => null }));

jest.mock('@dfx.swiss/react-components', () => ({
  AssetIconSize: { MD: 'md' },
  AssetIconVariant: { BTC: 'BTC', CHF: 'CHF', EUR: 'EUR' },
  DfxAssetIcon: () => <svg />,
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_scope: string, value: string, interpolation?: Record<string, string | number>) =>
      Object.entries(interpolation ?? {}).reduce(
        (text, [key, replacement]) => text.split(`{{${key}}}`).join(String(replacement)),
        value,
      ),
  }),
}));

jest.mock('../hooks/sell-shared.hook', () => ({
  SELL_FORM_LOAD_FAILED: 'The sell form could not be loaded. Please try again.',
  WALLET_SELL_UNAVAILABLE: 'Selling from this wallet is not available yet.',
  useSellPayment: (...args: unknown[]) => mockPayment(...args),
  // Its cases are in sell-shared.test.tsx.
  sellQuoteFailure: (error: { statusCode?: number; message: string }) =>
    error.statusCode === 401
      ? { kind: 'expired' }
      : {
          kind: 'error',
          message: error.message,
          unreachable: error.statusCode === undefined || error.statusCode >= 500,
        },
}));
jest.mock('../hooks/sell-address-check.hook', () => ({
  ...jest.requireActual('../hooks/sell-address-check.hook'),
  useSellAddressCheck: () => mockLikelyReturn,
}));
jest.mock('../components/home/wallet/passkey-session', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-session'),
  getOpenPasskey: () => mockOpenPasskey,
}));
jest.mock('../components/home/wallet/passkey-wallet-page', () => ({ useSendPageStep: () => mockPageStep }));
jest.mock('../components/modal', () => ({
  Modal: ({ isOpen, onClose, label, children }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={label}>
        {children}
        <button onClick={onClose}>Close</button>
      </div>
    ) : null,
}));
jest.mock('../components/payment/add-bank-account', () => ({
  AddBankAccount: ({ onSubmit, withoutExits }: any) => (
    <button
      data-without-exits={String(withoutExits)}
      onClick={() => onSubmit({ id: 9, iban: 'CH9900000000000000009' })}
    >
      add-form
    </button>
  ),
}));
jest.mock('../components/home/wallet-sell/wallet-sell-quote.hook', () => ({
  judgeSellAnswer: (sell: { error?: string }) => (sell.error ? { kind: 'kyc', error: sell.error } : undefined),
  judgeEvmSellAnswer: (...args: unknown[]) => mockJudgeEvm(...args),
  useWalletSellQuote: (...args: unknown[]) => mockQuote(...args),
}));
// wallet-api's event stream of the open wallet: a case that starts the live updates with it sends its events itself.
const mockOpenStream = jest.fn();
jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
// The wallet's EVM side has its own test (evm-orders.hook.test.tsx).
const mockTrade = {
  networks: [],
  address: '0xown',
  payments: { status: jest.fn() },
  receiveSell: jest.fn(),
  pay: jest.fn(),
  resubmit: jest.fn(),
  outcome: jest.fn(),
};
const mockUseEvmTrade = jest.fn();
const mockJudgeEvm = jest.fn();
jest.mock('../components/home/wallet-trade-kit/evm-orders.hook', () => ({
  EvmLoginError: class extends Error {
    fault: string;
    constructor(mockFault: string) {
      super(mockFault);
      this.fault = mockFault;
    }
  },
  useEvmTrade: (evm: unknown) => {
    mockUseEvmTrade(evm);
    return mockTrade;
  },
}));

import WalletSellFlow, {
  ibanFit,
  saleQuoteErrorAction,
  textWidth,
  TradeSignInFrame,
  WALLET_SALE_KYC_TEXTS,
} from '../components/home/wallet-sell/wallet-sell-flow';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import {
  LIVE_BACKOFF_MAX_MS,
  LIVE_BACKOFF_MIN_MS,
  LIVE_DEBOUNCE_MS,
  LOST_LIVE_EVENT,
  publishLiveVersion,
  startLiveUpdates,
} from '../components/home/wallet/passkey-live';
import { FeatureFlags } from '../config/feature-flags';
import { EvmLoginError } from '../components/home/wallet-trade-kit/evm-orders.hook';
import { EVM_LOGIN_TEXTS } from '../components/home/wallet-trade-kit/evm-trade';
import { SALE_CHANGES } from '../__fixtures__/sale-changes';
import { compareSale, shownSale, type ShownSale } from '../util/sell-failure';

const CHF = { name: 'CHF' };
const EUR = { name: 'EUR' };
const USD = { name: 'USD' };
const GBP = { name: 'GBP' };
const BTC = {
  id: 334,
  name: 'BTC',
  uniqueName: 'BitcoinRegtest/BTC',
  description: 'Bitcoin',
  blockchain: 'BitcoinRegtest',
};
const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.86, bank: 0, network: 0.61, total: 1.47, platform: 0 };
const ACCOUNT = { id: 1, iban: 'CH0000000000000000001', label: 'Main account', default: true, active: true };
const SECOND = { id: 2, iban: 'DE00000000000000000002', label: undefined, default: false, active: true };

function sale(overrides: Record<string, unknown> = {}) {
  return {
    id: 815,
    amount: 0.001,
    asset: BTC,
    currency: CHF,
    estimatedAmount: 84.95,
    exchangeRate: 1 / 86420.5,
    rate: 1 / 84950,
    fees: FEES,
    feesTarget: FEES,
    minVolume: 0.0001,
    maxVolume: 10,
    isValid: true,
    exactPrice: true,
    beneficiary: { iban: 'CH0000000000000000001', name: 'Test' },
    depositAddress: 'bcrt1qdeposit',
    ...overrides,
  };
}

function quote(overrides: Record<string, unknown> = {}) {
  const asset = 'asset' in overrides ? overrides.asset : BTC;
  return {
    assetsLoaded: true,
    assets: asset ? [asset] : [],
    asset: BTC,
    setAsset: jest.fn(),
    feeCoinMissing: false,
    feeCheck: 'known',
    retryFeeCheck: jest.fn(),
    amount: '0.001',
    setAmount: jest.fn(),
    balance: 0.0123,
    overBalance: false,
    currencies: [CHF, EUR],
    currency: CHF,
    setCurrency: jest.fn(),
    accounts: [ACCOUNT, SECOND],
    account: ACCOUNT,
    setAccount: jest.fn(),
    addAccount: jest.fn(),
    listsLoaded: true,
    listsFailed: false,
    reloadLists: jest.fn(),
    screeningNotice: false,
    hasMail: true,
    state: { kind: 'quote', sell: sale(), final: true },
    retry: jest.fn(),
    ...overrides,
  };
}

function payment(overrides: Record<string, unknown> = {}) {
  return {
    isProcessing: false,
    keptPayment: undefined,
    keptError: undefined,
    walletError: undefined,
    alreadyOut: false,
    setWalletError: jest.fn(),
    isTxDone: false,
    confirmedPaymentInfo: undefined,
    sellTxId: undefined,
    sentPayment: undefined,
    pay: jest.fn().mockResolvedValue('done'),
    resubmitKept: jest.fn().mockResolvedValue('done'),
    settleKept: jest.fn().mockReturnValue('done'),
    ...overrides,
  };
}

// wallet-api's row of the sale's payment, as the payment hook hands it on.
function sentRow(overrides: Record<string, unknown> = {}) {
  return { txid: 'txid-3', status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z', ...overrides };
}

// The glass design (switch walletGlassDesign) around the flow.
let glass = false;

function show(value: Record<string, unknown>, pay: Record<string, unknown> = payment()) {
  mockQuote.mockReturnValue(value);
  mockPayment.mockReturnValue(pay);
  const onDone = jest.fn();
  const onBusy = jest.fn();
  const view = render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} />, {
    wrapper: ({ children }) => (
      <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
        {children}
      </GlassDesignContext.Provider>
    ),
  });
  return { ...view, onDone, onBusy, pay };
}

const primary = () => screen.getByTestId('wallet-sell-primary');
const lastBack = () => mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as (() => void) | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  glass = false;
  mockPageStep = { report: mockReport, setBack: mockSetBack };
  mockIsComplete = false;
  mockLikelyReturn = false;
  mockOpenPasskey = {};
  // jsdom draws nothing: no text width, so an IBAN shows whole unless a case measures one.
  mockTextWidth = undefined;
});

let mockTextWidth: number | undefined;
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = function getContext() {
    return mockTextWidth === undefined
      ? null
      : ({ font: '', measureText: () => ({ width: mockTextWidth }) } as unknown as CanvasRenderingContext2D);
  } as typeof realGetContext;
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

describe('the IBAN of the payout row', () => {
  afterEach(() => {
    delete (window as unknown as { ResizeObserver?: unknown }).ResizeObserver;
  });

  it('shows the IBAN short where the row has no room for it, and whole again once it has, watching its width', () => {
    // Every observer of the screen (the row's and the screen's own fit) hears the change of size.
    const observers: (() => void)[] = [];
    const resize = () => observers.forEach((run) => run());
    const disconnect = jest.fn();
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor(run: () => void) {
        observers.push(run);
      }
      observe = jest.fn();
      disconnect = disconnect;
    };
    mockTextWidth = 500;
    const { unmount } = show(quote());
    const iban = screen.getByTestId('wallet-sell-iban');
    expect(iban).toHaveTextContent('CH00 … 0001');
    expect(iban).toHaveAttribute('data-fit', 'short');
    // The row of the short form closes up, so the short form has room as well.
    const row = screen.getByRole('button', { name: /Payout to/ });
    expect(row).toHaveAttribute('data-tight');
    mockTextWidth = 0;
    act(() => resize());
    expect(iban).toHaveTextContent('CH00 0000 0000 0000 0000 1');
    expect(iban).toHaveAttribute('data-fit', 'full');
    expect(row).not.toHaveAttribute('data-tight');
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('fits the IBAN whole at its size, whole at the small size, or short, from its width in its own font', () => {
    const plain = document.createElement('span');
    const small = document.createElement('span');
    small.style.fontSize = '12px';
    // 14px: 140 wide; 12px: 120 wide.
    expect(ibanFit(140, plain, 140)).toBe('full');
    expect(ibanFit(140, plain, 130)).toBe('small');
    expect(ibanFit(120, small, 130)).toBe('small');
    expect(ibanFit(140, plain, 100)).toBe('short');
    expect(ibanFit(0, plain, 0)).toBe('full');
  });

  it('measures a text in the font of its element, and nothing where the browser cannot', () => {
    const element = document.createElement('span');
    mockTextWidth = 123;
    expect(textWidth('CH00', element)).toBe(123);
    mockTextWidth = undefined;
    expect(textWidth('CH00', element)).toBe(0);
  });

  it('measures nothing without an account', () => {
    mockTextWidth = 500;
    show(quote({ account: undefined, state: { kind: 'idle' } }));
    expect(screen.queryByTestId('wallet-sell-iban')).not.toBeInTheDocument();
  });
});

describe('WalletSellFlow', () => {
  it('waits for the assets with the form in its place in the glass design', () => {
    glass = true;
    show(quote({ assetsLoaded: false }));
    // The form stands in its place already, every value a placeholder and the main button busy.
    const frame = screen.getByTestId('wallet-sell-loading');
    expect(within(frame).getByRole('status')).toHaveTextContent('Loading offer');
    for (const text of ['You sell', 'You get about', 'Payout to', 'Exchange rate']) {
      expect(frame).toHaveTextContent(text);
    }
    expect(frame.querySelector('.wsf-amount-line .wtk-placeholder')).toBeInTheDocument();
    expect(frame.querySelector('.wsf-account-iban .wtk-placeholder')).toBeInTheDocument();
    const busy = within(frame).getByRole('button', { name: 'Continue to review' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
  });

  it.each([true, false])('waits for the lists, says when nothing sells and when a list failed (glass %p)', (on) => {
    glass = on;
    const { rerender, onBusy } = show(quote({ assetsLoaded: false }));
    expect(screen.getByTestId('wallet-sell-loading')).toBeInTheDocument();
    expect(mockPayment).toHaveBeenLastCalledWith(expect.objectContaining({ wallet: true, onBusy }));

    mockQuote.mockReturnValue(quote({ asset: undefined }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={onBusy} />);
    expect(screen.getByTestId('wallet-trade-unavailable')).toHaveTextContent(
      'Selling from this wallet is not available yet.',
    );

    mockQuote.mockReturnValue(quote({ listsLoaded: false }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={onBusy} />);
    expect(screen.getByTestId('wallet-sell-loading')).toBeInTheDocument();

    const failed = quote({ listsLoaded: false, listsFailed: true });
    mockQuote.mockReturnValue(failed);
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={onBusy} />);
    expect(screen.getByTestId('wallet-sell-lists-error')).toHaveTextContent(
      'The sell form could not be loaded. Please try again.',
    );
    fireEvent.click(primary());
    expect(failed.reloadLists).toHaveBeenCalledTimes(1);
  });

  it('shows the offer: the amount, the balance, the proceeds, the payout account and the rate', () => {
    const value = quote();
    show(value);
    expect(screen.getByRole('textbox', { name: 'You sell' })).toHaveValue('0.001');
    expect(screen.getByTestId('wallet-sell-limit')).toHaveTextContent('Available 0.0123 BTC');
    expect(screen.getByTestId('wallet-sell-received')).toHaveTextContent('84.95');
    expect(screen.getByTestId('wallet-sell-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 1');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');
    expect(primary()).toHaveTextContent('Continue to review');
    expect(primary()).toBeEnabled();
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
    expect(lastBack()).toBeUndefined();

    fireEvent.change(screen.getByRole('textbox', { name: 'You sell' }), { target: { value: '0.002' } });
    expect(value.setAmount).toHaveBeenCalledWith('0.002');
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(value.setCurrency).toHaveBeenCalledWith('EUR');
  });

  it('shows no balance line while the balance is unknown, and many currencies as a menu at the unit', () => {
    const value = quote({ balance: undefined, currencies: [CHF, EUR, USD, GBP] });
    show(value);
    expect(screen.queryByTestId('wallet-sell-limit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-sell-currency')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'CHF, change' }));
    fireEvent.click(screen.getByRole('option', { name: /EUR/ }));
    expect(value.setCurrency).toHaveBeenCalledWith('EUR');
  });

  it('shows the spinner, a "0" and no line for the balance without the glass design', () => {
    const { unmount } = show(quote({ assetsLoaded: false }));
    expect(within(screen.getByTestId('wallet-sell-loading')).getByTestId('spinner')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-sell-loading')).toHaveClass('wtk-loading');
    expect(screen.queryByText('You sell')).not.toBeInTheDocument();
    unmount();
    const { rerender } = show(quote({ balance: undefined, balanceLoading: true, state: { kind: 'loading' } }));
    expect(screen.queryByTestId('wallet-sell-balance-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-sell-received')).toHaveTextContent('0');
    expect(document.querySelector('.wtk-placeholder')).not.toBeInTheDocument();
    // The button stays off until the offer is final.
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());
    mockQuote.mockReturnValue(quote({ state: { kind: 'quote', sell: sale(), final: false } }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(primary()).toBeDisabled();
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it('keeps the line of the balance free until the wallet answered', () => {
    glass = true;
    const { rerender } = show(quote({ balance: undefined, balanceLoading: true }));
    expect(screen.getByTestId('wallet-sell-balance-loading').querySelector('.wtk-placeholder')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-sell-limit')).not.toBeInTheDocument();
    mockQuote.mockReturnValue(quote());
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-sell-limit')).toHaveTextContent('Available 0.0123 BTC');
    expect(screen.queryByTestId('wallet-sell-balance-loading')).not.toBeInTheDocument();
  });

  it('gives the page its frame: the form while a sign-in state waits, the notice with Try again when it failed', () => {
    const onClick = jest.fn();
    const waiting = <TradeSignInFrame waiting="Connecting" content={<p>note</p>} testId="pending" />;
    // Without the glass design the state shows its own content.
    const plain = render(waiting);
    expect(screen.getByText('note')).toBeInTheDocument();
    plain.unmount();
    const { rerender } = render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>{waiting}</GlassDesignContext.Provider>,
    );
    const frame = screen.getByTestId('pending');
    expect(within(frame).getByRole('status')).toHaveTextContent('Connecting');
    expect(within(frame).getByRole('button', { name: 'Continue to review' })).toBeDisabled();
    expect(screen.queryByText('note')).not.toBeInTheDocument();

    rerender(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <TradeSignInFrame content={<p>note</p>} action={{ label: 'Try again', disabled: false, onClick }} />
      </GlassDesignContext.Provider>,
    );
    expect(screen.getByText('note')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('opens no review for the offer of an amount typed before', () => {
    show(quote({ amount: '0.002' }));
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it('asks for an amount while no offer is asked for', () => {
    show(quote({ state: { kind: 'idle' } }));
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Enter an amount');
    expect(screen.getByTestId('wallet-trade-rate')).not.toHaveTextContent('Loading offer');
    expect(primary()).toBeDisabled();
  });

  it('keeps the button off while the offer loads and while it is not final', () => {
    glass = true;
    const { rerender } = show(quote({ state: { kind: 'loading' } }));
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Loading offer');
    // No amount is claimed while it loads: a placeholder, not a "0".
    const received = screen.getByTestId('wallet-sell-received');
    expect(received).toHaveTextContent(/^$/);
    expect(received.querySelector('.wtk-placeholder')).toBeInTheDocument();
    expect(primary()).toBeDisabled();
    expect(primary()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(primary());

    mockQuote.mockReturnValue(quote({ state: { kind: 'quote', sell: sale(), final: false } }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(primary()).toBeDisabled();
    expect(primary()).not.toHaveAttribute('aria-busy');
    expect(received).toHaveTextContent('84.95');
    expect(received.querySelector('.wtk-placeholder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it.each([
    ['AmountTooLow', 'Minimum amount: 0.0001 BTC'],
    ['AmountTooHigh', 'Maximum amount: 10 BTC'],
  ])('names the limit of an amount out of range (%s) and keeps the button off', (error, text) => {
    const limit = error === 'AmountTooLow' ? 0.0001 : 10;
    show(quote({ state: { kind: 'amount', sell: sale(), error, limit } }));
    expect(screen.getByTestId('wallet-sell-limit')).toHaveTextContent(text);
    expect(screen.getByTestId('wallet-sell-limit')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');
    expect(primary()).toBeDisabled();
  });

  it('names the balance of an amount above it and keeps the button off', () => {
    show(quote({ overBalance: true, state: { kind: 'idle' } }));
    expect(screen.getByTestId('wallet-sell-limit')).toHaveTextContent('More than your balance of 0.0123 BTC');
    expect(primary()).toBeDisabled();
  });

  // What stands before a sale shows by the quote's own code, for a complete account as for one that is not: the wallet
  // decides nothing from a KYC level. Only verification and the video identification carry the title.
  it.each([
    ['KycRequired', 'kyc', true],
    ['KycRequiredInstant', 'kyc', true],
    ['VideoIdentRequired', 'video', true],
    ['BankTransactionOrVideoMissing', 'video', true],
    ['LimitExceeded', 'limit', false],
    ['KycDataRequired', 'userData', false],
    ['RecommendationRequired', 'recommendation', false],
    ['TaxResidenceRequired', 'taxResidence', false],
    ['EmailRequired', 'email', false],
  ] as const)('shows %s as the notice of %s without a way out and keeps the button off', (error, action, titled) => {
    for (const complete of [false, true]) {
      mockIsComplete = complete;
      expect(saleQuoteErrorAction(error as never)).toBe(action);
      const { unmount } = show(quote({ state: { kind: 'kyc', error } }));
      const notice = screen.getByTestId('wallet-sell-kyc');
      expect(notice).toHaveTextContent(WALLET_SALE_KYC_TEXTS[action]);
      if (titled) expect(notice).toHaveTextContent('Verify identity');
      else expect(notice).not.toHaveTextContent('Verify identity');
      expect(notice.querySelector('button')).toBeNull();
      expect(notice.querySelector('a')).toBeNull();
      expect(primary()).toBeDisabled();
      expect(primary()).toHaveTextContent('Continue to review');
      unmount();
    }
  });

  it.each([
    ['NationalityNotAllowed', 'none', 'We are unable to process this transaction due to restrictions based on your'],
    ['IbanCurrencyMismatch', 'none', 'This IBAN cannot be used with this currency.'],
    ['PaymentMethodNotAllowed', 'none', 'This payment method is not allowed for your account.'],
    ['BankTransactionMissing', 'none', 'A buy bank transaction is required.'],
    // The classifier's default, but the app's sell form names it with its own verification sentence.
    ['TradingNotAllowed', 'kyc', 'This transaction is only possible with a verified account.'],
  ])("keeps the app's own sentence for %s, without a title or a way out", (error, action, text) => {
    expect(saleQuoteErrorAction(error as never)).toBe(action);
    show(quote({ state: { kind: 'kyc', error } }));
    const notice = screen.getByTestId('wallet-sell-kyc');
    expect(notice).toHaveTextContent(text);
    expect(notice).not.toHaveTextContent('Verify identity');
    expect(notice.querySelector('button')).toBeNull();
    expect(primary()).toBeDisabled();
  });

  it('says when DFX could not be reached, and when it refused, each with Try again', () => {
    const value = quote({ state: { kind: 'error', message: 'Service Unavailable', unreachable: true } });
    const { rerender } = show(value);
    expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent('DFX could not be reached');
    expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    fireEvent.click(primary());
    expect(value.retry).toHaveBeenCalledTimes(1);

    mockQuote.mockReturnValue(quote({ state: { kind: 'error', message: 'Asset not sellable', unreachable: false } }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent('Asset not sellable');
    expect(screen.getByTestId('wallet-sell-error')).not.toHaveTextContent('DFX could not be reached');
  });

  it('offers the amount DFX rounded down to, and takes it over with one press', () => {
    const value = quote({ amount: '0.12345678', state: { kind: 'rounded', amount: '0.12345' } });
    show(value);
    expect(screen.getByTestId('wallet-sell-rounded')).toHaveTextContent('DFX can quote 0.12345 BTC for this sale.');
    expect(screen.queryByTestId('wallet-sell-error')).toBeNull();
    expect(primary()).toHaveTextContent('Use 0.12345 BTC');
    fireEvent.click(primary());
    expect(value.setAmount).toHaveBeenCalledWith('0.12345');
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
  });

  it('drops the error of an earlier payment with the amount DFX rounded to', () => {
    const pay = payment();
    show(quote({ amount: '0.12345678', state: { kind: 'rounded', amount: '0.12345' } }), pay);
    const { setErrorMessage } = mockPayment.mock.calls[mockPayment.mock.calls.length - 1][0];
    act(() => setErrorMessage('The payment from your wallet failed. Please try again.'));
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent('The payment from your wallet failed.');
    expect(pay.setWalletError).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Use 0.12345 BTC' }));
    expect(screen.queryByTestId('wallet-sell-send-error')).not.toBeInTheDocument();
    expect(pay.setWalletError).toHaveBeenCalledTimes(1);
    expect(pay.setWalletError).toHaveBeenCalledWith(undefined);
  });

  it('leads back into the wallet when the DFX login expired', () => {
    const { onDone } = show(quote({ state: { kind: 'expired' } }));
    expect(screen.getByTestId('wallet-sell-expired')).toHaveTextContent('Your login has expired.');
    fireEvent.click(primary());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('warns when DFX will likely return deposits from this wallet', () => {
    mockLikelyReturn = true;
    show(quote());
    expect(screen.getByTestId('wallet-sell-address-check')).toHaveTextContent(/most likely not be processed/);
  });

  it('offers to add a bank account when the account has none, in a dialog on the page without exits', () => {
    const value = quote({ accounts: [], account: undefined, state: { kind: 'idle' } });
    show(value);
    expect(screen.queryByTestId('wallet-sell-account')).not.toBeInTheDocument();
    const notice = screen.getByTestId('wallet-sell-no-account');
    expect(notice).toHaveTextContent('No bank account yet');
    expect(primary()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
    const dialog = screen.getByRole('dialog', { name: 'Add bank account' });
    expect(screen.getByText('add-form')).toHaveAttribute('data-without-exits', 'true');
    fireEvent.click(screen.getByText('Close'));
    expect(dialog).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
    fireEvent.click(screen.getByText('add-form'));
    expect(value.addAccount).toHaveBeenCalledWith({ id: 9, iban: 'CH9900000000000000009' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the accounts at the row: choose one, add one, close with Escape or a press outside', () => {
    const value = quote();
    show(value);
    const row = screen.getByRole('button', { name: /Payout to/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(row);
    const menu = screen.getByRole('listbox', { name: 'Payout account' });
    expect(menu).toHaveTextContent('Main account');
    expect(screen.getByRole('option', { name: /CH00 0000/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: /DE00 0000/ })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('option', { name: /DE00 0000/ }));
    expect(value.setAccount).toHaveBeenCalledWith(SECOND);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(row);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(row).toHaveFocus();

    fireEvent.click(row);
    fireEvent.keyDown(document, { key: 'a' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('listbox'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(row);
    fireEvent.click(screen.getByRole('option', { name: 'Add bank account' }));
    expect(screen.getByRole('dialog', { name: 'Add bank account' })).toBeInTheDocument();
    expect(value.setAccount).toHaveBeenCalledTimes(1);
  });

  it('asks to choose an account while none is chosen', () => {
    show(quote({ account: undefined, state: { kind: 'idle' } }));
    expect(screen.getByRole('button', { name: /Payout to/ })).toHaveTextContent('Choose an account');
    expect(primary()).toBeDisabled();
  });

  it('reviews the sale: amounts, payout account, rate, fees and the network fee set when sending', () => {
    const value = quote();
    show(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-review')).toBeInTheDocument();
    expect(mockReport).toHaveBeenLastCalledWith('Check the sale');
    expect(screen.getByTestId('wallet-sell-summary')).toHaveTextContent('0.001 BTC');
    expect(screen.getByTestId('wallet-sell-summary')).toHaveTextContent('for ≈ 84.95 CHF to your account');
    expect(screen.getByTestId('wallet-sell-send')).toHaveTextContent('You send to DFX0.001 BTCfrom this wallet');
    expect(screen.getByTestId('wallet-sell-payout')).toHaveTextContent('CH00 0000 0000 0000 0000 1Main account');
    expect(screen.getByTestId('wallet-sell-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');
    // every fee DFX takes from the proceeds: the total and each of its parts, its own network fee among them
    expect(screen.getByTestId('wallet-sell-fees')).toHaveTextContent('Total fee1.47 CHF');
    expect(screen.getByTestId('wallet-sell-fees')).toHaveTextContent('DFX fee 0.86 CHF (0.99%)');
    expect(screen.getByTestId('wallet-sell-fees')).toHaveTextContent('Bank fee 0 CHF');
    expect(screen.getByTestId('wallet-sell-fees')).toHaveTextContent('Network fee 0.61 CHF');
    // the fee of the wallet's own payment is named apart from them
    expect(screen.getByTestId('wallet-sell-network')).toHaveTextContent('Network fee of your wallet');
    expect(screen.getByTestId('wallet-sell-network')).toHaveTextContent('Set when sending');
    expect(screen.getByTestId('wallet-sell-network')).toHaveTextContent('paid by your wallet');
    expect(screen.getByText('Confirm with your passkey. Your Bitcoin is sent to DFX at once.')).toBeInTheDocument();
    expect(screen.getByText('The effective rate is set when DFX has received the Bitcoin.')).toBeInTheDocument();
    // One way back only: the arrow at the top left, no Back at the bottom.
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-sell-sanction')).not.toBeInTheDocument();

    act(() => lastBack()?.());
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
  });

  // The kit hides `wtk-optional` on its compact steps. When the rate is set is no such part in the glass design.
  it.each([true, false])('says when the rate is set on every density step only with glass (%s)', (on) => {
    glass = on;
    show(quote());
    fireEvent.click(primary());
    const line = screen.getByText('The effective rate is set when DFX has received the Bitcoin.');
    expect(line.classList.contains('wtk-optional')).toBe(!on);
  });

  it('names the password for an e-mail account and the screening note where the DFX API asks for it', () => {
    mockOpenPasskey = { email: { address: 'person@example.com' } };
    show(quote({ screeningNotice: true, account: { ...ACCOUNT, label: undefined } }));
    fireEvent.click(primary());
    expect(screen.getByText('Confirm with your password. Your Bitcoin is sent to DFX at once.')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-sell-sanction')).toBeInTheDocument();
  });

  it('pays the reviewed quote once, also for a second click, and again after a payment that sent nothing', async () => {
    let finish: (result: string) => void = () => undefined;
    const pay = payment({ pay: jest.fn(() => new Promise((resolve) => (finish = resolve))) });
    const value = quote();
    show(value, pay);
    fireEvent.click(primary());
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    expect(pay.pay).toHaveBeenCalledTimes(1);
    const shown = shownSale(sale(), { account: ACCOUNT.iban });
    expect(pay.pay).toHaveBeenCalledWith(sale(), ACCOUNT, CHF, { amount: 0.001 }, shown);
    await act(async () => finish('failed'));
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    expect(pay.pay).toHaveBeenCalledTimes(2);
    await act(async () => finish('kept'));
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    expect(pay.pay).toHaveBeenCalledTimes(2);
  });

  it('pays the reviewed account and currency, also when the quote names others after Continue', () => {
    const pay = payment({ pay: jest.fn(() => new Promise(() => undefined)) });
    const { rerender } = show(quote(), pay);
    fireEvent.click(primary());
    mockQuote.mockReturnValue(quote({ account: SECOND, currency: EUR }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-sell-payout')).toHaveTextContent('CH00 0000 0000 0000 0000 1Main account');
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    expect(pay.pay).toHaveBeenCalledTimes(1);
    const shown = shownSale(sale(), { account: ACCOUNT.iban });
    expect(pay.pay).toHaveBeenCalledWith(sale(), ACCOUNT, CHF, { amount: 0.001 }, shown);
  });

  it('opens no review for an offer in another currency than the chosen one', () => {
    show(quote({ currency: EUR }));
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it('opens no review while no currency is chosen', () => {
    const { pay } = show(quote({ currency: undefined }));
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
    expect(pay.pay).not.toHaveBeenCalled();
  });

  it('opens no review for an offer that pays out to another IBAN than the chosen account', () => {
    const { pay } = show(quote({ account: SECOND }));
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
    expect(pay.pay).not.toHaveBeenCalled();
  });

  it('opens the review for an offer whose IBAN is the chosen account in another spelling, or that names none', () => {
    const spelled = sale({ beneficiary: { iban: 'ch00 0000 0000 0000 0000 1', name: 'Test' } });
    const first = show(quote({ state: { kind: 'quote', sell: spelled, final: true } }));
    expect(primary()).toBeEnabled();
    first.unmount();
    show(quote({ account: SECOND, state: { kind: 'quote', sell: sale({ beneficiary: undefined }), final: true } }));
    expect(primary()).toBeEnabled();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-review')).toBeInTheDocument();
  });

  it('pays the same quote again after its kept payment was refused for good on Try again', async () => {
    const kept = { failure: new Error('kept'), paymentInfo: sale(), iban: 'CH0000000000000000001' };
    const pay = payment({ pay: jest.fn().mockResolvedValue('kept') });
    const value = quote();
    mockQuote.mockReturnValue(value);
    mockPayment.mockReturnValue(pay);
    const flow = () => <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />;
    const { rerender } = render(flow());
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay.pay).toHaveBeenCalledTimes(1);

    // The payment is kept: only it and Try again show. wallet-api then refuses it for good - nothing was sent.
    const refused = { ...pay, keptPayment: kept, resubmitKept: jest.fn().mockResolvedValue('failed') };
    mockPayment.mockReturnValue(refused);
    rerender(flow());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-resubmit')));
    expect(refused.resubmitKept).toHaveBeenCalledWith(kept);

    // The review is back with the same quote, and Sell now pays it again.
    mockPayment.mockReturnValue({ ...pay, walletError: 'The payment was refused.' });
    rerender(flow());
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent('The payment was refused.');
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay.pay).toHaveBeenCalledTimes(2);
  });

  it('pays no order a second time whose payment is out already', () => {
    const pay = payment();
    mockQuote.mockReturnValue(quote());
    mockPayment.mockReturnValue(pay);
    const flow = () => <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />;
    const { rerender } = render(flow());
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-confirm')).toBeEnabled();
    const walletError = 'Another version of this payment takes its place.';
    mockPayment.mockReturnValue({ ...pay, walletError, alreadyOut: true });
    rerender(flow());
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent(walletError);
    expect(screen.getByTestId('wallet-sell-confirm')).toBeDisabled();
  });

  it('keeps the sale that is out already unpayable after Back: the sentence stays and the amount goes', () => {
    const pay = payment();
    const value = quote();
    mockQuote.mockReturnValue(value);
    mockPayment.mockReturnValue(pay);
    const flow = () => <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />;
    const { rerender } = render(flow());
    fireEvent.click(primary());
    const walletError = 'Another version of this payment takes its place.';
    mockPayment.mockReturnValue({ ...pay, walletError, alreadyOut: true });
    rerender(flow());
    pay.setWalletError.mockClear();
    expect(value.setAmount).not.toHaveBeenCalled();

    act(() => lastBack()?.());
    expect(pay.setWalletError).not.toHaveBeenCalled();
    expect(value.setAmount).toHaveBeenCalledTimes(1);
    expect(value.setAmount).toHaveBeenCalledWith('');
    mockQuote.mockReturnValue({ ...value, amount: '', state: { kind: 'idle' } });
    rerender(flow());
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent(walletError);
    expect(primary()).toBeDisabled();

    // A new amount is a new sale.
    fireEvent.change(screen.getByRole('textbox', { name: 'You sell' }), { target: { value: '0.002' } });
    expect(pay.setWalletError).toHaveBeenCalledWith(undefined);
  });

  it('keeps the quote unpayable after a kept payment went through on Try again', async () => {
    const kept = { failure: new Error('kept'), paymentInfo: sale(), iban: 'CH0000000000000000001' };
    const pay = payment({ pay: jest.fn().mockResolvedValue('kept') });
    mockQuote.mockReturnValue(quote());
    mockPayment.mockReturnValue(pay);
    const flow = () => <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />;
    const { rerender } = render(flow());
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    mockPayment.mockReturnValue({ ...pay, keptPayment: kept });
    rerender(flow());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-resubmit')));
    mockPayment.mockReturnValue(pay);
    rerender(flow());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay.pay).toHaveBeenCalledTimes(1);
  });

  it('pays a quote reviewed anew, also the same one', async () => {
    const pay = payment({ pay: jest.fn().mockResolvedValue('kept') });
    show(quote(), pay);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    expect(pay.pay).toHaveBeenCalledTimes(1);
    // Back to the amount and into the review again: a new review of the offer.
    act(() => lastBack()?.());
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay.pay).toHaveBeenCalledTimes(2);
  });

  it('holds the way back and the button while the payment runs, and shows why it failed', () => {
    mockPayment.mockReturnValue(payment());
    mockQuote.mockReturnValue(quote());
    const { rerender } = render(
      <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />,
    );
    fireEvent.click(primary());
    expect(lastBack()).toBeInstanceOf(Function);

    mockPayment.mockReturnValue(payment({ isProcessing: true }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-sell-confirm')).toBeDisabled();
    expect(lastBack()).toBeUndefined();

    const failed = payment({ walletError: 'Your balance is not enough for this amount and the network fee.' });
    mockPayment.mockReturnValue(failed);
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent('Your balance is not enough');
    act(() => lastBack()?.());
    expect(failed.setWalletError).toHaveBeenCalledWith(undefined);
  });

  it('shows the general failure the payment reports on the screen', () => {
    mockQuote.mockReturnValue(quote());
    mockPayment.mockImplementation(({ setErrorMessage }: { setErrorMessage: (text?: string) => void }) => ({
      ...payment(),
      pay: jest.fn(async () => {
        setErrorMessage('The payment from your wallet failed. Please try again.');
        return 'failed';
      }),
    }));
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    fireEvent.click(screen.getByTestId('wallet-sell-confirm'));
    return waitFor(() =>
      expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent('The payment from your wallet failed.'),
    );
  });

  it.each([
    ['refused the login', () => ({ statusCode: 401, message: 'x' }), 'Your login has expired. Please sign in again.'],
    [
      'could not be reached',
      () => ({ statusCode: 503, message: 'x' }),
      'DFX cannot be reached right now. Please try again in a moment.',
    ],
    ['refused the request', () => ({ statusCode: 400, message: 'Asset not sellable' }), 'Asset not sellable'],
    ['did not take the EVM address', () => new EvmLoginError('taken'), EVM_LOGIN_TEXTS.taken],
  ])('names why on the review when DFX %s at the confirmation, and can be tried again', async (_case, error, text) => {
    mockQuote.mockReturnValue(quote());
    const pay = jest.fn();
    mockPayment.mockImplementation(({ onQuoteFailed }: { onQuoteFailed: (error: unknown) => void }) => ({
      ...payment(),
      pay: pay.mockImplementation(async () => {
        onQuoteFailed(error());
        return 'failed';
      }),
    }));
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent(text);
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay).toHaveBeenCalledTimes(2);
  });

  // The payment as useSellPayment makes it, with the DFX API answering `newest` at every confirmation: `sent` gets the
  // order only when it is what the page showed.
  function requote(newest: ReturnType<typeof sale>, sent = jest.fn()): jest.Mock {
    const pay = jest.fn();
    mockPayment.mockImplementation(({ onRequote }: { onRequote: (order: unknown, answer: string) => void }) => ({
      ...payment(),
      pay: pay.mockImplementation(async (...args: unknown[]) => {
        const answer = compareSale(newest, args[4] as ShownSale);
        if (answer === 'same') {
          sent(newest);
          return 'done';
        }
        onRequote(newest, answer);
        return 'requoted';
      }),
    }));
    return pay;
  }

  it.each(SALE_CHANGES)('sends no offer with %s (%s) before the review shows it', async (_name, kind, change) => {
    const value = quote();
    mockQuote.mockReturnValue(value);
    const newest = sale({ id: 816, ...change(sale()) });
    const sent = jest.fn();
    requote(newest, sent);
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(sent).not.toHaveBeenCalled();
    if (kind === 'changed') {
      // Both the summary and, where a low screen hides it, the rows name the amount to sell and the payout.
      const payout = `≈ ${newest.estimatedAmount.toFixed(2)} CHF`;
      expect(screen.getByTestId('wallet-sell-summary')).toHaveTextContent(`${newest.amount} BTCfor ${payout}`);
      expect(screen.getByTestId('wallet-sell-send')).toHaveTextContent(`${newest.amount} BTC`);
      expect(screen.getByTestId('wallet-sell-payout')).toHaveTextContent(payout);
      await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent).toHaveBeenCalledWith(newest);
      return;
    }
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
    expect(value.retry).toHaveBeenCalledTimes(1);
    // The form still has its own offer here: reviewed and confirmed again, the same answer sends nothing either.
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
  });

  it('shows the new offer when the confirmed one no longer holds, and pays it only after a new confirmation', async () => {
    mockQuote.mockReturnValue(quote());
    const newest = sale({ id: 816, estimatedAmount: 83.1 });
    const pay = requote(newest);
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-sell-summary')).toHaveTextContent('for ≈ 83.10 CHF to your account');
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent(
      'The offer for this sale changed. Nothing was sent. Check it and confirm again.',
    );
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay).toHaveBeenCalledTimes(2);
    const shown = shownSale(newest, { account: ACCOUNT.iban });
    expect(pay).toHaveBeenLastCalledWith(newest, ACCOUNT, CHF, { amount: 0.001 }, shown);
  });

  it('asks by the entered amount at each confirmation, never by the rounded one of the new offer', async () => {
    const entered = 0.00123456;
    mockQuote.mockReturnValue(
      quote({ amount: String(entered), state: { kind: 'quote', sell: sale({ amount: entered }), final: true } }),
    );
    const newest = sale({ id: 816, amount: 0.0012345 });
    const pay = requote(newest);
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    const asked = { amount: entered };
    expect(pay).toHaveBeenLastCalledWith(sale(asked), ACCOUNT, CHF, asked, expect.objectContaining(asked));
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay).toHaveBeenCalledTimes(2);
    const shown = expect.objectContaining({ amount: 0.0012345 });
    expect(pay).toHaveBeenLastCalledWith(newest, ACCOUNT, CHF, asked, shown);
  });

  it.each([
    ['may not be sold', { isValid: false, error: 'KycRequired' }],
    ['is for another asset', { asset: { ...BTC, id: 335, name: 'OTHER' } }],
    ['pays out in another currency', { currency: EUR, estimatedAmount: 90 }],
    ['pays out to another account', { beneficiary: { iban: SECOND.iban, name: 'Test' } }],
  ])('leads back to the form, which asks again, when the new offer %s', async (_case, change) => {
    const value = quote();
    mockQuote.mockReturnValue(value);
    const pay = requote(sale({ id: 816, ...change }));
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(pay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
    expect(value.retry).toHaveBeenCalledTimes(1);
  });

  it('shows only a kept payment and its Try again, which submits exactly it again', () => {
    const kept = {
      failure: Object.assign(new Error('x'), { code: 'submit-unknown' }),
      paymentInfo: sale(),
      iban: 'CH0000000000000000001',
    };
    const pay = payment({ keptPayment: kept, keptError: 'The payment from your wallet failed. Please try again.' });
    show(quote(), pay);
    expect(screen.getByTestId('sell-kept-payment')).toBeInTheDocument();
    expect(screen.getByTestId('sell-kept-order')).toHaveTextContent('0.001 BTC → CH00 0000 0000 0000 0000 1 (CHF)');
    expect(screen.getByTestId('sell-kept-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wallet-sell-resubmit'));
    expect(pay.resubmitKept).toHaveBeenCalledWith(kept);
  });

  it('names a kept payment that was refused unsent without the resubmit hint, and holds Try again while it runs', () => {
    const kept = { failure: new Error('refused'), paymentInfo: sale(), iban: undefined };
    show(quote(), payment({ keptPayment: kept, isProcessing: true }));
    expect(screen.getByTestId('wallet-sell-resubmit')).toBeDisabled();
    expect(screen.queryByTestId('sell-kept-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('sell-kept-order')).toHaveTextContent('0.001 BTC → (CHF)');
  });

  // wallet-api can lose the answer of the attempt the network took and store only the refusal of the next one.
  it('never brings the review back when the network refuses a payment after its submit, and names its confirmation', async () => {
    const pay = payment({ pay: jest.fn().mockResolvedValue('done') });
    mockQuote.mockReturnValue(quote());
    mockPayment.mockReturnValue(pay);
    const flow = () => <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />;
    const { rerender } = render(flow());
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    for (const [status, title] of [
      ['queued', 'Sale is being sent to DFX'],
      ['rejected', 'Sale sent, outcome open'],
      ['confirmed', 'Sale confirmed, DFX is processing it'],
    ]) {
      const sentPayment = sentRow({ status, broadcastAt: null });
      mockPayment.mockReturnValue({
        ...pay,
        isTxDone: true,
        confirmedPaymentInfo: sale(),
        sellTxId: 'txid',
        sentPayment,
      });
      rerender(flow());
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent(title);
      expect(screen.queryByTestId('wallet-sell-confirm')).not.toBeInTheDocument();
      expect(screen.queryByText(/Nothing left your wallet/)).not.toBeInTheDocument();
    }
    expect(pay.pay).toHaveBeenCalledTimes(1);
  });

  it("confirms with the payment's real state at wallet-api and the e-mail note of an account with a mail", () => {
    const done = { isTxDone: true, confirmedPaymentInfo: sale(), sellTxId: 'txid-1' };
    const { onDone, onBusy, rerender } = show(quote(), payment(done));
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale of Bitcoin');
    mockPayment.mockReturnValue(payment({ ...done, sentPayment: sentRow() }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} />);
    expect(screen.getByText('Sale waits for confirmation')).toBeInTheDocument();
    expect(screen.getByText('≈ 84.95 CHF')).toBeInTheDocument();
    expect(screen.getByText('Payout in preparation')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your 0.001 BTC is on its way to DFX. As soon as it has arrived, we pay out to CH…0001. We will keep you informed about the progress by email.',
    );
    expect(lastBack()).toBe(onDone);
    fireEvent.click(screen.getByTestId('wallet-sell-to-wallet'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('promises no e-mail without a mail address, and names no state without a transaction', () => {
    show(
      quote({ account: undefined, hasMail: false }),
      payment({ isTxDone: true, confirmedPaymentInfo: sale({ beneficiary: undefined }) }),
    );
    expect(screen.getByRole('status')).not.toHaveTextContent('by email');
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale of Bitcoin');
  });

  it.each([
    ['cancelled', { status: 'replaced', cancellation: { state: 'cancelled' } }, 'Sale cancelled'],
    ['cancelled, its row not marked yet', { cancellation: { state: 'cancelled' } }, 'Sale cancelled'],
    ['cancelled after a refusal', { status: 'rejected', cancellation: { state: 'cancelled' } }, 'Sale cancelled'],
    ['being cancelled', { cancellation: { state: 'pending' } }, 'Sale is being cancelled…'],
    // Review 2 at 292cb89e: a cancellation that waits decides over a refusal, as one that is done.
    [
      'being cancelled after a refusal',
      { status: 'rejected', cancellation: { state: 'pending' } },
      'Sale is being cancelled…',
    ],
    [
      'being cancelled after it was not sent',
      { status: 'failed', broadcastAt: null, cancellation: { state: 'pending' } },
      'Sale is being cancelled…',
    ],
    ['refused after the network had taken it', { status: 'rejected' }, 'Sale sent, outcome open'],
    ['refused without a known answer', { status: 'rejected', broadcastAt: null }, 'Sale sent, outcome open'],
    ['not sent within 24 hours', { status: 'failed', broadcastAt: null }, 'Sale sent, outcome open'],
  ])('promises no payout for a sale %s', (_name, row, title) => {
    show(
      quote(),
      payment({ isTxDone: true, confirmedPaymentInfo: sale(), sellTxId: 'txid-3', sentPayment: sentRow(row) }),
    );
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent(title);
    expect(screen.queryByText('Payout in preparation')).not.toBeInTheDocument();
    expect(screen.queryByText('≈ 84.95 CHF')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveTextContent('on its way to DFX');
    expect(screen.queryByText(/Nothing left your wallet/)).not.toBeInTheDocument();
    if (title === 'Sale sent, outcome open') {
      expect(screen.getByRole('status')).toHaveTextContent('please do not pay again');
    } else {
      expect(screen.getByRole('status')).not.toHaveTextContent('please do not pay again');
    }
    // No new sale from here: the only way on is the wallet.
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['To the wallet']);
  });

  it.each([
    ['with the live version', { currentTxid: 'faster' }],
    ["without it (wallet-api's bitcoinSpeedUp off)", {}],
    ['after a cancellation that failed', { currentTxid: 'faster', cancellation: { state: 'failed' } }],
  ])('confirms a sale whose faster version is in a block, %s', (_name, row) => {
    show(
      quote(),
      payment({
        isTxDone: true,
        confirmedPaymentInfo: sale(),
        sellTxId: 'txid-3',
        sentPayment: sentRow({ status: 'replaced', ...row }),
      }),
    );
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
    expect(screen.getByText('≈ 84.95 CHF')).toBeInTheDocument();
    expect(screen.getByText('Payout in preparation')).toBeInTheDocument();
    expect(screen.queryByText('Sale cancelled')).not.toBeInTheDocument();
  });

  it('gives the title bar back when the confirmation is left', () => {
    const { unmount } = show(quote(), payment({ isTxDone: true, confirmedPaymentInfo: sale(), sellTxId: 'txid-2' }));
    unmount();
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
    expect(mockSetBack).toHaveBeenLastCalledWith(undefined);
  });

  it('names an asset without description by its name, an IBAN the formatter does not take as it came, and no bank fee', () => {
    const plain = { ...BTC, description: undefined };
    const odd = { id: 4, iban: 'XX12345', label: undefined, default: true, active: true };
    const order = sale({
      asset: plain,
      feesTarget: { ...FEES, bank: undefined },
      beneficiary: { iban: 'XX12345', name: 'Test' },
    });
    show(
      quote({
        asset: plain,
        accounts: [odd],
        account: odd,
        currencies: [CHF],
        currency: CHF,
        state: { kind: 'quote', sell: order, final: true },
      }),
    );
    expect(screen.queryByTestId('wallet-sell-currency')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Payout to/ })).toHaveTextContent('XX12345');
    fireEvent.click(screen.getByRole('button', { name: /Payout to/ }));
    expect(screen.getByRole('option', { name: /XX12345/ })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-payout')).toHaveTextContent('XX12345');
    expect(screen.getByTestId('wallet-sell-fees')).not.toHaveTextContent('Bank fee');
    expect(screen.getByText('Confirm with your passkey. Your BTC is sent to DFX at once.')).toBeInTheDocument();
  });

  it('works without the page step of the wallet page', () => {
    mockPageStep = undefined;
    show(quote());
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-review')).toBeInTheDocument();
  });
});

describe('WalletSellFlow in the glass design', () => {
  beforeEach(() => (glass = true));

  it.each([
    ['broadcast', {}, 'Bitcoin sent to DFX', 'Waiting for the Bitcoin network'],
    ['queued', { status: 'queued' }, 'Sale is being sent to DFX', 'Payout in preparation'],
    ['confirmed', { status: 'confirmed' }, 'Sale confirmed, DFX is processing it', 'Payout in preparation'],
    [
      'replaced by its faster version',
      { status: 'replaced', currentTxid: 'faster' },
      'Sale confirmed, DFX is processing it',
      'Payout in preparation',
    ],
  ])('names a sale whose payment is %s', (_name, row, title, state) => {
    show(quote(), payment({ isTxDone: true, confirmedPaymentInfo: sale(), sentPayment: sentRow(row) }));
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent(title);
    expect(screen.getByRole('status').querySelector('.wtk-status')).toHaveTextContent(state);
  });

  it.each([
    ['cancelled', { status: 'replaced', cancellation: { state: 'cancelled' } }, 'Sale cancelled'],
    ['being cancelled', { cancellation: { state: 'pending' } }, 'Sale is being cancelled…'],
    ['refused after the network had taken it', { status: 'rejected' }, 'Sale sent, outcome open'],
    ['refused without a known answer', { status: 'rejected', broadcastAt: null }, 'Sale sent, outcome open'],
    ['not sent within 24 hours', { status: 'failed', broadcastAt: null }, 'Sale sent, outcome open'],
  ])('promises no payout for a sale %s', (_name, row, title) => {
    show(quote(), payment({ isTxDone: true, confirmedPaymentInfo: sale(), sentPayment: sentRow(row) }));
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent(title);
    expect(screen.getByRole('status').querySelector('.wtk-status')).toBeNull();
    expect(screen.getByRole('status')).not.toHaveTextContent('on its way to DFX');
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Done']);
  });

  const note = () => screen.getByTestId('wallet-sell-amount-note');
  const field = () => screen.getByRole('textbox', { name: 'You sell' });

  it('names a missing amount only after the button, which leads to the field', () => {
    show(quote({ amount: '', state: { kind: 'idle' } }));
    expect(note()).toBeEmptyDOMElement();
    expect(field()).not.toHaveAttribute('aria-invalid');
    fireEvent.click(primary());
    expect(note()).toHaveTextContent('Enter an amount');
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAttribute('aria-describedby', note().id);
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it.each([
    ['0', { state: { kind: 'idle' } }, 'Enter an amount'],
    ['5', { state: { kind: 'idle' }, overBalance: true }, "You don't have that much available"],
    [
      '0.00001',
      { state: { kind: 'amount', sell: sale(), error: 'AmountTooLow', limit: 0.0001 } },
      'At least 0.0001 BTC',
    ],
    ['11', { state: { kind: 'amount', sell: sale(), error: 'AmountTooHigh', limit: 10 } }, 'At most 10 BTC'],
  ])('explains the amount %s beside the label and keeps the balance', (amount, more, text) => {
    show(quote({ amount, ...more }));
    expect(note()).toHaveTextContent(text);
    expect(screen.getByTestId('wallet-sell-limit')).toHaveTextContent('Available 0.0123 BTC');
    fireEvent.click(primary());
    expect(field()).toHaveFocus();
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it('keeps the button off where the account or the currency is missing too', () => {
    const none = show(quote({ amount: '', state: { kind: 'idle' }, account: undefined }));
    expect(primary()).toBeDisabled();
    none.unmount();
    show(quote({ amount: '', state: { kind: 'idle' }, currency: undefined }));
    expect(primary()).toBeDisabled();
  });

  it('opens the review for an amount without fault and ends with Done', () => {
    const form = show(quote());
    expect(note()).toBeEmptyDOMElement();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-review')).toBeInTheDocument();
    form.unmount();
    const { onDone } = show(quote(), payment({ isTxDone: true, confirmedPaymentInfo: sale() }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('WalletSellFlow after a kept payment and while none is asked for', () => {
  // No offer is asked for in the state idle: the rate line says what is missing, never that an offer loads; only a
  // running request (loading) says so.
  it.each([
    ['an amount above the balance', { overBalance: true, state: { kind: 'idle' } }, 'Enter another amount'],
    ['an empty amount', { amount: '', state: { kind: 'idle' } }, 'Enter an amount'],
    ['no account chosen', { account: undefined, state: { kind: 'idle' } }, 'Choose an account'],
    ['a running request', { state: { kind: 'loading' } }, 'Loading offer'],
  ])('names in the rate line, for %s, what is missing', (_name, overrides, title) => {
    show(quote(overrides));
    const rate = screen.getByTestId('wallet-trade-rate');
    expect(rate).toHaveTextContent(title);
    if (title !== 'Loading offer') expect(rate).not.toHaveTextContent('Loading offer');
  });

  it('asks for no offer while a payment is kept or went through, and for one again on the form', () => {
    const kept = { failure: new Error('kept'), paymentInfo: sale(), iban: 'CH0000000000000000001' };
    const { rerender } = show(quote(), payment({ keptPayment: kept }));
    expect(mockQuote).toHaveBeenLastCalledWith('BitcoinRegtest', true, mockTrade);

    mockPayment.mockReturnValue(payment({ isTxDone: true, confirmedPaymentInfo: sale(), sellTxId: 'txid' }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(mockQuote).toHaveBeenLastCalledWith('BitcoinRegtest', true, mockTrade);

    mockPayment.mockReturnValue(payment());
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(mockQuote).toHaveBeenLastCalledWith('BitcoinRegtest', false, mockTrade);
  });

  // The page was opened anew with a kept payment (no review of this visit): Try again, wallet-api refuses it for good,
  // and the form comes back with wallet-api's sentence instead of without a word.
  it('shows on the form why a kept payment of an earlier visit was refused for good, until a new amount', async () => {
    const kept = { failure: new Error('kept'), paymentInfo: sale(), iban: 'CH0000000000000000001' };
    const setWalletError = jest.fn();
    const pay = payment({ keptPayment: kept, setWalletError, resubmitKept: jest.fn().mockResolvedValue('failed') });
    const { rerender } = show(quote(), pay);
    expect(screen.queryByTestId('wallet-sell-form')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-sell-resubmit'));
    });
    expect(pay.resubmitKept).toHaveBeenCalledWith(kept);

    // what the payment hook holds after the final refusal: nothing kept, wallet-api's sentence
    mockPayment.mockReturnValue(payment({ walletError: 'The payment was refused.', setWalletError }));
    rerender(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent('The payment was refused.');
    expect(primary()).toBeEnabled();

    fireEvent.change(screen.getByRole('textbox', { name: 'You sell' }), { target: { value: '0.002' } });
    expect(setWalletError).toHaveBeenLastCalledWith(undefined);
  });

  it('shows no payment notice on a form that comes from no refused payment', () => {
    show(quote());
    expect(screen.queryByTestId('wallet-sell-send-error')).not.toBeInTheDocument();
  });
});

describe('WalletSellFlow for an EVM asset', () => {
  const USDC = { id: 2, name: 'USDC', uniqueName: 'Ethereum/USDC', description: 'USD Coin', blockchain: 'Ethereum' };
  const USDC_BASE = { ...USDC, id: 3, uniqueName: 'Base/USDC', blockchain: 'Base' };
  const ETH = { id: 4, name: 'ETH', uniqueName: 'Base/ETH', description: 'Ether', blockchain: 'Base' };
  const order = (overrides: Record<string, unknown> = {}) => sale({ asset: USDC, amount: 300, ...overrides });
  const evmQuote = (overrides: Record<string, unknown> = {}) =>
    quote({
      asset: USDC,
      assets: [BTC, USDC, USDC_BASE, ETH],
      amount: '300',
      balance: 500,
      state: { kind: 'quote', sell: order(), final: true },
      ...overrides,
    });
  const done = (overrides: Record<string, unknown> = {}) =>
    payment({ isTxDone: true, confirmedPaymentInfo: order(), sellTxId: '0xhash', ...overrides });

  it('offers no network and no choice for the Bitcoin of a wallet without EVM assets', () => {
    show(quote());
    expect(screen.queryByTestId('wallet-trade-network')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bitcoin, change' })).not.toBeInTheDocument();
    expect(mockUseEvmTrade).toHaveBeenCalledWith(undefined);
  });

  it('chooses the asset once per name and its network beside it, and drops the notice of an earlier payment', () => {
    const value = evmQuote();
    const pay = payment();
    show(value, pay);
    fireEvent.click(screen.getByRole('button', { name: 'USD Coin, change' }));
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.click(screen.getByRole('option', { name: /ETH/ }));
    expect(value.setAsset).toHaveBeenLastCalledWith('Base/ETH');
    expect(pay.setWalletError).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Ethereum, change' }));
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Choose a network' })).getByText('Base'));
    expect(value.setAsset).toHaveBeenLastCalledWith('Base/USDC');
  });

  it('opens no review for the offer of the asset or network chosen before, nor without the coin for the fee', () => {
    for (const asset of [USDC_BASE, BTC]) {
      const view = show(evmQuote({ asset }));
      expect(primary()).toBeDisabled();
      view.unmount();
    }
    // The other way round: the offer of Bitcoin while an EVM asset is chosen.
    const bitcoin = show(evmQuote({ state: { kind: 'quote', sell: order({ asset: BTC }), final: true } }));
    expect(primary()).toBeDisabled();
    bitcoin.unmount();
    const view = show(evmQuote({ feeCoinMissing: true }));
    expect(screen.getByTestId('wallet-sell-fee-coin')).toHaveTextContent(
      'This sale needs ETH on Ethereum for the network fee, and this wallet does not hold enough of it.',
    );
    expect(primary()).toBeDisabled();
    view.unmount();
  });

  // The offer may be final before the wallet answered whether it can pay the network fee.
  it('opens no review before the wallet knows the network fee, and asks it again where it could not say', () => {
    const waiting = show(evmQuote({ feeCheck: 'pending' }));
    expect(primary()).toBeDisabled();
    expect(primary()).toHaveTextContent('Checking the network fee…');
    waiting.unmount();
    const value = evmQuote({ feeCheck: 'unknown', balance: undefined });
    show(value);
    expect(screen.getByTestId('wallet-sell-fee-unknown')).toHaveTextContent('could not check the network fee');
    fireEvent.click(primary());
    expect(value.retryFeeCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
  });

  it('starts no sale while an earlier payment is open, says where its state is, and asks again', () => {
    const value = evmQuote({ feeCheck: 'open' });
    show(value);
    expect(screen.getByTestId('wallet-sell-payment-open')).toHaveTextContent(
      'An earlier payment of this wallet is still open, so this sale cannot start yet. Its state is under Send on Ethereum & EVM.',
    );
    fireEvent.click(primary());
    expect(value.retryFeeCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
  });

  describe('a kept payment', () => {
    const failure = { code: 'submit-unknown' };
    const kept = { failure, paymentInfo: order(), iban: 'CH01' };

    it('is followed by the live events: its outcome ends the wait without Try again', async () => {
      mockTrade.outcome.mockResolvedValue(undefined);
      const pay = payment({ keptPayment: kept });
      show(evmQuote(), pay);
      await act(async () => undefined);
      expect(mockTrade.outcome).toHaveBeenCalledWith(failure);
      expect(pay.settleKept).not.toHaveBeenCalled();
      expect(screen.getByTestId('sell-kept-payment')).not.toHaveTextContent('Bitcoin');

      mockTrade.outcome.mockResolvedValue({ txId: '0xhash' });
      await act(async () => publishLiveVersion());
      expect(pay.settleKept).toHaveBeenCalledWith(kept, { txId: '0xhash' });
      expect(pay.resubmitKept).not.toHaveBeenCalled();
    });

    it('is not asked for while Try again runs, and never for Bitcoin', async () => {
      show(evmQuote(), payment({ keptPayment: kept, isProcessing: true })).unmount();
      show(quote(), payment({ keptPayment: { ...kept, paymentInfo: sale() } }));
      await act(async () => undefined);
      expect(mockTrade.outcome).not.toHaveBeenCalled();
    });

    it('that ended unsent lets the same sale be paid again', async () => {
      const value = evmQuote();
      const pay = payment({
        pay: jest.fn().mockResolvedValue('kept'),
        settleKept: jest.fn().mockReturnValue('failed'),
      });
      const view = show(value, pay);
      fireEvent.click(primary());
      await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
      expect(pay.pay).toHaveBeenCalledTimes(1);
      const { onDone, onBusy } = view;
      const flow = () => <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} />;
      const unsent = { failure: { code: 'submit-refused' } };
      mockTrade.outcome.mockResolvedValue(unsent);
      mockPayment.mockReturnValue({ ...pay, keptPayment: kept });
      await act(async () => view.rerender(flow()));
      expect(pay.settleKept).toHaveBeenCalledWith(kept, unsent);
      mockPayment.mockReturnValue({ ...pay, walletError: 'The payment was not sent.' });
      await act(async () => view.rerender(flow()));
      await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
      expect(pay.pay).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    ['rejected', 'Sale refused by the Ethereum network'],
    ['reverted', 'The Ethereum network did not carry out this sale'],
    ['failed', 'Sale could not be sent'],
    ['replaced', 'Sale cancelled'],
  ])('says that the asset stayed in the wallet when its payment is %s', async (status, title) => {
    mockTrade.payments.status.mockResolvedValue(status);
    show(evmQuote(), done());
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByTestId('wallet-sell-not-sent')).toHaveTextContent(
      'The USDC is still in your wallet, and DFX pays nothing out.',
    );
    expect(screen.getByRole('status')).not.toHaveTextContent('Bitcoin');
    expect(screen.queryByText('Payout in preparation')).not.toBeInTheDocument();
  });

  it('offers the amount DFX can quote', () => {
    const value = evmQuote({ amount: '123.4567', state: { kind: 'rounded', amount: '123.45' } });
    show(value);
    expect(screen.getByTestId('wallet-sell-rounded')).toHaveTextContent('DFX can quote 123.45 USDC for this sale.');
    expect(primary()).toHaveTextContent('Use 123.45 USDC');
    fireEvent.click(primary());
    expect(value.setAmount).toHaveBeenCalledWith('123.45');
  });

  it('says when the EVM address belongs to another account, and offers to try again only when it does not', () => {
    const view = show(evmQuote({ state: { kind: 'evmLogin', fault: 'taken' } }));
    expect(screen.getByTestId('wallet-sell-evm-login')).toHaveTextContent('already belongs to another DFX account');
    expect(primary()).toBeDisabled();
    view.unmount();
    for (const [fault, text] of [
      ['denied', 'cannot be added to your DFX account'],
      ['country', 'from the country of your internet connection'],
      ['blocked', 'DFX does not allow a sign-in with the EVM address of this wallet.'],
    ]) {
      const refused = show(evmQuote({ state: { kind: 'evmLogin', fault } }));
      const message = screen.getByTestId('wallet-sell-evm-login');
      expect(message).toHaveTextContent(text);
      // Only an address the account cannot take leaves Bitcoin; the other two refuse every sign-in.
      expect(message.textContent?.includes('Choose Bitcoin')).toBe(fault === 'denied');
      expect(primary()).toBeDisabled();
      refused.unmount();
    }
    for (const [fault, text] of [
      ['failed', 'could not be added to your DFX account'],
      ['refused', 'DFX did not accept the EVM address of this wallet for this order.'],
      ['busy', 'Your DFX account is being updated'],
      ['signature', 'DFX did not accept the signature'],
    ]) {
      const value = evmQuote({ state: { kind: 'evmLogin', fault } });
      const again = show(value);
      expect(screen.getByTestId('wallet-sell-evm-login')).toHaveTextContent(text);
      fireEvent.click(primary());
      expect(value.retry).toHaveBeenCalledTimes(1);
      again.unmount();
    }
  });

  it.each([
    ['session', 'Your DFX login ended before the EVM address of this wallet was added.'],
    ['merged', 'Your DFX account was merged with another one.'],
  ])('leads back into the wallet, which signs in again, after %s', (fault, text) => {
    const value = evmQuote({ state: { kind: 'evmLogin', fault } });
    const { onDone } = show(value);
    expect(screen.getByTestId('wallet-sell-evm-login')).toHaveTextContent(text);
    fireEvent.click(screen.getByRole('button', { name: 'Back to wallet' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(value.retry).not.toHaveBeenCalled();
  });

  it('opens no review for an offer of the rounded number of an amount typed longer', () => {
    const sell = order({ amount: 1000000000 });
    show(evmQuote({ amount: '999999999.99999999', state: { kind: 'quote', sell, final: true } }));
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-sell-review')).not.toBeInTheDocument();
  });

  it('names the network in the review and pays against the asset and amount reviewed', async () => {
    mockTrade.pay.mockResolvedValue('0xhash');
    show(evmQuote());
    const route = () => mockPayment.mock.calls[mockPayment.mock.calls.length - 1][0].evm;
    // Before a review nothing is there to check an order against.
    void route().pay(order());
    expect(mockTrade.pay).toHaveBeenLastCalledWith(order(), undefined, 0);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-sell-send')).toHaveTextContent('300 USDCfrom this wallet, on Ethereum');
    await expect(route().pay(order())).resolves.toBe('0xhash');
    expect(mockTrade.pay).toHaveBeenLastCalledWith(order(), USDC, 300);
    expect(route().resubmit).toBe(mockTrade.resubmit);
    // The quote asked for again at the confirmation comes with the wallet's EVM address too.
    expect(route().receive).toBe(mockTrade.receiveSell);
  });

  it.each([
    ['shows a new offer that may be paid for a new confirmation', undefined],
    ['leads back to the form for one that may not', { kind: 'rounded', amount: '299' }],
  ])('%s, judged against the asset and amount reviewed', async (_case, problem) => {
    const newest = order({ id: 816, estimatedAmount: 80 });
    mockJudgeEvm.mockReturnValue(problem);
    mockPayment.mockImplementation(({ onRequote }: { onRequote: (next: unknown, answer: string) => void }) => ({
      ...payment(),
      pay: async () => {
        onRequote(newest, 'changed');
        return 'requoted';
      },
    }));
    const value = evmQuote();
    mockQuote.mockReturnValue(value);
    render(<WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    fireEvent.click(primary());
    await act(async () => fireEvent.click(screen.getByTestId('wallet-sell-confirm')));
    expect(mockJudgeEvm).toHaveBeenLastCalledWith(newest, 300, USDC, '0xown');
    if (problem) {
      expect(screen.getByTestId('wallet-sell-form')).toBeInTheDocument();
      expect(value.retry).toHaveBeenCalledTimes(1);
    } else {
      expect(screen.getByTestId('wallet-sell-summary')).toHaveTextContent('80');
      expect(screen.getByTestId('wallet-sell-send-error')).toHaveTextContent('The offer for this sale changed.');
    }
  });

  it('checks the order against the amount entered, not against the amount the order names', async () => {
    mockTrade.pay.mockResolvedValue('0xhash');
    const sell = order();
    show(evmQuote({ state: { kind: 'quote', sell, final: true } }));
    // The order names another amount by the time Continue is pressed.
    sell.amount = 301;
    fireEvent.click(primary());
    const { evm } = mockPayment.mock.calls[mockPayment.mock.calls.length - 1][0];
    await evm.pay(sell);
    expect(mockTrade.pay).toHaveBeenLastCalledWith(sell, USDC, 300);
  });

  it.each([
    [undefined, false, 'Sale of USDC'],
    ['broadcast', false, 'Sale waits for confirmation'],
    ['broadcast', true, 'USDC sent to DFX'],
    ['rejected', false, 'Sale refused by the Ethereum network'],
  ])('confirms a payment that is %s (glass %p) without a word of Bitcoin', async (status, on, title) => {
    glass = on;
    mockTrade.payments.status.mockResolvedValue(status);
    show(evmQuote(), done());
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(mockTrade.payments.status).toHaveBeenCalledWith('0xhash');
    expect(screen.getByRole('status')).not.toHaveTextContent('Bitcoin');
    if (on) expect(screen.getByText('Waiting for the Ethereum network')).toBeInTheDocument();
  });

  it('keeps its general title when the state cannot be asked for', async () => {
    mockTrade.payments.status.mockRejectedValue(new Error('down'));
    show(evmQuote(), done());
    await act(async () => undefined);
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale of USDC');
  });

  it('asks for the state of an EVM payment only, and drops an answer after the confirmation is left', async () => {
    show(quote(), payment({ isTxDone: true, confirmedPaymentInfo: sale(), sellTxId: 'txid' })).unmount();
    expect(mockTrade.payments.status).not.toHaveBeenCalled();
    let answer: (status: string) => void = () => undefined;
    mockTrade.payments.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = show(evmQuote(), done());
    expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => answer('broadcast'));
    expect(screen.queryByText('Sale waits for confirmation')).not.toBeInTheDocument();
  });

  // wallet-api hands the payment to the network on its own: a refusal or a block comes after the confirmation shows.
  it('follows the payment on the open confirmation: a live update reads its state again', async () => {
    mockTrade.payments.status.mockResolvedValue('broadcast');
    show(evmQuote(), done());
    expect(await screen.findByText('Sale waits for confirmation')).toBeInTheDocument();
    expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.wtk-done-check')).not.toBeNull();

    mockTrade.payments.status.mockResolvedValue('rejected');
    await act(async () => publishLiveVersion());
    expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale refused by the Ethereum network');
    expect(document.querySelector('.wtk-done-check')).toBeNull();

    mockTrade.payments.status.mockResolvedValue('confirmed');
    await act(async () => publishLiveVersion());
    expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
    expect(document.querySelector('.wtk-done-check')).not.toBeNull();
  });

  it('keeps the last state when an answer does not name the payment', async () => {
    mockTrade.payments.status.mockResolvedValue('broadcast');
    show(evmQuote(), done());
    expect(await screen.findByText('Sale waits for confirmation')).toBeInTheDocument();
    mockTrade.payments.status.mockResolvedValue(undefined);
    await act(async () => publishLiveVersion());
    expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale waits for confirmation');
  });

  // The event that asked for the read comes only once: a failed read is repeated until wallet-api answers it.
  it('repeats a read that failed after a live update until it is answered, and then asks no more', async () => {
    jest.useFakeTimers();
    try {
      mockTrade.payments.status.mockResolvedValue('broadcast');
      show(evmQuote(), done());
      await act(async () => undefined);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale waits for confirmation');

      mockTrade.payments.status
        .mockReset()
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce(new Error('down'))
        .mockResolvedValue('rejected');
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale waits for confirmation');
      // The first repetition comes within 1 s and fails as well.
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale waits for confirmation');
      // The second one, within 2 s more, is answered.
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS * 2);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale refused by the Ethereum network');
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not repeat a read wallet-api refuses for good, and drops the repetition when the page is left', async () => {
    jest.useFakeTimers();
    try {
      mockTrade.payments.status.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 404 }));
      const refused = show(evmQuote(), done());
      await act(async () => undefined);
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale of USDC');
      refused.unmount();

      mockTrade.payments.status.mockReset().mockRejectedValue(new Error('down'));
      const left = show(evmQuote(), done());
      await act(async () => undefined);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      left.unmount();
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks nothing while the browser is offline, and reads once it is online again', async () => {
    const onLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      mockTrade.payments.status.mockResolvedValue('broadcast');
      show(evmQuote(), done());
      await act(async () => undefined);
      expect(mockTrade.payments.status).not.toHaveBeenCalled();
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale of USDC');
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale waits for confirmation');
    } finally {
      if (onLine) Object.defineProperty(navigator, 'onLine', onLine);
      else Reflect.deleteProperty(navigator, 'onLine');
    }
  });

  // The live updates of an open wallet announce the return of the network themselves: that is the one read of it.
  it('leaves the read of the return to the live updates of an open wallet', async () => {
    const onLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    const liveUpdates = FeatureFlags.walletLiveUpdates;
    FeatureFlags.walletLiveUpdates = true;
    mockOpenPasskey = { token: 'session' };
    try {
      mockTrade.payments.status.mockResolvedValue('broadcast');
      show(evmQuote(), done());
      await act(async () => undefined);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
      mockTrade.payments.status.mockResolvedValue('confirmed');
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
    } finally {
      FeatureFlags.walletLiveUpdates = liveUpdates;
      if (onLine) Object.defineProperty(navigator, 'onLine', onLine);
      else Reflect.deleteProperty(navigator, 'onLine');
    }
  });

  it('drops an older answer that arrives after a newer one was shown', async () => {
    let older: (status: string) => void = () => undefined;
    mockTrade.payments.status.mockReturnValueOnce(new Promise((resolve) => (older = resolve)));
    show(evmQuote(), done());
    mockTrade.payments.status.mockResolvedValue('confirmed');
    await act(async () => publishLiveVersion());
    expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
    await act(async () => older('broadcast'));
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
  });

  it('ends the repetition of a failed read with the read of a newer live update', async () => {
    jest.useFakeTimers();
    try {
      mockTrade.payments.status.mockResolvedValue('broadcast');
      show(evmQuote(), done());
      await act(async () => undefined);
      mockTrade.payments.status.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue('rejected');
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      // The next event reads at once; the repetition that waited is gone.
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale refused by the Ethereum network');
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('drops the read of a payment once the confirmation follows another one', async () => {
    let first: (status: string) => void = () => undefined;
    mockTrade.payments.status.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    const view = show(evmQuote(), done());
    expect(mockTrade.payments.status).toHaveBeenLastCalledWith('0xhash');
    mockTrade.payments.status.mockResolvedValue('confirmed');
    mockPayment.mockReturnValue(done({ sellTxId: '0xother' }));
    const { onDone, onBusy } = view;
    const next = <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} />;
    await act(async () => view.rerender(next));
    expect(mockTrade.payments.status).toHaveBeenLastCalledWith('0xother');
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
    await act(async () => first('rejected'));
    expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
  });

  // CONTRIBUTING.md, hard rule on events, point 6: the 60 s safety load is no way of delivery.
  it('logs a change only the safety load finds as a lost event, and none an event announced', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      mockTrade.payments.status.mockResolvedValue('broadcast');
      show(evmQuote(), done());
      await act(async () => undefined);
      // The same state again, found by the safety load: nothing was lost.
      await act(async () => publishLiveVersion(true));
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(error).not.toHaveBeenCalledWith(LOST_LIVE_EVENT);
      // A change an event announced.
      mockTrade.payments.status.mockResolvedValue('confirmed');
      await act(async () => publishLiveVersion());
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
      expect(error).not.toHaveBeenCalledWith(LOST_LIVE_EVENT);
      // A change the safety load finds.
      mockTrade.payments.status.mockResolvedValue('rejected');
      await act(async () => publishLiveVersion(true));
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale refused by the Ethereum network');
      expect(error).toHaveBeenCalledWith(LOST_LIVE_EVENT);
    } finally {
      error.mockRestore();
    }
  });

  it('does not repeat a failed read of the safety load, and logs nothing while an event read is owed', async () => {
    jest.useFakeTimers();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      mockTrade.payments.status.mockResolvedValue('broadcast');
      show(evmQuote(), done());
      await act(async () => undefined);
      mockTrade.payments.status.mockReset().mockRejectedValue(new Error('down'));
      await act(async () => publishLiveVersion(true));
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
      });
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      // An event read that fails stays owed: the safety load that comes before its repetition delivers it.
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      mockTrade.payments.status.mockResolvedValue('confirmed');
      await act(async () => publishLiveVersion(true));
      expect(screen.getByTestId('wallet-sell-done-title')).toHaveTextContent('Sale confirmed, DFX is processing it');
      expect(error).not.toHaveBeenCalledWith(LOST_LIVE_EVENT);
    } finally {
      error.mockRestore();
      jest.useRealTimers();
    }
  });

  // The next read of the state stays open until the case answers it: what the page does is asserted with the request
  // on its way and again with its answer.
  const heldRead = () => {
    let answer: (status: string | undefined) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const asked = new Promise<string | undefined>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
    mockTrade.payments.status.mockReturnValueOnce(asked);
    return {
      answer: (status?: string) => act(async () => answer(status)),
      fail: (e: unknown) => act(async () => fail(e)),
    };
  };
  const doneTitle = () => screen.getByTestId('wallet-sell-done-title');
  // A held read a failed case never asked for is not left for the next case.
  afterEach(() => {
    mockTrade.payments.status.mockReset();
  });

  it('logs a change the safety load finds after an event read was refused for good', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const first = heldRead();
      show(evmQuote(), done());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      await first.answer('broadcast');
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      // The refusal ends what the event owed: the next safety load is a read of its own again.
      const refused = heldRead();
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      await refused.fail(Object.assign(new Error('gone'), { statusCode: 404 }));
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      expect(error).not.toHaveBeenCalledWith(LOST_LIVE_EVENT);
      const polled = heldRead();
      await act(async () => publishLiveVersion(true));
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
      expect(error).not.toHaveBeenCalledWith(LOST_LIVE_EVENT);
      await polled.answer('confirmed');
      expect(doneTitle()).toHaveTextContent('Sale confirmed, DFX is processing it');
      expect(error).toHaveBeenCalledWith(LOST_LIVE_EVENT);
    } finally {
      error.mockRestore();
    }
  });

  it('logs a state the safety load finds after a first answer that named no payment', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const first = heldRead();
      show(evmQuote(), done());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      await first.answer(undefined);
      expect(doneTitle()).toHaveTextContent('Sale of USDC');
      const polled = heldRead();
      await act(async () => publishLiveVersion(true));
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(doneTitle()).toHaveTextContent('Sale of USDC');
      expect(error).not.toHaveBeenCalledWith(LOST_LIVE_EVENT);
      await polled.answer('broadcast');
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      expect(error).toHaveBeenCalledWith(LOST_LIVE_EVENT);
    } finally {
      error.mockRestore();
    }
  });

  // The state is matched by the payment's transaction alone: it needs no key, so an account with a passkey (PRF) and
  // one with e-mail and password get the same.
  // Both sessions hold the key ring of their words; the password session holds its password wallet beside it.
  const keys = { wipe: jest.fn() };
  const SESSIONS: [string, NonNullable<typeof mockOpenPasskey>][] = [
    ['a passkey (PRF)', { token: 'session', keys }],
    [
      'e-mail and password',
      { token: 'session', keys, password: { unlocked: true }, email: { address: 'person@example.com' } },
    ],
  ];
  it.each(SESSIONS)(
    'shows the state of one payment never for another, in a session of %s: a new payment starts with the general title',
    async (_name, session) => {
      mockOpenPasskey = session;
      const first = heldRead();
      const view = show(evmQuote(), done());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      expect(mockTrade.payments.status).toHaveBeenNthCalledWith(1, '0xhash');
      await first.answer('confirmed');
      expect(doneTitle()).toHaveTextContent('Sale confirmed, DFX is processing it');
      const other = heldRead();
      mockPayment.mockReturnValue(done({ sellTxId: '0xother' }));
      const { onDone, onBusy } = view;
      const next = <WalletSellFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} />;
      await act(async () => view.rerender(next));
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(mockTrade.payments.status).toHaveBeenNthCalledWith(2, '0xother');
      // The answer for the new payment is on its way: the page does not call it confirmed.
      expect(doneTitle()).toHaveTextContent('Sale of USDC');
      await other.answer(undefined);
      expect(doneTitle()).toHaveTextContent('Sale of USDC');
      const named = heldRead();
      await act(async () => publishLiveVersion());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
      expect(mockTrade.payments.status).toHaveBeenNthCalledWith(3, '0xother');
      expect(doneTitle()).toHaveTextContent('Sale of USDC');
      await named.answer('broadcast');
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
    },
  );

  // The same return with the live updates of the open wallet and their event stream running beside the confirmation,
  // as in the wallet.
  describe.each(SESSIONS)('with the live updates and the event stream of a session of %s', (_name, session) => {
    interface Handlers {
      signal: AbortSignal;
      onOpen: () => void;
      onEvent: (event: { event: string; data: string }) => void;
    }
    let streams: Handlers[] = [];
    let stop: () => void = () => undefined;
    const onLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    const liveUpdates = FeatureFlags.walletLiveUpdates;
    const setOnLine = (value: boolean) => Object.defineProperty(navigator, 'onLine', { value, configurable: true });
    const advance = (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms);
      });
    // wallet-api answered the newest stream: it is open, and no event has come yet.
    const opened = () => act(async () => streams[streams.length - 1].onOpen());
    // wallet-api's first event of every stream, also of the one the returned network opens.
    const ready = () => act(async () => streams[streams.length - 1].onEvent({ event: 'ready', data: '{}' }));

    beforeEach(() => {
      jest.useFakeTimers();
      streams = [];
      // A stream stays open until the live updates end it.
      mockOpenStream.mockImplementation((_token: string, handlers: Handlers) => {
        streams.push(handlers);
        return new Promise<void>((resolve) => handlers.signal.addEventListener('abort', () => resolve()));
      });
      FeatureFlags.walletLiveUpdates = true;
      mockOpenPasskey = session;
      stop = startLiveUpdates('session', true);
    });
    afterEach(() => {
      stop();
      mockOpenStream.mockReset();
      FeatureFlags.walletLiveUpdates = liveUpdates;
      if (onLine) Object.defineProperty(navigator, 'onLine', onLine);
      else Reflect.deleteProperty(navigator, 'onLine');
      jest.useRealTimers();
    });

    // The shown confirmation of a sale that waits, after the browser lost the network.
    const offlineAfterBroadcast = async () => {
      const first = heldRead();
      show(evmQuote(), done());
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      await first.answer('broadcast');
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      expect(streams).toHaveLength(1);
      setOnLine(false);
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(streams[0].signal.aborted).toBe(true);
      setOnLine(true);
    };

    it('reads once when the network, the focus, the tab, the page and the stream return together', async () => {
      await offlineAfterBroadcast();
      // One announcement of the live updates for all of them, one read.
      const returned = heldRead();
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pageshow'));
      });
      expect(streams).toHaveLength(2);
      await opened();
      await ready();
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      await advance(LIVE_DEBOUNCE_MS - 1);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      // The live updates announce the return at the end of their debounce, well under one second.
      await advance(1);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      await returned.answer('confirmed');
      expect(doneTitle()).toHaveTextContent('Sale confirmed, DFX is processing it');
      await advance(LIVE_BACKOFF_MIN_MS * 10);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
    });

    it('reads a second time for a stream that is ready only after the read of the return', async () => {
      await offlineAfterBroadcast();
      const returned = heldRead();
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      expect(streams).toHaveLength(2);
      // The stream is open before the read of the return, and its first event has not come.
      await opened();
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(1);
      await advance(LIVE_DEBOUNCE_MS);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      await returned.answer('broadcast');
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      // No further read follows while the first event has not come.
      await advance(LIVE_DEBOUNCE_MS * 2);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      // The first event comes late: what the stream missed until then comes with a load of its own.
      const caughtUp = heldRead();
      await ready();
      await advance(LIVE_DEBOUNCE_MS - 1);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
      expect(doneTitle()).toHaveTextContent('Sale waits for confirmation');
      await caughtUp.answer('confirmed');
      expect(doneTitle()).toHaveTextContent('Sale confirmed, DFX is processing it');
      await advance(LIVE_BACKOFF_MIN_MS * 10);
      expect(mockTrade.payments.status).toHaveBeenCalledTimes(3);
    });
  });
});

describe('the IBAN of the payout row and its font', () => {
  const realFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  afterEach(() => {
    if (realFonts) Object.defineProperty(document, 'fonts', realFonts);
    else delete (document as unknown as { fonts?: unknown }).fonts;
    jest.restoreAllMocks();
  });

  // The first measurement can run in the fallback font, in which the IBAN is narrower: once its own font is loaded the
  // fit is decided again, although the row's size did not change.
  it('decides the fit again once the fonts are loaded, and no more after the row is gone', async () => {
    const listeners = new Set<() => void>();
    let ready: () => void = () => undefined;
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise<void>((resolve) => (ready = resolve)),
        addEventListener: (_name: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_name: string, listener: () => void) => listeners.delete(listener),
      },
    });
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(150);
    mockTextWidth = 100;
    const { unmount } = show(quote());
    const iban = screen.getByTestId('wallet-sell-iban');
    expect(iban).toHaveAttribute('data-fit', 'full');

    // the IBAN's own font arrived: wider than the row, also at the small size
    mockTextWidth = 400;
    act(() => listeners.forEach((run) => run()));
    expect(iban).toHaveAttribute('data-fit', 'short');
    expect(iban).toHaveTextContent('CH00 … 0001');

    mockTextWidth = 100;
    await act(async () => {
      ready();
      await Promise.resolve();
    });
    expect(iban).toHaveAttribute('data-fit', 'full');

    unmount();
    expect(listeners.size).toBe(0);
    expect(() => ready()).not.toThrow();
  });

  // The fonts can be ready only after the page was left: the row is gone then, and nothing is measured for it.
  it('measures nothing when the fonts are ready only after the row is gone', async () => {
    let ready: () => void = () => undefined;
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise<void>((resolve) => (ready = resolve)),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
    const width = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(150);
    mockTextWidth = 100;
    const { unmount } = show(quote());
    expect(screen.getByTestId('wallet-sell-iban')).toHaveAttribute('data-fit', 'full');
    expect(width).toHaveBeenCalled();

    unmount();
    width.mockClear();
    await act(async () => {
      ready();
      await Promise.resolve();
    });
    expect(width).not.toHaveBeenCalled();
  });
});
