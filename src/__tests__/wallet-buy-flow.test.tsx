import { act, fireEvent, render, screen, within } from '@testing-library/react';

const mockQuote = jest.fn();
const mockWriteClipboard = jest.fn();
// The `isCurrent` of each copy, in order.
const mockCopyIsCurrent: (undefined | (() => boolean))[] = [];
const mockReport = jest.fn();
const mockSetBack = jest.fn();
let mockPageStep: { report: jest.Mock; setBack: jest.Mock } | undefined;
let mockUser: { kyc: { level: number }; mail?: string; capabilities?: unknown } | undefined;

// The capabilities of GET /v2/user the buy reads (customer-kyc-access.ts of DFXswiss/backend).
function capabilities(screeningNoticeRequired: boolean) {
  return { canRequestPersonalIban: !screeningNoticeRequired, screeningNoticeRequired };
}
let mockIsComplete = false;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum', BASE: 'Base' },
  PersonalIbanProvider: { FRICK: 'Frick', YAPEAL: 'Yapeal' },
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    KYC_REQUIRED: 'KycRequired',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    LIMIT_EXCEEDED: 'LimitExceeded',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
    EMAIL_REQUIRED: 'EmailRequired',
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
  Utils: {
    formatAmount: (value: number) => value.toFixed(2),
    formatIban: (iban: string) => (iban.startsWith('XX') ? null : iban.replace(/(.{4})/g, '$1 ').trim()),
  },
  useUserContext: () => ({ user: mockUser }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  AssetIconSize: { MD: 'md' },
  AssetIconVariant: { BTC: 'BTC', CHF: 'CHF', EUR: 'EUR' },
  DfxAssetIcon: () => <svg />,
  CopyButton: () => <button type="button" />,
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
}));

jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => <svg data-testid="qr-code" data-value={value} />,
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

jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    canRequestLimitIncrease: mockIsComplete,
    limit: '50 000 CHF',
    defaultLimit: '1 000 CHF',
    limitToString: (limit: string) => limit,
  }),
}));

// The real classifier and sentences of the app's quote errors (quote-error-hint.tsx), not a stand-in that takes another
// branch; only the modules around them that render or navigate are stood in.
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: jest.fn() }));
jest.mock('../contexts/wallet-design.context', () => ({ useWalletDesign: () => true }));
jest.mock('../components/already-verified-link', () => ({ AlreadyVerifiedLink: () => null }));

jest.mock('../components/home/wallet/passkey-copy', () => ({
  COPY_FAILED: 'Clipboard is not available.',
  writeClipboard: (text: string, isCurrent?: () => boolean) => {
    mockCopyIsCurrent.push(isCurrent);
    return mockWriteClipboard(text);
  },
}));

jest.mock('../components/home/wallet/passkey-wallet-page', () => ({ useSendPageStep: () => mockPageStep }));

jest.mock('../components/home/wallet-buy/wallet-buy-quote.hook', () => ({
  useWalletBuyQuote: (...args: unknown[]) => mockQuote(...args),
}));

// The wallet's EVM side has its own test (evm-orders.hook.test.tsx).
const mockTrade = { networks: [] };
jest.mock('../components/home/wallet-trade-kit/evm-orders.hook', () => ({ useEvmTrade: () => mockTrade }));

import WalletBuyFlow, {
  COPIED_MS,
  recipientLines,
  TradeSignInFrame,
  WALLET_KYC_TEXTS,
  withoutBankDetails,
} from '../components/home/wallet-buy/wallet-buy-flow';
import { EVM_CONFIRM_FAILED } from '../components/home/wallet-trade-kit/evm-trade';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';

const CHF = { name: 'CHF' };
const EUR = { name: 'EUR' };
const USD = { name: 'USD' };
const GBP = { name: 'GBP' };
const BTC = { name: 'BTC', uniqueName: 'BitcoinRegtest/BTC', description: 'Bitcoin', blockchain: 'BitcoinRegtest' };
const ETH = { name: 'ETH', uniqueName: 'Ethereum/ETH', description: 'Ether', blockchain: 'Ethereum' };

const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.99, bank: 0, network: 0.45, total: 1.44, platform: 0 };

// A Swiss QR bill as the API sends it for CHF: a finished SVG.
const QR_BILL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

function buy(overrides: Record<string, unknown> = {}) {
  return {
    id: 4711,
    amount: 100,
    currency: CHF,
    asset: BTC,
    estimatedAmount: 0.00114047,
    exchangeRate: 86420.5,
    fees: FEES,
    minVolume: 10,
    maxVolume: 50000,
    iban: 'CH0000000000000000000',
    bic: 'XXXXCHZZ',
    remittanceInfo: '8A6F-2C1D-94B7',
    paymentRequest: QR_BILL_SVG,
    name: 'DFX AG',
    street: 'Bahnhofstrasse',
    number: '7',
    zip: '6300',
    city: 'Zug',
    country: 'Switzerland',
    ...overrides,
  };
}

// A mock of the hook. A quote state without `requested` (the amount it was asked with) gets its answer's amount, as
// the hook would for an answer that is not rounded.
function quote(overrides: Record<string, unknown> = {}) {
  const state = overrides.state as { kind?: string; buy?: { amount?: number }; requested?: number } | undefined;
  if (state?.kind === 'quote' && state.requested === undefined) {
    overrides = { ...overrides, state: { ...state, requested: state.buy?.amount } };
  }
  return quoteOf(overrides);
}

function quoteOf(overrides: Record<string, unknown>) {
  return {
    catalog: 'ready',
    retryCatalog: jest.fn(),
    assets: [BTC],
    currencies: [CHF, EUR],
    amount: '100',
    currency: CHF,
    asset: BTC,
    state: { kind: 'quote', buy: buy(), final: true, key: 'k', requested: 100 },
    setAmount: jest.fn(),
    setCurrency: jest.fn(),
    setAsset: jest.fn(),
    retry: jest.fn(),
    needsPersonalIbanAcknowledgement: false,
    personalIbanVerificationFailed: false,
    personalIbanCurrencies: ['CHF', 'EUR'],
    screeningNotice: false,
    personalIbanFallbackHint: false,
    personalIbanFallbacks: 0,
    providerPending: false,
    showBank: false,
    providerSwitchTarget: undefined,
    continueWithoutPersonalIban: jest.fn(),
    showAvailableIban: jest.fn(),
    switchProvider: jest.fn(),
    confirm: jest.fn().mockResolvedValue('confirmed'),
    confirmError: undefined,
    deadQuotes: [],
    ...overrides,
  };
}

// A personal Bank Frick quote in EUR (its collection IBAN may be shown instead).
function personalFrick(): Record<string, unknown> {
  return {
    state: {
      kind: 'quote',
      buy: buy({
        isPersonalIban: true,
        bank: 'Bank Frick',
        currency: EUR,
        iban: 'LI0000000000000000000',
        street: '',
        number: '',
        paymentRequest: [
          'BCD',
          '002',
          '1',
          'SCT',
          'XXXXLI22',
          'DFX AG',
          'LI0000000000000000000',
          'EUR100',
          '',
          '',
          '8A6F-2C1D-94B7',
        ].join('\n'),
      }),
      final: true,
      key: 'f',
    },
  };
}

// The quote of the legacy Yapeal IBAN the provider switch asks for.
function yapeal() {
  return buy({
    id: 4800,
    isPersonalIban: true,
    bank: 'Yapeal',
    iban: 'CH2222222222222222222',
    remittanceInfo: undefined,
  });
}

// The glass design (switch walletGlassDesign) around the flow.
let glass = false;

function show(value: Record<string, unknown>, props: { onDone?: () => void; onBusy?: () => void } = {}) {
  mockQuote.mockReturnValue(value);
  const onDone = props.onDone ?? jest.fn();
  const onBusy = props.onBusy ?? jest.fn();
  const onHolding = jest.fn();
  const flow = () => (
    <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
      <WalletBuyFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} onHolding={onHolding} />
    </GlassDesignContext.Provider>
  );
  const view = render(flow());
  const update = (next: Record<string, unknown>) => {
    mockQuote.mockReturnValue(next);
    view.rerender(flow());
  };
  return { ...view, onDone, onBusy, onHolding, update };
}

const primary = () => screen.getByTestId('wallet-buy-primary');

async function transferred(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  glass = false;
  mockPageStep = { report: mockReport, setBack: mockSetBack };
  mockUser = { kyc: { level: 50 }, mail: 'someone@example.com', capabilities: capabilities(false) };
  mockIsComplete = false;
  mockWriteClipboard.mockResolvedValue(true);
  mockCopyIsCurrent.length = 0;
});

describe('WalletBuyFlow', () => {
  it('loads the catalog with the form in its place in the glass design', () => {
    glass = true;
    show(quote({ catalog: 'loading' }));
    // The form stands in its place already, every value a placeholder and the main button busy.
    const frame = screen.getByTestId('wallet-buy-loading');
    expect(within(frame).getByRole('status')).toHaveTextContent('Loading offer');
    for (const text of ['You spend', 'You get about', 'Exchange rate']) expect(frame).toHaveTextContent(text);
    expect(frame.querySelectorAll('.wtk-placeholder').length).toBeGreaterThan(4);
    const busy = within(frame).getByRole('button', { name: 'Continue to transfer' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
  });

  it.each([true, false])('says when the catalog failed and when the chain sells nothing (glass %p)', (on) => {
    glass = on;
    const failed = quote({ catalog: 'failed' });
    const { update } = show(quote({ catalog: 'loading' }));
    expect(screen.getByTestId('wallet-buy-loading')).toBeInTheDocument();

    update(failed);
    expect(screen.getByTestId('wallet-buy-catalog-failed')).toHaveTextContent(
      'The currencies and assets could not be loaded.',
    );
    fireEvent.click(primary());
    expect(failed.retryCatalog).toHaveBeenCalled();

    update(quote({ currency: undefined }));
    expect(screen.getByTestId('wallet-trade-unavailable')).toBeInTheDocument();
    update(quote({ assets: [] }));
    expect(screen.getByTestId('wallet-trade-unavailable')).toHaveTextContent(
      'Buying into this wallet is not available yet.',
    );
    expect(mockQuote).toHaveBeenLastCalledWith('BitcoinRegtest', mockTrade);
  });

  it('chooses the network of an EVM asset beside it and names it on the transfer; Bitcoin has none', () => {
    const { update } = show(quote());
    expect(screen.queryByTestId('wallet-trade-network')).not.toBeInTheDocument();

    const ethBase = { ...ETH, uniqueName: 'Base/ETH', blockchain: 'Base' };
    const state = { kind: 'quote', buy: buy({ asset: ETH, estimatedAmount: 0.05 }), final: true, key: 'e' };
    const one = quote({ assets: [BTC, ETH], asset: ETH, state });
    update(one);
    // One network is text, several are a choice; the asset itself stands once in its menu.
    expect(
      within(screen.getByTestId('wallet-trade-network')).getByRole('img', { name: 'Ethereum' }),
    ).toBeInTheDocument();
    const several = quote({ assets: [BTC, ETH, ethBase], asset: ETH, state });
    update(several);
    fireEvent.click(screen.getByRole('button', { name: 'Ether, change' }));
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Ether, change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ethereum, change' }));
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Choose a network' })).getByText('Base'));
    expect(several.setAsset).toHaveBeenLastCalledWith('Base/ETH');

    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('ETH on Ethereum');
  });

  it('says when the EVM address belongs to another account, and offers to try again only when it does not', () => {
    const { update } = show(quote({ assets: [BTC, ETH], asset: ETH, state: { kind: 'evmLogin', fault: 'taken' } }));
    expect(screen.getByTestId('wallet-buy-evm-login')).toHaveTextContent('already belongs to another DFX account');
    expect(primary()).toBeDisabled();
    update(quote({ assets: [BTC, ETH], asset: ETH, state: { kind: 'evmLogin', fault: 'denied' } }));
    expect(screen.getByTestId('wallet-buy-evm-login')).toHaveTextContent('cannot be added to your DFX account');
    expect(primary()).toBeDisabled();
    for (const [fault, text] of [
      ['country', 'from the country of your internet connection'],
      ['blocked', 'DFX does not allow a sign-in with the EVM address of this wallet.'],
    ]) {
      update(quote({ assets: [BTC, ETH], asset: ETH, state: { kind: 'evmLogin', fault } }));
      expect(screen.getByTestId('wallet-buy-evm-login')).toHaveTextContent(text);
      // DFX refuses every sign-in here, so Bitcoin is no way out either.
      expect(screen.getByTestId('wallet-buy-evm-login')).not.toHaveTextContent('Bitcoin');
      expect(primary()).toBeDisabled();
    }
    for (const [fault, text] of [
      ['failed', 'could not be added to your DFX account'],
      ['refused', 'DFX did not accept the EVM address of this wallet for this order.'],
      ['busy', 'Your DFX account is being updated'],
      ['signature', 'DFX did not accept the signature'],
    ]) {
      const failed = quote({ assets: [BTC, ETH], asset: ETH, state: { kind: 'evmLogin', fault } });
      update(failed);
      expect(screen.getByTestId('wallet-buy-evm-login')).toHaveTextContent(text);
      fireEvent.click(primary());
      expect(failed.retry).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ['session', 'Your DFX login ended before the EVM address of this wallet was added.'],
    ['merged', 'Your DFX account was merged with another one.'],
  ])('leads back into the wallet, which signs in again, after %s', (fault, text) => {
    const value = quote({ assets: [BTC, ETH], asset: ETH, state: { kind: 'evmLogin', fault } });
    const { onDone } = show(value);
    expect(screen.getByTestId('wallet-buy-evm-login')).toHaveTextContent(text);
    fireEvent.click(screen.getByRole('button', { name: 'Back to wallet' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(value.retry).not.toHaveBeenCalled();
  });

  it('says of a confirmation without a sign-in of the EVM address that it was not carried out', async () => {
    const value = quote({
      confirm: jest.fn().mockResolvedValue('failed'),
      confirmError: EVM_CONFIRM_FAILED,
      confirmErrorQuoteId: 4711,
    });
    show(value);
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-confirm-error')).toHaveTextContent('this confirmation was not carried out');
  });

  it('shows the offer of step 1: amount, currency segment, what it buys and the exchange rate', () => {
    const value = quote();
    show(value);
    expect(screen.getByRole('textbox', { name: 'You spend' })).toHaveValue('100');
    expect(screen.getByRole('group', { name: 'Pay with' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.00114047');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');
    expect(primary()).toHaveTextContent('Continue to transfer');
    expect(primary()).toBeEnabled();
    // No sentence under the button (a buy is not binding) and no fee under the rate.
    expect(primary().parentElement?.children).toHaveLength(1);
    expect(screen.queryByText(/binding/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-rate')).not.toHaveTextContent(/fee/i);
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
    expect(mockSetBack).toHaveBeenLastCalledWith(undefined);

    // The typed text goes to the hook as it is: the hook decides what it takes.
    fireEvent.change(screen.getByRole('textbox', { name: 'You spend' }), { target: { value: '-25' } });
    expect(value.setAmount).toHaveBeenCalledWith('-25');
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(value.setCurrency).toHaveBeenCalledWith('EUR');
  });

  it('asks for an amount while there is none, and refuses one it does not take with a hint', () => {
    const { update } = show(quote({ state: { kind: 'idle' }, amount: '' }));
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Enter an amount');
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
    expect(primary()).toBeDisabled();

    update(quote({ state: { kind: 'invalid' }, amount: '1,000.50' }));
    expect(screen.getByRole('textbox', { name: 'You spend' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('wallet-buy-limit')).toHaveTextContent(
      'Enter the amount without sign and thousands separator, with at most two decimals.',
    );
    expect(primary()).toBeDisabled();
  });

  it('offers no segment for one currency and a menu at the unit for more than three, and several assets as a menu', () => {
    const { update } = show(quote({ currencies: [CHF] }));
    expect(screen.queryByRole('group', { name: 'Pay with' })).not.toBeInTheDocument();

    const many = quote({ currencies: [CHF, EUR, USD, GBP], assets: [BTC, ETH] });
    update(many);
    expect(screen.queryByRole('group', { name: 'Pay with' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'CHF, change' }));
    expect(screen.getByRole('listbox', { name: 'Choose a currency' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /USD/ }));
    expect(many.setCurrency).toHaveBeenCalledWith('USD');
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin, change' }));
    expect(screen.getByRole('listbox', { name: 'Choose an asset' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /ETH/ }));
    expect(many.setAsset).toHaveBeenCalledWith('Ethereum/ETH');
  });

  it('shows the spinner without the glass design: for the catalog and for new bank details', () => {
    const { update, unmount } = show(quote({ catalog: 'loading' }));
    expect(within(screen.getByTestId('wallet-buy-loading')).getByTestId('spinner')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-loading')).toHaveClass('wtk-loading');
    expect(screen.queryByText('You spend')).not.toBeInTheDocument();
    // While the offer loads, "0" stands for the amount, and the button stays off until the offer is final.
    update(quote({ state: { kind: 'loading' } }));
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Loading offer');
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0');
    expect(primary()).toBeDisabled();
    expect(document.querySelector('.wtk-placeholder')).not.toBeInTheDocument();
    update(quote({ state: { kind: 'quote', buy: buy(), final: false, key: 'k' } }));
    expect(primary()).toBeDisabled();
    unmount();

    show(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(within(screen.getByTestId('wallet-buy-updating')).getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-summary')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-iban')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-transferred')).toBeDisabled();
  });

  it('names an asset without a description by its symbol and an unknown asset with no unit', () => {
    show(quote({ assets: [{ ...BTC, description: '' }, ETH], asset: undefined }));
    expect(screen.getByRole('button', { name: 'BTC, change' })).toBeInTheDocument();
  });

  it('holds the button while the offer loads or is not final yet', () => {
    glass = true;
    const { update } = show(quote({ state: { kind: 'loading' } }));
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Loading offer');
    // No amount is claimed while it loads: a placeholder, not a "0".
    const received = screen.getByTestId('wallet-buy-received');
    expect(received).toHaveTextContent(/^$/);
    expect(received.querySelector('.wtk-placeholder')).toBeInTheDocument();
    expect(primary()).toBeDisabled();
    expect(primary()).toHaveAttribute('aria-busy', 'true');

    update(quote({ state: { kind: 'quote', buy: buy(), final: false, key: 'k' } }));
    expect(primary()).toBeDisabled();
    expect(received).toHaveTextContent('0.00114047');
    expect(received.querySelector('.wtk-placeholder')).not.toBeInTheDocument();
    expect(primary()).not.toHaveAttribute('aria-busy');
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
    expect(within(frame).getByRole('button', { name: 'Continue to transfer' })).toBeDisabled();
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

  it('shows the minimum and the maximum in the card', () => {
    const { update } = show(quote({ state: { kind: 'amount', buy: buy({ amount: 5 }), error: 'AmountTooLow' } }));
    expect(screen.getByTestId('wallet-buy-limit')).toHaveTextContent('Minimum amount: 10.00 CHF');
    expect(primary()).toBeDisabled();
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');

    update(quote({ state: { kind: 'amount', buy: buy(), error: 'AmountTooHigh' } }));
    expect(screen.getByTestId('wallet-buy-limit')).toHaveTextContent('Maximum amount: 50000.00 CHF');
  });

  // Owner decision of 2026-12-17: the wallet opens no page of the app; the notice explains, the button stays off.
  it('explains verification in the wallet without a way into the app, the button off', () => {
    show(quote({ state: { kind: 'kyc', error: 'KycRequired' } }));
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent('Verify identity');
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent(WALLET_KYC_TEXTS.kyc);
    expect(screen.getByTestId('wallet-buy-kyc').querySelector('button')).toBeNull();
    expect(primary()).toHaveTextContent('Continue to transfer');
    expect(primary()).toBeDisabled();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).not.toContain('Complete KYC');
  });

  // The notice follows the code alone, never the account's KYC level (walletQuoteErrorAction): a verification refusal of
  // a complete account reads as verification, a limit of an incomplete one as the limit.
  it.each([
    ['KycRequired', true, WALLET_KYC_TEXTS.kyc],
    ['KycRequired', false, WALLET_KYC_TEXTS.kyc],
    ['KycRequiredInstant', true, WALLET_KYC_TEXTS.kyc],
    ['KycRequiredInstant', false, WALLET_KYC_TEXTS.kyc],
  ])('explains %s as verification by its code (complete %p)', (error, complete, text) => {
    mockIsComplete = complete;
    show(quote({ state: { kind: 'kyc', error } }));
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent(text);
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent('Verify identity');
    expect(screen.getByTestId('wallet-buy-kyc')).not.toHaveTextContent(WALLET_KYC_TEXTS.limit);
  });

  it.each([
    ['LimitExceeded', true, WALLET_KYC_TEXTS.limit],
    ['LimitExceeded', false, WALLET_KYC_TEXTS.limit],
    ['KycDataRequired', false, WALLET_KYC_TEXTS.userData],
    ['VideoIdentRequired', false, WALLET_KYC_TEXTS.video],
    ['RecommendationRequired', false, WALLET_KYC_TEXTS.recommendation],
    ['TaxResidenceRequired', false, WALLET_KYC_TEXTS.taxResidence],
    ['EmailRequired', false, WALLET_KYC_TEXTS.email],
    [
      'NationalityNotAllowed',
      false,
      'We are unable to process this transaction due to restrictions based on your nationality.',
    ],
  ])('explains %s without a button', (error, complete, text) => {
    mockIsComplete = complete;
    show(quote({ state: { kind: 'kyc', error } }));
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent(text);
    expect(screen.getByTestId('wallet-buy-kyc')).not.toHaveTextContent('Verify identity');
    expect(screen.getByTestId('wallet-buy-kyc').querySelector('button')).toBeNull();
    expect(primary()).toBeDisabled();
  });

  // TradingNotAllowed: the app's buy form shows its verification sentence (buy.screen.tsx sets the quote error,
  // QuoteErrorHint of quote-error-hint.tsx names it with KycRequired), for a complete account as for one that is not.
  // The wallet shows the same sentence without a button, never the limit text the classifier's default would take.
  it.each([true, false])('shows the app sentence of TradingNotAllowed without a button (complete %p)', (complete) => {
    mockIsComplete = complete;
    show(quote({ state: { kind: 'kyc', error: 'TradingNotAllowed' } }));
    const notice = screen.getByTestId('wallet-buy-kyc');
    expect(notice).toHaveTextContent(
      'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
    );
    expect(notice).not.toHaveTextContent(WALLET_KYC_TEXTS.limit);
    expect(notice).not.toHaveTextContent('Verify identity');
    expect(notice.querySelector('button')).toBeNull();
    expect(primary()).toBeDisabled();
  });

  it('shows the estimate of a refused quote with its amount, rate and fees next to the hint', () => {
    show(
      quote({
        state: {
          kind: 'kyc',
          error: 'KycRequired',
          estimate: { amount: 100, estimatedAmount: 0.001, exchangeRate: 90000, fees: FEES, currency: CHF, asset: BTC },
        },
      }),
    );
    expect(screen.getByTestId('wallet-buy-kyc')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.001');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 90000.00 CHF');
    // The fees of the estimate stand in its details, with their total; none under the rate.
    expect(screen.getByTestId('wallet-buy-rate')).not.toHaveTextContent('1.44 CHF');
    fireEvent.click(screen.getByRole('button', { name: /Exchange rate/ }));
    expect(screen.getByTestId('wallet-trade-fees')).toHaveTextContent('Total fee1.44 CHF');
    expect(primary()).toBeDisabled();
  });

  // buyPriceEstimate off (the hook sets `received` only then): an answer with a verification error shows its own amount
  // in "You get about", without rate and fees; without it (a refusal) "You get about" stays 0.
  it('shows the own amount of an answer with a verification error, without rate and fees', () => {
    const { update } = show(quote({ state: { kind: 'kyc', error: 'KycRequired', received: 0.00114 } }));
    expect(screen.getByTestId('wallet-buy-kyc')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.00114');
    expect(screen.queryByTestId('wallet-buy-rate')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-trade-fees')).not.toBeInTheDocument();
    expect(primary()).toBeDisabled();

    // A refusal (no amount of its own, no estimate): "You get about" stays empty, nothing is announced; the unit stays.
    update(quote({ state: { kind: 'kyc', error: 'KycRequired' } }));
    expect(screen.getByTestId('wallet-buy-received')).toBeEmptyDOMElement();
    expect(screen.getByTestId('wallet-buy-received')).not.toHaveTextContent('0');
    expect(screen.getAllByTestId('wallet-trade-unit')[1]).toBeInTheDocument();
  });

  // Every refusal or answer without an amount of its own leaves "You get about" empty (nothing announced); the "0" stays
  // only while there is no amount yet; while the offer loads, a placeholder takes its place.
  it.each([
    ['an error', { kind: 'error', message: 'Asset not found', unreachable: false }],
    [
      'an offer that is not valid',
      { kind: 'error', message: 'This offer is not available. Please try again.', unreachable: false },
    ],
    ['DFX not reachable', { kind: 'error', message: 'down', unreachable: true }],
    ['a limit of the amount', { kind: 'amount', buy: buy({ amount: 5 }), error: 'AmountTooLow' }],
    ['a refused login', { kind: 'expired' }],
    ['an unrecognized selector', { kind: 'unrecognized' }],
  ])('shows no 0 for %s', (_, state) => {
    show(quote({ state }));
    expect(screen.getByTestId('wallet-buy-received')).toBeEmptyDOMElement();
  });

  it.each([
    ['no amount yet', { kind: 'idle' }],
    ['an amount it does not take', { kind: 'invalid' }],
  ])('keeps the 0 for %s', (_, state) => {
    show(quote({ state }));
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent(/^0$/);
  });

  it('says when DFX cannot be reached and tries again, and shows a refusal with its message', () => {
    const value = quote({
      state: { kind: 'error', message: 'Service Unavailable', unreachable: true },
    });
    const { update } = show(value);
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('DFX could not be reached');
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    expect(primary()).toHaveTextContent('Try again');
    fireEvent.click(primary());
    expect(value.retry).toHaveBeenCalled();

    // A refusal shows the API's message; the page offers no way of its own around it (no "Show available IBAN").
    const refused = quote({
      state: { kind: 'error', message: 'Asset not found', unreachable: false },
    });
    update(refused);
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('Asset not found');
    expect(screen.getByTestId('wallet-buy-error')).not.toHaveTextContent('DFX could not be reached');
    expect(screen.queryByRole('button', { name: 'Show available IBAN' })).not.toBeInTheDocument();
    expect(primary()).toHaveTextContent('Try again');
  });

  it('leads back into the wallet when the DFX login expired', () => {
    const { onDone } = show(quote({ state: { kind: 'expired' } }));
    expect(screen.getByTestId('wallet-buy-expired')).toHaveTextContent('Your login has expired. Please sign in again.');
    expect(primary()).toHaveTextContent('Back to wallet');
    fireEvent.click(primary());
    expect(onDone).toHaveBeenCalled();
  });

  it('offers to go on without an unrecognized personal IBAN selector', () => {
    const value = quote({ state: { kind: 'unrecognized' } });
    show(value);
    expect(screen.getByTestId('wallet-buy-unrecognized')).toHaveTextContent(
      'The requested personal IBAN provider is not recognized.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue without personal IBAN' }));
    expect(value.showAvailableIban).toHaveBeenCalled();
    expect(primary()).toBeDisabled();
  });

  // As on the app's buy page: an answer of the API that could not be verified, or a link's selector for a currency
  // outside the API's list (GET /v1/fiat, personalIbanAvailable), whose sentence names that list.
  it('asks to acknowledge a personal IBAN answer that could not be verified', () => {
    const value = quote({ needsPersonalIbanAcknowledgement: true, personalIbanVerificationFailed: true });
    show(value);
    expect(screen.getByTestId('wallet-buy-personal-iban')).toHaveTextContent('could not be verified');
    expect(screen.getByTestId('wallet-buy-personal-iban')).not.toHaveTextContent('only available for');
    expect(primary()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue without personal IBAN' }));
    expect(value.continueWithoutPersonalIban).toHaveBeenCalled();
  });

  it.each([
    [['EUR', 'CHF'], 'only available for EUR and CHF bank transfers'],
    [['CHF', 'EUR', 'SEK'], 'only available for CHF, EUR, SEK bank transfers'],
    [[], 'is currently not available'],
    // The list of GET /v1/fiat has not loaded yet (a link's selector does not wait for it): the wallet does not know
    // the currencies, so the sentence names none.
    [undefined, 'is currently not available'],
  ])('asks to acknowledge a selector for a currency outside the API list %p', (currencies, sentence) => {
    const value = quote({ needsPersonalIbanAcknowledgement: true, personalIbanCurrencies: currencies });
    show(value);
    expect(screen.getByTestId('wallet-buy-personal-iban')).toHaveTextContent(sentence);
    expect(screen.getByTestId('wallet-buy-personal-iban')).not.toHaveTextContent('could not be verified');
    expect(primary()).toBeDisabled();
  });

  // The link's selector for a currency outside the API's list is acknowledged before the offer, whatever its answer:
  // while it loads, after a refusal of the API and after a notice of verification; the main button stays off.
  it.each([
    ['while the offer loads', { kind: 'loading' }],
    ['after a refusal of the API', { kind: 'error', message: 'Personal IBAN is not supported', unreachable: false }],
    ['after a notice of verification', { kind: 'kyc', error: 'KycRequired' }],
  ])('asks to acknowledge the selector %s', (_, state) => {
    const value = quote({ state, needsPersonalIbanAcknowledgement: true, personalIbanCurrencies: ['CHF'] });
    const { update } = show(value);
    expect(screen.getByTestId('wallet-buy-personal-iban')).toHaveTextContent('only available for CHF bank transfers');
    expect(screen.queryByTestId('wallet-buy-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-kyc')).not.toBeInTheDocument();
    expect(primary()).toHaveTextContent('Continue to transfer');
    expect(primary()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue without personal IBAN' }));
    expect(value.continueWithoutPersonalIban).toHaveBeenCalled();

    // Acknowledged: the page shows what the API answered.
    update(quote({ state, personalIbanCurrencies: ['CHF'] }));
    expect(screen.queryByTestId('wallet-buy-personal-iban')).not.toBeInTheDocument();
  });

  it('shows the bank transfer of step 2 and confirms the purchase', async () => {
    const value = quote();
    const { onBusy, onDone } = show(value);
    fireEvent.click(primary());

    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
    expect(mockReport).toHaveBeenLastCalledWith('Transfer');
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('100.00 CHF');
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('for ≈ 0.00114047 BTC');
    expect(screen.getByTestId('wallet-buy-amount')).toHaveTextContent('100.00');
    expect(screen.getByTestId('wallet-buy-remittance')).toHaveClass('wtk-key');
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 0');
    // The groups of four are the only places the IBAN may break; it shrinks to 12px first.
    const iban = screen.getByTestId('wallet-buy-iban').querySelector('.wtk-iban') as HTMLElement;
    expect(iban.querySelectorAll('.wtk-iban-group')).toHaveLength(6);
    expect(iban).toHaveAttribute('data-fit-min', '12');
    expect(iban).toHaveAttribute('data-fit-wrap');
    // The recipient in five lines of their own list, after the bank details.
    expect(screen.getByTestId('wallet-buy-recipient')).toHaveTextContent(/^RecipientDFX AG$/);
    expect(screen.getByTestId('wallet-buy-address')).toHaveTextContent(/^AddressBahnhofstrasse 7$/);
    expect(screen.getByTestId('wallet-buy-zip')).toHaveTextContent(/^Postal code6300$/);
    expect(screen.getByTestId('wallet-buy-city')).toHaveTextContent(/^CityZug$/);
    expect(screen.getByTestId('wallet-buy-country')).toHaveTextContent(/^CountrySwitzerland$/);
    expect(screen.getByTestId('wallet-buy-recipient-list')).toHaveClass('wtk-list', 'wtk-recipient');
    expect(screen.getByTestId('wallet-buy-details')).not.toContainElement(screen.getByTestId('wallet-buy-recipient'));
    expect(screen.queryByTestId('wallet-buy-bank')).not.toBeInTheDocument();
    // The notice is the one sentence about the remittance info; no word about a binding purchase.
    expect(screen.getByTestId('wallet-buy-instruction')).toHaveTextContent(/^The remittance info is important\.$/);
    expect(screen.queryByText(/binding/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-transferred').parentElement?.children).toHaveLength(1);
    expect(screen.queryByTestId('wallet-buy-sanction')).not.toBeInTheDocument();
    // No quiet way back on the screen: Back is the page's own.
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();

    await transferred();
    expect(value.confirm).toHaveBeenCalledWith(value.state.buy, expect.any(Function));
    expect(onBusy).toHaveBeenNthCalledWith(1, true);
    expect(onBusy).toHaveBeenNthCalledWith(2, false);

    expect(screen.getByText('Purchase confirmed')).toBeInTheDocument();
    expect(screen.getByText('≈ 0.00114047 BTC')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the payment')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent(
      'As soon as your 100.00 CHF arrive at DFX, the Bitcoin come into this wallet. We will keep you informed about the progress by email.',
    );
    expect(mockSetBack).toHaveBeenLastCalledWith(onDone);
    fireEvent.click(screen.getByTestId('wallet-buy-to-wallet'));
    expect(onDone).toHaveBeenCalled();
  });

  it('promises no e-mail to an account without an e-mail address', async () => {
    mockUser = { kyc: { level: 50 }, capabilities: capabilities(false) };
    show(quote());
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent('the Bitcoin come into this wallet.');
    expect(screen.getByTestId('wallet-buy-done')).not.toHaveTextContent('by email');
  });

  it('copies each field with its value, says copied only when the clipboard took it, and forgets it on a new value', async () => {
    jest.useFakeTimers();
    try {
      const value = quote();
      const { update } = show(value);
      fireEvent.click(primary());

      const copy = async (name: string) => {
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: `${name}: Copy` }));
        });
      };
      await copy('Remittance info');
      expect(mockWriteClipboard).toHaveBeenLastCalledWith('8A6F-2C1D-94B7');
      expect(screen.getByRole('button', { name: 'Remittance info: Copied' })).toHaveAttribute('data-copied', 'true');
      act(() => {
        jest.advanceTimersByTime(COPIED_MS);
      });
      expect(screen.queryByRole('button', { name: /Copied/ })).not.toBeInTheDocument();

      // The amount is copied as shown, with two decimals.
      await copy('Amount in CHF');
      expect(mockWriteClipboard).toHaveBeenLastCalledWith('100.00');
      await copy('IBAN');
      expect(mockWriteClipboard).toHaveBeenLastCalledWith('CH0000000000000000000');
      await copy('BIC');
      expect(mockWriteClipboard).toHaveBeenLastCalledWith('XXXXCHZZ');
      await copy('Recipient');
      expect(mockWriteClipboard).toHaveBeenLastCalledWith('DFX AG');
      expect(screen.getByRole('button', { name: 'Recipient: Copied' })).toBeInTheDocument();

      // A refused clipboard says so, never "Copied".
      mockWriteClipboard.mockResolvedValueOnce(false);
      await copy('BIC');
      expect(screen.getByRole('button', { name: 'BIC: Clipboard is not available.' })).not.toHaveAttribute(
        'data-copied',
      );
      expect(screen.queryByRole('button', { name: 'BIC: Copied' })).not.toBeInTheDocument();

      // A new value of the field (another quote's IBAN) shows no tick of the old one.
      update(quote(personalFrick()));
      await copy('IBAN');
      expect(screen.getByRole('button', { name: 'IBAN: Copied' })).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  // Only the latest copy counts: an older copy that the browser answers only after a newer one shows nothing, and only
  // the latest one may fall back to the copy by selection (writeClipboard's isCurrent).
  it('shows the result of the latest copy only, never of an older one answered later', async () => {
    show(quote());
    fireEvent.click(primary());
    let answerFirst!: (ok: boolean) => void;
    mockWriteClipboard.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answerFirst = resolve)));
    mockWriteClipboard.mockResolvedValueOnce(true);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'IBAN: Copy' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'BIC: Copy' }));
    });
    expect(screen.getByRole('button', { name: 'BIC: Copied' })).toBeInTheDocument();
    const [first, second] = mockCopyIsCurrent;
    expect(first?.()).toBe(false);
    expect(second?.()).toBe(true);

    // The first copy is answered late (its copy by selection then put the IBAN back): it shows nothing.
    await act(async () => answerFirst(true));
    expect(screen.getByRole('button', { name: 'BIC: Copied' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'IBAN: Copy' })).toBeInTheDocument();
  });

  // A copy still running when the shown bank details change or the transfer leaves is no longer the latest: a late
  // refusal may put no older IBAN back on the clipboard by selection (writeClipboard's isCurrent) and shows nothing.
  it('makes no running copy current any more once the shown details change or the transfer leaves', async () => {
    const view = show(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    let answer!: (ok: boolean) => void;
    mockWriteClipboard.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answer = resolve)));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'IBAN: Copy' }));
    });
    const [running] = mockCopyIsCurrent;
    expect(running?.()).toBe(true);
    // The other provider's quote instead: other details.
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(running?.()).toBe(false);
    await act(async () => answer(true));
    expect(screen.queryByRole('button', { name: /Copied/ })).not.toBeInTheDocument();
    view.update(quote({ state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' } }));
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');

    // The transfer leaves while a copy runs.
    mockWriteClipboard.mockImplementationOnce(() => new Promise<boolean>(() => undefined));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'BIC: Copy' }));
    });
    const leaving = mockCopyIsCurrent[mockCopyIsCurrent.length - 1];
    expect(leaving?.()).toBe(true);
    view.unmount();
    expect(leaving?.()).toBe(false);
  });

  it('copies each of the five recipient lines with exactly its own value', async () => {
    show(quote());
    fireEvent.click(primary());
    const lines: [string, string][] = [
      ['Recipient', 'DFX AG'],
      ['Address', 'Bahnhofstrasse 7'],
      ['Postal code', '6300'],
      ['City', 'Zug'],
      ['Country', 'Switzerland'],
    ];
    const list = screen.getByTestId('wallet-buy-recipient-list');
    expect(list.querySelectorAll('.wtk-list-row')).toHaveLength(5);
    expect(list.querySelectorAll('button.wtk-copy')).toHaveLength(5);
    for (const [label, value] of lines) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: `${label}: Copy` }));
      });
      expect(mockWriteClipboard).toHaveBeenLastCalledWith(value);
      expect(screen.getByRole('button', { name: `${label}: Copied` })).toHaveAttribute('data-copied', 'true');
    }
    expect(mockWriteClipboard).toHaveBeenCalledTimes(5);
  });

  it('leaves out a recipient line without a value', () => {
    show(
      quote({
        state: {
          kind: 'quote',
          buy: buy({ street: ' ', number: undefined, zip: '', city: undefined, country: 'Switzerland' }),
          final: true,
          key: 'k',
        },
      }),
    );
    fireEvent.click(primary());
    const list = screen.getByTestId('wallet-buy-recipient-list');
    expect(list.querySelectorAll('.wtk-list-row')).toHaveLength(2);
    expect(screen.getByTestId('wallet-buy-recipient')).toHaveTextContent('DFX AG');
    expect(screen.getByTestId('wallet-buy-country')).toHaveTextContent('Switzerland');
    for (const key of ['address', 'zip', 'city']) expect(screen.queryByTestId(`wallet-buy-${key}`)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Postal code: Copy' })).not.toBeInTheDocument();
  });

  it('builds the recipient lines: number without street, and nothing for empty values', () => {
    const translate = (_scope: string, text: string) => text;
    expect(
      recipientLines(
        { name: 'DFX AG', street: undefined, number: '7', zip: '6300', city: 'Zug', country: '' } as never,
        translate,
      ),
    ).toEqual([
      { key: 'recipient', label: 'Recipient', value: 'DFX AG' },
      { key: 'address', label: 'Address', value: '7' },
      { key: 'zip', label: 'Postal code', value: '6300' },
      { key: 'city', label: 'City', value: 'Zug' },
    ]);
  });

  it('has no Back or other way back under the transfer in any of its states', async () => {
    const noBack = () => {
      const transfer = screen.getByTestId('wallet-buy-transfer');
      const names = Array.from(transfer.querySelectorAll('button')).map((button) =>
        (button.getAttribute('aria-label') ?? button.textContent ?? '').trim(),
      );
      expect(names.filter((name) => /back|zurück|return|cancel/i.test(name))).toEqual([]);
      expect(transfer.querySelector('.wtk-quiet, a')).toBeNull();
      // Under the list only the one primary action, or nothing.
      expect(transfer.querySelectorAll('.wtk-actions > *').length).toBeLessThanOrEqual(1);
    };
    // Details, QR code and a failed confirmation.
    const failing = show(
      quote({
        confirm: jest.fn().mockResolvedValue('failed'),
        confirmError: 'Internal server error',
        confirmErrorQuoteId: 4711,
      }),
    );
    fireEvent.click(primary());
    noBack();
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    noBack();
    await transferred();
    expect(screen.getByTestId('wallet-buy-confirm-error')).toBeInTheDocument();
    noBack();
    failing.unmount();

    // Result unknown.
    const unknown = show(quote({ confirm: jest.fn().mockResolvedValue('unknown') }));
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();
    noBack();
    unknown.unmount();

    // A dead quote (its confirmation answered dead): only "New offer".
    const dead = show(quote({ confirm: jest.fn().mockResolvedValue('dead') }));
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-new-offer')).toBeInTheDocument();
    noBack();
    dead.unmount();

    // A provisional approval and an unverified account: no action at all.
    mockUser = { kyc: { level: 20 }, capabilities: capabilities(true) };
    const provisional = show(
      quote({ state: { kind: 'quote', buy: buy({ provisionalApproval: true }), final: true, key: 'p' } }),
    );
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-provisional')).toBeInTheDocument();
    noBack();
    provisional.unmount();

    // The wait for the switched provider.
    const switching = show(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(screen.getByTestId('wallet-buy-updating')).toBeInTheDocument();
    noBack();
    switching.unmount();
  });

  it('shows the amount of the QR view with the notice, and the recipient list only with the details', () => {
    show(quote());
    fireEvent.click(primary());
    const transfer = screen.getByTestId('wallet-buy-transfer');
    const [left, right] = Array.from(transfer.querySelectorAll('.wtk-col'));
    expect(left).toContainElement(screen.getByTestId('wallet-buy-summary'));
    expect(right.firstElementChild).toBe(screen.getByTestId('wallet-buy-recipient-list'));

    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.queryByTestId('wallet-buy-recipient-list')).not.toBeInTheDocument();
    const summary = screen.getByTestId('wallet-buy-summary');
    expect(left).not.toContainElement(summary);
    expect(right.firstElementChild).toHaveClass('wtk-summary-side');
    expect(right.firstElementChild).toContainElement(summary);
    expect(summary.parentElement?.nextElementSibling).toBe(screen.getByTestId('wallet-buy-instruction'));
    // In the QR view the amount is the only place of it: it never gives way on a dense step, only the line under it.
    expect(summary).not.toHaveClass('wtk-dense-hidden');
    expect(summary).toHaveTextContent('100.00 CHF');
    expect(summary.querySelector('.wtk-summary-sub')).toHaveClass('wtk-dense-hidden');

    // With the details it repeats their amount line and may give way.
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByTestId('wallet-buy-summary')).toHaveClass('wtk-dense-hidden');
  });

  // The wallet offers no payment target of its own (REVIEW.md, "The app holds no authority"; owner decision of
  // 2026-12-23): a personal Bank Frick IBAN with its remittance info shows as the API answered it, its QR code is the
  // API's, and without a collection account the API names no collection IBAN is offered, shown or encoded.
  it('offers no collection IBAN for a personal Bank Frick IBAN, only the targets the API answers', () => {
    show(quote(personalFrick()));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.queryByRole('button', { name: 'Show collection IBAN' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show personal IBAN' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    const qr = screen.getByTestId('qr-code').getAttribute('data-value') as string;
    expect(qr.split('\n')[6]).toBe('LI0000000000000000000');
    expect(qr).not.toContain('LI75');
  });

  // The collection account the API names next to a personal IBAN (collectionAccount, collectionPaymentRequest; an
  // invented IBAN of the placeholder form), offered as on the app's buy page (getOfferableCollectionAccount and its
  // switch order).
  const COLLECTION_IBAN = 'CH0000000000000000009';
  function withCollection(
    overrides: Record<string, unknown> = {},
    account: Record<string, unknown> = {},
  ): Record<string, unknown> {
    const frick = personalFrick().state as { buy: Record<string, unknown> };
    return {
      ...personalFrick(),
      showBank: true,
      state: {
        ...frick,
        buy: {
          ...frick.buy,
          collectionAccount: {
            iban: COLLECTION_IBAN,
            bic: 'XXXXCHZZ',
            bank: 'Collection Bank',
            sepaInstant: false,
            ...account,
          },
          collectionPaymentRequest: 'COLLECTION-PAYLOAD',
        },
      },
      ...overrides,
    };
  }

  it('offers the collection account the API names, with its IBAN, BIC, bank and QR code, and leads back', () => {
    const value = quote(withCollection());
    show(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 9');
    expect(screen.getByTestId('wallet-buy-bic')).toHaveTextContent('XXXXCHZZ');
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Collection Bank');
    // The same remittance info and the same quote.
    expect(screen.getByTestId('wallet-buy-remittance')).toHaveTextContent('8A6F-2C1D-94B7');
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '4711');
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code')).toHaveAttribute('data-value', 'COLLECTION-PAYLOAD');
    expect(screen.getByTestId('wallet-buy-qr')).toHaveAttribute('data-qr-value', 'COLLECTION-PAYLOAD');
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    // A second click leads back to the personal IBAN.
    fireEvent.click(screen.getByRole('button', { name: 'Show personal IBAN' }));
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code').getAttribute('data-value')).toContain('LI0000000000000000000');
  });

  // The bank row belongs to the held transfer: a live answer that no longer shows the quote's bank does not take it
  // away from the details the customer may have paid to.
  it('keeps the bank row of the held transfer when the live answer no longer shows its bank', () => {
    const { update } = show(quote(withCollection()));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    update(quote(withCollection({ showBank: false })));
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByTestId('wallet-buy-remittance')).toHaveTextContent('8A6F-2C1D-94B7');
  });

  // The same quote opened again after Back keeps the bank row it showed, whatever the live answer says meanwhile; another
  // quote takes the bank row of the live answer.
  it('keeps the bank row of the same quote over Back and Continue, and reads it anew for another quote', () => {
    const { update } = show(quote(withCollection()));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    const back = () => act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    back();
    update(quote(withCollection({ showBank: false })));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '4711');
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');

    back();
    const other = withCollection({ showBank: false });
    const state = other.state as { buy: Record<string, unknown> };
    update(quote({ ...other, state: { ...state, buy: { ...state.buy, id: 4712 }, key: 'other' } }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '4712');
    expect(screen.queryByTestId('wallet-buy-bank')).not.toBeInTheDocument();
  });

  // The bank of the collection account shows also next to a quote whose own bank does not (no verified Bank Frick
  // answer); "I have transferred" confirms the same quote.
  it('shows the bank of the collection account and confirms the same quote from it', async () => {
    const value = quote(withCollection({ showBank: false }));
    show(value);
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-buy-bank')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Collection Bank');
    await transferred();
    expect(value.confirm).toHaveBeenCalledWith(expect.objectContaining({ id: 4711 }), expect.any(Function));
  });

  it('shows no QR view for a collection account without its own payment request, and no bank without one', () => {
    const plain = withCollection({}, { bank: undefined });
    const state = plain.state as { buy: Record<string, unknown> };
    show(quote({ ...plain, state: { ...state, buy: { ...state.buy, collectionPaymentRequest: undefined } } }));
    fireEvent.click(primary());
    expect(screen.getByRole('button', { name: 'QR Code' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    expect(screen.queryByRole('button', { name: 'QR Code' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-bank')).not.toBeInTheDocument();
  });

  // The order of the app's buy page: personal IBAN, collection account, the other provider; the other provider's quote
  // starts on its personal IBAN.
  it('switches from the collection account to the other provider, whose quote starts on its personal IBAN', () => {
    const value = quote(withCollection({ providerSwitchTarget: 'Yapeal' }));
    const { update } = show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(value.switchProvider).toHaveBeenCalledWith('Yapeal');
    expect(screen.getByTestId('wallet-buy-updating')).toBeInTheDocument();

    // The other provider's quote names a collection account too: its personal IBAN shows first.
    const next = withCollection({}, { iban: 'CH0000000000000000008' });
    const nextState = next.state as { buy: Record<string, unknown> };
    update(
      quote({
        ...next,
        state: { ...nextState, buy: { ...nextState.buy, id: 4800, iban: 'CH2222222222222222222' }, key: 'y' },
      }),
    );
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.getByRole('button', { name: 'Show collection IBAN' })).toBeInTheDocument();
  });

  // After a possible payment the other provider is held; with a collection account the switch then leads only between
  // the personal IBAN and that account of the same quote, so the customer reaches the personal IBAN again.
  it('leads from the collection account back to the personal IBAN while the result is unknown and the other provider is held', async () => {
    const value = quote(
      withCollection({ providerSwitchTarget: 'Yapeal', confirm: jest.fn().mockResolvedValue('unknown') }),
    );
    show(value);
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();
    const toCollection = screen.getByRole('button', { name: 'Show collection IBAN' });
    expect(toCollection).toBeEnabled();
    fireEvent.click(toCollection);
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 9');
    expect(screen.queryByRole('button', { name: 'Show legacy Yapeal IBAN' })).not.toBeInTheDocument();
    const toPersonal = screen.getByRole('button', { name: 'Show personal IBAN' });
    expect(toPersonal).toBeEnabled();
    fireEvent.click(toPersonal);
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByRole('button', { name: 'Show collection IBAN' })).toBeEnabled();
    expect(value.switchProvider).not.toHaveBeenCalled();
  });

  // The choice of the collection account belongs to the held transfer: after an unknown result, Back and Continue open
  // the transfer again on that account, its IBAN and its QR code (the customer may have paid to it).
  it('keeps the collection account over Back and Continue of a transfer whose result is unknown', async () => {
    const value = quote(withCollection({ confirm: jest.fn().mockResolvedValue('unknown') }));
    show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    await transferred();
    expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();

    act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 9');
    expect(screen.getByTestId('wallet-buy-bic')).toHaveTextContent('XXXXCHZZ');
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Collection Bank');
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code')).toHaveAttribute('data-value', 'COLLECTION-PAYLOAD');
  });

  // Back from a transfer never confirmed, then Continue: the same quote opens on the account it showed, another quote on
  // its personal IBAN.
  it('keeps the collection account for the same quote after Back, and starts another quote on its personal IBAN', () => {
    const value = quote(withCollection());
    const { update } = show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    const back = () => act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    back();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 9');

    back();
    const state = value.state as { buy: Record<string, unknown> };
    update(quote({ ...value, state: { ...state, buy: { ...state.buy, id: 4712 }, key: 'k2' } }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '4712');
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByRole('button', { name: 'Show collection IBAN' })).toBeInTheDocument();
  });

  // A switch of the provider ends the choice of the collection account, also when the switch leads back to the amount
  // and the same quote opens again.
  it('ends the choice of the collection account with a switch of the provider', () => {
    const value = quote(withCollection({ providerSwitchTarget: 'Yapeal' }));
    const { update } = show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(value.switchProvider).toHaveBeenCalledWith('Yapeal');
    update(quote({ ...value, state: { kind: 'error', message: 'Asset not found', unreachable: false } }));
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    update(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '4711');
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
  });

  // A copy still running when the collection account replaces the personal IBAN is no longer the latest.
  it('drops a running copy when the collection account is shown', async () => {
    show(quote(withCollection()));
    fireEvent.click(primary());
    mockWriteClipboard.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'IBAN: Copy' }));
    expect(mockCopyIsCurrent[0]?.()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    expect(mockCopyIsCurrent[0]?.()).toBe(false);
  });

  // The DFX API builds the QR code from the requested amount, while the answer's `amount` is rounded down (64.07 answers
  // 64.06). The transfer lists, copies and encodes the requested amount, also after Back on the held transfer.
  it('shows, copies and encodes the requested amount, not the rounded amount of the answer', async () => {
    const giroCode = [
      'BCD',
      '002',
      '1',
      'SCT',
      'XXXXLI22',
      'DFX AG',
      'LI0000000000000000000',
      'EUR64.07',
      '',
      '',
      '8A6F-2C1D-94B7',
    ].join('\n');
    const frick = (personalFrick().state as { buy: Record<string, unknown> }).buy;
    const value = quote({
      amount: '64.07',
      currency: EUR,
      confirm: jest.fn().mockResolvedValue('unknown'),
      state: {
        kind: 'quote',
        buy: { ...frick, amount: 64.06, paymentRequest: giroCode },
        final: true,
        key: 'r',
        requested: 64.07,
      },
    });
    show(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-amount')).toHaveTextContent('64.07');
    expect(screen.getByTestId('wallet-buy-amount')).not.toHaveTextContent('64.06');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Amount in EUR: Copy' }));
    });
    expect(mockWriteClipboard).toHaveBeenLastCalledWith('64.07');

    // The API's GiroCode carries the requested amount.
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    const qr = screen.getByTestId('qr-code').getAttribute('data-value') as string;
    expect(qr.split('\n')[7]).toBe('EUR64.07');
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    // After Back on the held transfer (its result unknown), step 1 and the transfer again show the requested amount.
    await transferred();
    act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    expect(screen.getByRole('textbox', { name: 'You spend' })).toHaveValue('64.07');
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-amount')).toHaveTextContent('64.07');
  });

  // The summary above the transfer (hidden by the density without a QR code, so its text content is read) and the
  // confirmation name the requested amount too, never the rounded amount of the answer.
  it('names the requested amount in the summary and on the confirmation, not the rounded amount of the answer', async () => {
    show(
      quote({
        amount: '64.07',
        state: { kind: 'quote', buy: buy({ amount: 64.06 }), final: true, key: 'r', requested: 64.07 },
      }),
    );
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('64.07 CHF');
    expect(screen.getByTestId('wallet-buy-summary')).not.toHaveTextContent('64.06');

    await transferred();
    expect(screen.getByText('Purchase confirmed')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent('As soon as your 64.07 CHF arrive at DFX');
    expect(screen.getByTestId('wallet-buy-done')).not.toHaveTextContent('64.06');
  });

  // The wallet keeps the page in place of its offline view while a transfer is held (onHolding): from step 2 on, and on
  // step 1 while the held transfer is resumed; not after New offer, the confirmation, or once the page leaves.
  it('reports a held transfer to the wallet while there is one', async () => {
    const lastHolding = (calls: jest.Mock) => calls.mock.calls[calls.mock.calls.length - 1][0];

    // New offer of a dead quote ends it.
    const dead = show(quote({ confirm: jest.fn().mockResolvedValue('dead') }));
    expect(lastHolding(dead.onHolding)).toBe(false);
    fireEvent.click(primary());
    expect(lastHolding(dead.onHolding)).toBe(true);
    await transferred();
    fireEvent.click(screen.getByTestId('wallet-buy-new-offer'));
    expect(lastHolding(dead.onHolding)).toBe(false);
    dead.unmount();

    // The confirmation ends it.
    const confirmed = show(quote());
    fireEvent.click(primary());
    expect(lastHolding(confirmed.onHolding)).toBe(true);
    await transferred();
    expect(screen.getByTestId('wallet-buy-done')).toBeInTheDocument();
    expect(lastHolding(confirmed.onHolding)).toBe(false);
    confirmed.unmount();

    // An unknown result: still held on step 1 after Back; leaving the page ends it.
    const unknown = show(quote({ confirm: jest.fn().mockResolvedValue('unknown') }));
    fireEvent.click(primary());
    await transferred();
    act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    expect(screen.getByTestId('wallet-buy-resume')).toBeInTheDocument();
    expect(lastHolding(unknown.onHolding)).toBe(true);
    unknown.unmount();
    expect(lastHolding(unknown.onHolding)).toBe(false);
  });

  it('shows no tick of the IBAN once the field shows another one', async () => {
    const { update } = show(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'IBAN: Copy' }));
    });
    expect(screen.getByRole('button', { name: 'IBAN: Copied' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    update(quote({ state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' } }));
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.getByRole('button', { name: 'IBAN: Copy' })).toBeInTheDocument();
  });

  it('shows the Swiss QR bill of a CHF quote as the image it is', () => {
    show(quote());
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    const bill = screen.getByRole('img', { name: 'Swiss QR Bill' });
    expect(bill.getAttribute('src')).toBe(`data:image/svg+xml;utf8,${encodeURIComponent(QR_BILL_SVG)}`);
    expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-transfer')).toHaveAttribute('data-qr', 'true');
  });

  it('draws the GiroCode of a EUR quote as a QR code', () => {
    const giroCode = ['BCD', '002', '1', 'SCT', 'XXXXLI22', 'DFX AG', 'LI0000000000000000000', 'EUR100'].join('\n');
    show(quote({ state: { kind: 'quote', buy: buy({ currency: EUR, paymentRequest: giroCode }), final: true } }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code')).toHaveAttribute('data-value', giroCode);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByTestId('wallet-buy-details')).toBeInTheDocument();
  });

  // While the choice of the provider is open (providerPending), a valid final quote shows its figures but opens no
  // transfer, and no notice of a blocked quote shows; once the choice stands, it is payable.
  it('opens no transfer while the choice of the provider is open, and shows the quote meanwhile', () => {
    const { update } = show(quote({ providerPending: true }));
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.00114047');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');
    expect(primary()).toHaveTextContent('Continue to transfer');
    expect(primary()).toBeDisabled();
    expect(screen.queryByTestId('wallet-buy-incomplete')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-dead')).not.toBeInTheDocument();
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-buy-transfer')).not.toBeInTheDocument();

    update(quote({ providerPending: false }));
    expect(primary()).toBeEnabled();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
  });

  // A transfer held already is never replaced when the choice of the provider turns afterwards (a new key, Bank Frick).
  it('keeps the held transfer when the choice of the provider turns after it', () => {
    const { update } = show(quote());
    fireEvent.click(primary());
    update(quote({ providerPending: true }));
    update(
      quote({
        ...personalFrick(),
        state: { ...(personalFrick().state as Record<string, unknown>), key: 'frick' },
      }),
    );
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000');
    expect(screen.getByTestId('wallet-buy-transferred')).toBeEnabled();
  });

  it('holds the quote of step 2: a later answer of the live quote never replaces it', () => {
    const { update } = show(quote());
    fireEvent.click(primary());
    // The account's rows came late and the automatic Bank Frick default answered: the details stay the copied ones.
    update(
      quote({ state: { kind: 'quote', buy: buy({ id: 9, iban: 'LI1111111111111111111' }), final: true, key: 'k2' } }),
    );
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000');
    update(quote({ state: { kind: 'kyc', error: 'KycRequired' } }));
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000');
  });

  // The held transfer has no provider (the existing Yapeal IBAN); the switch to Bank Frick is refused, and the buy asks
  // again without a personal IBAN: that answer carries the held key, and it ends the switch on step 2. The answer of the
  // fallback is the account's Yapeal IBAN, a personal IBAN (isPersonalIban true): no hint that the personal IBAN cannot
  // be used. An answer with the held key before the refusal ends nothing.
  it('ends a refused switch from Yapeal to Bank Frick with the answer of the fallback, a personal IBAN without the hint', () => {
    const held = { kind: 'quote', buy: yapeal(), final: true, key: 'y' };
    const value = quote({ state: held, providerSwitchTarget: 'Frick' });
    const { update } = show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show Bank Frick IBAN' }));
    expect(value.switchProvider).toHaveBeenCalledWith('Frick');
    expect(screen.getByTestId('wallet-buy-updating')).toBeInTheDocument();

    // An answer with the held key before the answer to the switch: still updating.
    update(quote({ state: { kind: 'loading' }, providerSwitchTarget: 'Frick' }));
    update(quote({ state: held, providerSwitchTarget: 'Frick' }));
    expect(screen.getByTestId('wallet-buy-updating')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-transferred')).toBeDisabled();

    // The switch was refused: the fallback's answer (the same key) ends it, the transfer and the hint show.
    update(quote({ state: { kind: 'loading' }, personalIbanFallbacks: 1, personalIbanFallbackHint: true }));
    update(
      quote({
        state: { ...held, buy: { ...yapeal(), id: 4801 } },
        personalIbanFallbacks: 1,
        personalIbanFallbackHint: true,
        providerSwitchTarget: 'Frick',
      }),
    );
    expect(screen.queryByTestId('wallet-buy-updating')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.getByTestId('wallet-buy-transferred')).toBeEnabled();
    expect(screen.queryByTestId('wallet-buy-personal-iban-fallback')).not.toBeInTheDocument();
  });

  it('leads back to the amount when the answer of a refused switch needs an acknowledgement', () => {
    const held = { kind: 'quote', buy: yapeal(), final: true, key: 'y' };
    const { update } = show(quote({ state: held, providerSwitchTarget: 'Frick' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show Bank Frick IBAN' }));
    update(
      quote({
        state: held,
        personalIbanFallbacks: 1,
        personalIbanFallbackHint: true,
        needsPersonalIbanAcknowledgement: true,
      }),
    );
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
  });

  it('replaces the held quote only by the own provider switch of the customer, once the new one is payable', () => {
    const value = quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' });
    const { update } = show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(value.switchProvider).toHaveBeenCalledWith('Yapeal');

    // The switch asks for a new quote: the old details are gone and nothing can be confirmed.
    expect(screen.getByTestId('wallet-buy-updating')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('wallet-buy-updating')).toHaveTextContent('Updating the bank details…');
    expect(screen.queryByTestId('wallet-buy-iban')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-transferred')).toBeDisabled();
    update(quote({ state: { kind: 'loading' } }));
    update(quote({ state: { kind: 'quote', buy: yapeal(), final: false, key: 'y' } }));
    expect(screen.getByTestId('wallet-buy-updating')).toBeInTheDocument();

    update(quote({ state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' } }));
    expect(screen.queryByTestId('wallet-buy-updating')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.getByTestId('wallet-buy-transferred')).toBeEnabled();
  });

  // Nobody may pay to the account that is being replaced: while the new bank details load, no part of the old ones is
  // anywhere in the document (text, attribute, QR code), and nothing can be copied or confirmed. The page stays: its
  // amount, its view and its labels.
  it('keeps the page and drops every old bank detail from the document while the new ones load', () => {
    glass = true;
    const old = buy({
      ...((personalFrick().state as { buy: Record<string, unknown> }).buy as Record<string, unknown>),
      name: 'Old Recipient',
      street: 'Old Street',
      number: '77',
      zip: '9999',
      city: 'Old City',
      country: 'Old Country',
      collectionAccount: { iban: 'LI5555555555555555555', bic: 'OLDCOLL1', bank: 'Bank Frick' },
      collectionPaymentRequest: 'OLD-COLLECTION-QR',
    });
    // The spaces an IBAN shows with do not hide it from the check.
    const details = [
      old.iban,
      old.bic,
      old.remittanceInfo,
      ...['Old Recipient', 'Old Street', '77', '9999', 'Old City', 'Old Country', 'LI555', 'OLDCOLL1'],
      ...['OLD-COLLECTION-QR', 'Bank Frick', 'BCD'],
    ].map((text) => String(text).replace(/\s/g, ''));
    const present = () => {
      const html = document.body.innerHTML.replace(/\s|<[^>]*wtk-iban-group[^>]*>|<\/span>/g, '');
      return details.filter((text) => html.includes(text));
    };
    const held = {
      state: { kind: 'quote', buy: old, final: true, key: 'f' },
      showBank: true,
      providerSwitchTarget: 'Yapeal',
    };
    const { update } = show(quote(held));
    fireEvent.click(primary());
    // The check sees them while they show.
    expect(present()).toEqual(expect.arrayContaining(['LI0000000000000000000', '8A6F-2C1D-94B7', 'OldRecipient']));
    const labels = () => Array.from(document.querySelectorAll('dt')).map((term) => term.textContent);
    const before = labels();
    const summary = screen.getByTestId('wallet-buy-summary');

    // To the collection account of the same quote, then to the other provider.
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(screen.getByTestId('wallet-buy-updating')).toBeInTheDocument();
    expect(present()).toEqual([]);

    // The same page: heading amount, view, labels and the amount row stand, every other value is a placeholder.
    expect(screen.getByTestId('wallet-buy-summary')).toBe(summary);
    expect(summary).toHaveTextContent('100.00 EUR');
    expect(labels()).toEqual(before);
    expect(screen.getByTestId('wallet-buy-amount')).toHaveTextContent('100.00');
    expect(screen.getByTestId('wallet-buy-view')).toBeInTheDocument();
    const rows = Array.from(document.querySelectorAll('.wtk-list-row'));
    const waitingRows = rows.filter((row) => row.querySelector('dd :is(.wtk-placeholder, .wtk-placeholder-text)'));
    expect(waitingRows).toHaveLength(rows.length - 1);
    const copies = document.querySelectorAll<HTMLButtonElement>('button.wtk-copy');
    expect(copies).toHaveLength(rows.length);
    copies.forEach((button) => expect(button).toBeDisabled());
    fireEvent.click(copies[1]);
    expect(mockWriteClipboard).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-buy-transferred')).toBeDisabled();
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('wallet-buy-details')).not.toHaveAttribute('data-quote-id');

    // The QR view: no code, no payment text.
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-qr')).not.toHaveAttribute('data-qr-value');
    expect(present()).toEqual([]);

    // The new details, in the view the customer is on.
    update(quote({ state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' } }));
    expect(screen.getByTestId('wallet-buy-qr')).toHaveAttribute('data-qr-value', QR_BILL_SVG);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '4800');
    expect(document.querySelector('.wtk-placeholder, .wtk-placeholder-text')).not.toBeInTheDocument();
  });

  it('leads back to the amount with the error and Try again when the new bank details do not come', () => {
    const { update } = show(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    const failed = quote({ state: { kind: 'error', unreachable: true, message: 'down' } });
    update(failed);
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('DFX could not be reached');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(failed.retry).toHaveBeenCalled();
  });

  it('keeps which bank details a quote had, never the details', () => {
    const held = buy({ bank: ' ', collectionAccount: { iban: 'LI5555555555555555555' } });
    const gone = withoutBankDetails(held as never) as unknown as Record<string, unknown>;
    expect(gone).toMatchObject({ id: 4711, iban: '…', bic: '…', name: '…', remittanceInfo: '…', paymentRequest: '…' });
    expect(gone.bank).toBeUndefined();
    expect(gone.collectionAccount).toBeUndefined();
  });

  // The quote of the provider switch replaces the held amount with its own requested amount, not with the rounded amount
  // of its answer.
  it('holds the requested amount of the switched quote, not the rounded amount of its answer', () => {
    const { update } = show(quote({ ...personalFrick(), amount: '64.07', providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    update(
      quote({ state: { kind: 'quote', buy: { ...yapeal(), amount: 64.06 }, final: true, key: 'y', requested: 64.07 } }),
    );
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.getByTestId('wallet-buy-amount')).toHaveTextContent('64.07');
    expect(screen.getByTestId('wallet-buy-amount')).not.toHaveTextContent('64.06');
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('64.07 CHF');
    expect(screen.getByTestId('wallet-buy-summary')).not.toHaveTextContent('64.06');
  });

  it('leads back to the amount when the switched quote needs an acknowledgement or is no offer', () => {
    const { update } = show(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    update(
      quote({
        state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' },
        needsPersonalIbanAcknowledgement: true,
        personalIbanVerificationFailed: true,
      }),
    );
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-personal-iban')).toHaveTextContent('could not be verified');

    // Back to the frick quote, then a switch that ends in a refusal.
    update(quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' }));
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    update(quote({ state: { kind: 'error', message: 'down', unreachable: true } }));
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
  });

  it('runs one confirmation at a time and holds Back and the switch while it runs', async () => {
    let finish!: (result: string) => void;
    const confirm = jest.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const value = quote({ confirm, providerSwitchTarget: 'Yapeal' });
    const { onBusy } = show(value);
    fireEvent.click(primary());

    fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
    expect(screen.getByTestId('wallet-buy-transferred')).toBeDisabled();
    fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onBusy).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeDisabled();

    // A failed confirmation releases Back and the button; the transfer stays.
    await act(async () => finish('failed'));
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-done')).not.toBeInTheDocument();
  });

  it('says the result is unknown when the confirmation got no answer, and checks the same quote again', async () => {
    const confirm = jest.fn().mockResolvedValueOnce('unknown').mockResolvedValueOnce('earlier');
    const value = quote({ confirm });
    const { onBusy } = show(value);
    fireEvent.click(primary());
    await transferred();
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent('Result unknown');
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent('Do not transfer the money twice.');
    // The same sentence for every reason of an unknown result (no answer in time, a gateway, 409 deactivated): never
    // that DFX did not answer in time.
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent(
      'DFX gave no clear answer, so the purchase may or may not be confirmed.',
    );
    expect(screen.getByTestId('wallet-buy-unknown')).not.toHaveTextContent('did not answer in time');
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
    // A way back stays: Back of the page returns to the amount.
    expect(mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0]).toEqual(expect.any(Function));
    await transferred();
    expect(confirm).toHaveBeenNthCalledWith(2, value.state.buy, expect.any(Function));
    expect(screen.getByText('Purchase confirmed before')).toBeInTheDocument();
  });

  // The unknown result stays with the quote id until a definite result for that id comes: Back and Continue, or a check
  // that fails, never show the same transfer as payable again.
  it('keeps the unknown result of a quote over Back and Continue', async () => {
    const value = quote({ confirm: jest.fn().mockResolvedValue('unknown') });
    const { update } = show(value);
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();

    const back = mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void;
    act(() => back());
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent('Result unknown');
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');

    // Another quote (another id) is payable meanwhile: Continue still opens the transfer with the unknown result, never
    // the new quote (a separate new purchase starts only after leaving the page).
    act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    update(quote({ ...value, state: { kind: 'quote', buy: buy({ id: 4712 }), final: true, key: 'k2' } }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent('Result unknown');
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
    await transferred();
    expect(value.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ id: 4711 }), expect.any(Function));
  });

  // The whole sequence: the confirmation without an answer, Back, a new payable quote B, Continue. The transfer of A
  // shows again with its own IBAN, Check again; the other provider is offered only while the live quote is the held one
  // (here it is B), so no switch shows.
  it('continues the held transfer with its own IBAN after Back, also when another quote is payable', async () => {
    const value = quote({
      ...personalFrick(),
      providerSwitchTarget: 'Yapeal',
      confirm: jest.fn().mockResolvedValue('unknown'),
    });
    const { update } = show(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    await transferred();
    act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
    update(quote({ ...value, state: { kind: 'quote', buy: buy({ id: 4712 }), final: true, key: 'b' } }));
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
    expect(screen.queryByRole('button', { name: 'Show legacy Yapeal IBAN' })).not.toBeInTheDocument();
  });

  // A switch that ends in a refusal leads back to the amount; the same quote held again shows its own IBAN and its switch.
  it('holds the same quote again after a provider switch that ended in a refusal', () => {
    const value = quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal' });
    const { update } = show(value);
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    update(quote({ state: { kind: 'error', message: 'down', unreachable: true } }));
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    update(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeEnabled();
  });

  // The confirmation's late answer (after its deadline) settles its own quote only.
  describe('a late answer of a confirmation', () => {
    function lateConfirm() {
      let late!: (result: string) => void;
      const confirm = jest.fn((_buy: unknown, onLate: (result: string) => void) => {
        late = onLate;
        return Promise.resolve('unknown');
      });
      return { confirm, late: (result: string) => late(result) };
    }

    it('leads to the confirmation while its transfer is shown', async () => {
      const { confirm, late } = lateConfirm();
      show(quote({ confirm }));
      fireEvent.click(primary());
      await transferred();
      expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();
      act(() => late('confirmed'));
      expect(screen.getByText('Purchase confirmed')).toBeInTheDocument();
    });

    // A's first attempt gets no answer in time, Check again finds A dead, New offer leads to quote B, whose confirmation
    // runs: the late 200 of A's first attempt then shows no confirmation, keeps B and its busy state, and does not
    // overwrite A's result.
    it('leaves another shown transfer and its confirmation alone', async () => {
      const { confirm, late } = lateConfirm();
      let finishB!: (result: string) => void;
      confirm.mockImplementationOnce((_buy: unknown, onLate: (result: string) => void) => {
        firstLate = onLate;
        return Promise.resolve('unknown');
      });
      let firstLate!: (result: string) => void;
      confirm.mockImplementationOnce(() => Promise.resolve('dead'));
      const value = quote({ confirm });
      const { update, onBusy } = show(value);
      fireEvent.click(primary());
      await transferred();
      await transferred();
      update(quote({ ...value, deadQuotes: [4711] }));
      fireEvent.click(screen.getByTestId('wallet-buy-new-offer'));
      update(
        quote({
          ...value,
          deadQuotes: [4711],
          state: { kind: 'quote', buy: buy({ id: 4712 }), final: true, key: 'b' },
        }),
      );
      fireEvent.click(primary());
      expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('I have transferred');
      confirm.mockImplementationOnce(() => new Promise<string>((resolve) => (finishB = resolve)));
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
      expect(onBusy).toHaveBeenLastCalledWith(true);

      act(() => firstLate('confirmed'));
      expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
      expect(screen.queryByText('Purchase confirmed')).not.toBeInTheDocument();
      expect(onBusy).toHaveBeenLastCalledWith(true);
      await act(async () => finishB('failed'));
      expect(onBusy).toHaveBeenLastCalledWith(false);
      expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
      void late;
    });

    // Befund A: the late 200 comes while step 1 shows the held transfer after Back, and the held quote is still the
    // live one. It leads to the confirmation of that quote; the quote is never payable again, so no second "I have
    // transferred" can end without a word.
    it('leads to the confirmation from step 1 after Back, and the quote never opens a transfer again', async () => {
      const { confirm, late } = lateConfirm();
      show(quote({ confirm }));
      fireEvent.click(primary());
      await transferred();
      act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
      expect(screen.getByTestId('wallet-buy-resume')).toBeInTheDocument();

      act(() => late('confirmed'));
      expect(screen.getByText('Purchase confirmed', { exact: true })).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-buy-form')).not.toBeInTheDocument();
      expect(confirm).toHaveBeenCalledTimes(1);
    });

    // A definite result keeps a quote from ever being payable again: a dead quote whose id the live quote names once
    // more offers no transfer.
    it('never offers a transfer of a quote with a definite result', async () => {
      const { confirm, late } = lateConfirm();
      const value = quote({ confirm });
      const { update } = show(value);
      fireEvent.click(primary());
      await transferred();
      act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
      // The late answer: dead. Step 1 is the normal step 1 again (the hook names the quote dead as well).
      act(() => late('dead'));
      expect(screen.queryByTestId('wallet-buy-resume')).not.toBeInTheDocument();
      // The same id again, not named dead by the hook: the page itself keeps its definite result, and offers no transfer.
      update(quote({ ...value, deadQuotes: [] }));
      expect(primary()).not.toHaveTextContent('Continue to transfer');
      fireEvent.click(primary());
      expect(screen.queryByTestId('wallet-buy-transfer')).not.toBeInTheDocument();
    });

    // Befund B: while the held transfer is unknown, step 1 shows that transfer, whatever the live quote says: another
    // amount, a fault, a dead or an incomplete offer, a limit. Continue opens exactly the held transfer.
    it.each([
      ['another amount', { state: { kind: 'quote', buy: buy({ id: 4712, amount: 250 }), final: true, key: 'b' } }],
      ['a fault', { state: { kind: 'error', message: 'down', unreachable: true } }],
      ['a dead offer', { state: { kind: 'quote', buy: buy({ id: 4713 }), final: true, key: 'c' }, deadQuotes: [4713] }],
      ['an incomplete offer', { state: { kind: 'quote', buy: buy({ id: 4714, iban: '' }), final: true, key: 'd' } }],
      ['a limit', { state: { kind: 'amount', buy: buy({ id: 4715 }), error: 'AmountTooLow' } }],
    ])('shows the held transfer on step 1 while its result is unknown, also with %s live', async (_, live) => {
      const value = quote({ confirm: jest.fn().mockResolvedValue('unknown'), currencies: [CHF, EUR] });
      const { update } = show(value);
      fireEvent.click(primary());
      await transferred();
      act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
      update(quote({ ...value, amount: '250', currency: EUR, ...live }));

      const form = screen.getByTestId('wallet-buy-form');
      expect(screen.getByTestId('wallet-buy-resume')).toHaveTextContent(
        'The result of your confirmation is not known yet. Continue to check it on the transfer.',
      );
      // The held transfer's amount, currency, asset and rate, the inputs held.
      const amount = screen.getByRole('textbox', { name: 'You spend' });
      expect(amount).toHaveValue('100');
      expect(amount).toBeDisabled();
      expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'EUR' })).toBeDisabled();
      expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.00114047');
      expect(form).toContainElement(screen.getByTestId('wallet-buy-rate'));
      expect(screen.getByTestId('wallet-buy-rate')).not.toHaveTextContent('Loading offer');
      // Nothing of the live quote: no fault, no dead or incomplete offer, no limit, no Try again or New offer.
      for (const id of ['wallet-buy-error', 'wallet-buy-dead', 'wallet-buy-incomplete', 'wallet-buy-limit']) {
        expect(screen.queryByTestId(id)).not.toBeInTheDocument();
      }
      expect(primary()).toHaveTextContent('Continue to transfer');
      expect(primary()).toBeEnabled();

      fireEvent.click(primary());
      expect(screen.getByTestId('wallet-buy-amount')).toHaveTextContent('100.00');
      expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
      await transferred();
      expect(value.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ id: 4711 }), expect.any(Function));
    });

    it('holds the asset of the held transfer on step 1 while its result is unknown', async () => {
      const value = quote({ confirm: jest.fn().mockResolvedValue('unknown'), assets: [BTC, ETH] });
      const { update } = show(value);
      fireEvent.click(primary());
      await transferred();
      act(() => (mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void)());
      update(quote({ ...value, asset: ETH }));
      // The asset shows as text, not as a choice.
      // No unit choice ('{{name}}, change'); the "Exchange rate" button is no unit choice.
      expect(screen.queryByRole('button', { name: /, change$/ })).not.toBeInTheDocument();
      expect(screen.getAllByTestId('wallet-trade-unit')[1]).toHaveAccessibleName('Bitcoin');
    });

    // Attempt 1 runs into its deadline, Check again starts attempt 2, and the late 200 of attempt 1 comes while attempt
    // 2 runs: no navigation and no "To the wallet" while attempt 2 runs; attempt 2 then answers in time (409 confirmed
    // before), and the page shows the result recorded first.
    it('shows the late answer of attempt 1 only after attempt 2 has ended', async () => {
      let firstLate!: (result: string) => void;
      let finishSecond!: (result: string) => void;
      const confirm = jest
        .fn()
        .mockImplementationOnce((_buy: unknown, onLate: (result: string) => void) => {
          firstLate = onLate;
          return Promise.resolve('unknown');
        })
        .mockImplementationOnce(() => new Promise<string>((resolve) => (finishSecond = resolve)));
      const { onBusy } = show(quote({ confirm }));
      fireEvent.click(primary());
      await transferred();
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
      expect(onBusy).toHaveBeenLastCalledWith(true);

      act(() => firstLate('confirmed'));
      expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-buy-to-wallet')).not.toBeInTheDocument();
      expect(onBusy).toHaveBeenLastCalledWith(true);

      await act(async () => finishSecond('earlier'));
      expect(onBusy).toHaveBeenLastCalledWith(false);
      expect(screen.getByText('Purchase confirmed', { exact: true })).toBeInTheDocument();
      expect(screen.queryByText('Purchase confirmed before')).not.toBeInTheDocument();
      expect(screen.getByTestId('wallet-buy-to-wallet')).toBeInTheDocument();
    });

    // Both attempts run into their deadline; the late 200 of attempt 1 comes, then the late 400 of attempt 2: the quote
    // is settled once, by the first definite answer.
    it('settles a quote once when both attempts answer late', async () => {
      const lates: ((result: string) => void)[] = [];
      const confirm = jest.fn((_buy: unknown, onLate: (result: string) => void) => {
        lates.push(onLate);
        return Promise.resolve('unknown');
      });
      show(quote({ confirm }));
      fireEvent.click(primary());
      await transferred();
      await transferred();
      expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();
      act(() => lates[0]('confirmed'));
      expect(screen.getByText('Purchase confirmed', { exact: true })).toBeInTheDocument();
      act(() => lates[1]('dead'));
      expect(screen.getByText('Purchase confirmed', { exact: true })).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-buy-dead')).not.toBeInTheDocument();
    });

    // The late dead answer of attempt 1 comes while attempt 2 ("Check again") runs: no "New offer" while it runs, the
    // held "Check again" button and the unknown notice stay; once attempt 2 ends, the dead notice and "New offer" show.
    it('shows New offer for a late dead answer of attempt 1 only after attempt 2 has ended', async () => {
      let firstLate!: (result: string) => void;
      let finishSecond!: (result: string) => void;
      const confirm = jest
        .fn()
        .mockImplementationOnce((_buy: unknown, onLate: (result: string) => void) => {
          firstLate = onLate;
          return Promise.resolve('unknown');
        })
        .mockImplementationOnce(() => new Promise<string>((resolve) => (finishSecond = resolve)));
      const value = quote({ confirm });
      const { update, onBusy } = show(value);
      fireEvent.click(primary());
      await transferred();
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
      expect(onBusy).toHaveBeenLastCalledWith(true);

      // The hook names the quote dead at once (readConfirmation); the page waits for the running attempt.
      act(() => firstLate('dead'));
      update(quote({ ...value, deadQuotes: [4711] }));
      expect(screen.queryByTestId('wallet-buy-new-offer')).not.toBeInTheDocument();
      expect(screen.queryByTestId('wallet-buy-dead')).not.toBeInTheDocument();
      expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
      expect(screen.getByTestId('wallet-buy-transferred')).toBeDisabled();
      expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();

      await act(async () => finishSecond('dead'));
      expect(onBusy).toHaveBeenLastCalledWith(false);
      expect(screen.getByTestId('wallet-buy-dead')).toBeInTheDocument();
      expect(screen.getByTestId('wallet-buy-new-offer')).toBeEnabled();
      expect(screen.queryByTestId('wallet-buy-transferred')).not.toBeInTheDocument();
    });

    // A late dead answer while the transfer shows: the transfer's dead notice and New offer.
    it('shows the dead notice of the transfer for a late dead answer on step 2', async () => {
      const { confirm, late } = lateConfirm();
      const value = quote({ confirm });
      const { update } = show(value);
      fireEvent.click(primary());
      await transferred();
      act(() => late('dead'));
      update(quote({ ...value, deadQuotes: [4711] }));
      expect(screen.getByTestId('wallet-buy-dead')).toBeInTheDocument();
      expect(screen.getByTestId('wallet-buy-new-offer')).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-buy-unknown')).not.toBeInTheDocument();
    });

    // The page is left while an attempt runs: the page releases the busy state once, and the attempt that ends later
    // releases nothing, nor does any later answer.
    it('releases the busy state once when the page leaves during an attempt, and the attempt no more', async () => {
      let finish!: (result: string) => void;
      let late!: (result: string) => void;
      const confirm = jest.fn((_buy: unknown, onLate: (result: string) => void) => {
        late = onLate;
        return new Promise<string>((resolve) => (finish = resolve));
      });
      const { onBusy, unmount } = show(quote({ confirm }));
      fireEvent.click(primary());
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
      expect(onBusy.mock.calls).toEqual([[true]]);
      unmount();
      expect(onBusy.mock.calls).toEqual([[true], [false]]);
      await act(async () => finish('unknown'));
      act(() => late('confirmed'));
      expect(onBusy.mock.calls).toEqual([[true], [false]]);
    });

    it('releases nothing when the page leaves without an attempt that holds it', async () => {
      const { onBusy, unmount } = show(quote());
      fireEvent.click(primary());
      await transferred();
      expect(onBusy.mock.calls).toEqual([[true], [false]]);
      unmount();
      expect(onBusy.mock.calls).toEqual([[true], [false]]);
    });

    // The page is left (unmount) while the result is unknown; the late answer then comes: nothing happens, no busy state
    // is touched and the page is not asked to close.
    it('does nothing when the late answer comes after the page was left', async () => {
      const { confirm, late } = lateConfirm();
      const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const { onBusy, onDone, unmount } = show(quote({ confirm }));
        fireEvent.click(primary());
        await transferred();
        const busyCalls = onBusy.mock.calls.length;
        unmount();
        act(() => late('confirmed'));
        expect(onBusy).toHaveBeenCalledTimes(busyCalls);
        expect(onDone).not.toHaveBeenCalled();
        expect(screen.queryByText('Purchase confirmed')).not.toBeInTheDocument();
        expect(errors).not.toHaveBeenCalled();
      } finally {
        errors.mockRestore();
      }
    });
  });

  // The first attempt gets no answer; Check again meets a paused buy (the hook reads TRANSACTIONS_PAUSED as failed, with
  // the API's message): the unknown result stays, and the pause's message shows with it.
  it('keeps the unknown result when Check again meets a paused buy, and shows the pause', async () => {
    const pause = 'Transactions are temporarily paused. Your account, KYC and support remain available.';
    const confirm = jest.fn().mockResolvedValueOnce('unknown').mockResolvedValueOnce('failed');
    const value = quote({ confirm });
    const { update } = show(value);
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();
    await transferred();
    update(quote({ ...value, confirmError: pause, confirmErrorQuoteId: 4711 }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent('Result unknown');
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
    expect(screen.getByTestId('wallet-buy-confirm-error')).toHaveTextContent(pause);
  });

  // The late 400 of attempt 1 names the quote dead after Check again met the pause: the definite result replaces the
  // failure, so the pause's message no longer stands beside the dead notice. Both orders: the late answer after Check
  // again ended, and while it still runs and then ends with the pause.
  it.each(['after Check again ended', 'while Check again runs'])(
    'shows no error of the confirmation next to a quote found dead late (%s)',
    async (order) => {
      const pause = 'Transactions are temporarily paused. Your account, KYC and support remain available.';
      let firstLate!: (result: string) => void;
      let finishSecond!: (result: string) => void;
      const confirm = jest
        .fn()
        .mockImplementationOnce((_buy: unknown, onLate: (result: string) => void) => {
          firstLate = onLate;
          return Promise.resolve('unknown');
        })
        .mockImplementationOnce(() => new Promise<string>((resolve) => (finishSecond = resolve)));
      const value = quote({ confirm });
      const { update } = show(value);
      fireEvent.click(primary());
      await transferred();
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
      if (order === 'after Check again ended') {
        await act(async () => finishSecond('failed'));
        update(quote({ ...value, confirmError: pause, confirmErrorQuoteId: 4711 }));
        expect(screen.getByTestId('wallet-buy-confirm-error')).toHaveTextContent(pause);
        act(() => firstLate('dead'));
        update(quote({ ...value, confirmError: pause, confirmErrorQuoteId: 4711, deadQuotes: [4711] }));
      } else {
        act(() => firstLate('dead'));
        update(quote({ ...value, deadQuotes: [4711] }));
        await act(async () => finishSecond('failed'));
        update(quote({ ...value, confirmError: pause, confirmErrorQuoteId: 4711, deadQuotes: [4711] }));
      }
      expect(screen.getByTestId('wallet-buy-dead')).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-buy-confirm-error')).not.toBeInTheDocument();
    },
  );

  it.each(['failed', 'busy'])('keeps the unknown result when Check again ends %s', async (result) => {
    const confirm = jest.fn().mockResolvedValueOnce('unknown').mockResolvedValueOnce(result);
    show(
      quote({
        confirm,
        confirmError: result === 'failed' ? 'Internal server error' : undefined,
        confirmErrorQuoteId: result === 'failed' ? 4711 : undefined,
      }),
    );
    fireEvent.click(primary());
    await transferred();
    await transferred();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-buy-unknown')).toHaveTextContent('Result unknown');
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');
  });

  it('keeps one unknown result when Check again gets no answer either, until a later check confirms', async () => {
    const confirm = jest
      .fn()
      .mockResolvedValueOnce('unknown')
      .mockResolvedValueOnce('unknown')
      .mockResolvedValueOnce('confirmed');
    show(quote({ confirm }));
    fireEvent.click(primary());
    await transferred();
    await transferred();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('wallet-buy-unknown')).toHaveLength(1);
    expect(screen.getAllByText('Result unknown')).toHaveLength(1);
    expect(screen.getByTestId('wallet-buy-transferred')).toHaveTextContent('Check again');

    await transferred();
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(screen.getByText('Purchase confirmed')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-unknown')).not.toBeInTheDocument();
  });

  it('ends the unknown result when Check again confirms the quote', async () => {
    const confirm = jest.fn().mockResolvedValueOnce('unknown').mockResolvedValueOnce('confirmed');
    show(quote({ confirm }));
    fireEvent.click(primary());
    await transferred();
    await transferred();
    expect(screen.getByText('Purchase confirmed')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-unknown')).not.toBeInTheDocument();
  });

  it('ends the unknown result when Check again finds the quote dead', async () => {
    const confirm = jest.fn().mockResolvedValueOnce('unknown').mockResolvedValueOnce('dead');
    const { update } = show(quote({ confirm }));
    fireEvent.click(primary());
    await transferred();
    await transferred();
    update(quote({ confirm, deadQuotes: [4711] }));
    expect(screen.getByTestId('wallet-buy-dead')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-unknown')).not.toBeInTheDocument();
    // A new quote with the same id would not show the old unknown result either.
    fireEvent.click(screen.getByTestId('wallet-buy-new-offer'));
    update(quote({ confirm }));
    fireEvent.click(primary());
    expect(screen.queryByTestId('wallet-buy-unknown')).not.toBeInTheDocument();
  });

  it('stays on a failed confirmation with its message and returns by Back of the page', async () => {
    const value = quote({
      confirm: jest.fn().mockResolvedValue('failed'),
      confirmError: 'Bad request',
      confirmErrorQuoteId: 4711,
    });
    const { update } = show(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-confirm-error')).toHaveTextContent('Bad request');
    await transferred();
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();

    const back = mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void;
    act(() => back());
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();

    // Continue with a new quote (another id): the error of the earlier quote does not show there.
    update(
      quote({
        state: { kind: 'quote', buy: buy({ id: 4712 }), final: true, key: 'k2' },
        confirmError: 'Bad request',
        confirmErrorQuoteId: 4711,
      }),
    );
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-confirm-error')).not.toBeInTheDocument();
  });

  // After a confirmation without a known result, no other transfer details may show: the switch to another provider is
  // held until a definite result.
  it('holds the switch of the IBAN while the result of the quote is unknown', async () => {
    const confirm = jest.fn().mockResolvedValueOnce('unknown');
    const value = quote({ ...personalFrick(), providerSwitchTarget: 'Yapeal', confirm });
    show(value);
    fireEvent.click(primary());
    expect(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeEnabled();
    await transferred();
    expect(screen.getByTestId('wallet-buy-unknown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(value.switchProvider).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
  });

  it('shows a quote confirmed before as such, without claiming it waits for the payment', async () => {
    show(quote({ confirm: jest.fn().mockResolvedValue('earlier') }));
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByText('Purchase confirmed before')).toBeInTheDocument();
    expect(screen.queryByText('Waiting for the payment')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent('This purchase was confirmed before.');
    // No promise of a history entry: the DFX account may not be linked with the wallet's history.
    expect(screen.getByTestId('wallet-buy-done')).not.toHaveTextContent('history');
  });

  it('says a dead quote is gone, asks for no second transfer and leads to a new offer', async () => {
    const value = quote({ confirm: jest.fn().mockResolvedValue('dead') });
    const { update } = show(value);
    fireEvent.click(primary());
    await transferred();
    // The hook now knows the quote as dead.
    const dead = quote({ deadQuotes: [4711] });
    update(dead);
    expect(screen.getByTestId('wallet-buy-dead')).toHaveTextContent('do not transfer it again');
    expect(screen.getByTestId('wallet-buy-dead')).toHaveTextContent('by its remittance info');
    expect(screen.queryByTestId('wallet-buy-transferred')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wallet-buy-new-offer'));
    expect(dead.retry).toHaveBeenCalled();
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
  });

  it('never opens the transfer again for a quote known as dead, only for a new quote', () => {
    const dead = quote({ deadQuotes: [4711] });
    const { update } = show(dead);
    expect(screen.getByTestId('wallet-buy-dead')).toHaveTextContent('do not transfer it again');
    expect(primary()).toHaveTextContent('New offer');
    fireEvent.click(primary());
    expect(dead.retry).toHaveBeenCalled();
    expect(screen.queryByTestId('wallet-buy-transfer')).not.toBeInTheDocument();

    update(quote({ deadQuotes: [4711], state: { kind: 'quote', buy: buy({ id: 4712 }), final: true, key: 'n' } }));
    expect(primary()).toHaveTextContent('Continue to transfer');
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
  });

  // A quote the API called no longer valid: after a possible payment no other transfer details may show, so the IBAN
  // switch to another provider is held.
  it('holds the IBAN switch of a quote the API called no longer valid', async () => {
    const value = quote({
      ...personalFrick(),
      providerSwitchTarget: 'Yapeal',
      confirm: jest.fn().mockResolvedValue('dead'),
    });
    const { update } = show(value);
    fireEvent.click(primary());
    expect(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeEnabled();
    await transferred();
    update(quote({ ...value, deadQuotes: [4711] }));
    expect(screen.getByTestId('wallet-buy-dead')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeDisabled();
  });

  it('names the personal IBAN, not a remittance info, for a dead quote without one', () => {
    show(quote({ state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' }, deadQuotes: [4800] }));
    expect(screen.getByTestId('wallet-buy-dead')).toHaveTextContent('by your personal IBAN');
    expect(screen.getByTestId('wallet-buy-dead')).toHaveTextContent('do not transfer it again');
  });

  it.each([
    ['without an IBAN', { iban: undefined }],
    ['with an empty IBAN', { iban: ' ' }],
    ['without a recipient', { name: '' }],
    ['without the remittance info it is assigned by', { remittanceInfo: undefined }],
    // Only the boolean true marks a personal IBAN that needs no remittance info.
    [
      'marked a personal IBAN only by the text "true", without remittance info',
      { isPersonalIban: 'true', remittanceInfo: undefined },
    ],
  ])('opens no transfer for a quote %s', (_, overrides) => {
    const value = quote({ state: { kind: 'quote', buy: buy(overrides), final: true } });
    show(value);
    expect(screen.getByTestId('wallet-buy-incomplete')).toHaveTextContent(
      'The bank details of this offer are incomplete.',
    );
    expect(primary()).toHaveTextContent('New offer');
    fireEvent.click(primary());
    expect(value.retry).toHaveBeenCalled();
    expect(screen.queryByTestId('wallet-buy-transfer')).not.toBeInTheDocument();
  });

  it('shows the hints of a provisional, unverified, personal IBAN account without confirmation', () => {
    show(
      quote({
        state: {
          kind: 'quote',
          buy: buy({
            provisionalApproval: true,
            isPersonalIban: true,
            remittanceInfo: undefined,
            paymentRequest: undefined,
            bank: 'Bank Frick',
          }),
          final: true,
        },
        screeningNotice: true,
        showBank: true,
      }),
    );
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-provisional')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-sanction')).toBeInTheDocument();
    // No currency check of Bank Frick in the wallet: no note of a currency mismatch.
    expect(screen.queryByTestId('wallet-buy-mismatch')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    expect(screen.queryByTestId('wallet-buy-transferred')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-remittance')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'View' })).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-instruction')).toHaveTextContent('no remittance info is required');
  });

  // The notice of the name screening is the hook's decision (screeningNotice: the capability of the current session's
  // user within its deadline, wallet-buy-quote.hook.ts); the transfer never reads a user's capability itself.
  it.each([
    ['the hook decides it', true, { kyc: { level: 50 }, capabilities: { screeningNoticeRequired: false } }],
    ['the hook decides against it', false, { kyc: { level: 20 }, capabilities: { screeningNoticeRequired: true } }],
  ])('shows the screening notice only where %s, whatever the user says', (_, notice, user) => {
    mockUser = user;
    show(quote({ screeningNotice: notice }));
    fireEvent.click(primary());
    if (notice) {
      expect(screen.getByTestId('wallet-buy-sanction')).toHaveTextContent('Note: Your account is not verified.');
    } else {
      expect(screen.queryByTestId('wallet-buy-sanction')).not.toBeInTheDocument();
    }
  });

  // The note of the fallback belongs to the quote that delivered the shown IBAN: a held transfer of a quote asked for
  // Bank Frick never shows it; a quote asked without a provider shows it only while its answer is explicitly no personal
  // IBAN (isPersonalIban not the boolean true).
  it('shows the note of the fallback only with a transfer asked without a provider whose answer is no personal IBAN', () => {
    const frick = personalFrick().state as Record<string, unknown>;
    const { unmount } = show(quote({ state: { ...frick, provider: 'Frick' }, personalIbanFallbackHint: true }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    expect(screen.queryByTestId('wallet-buy-personal-iban-fallback')).not.toBeInTheDocument();
    unmount();

    // The fallback's answer is a personal IBAN (the account's Yapeal IBAN): no note.
    const personal = show(
      quote({ state: { kind: 'quote', buy: yapeal(), final: true, key: 'y' }, personalIbanFallbackHint: true }),
    );
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH22 2222');
    expect(screen.queryByTestId('wallet-buy-personal-iban-fallback')).not.toBeInTheDocument();
    personal.unmount();

    // Not a personal IBAN (field missing, false, or only the text "true"): the general note, without a KYC level.
    for (const isPersonalIban of [undefined, false, 'true']) {
      const view = show(
        quote({
          state: { kind: 'quote', buy: buy({ isPersonalIban }), final: true, key: 'n' },
          personalIbanFallbackHint: true,
        }),
      );
      fireEvent.click(primary());
      expect(screen.getByTestId('wallet-buy-personal-iban-fallback')).toHaveTextContent(
        'Your personal IBAN cannot be used for this purchase right now - the payment details show the IBAN DFX offers instead.',
      );
      expect(screen.getByTestId('wallet-buy-personal-iban-fallback')).not.toHaveTextContent('KYC');
      view.unmount();
    }
  });

  it('switches only to the other personal IBAN provider, the IBAN and QR code staying the API answer', () => {
    const value = quote({
      state: {
        kind: 'quote',
        buy: buy({
          isPersonalIban: true,
          bank: 'Bank Frick',
          currency: EUR,
          iban: 'LI0000000000000000000',
          street: '',
          number: '',
          paymentRequest: [
            'BCD',
            '002',
            '1',
            'SCT',
            'XXXXLI22',
            'DFX AG',
            'LI0000000000000000000',
            'EUR100',
            '',
            '',
            '8A6F-2C1D-94B7',
          ].join('\n'),
        }),
        final: true,
      },
      providerSwitchTarget: 'Yapeal',
    });
    show(value);
    fireEvent.click(primary());
    // Without street and number the address line is left out; postal code, city and country stay.
    expect(screen.queryByTestId('wallet-buy-address')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-zip')).toHaveTextContent('6300');
    expect(screen.getByTestId('wallet-buy-country')).toHaveTextContent('Switzerland');
    expect(screen.queryByRole('button', { name: 'Show collection IBAN' })).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('LI00 0000');
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code').getAttribute('data-value')).toContain('LI0000000000000000000');
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(value.switchProvider).toHaveBeenCalledWith('Yapeal');
  });

  // The details name the quote they are of (data-quote-id), which the full-stack case PW-TR-020 compares with the API's
  // exact answer.
  it('names the id of the held quote on its details', () => {
    show(quote({ state: { kind: 'quote', buy: buy({ id: 9001 }), final: true, key: 'q' } }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', '9001');
  });

  it('runs without a page around it', () => {
    mockPageStep = undefined;
    show(quote());
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
  });

  it('shows an IBAN the formatter does not take as it came', () => {
    show(quote({ state: { kind: 'quote', buy: buy({ iban: 'XX12 345' }), final: true } }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('XX12 345');
    expect(screen.getByTestId('wallet-buy-iban').querySelectorAll('.wtk-iban-group')).toHaveLength(2);
  });

  it('names an asset without a description by its symbol in the confirmation', async () => {
    show(quote({ state: { kind: 'quote', buy: buy({ asset: { ...BTC, description: '' } }), final: true } }));
    fireEvent.click(primary());
    await transferred();
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent('the BTC come into this wallet');
  });

  it('resets the title bar and Back of the page when it leaves', () => {
    const { unmount } = show(quote());
    unmount();
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
    expect(mockSetBack).toHaveBeenLastCalledWith(undefined);
  });
});

describe('WalletBuyFlow in the glass design', () => {
  beforeEach(() => (glass = true));
  const note = () => screen.getByTestId('wallet-buy-amount-note');
  const field = () => screen.getByRole('textbox', { name: 'You spend' });

  it('says that the transfer is on its way, with a clock', async () => {
    show(quote());
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-instruction')).toHaveTextContent('Transfer the amount with these details');
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('wallet-buy-instruction')).toHaveTextContent(
      'Scan the code with your banking app. Check the remittance info, it is important!',
    );
    await transferred();
    const done = screen.getByTestId('wallet-buy-done');
    expect(done).toHaveTextContent('Transfer on its way');
    expect(done).not.toHaveTextContent('Purchase confirmed');
    expect(done.querySelector('.wtk-done-check circle')).toBeInTheDocument();
    expect(done).toHaveTextContent('Waiting for the payment');
  });

  it('names a missing amount only after the button, which leads to the field', () => {
    const { update } = show(quote({ state: { kind: 'idle' }, amount: '' }));
    expect(note()).toBeEmptyDOMElement();
    expect(field()).not.toHaveAttribute('aria-invalid');
    expect(primary()).toBeEnabled();
    fireEvent.click(primary());
    expect(note()).toHaveTextContent('Enter an amount');
    expect(note()).toHaveAttribute('role', 'alert');
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAttribute('aria-describedby', note().id);
    expect(screen.queryByTestId('wallet-buy-transfer')).not.toBeInTheDocument();
    update(quote());
    expect(note()).toBeEmptyDOMElement();
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
  });

  it.each([
    ['0,00', { kind: 'idle' }, 'Enter an amount'],
    ['12.345', { kind: 'invalid' }, 'At most 2 decimals'],
    ["1'000", { kind: 'invalid' }, 'Digits only, for example 1000.50'],
    ['5', { kind: 'amount', buy: buy(), error: 'AmountTooLow' }, 'At least 10.00 CHF'],
    ['99999', { kind: 'amount', buy: buy(), error: 'AmountTooHigh' }, 'At most 50000.00 CHF'],
  ])('explains the amount %s beside the label', (amount, state, text) => {
    show(quote({ state, amount }));
    expect(note()).toHaveTextContent(text);
    expect(screen.queryByTestId('wallet-buy-limit')).not.toBeInTheDocument();
    fireEvent.click(primary());
    expect(field()).toHaveFocus();
    expect(screen.queryByTestId('wallet-buy-transfer')).not.toBeInTheDocument();
  });

  it('keeps the button off for every reason but the amount', () => {
    const { update } = show(quote({ state: { kind: 'idle' } }));
    expect(note()).toBeEmptyDOMElement();
    expect(primary()).toBeDisabled();
    update(quote({ state: { kind: 'invalid' }, amount: 'x', needsPersonalIbanAcknowledgement: true }));
    expect(primary()).toBeDisabled();
  });

  it('gives every detail of the recipient its own copy button, and none of them while the details change', async () => {
    const value = quote({
      state: { kind: 'quote', buy: buy({ isPersonalIban: true, bank: 'Bank Frick' }), final: true, key: 'k' },
      providerSwitchTarget: 'Yapeal',
    });
    show(value);
    fireEvent.click(primary());
    const list = screen.getByTestId('wallet-buy-recipient-list');
    expect(screen.getByRole('heading', { name: 'Payment' })).toHaveAttribute('id', 'wallet-buy-payment-title');
    expect(screen.getByTestId('wallet-buy-details')).toHaveAttribute('aria-labelledby', 'wallet-buy-payment-title');
    expect(screen.getByRole('heading', { name: 'Recipient' })).toHaveAttribute('id', 'wallet-buy-recipient-title');
    expect(list).toHaveAttribute('aria-labelledby', 'wallet-buy-recipient-title');
    const lines = [
      ['Name', 'DFX AG'],
      ['Street', 'Bahnhofstrasse 7'],
      ['Postal code', '6300'],
      ['City', 'Zug'],
      ['Country', 'Switzerland'],
    ];
    expect([...list.querySelectorAll('.wtk-list-text')].map((row) => row.textContent)).toEqual(
      lines.map((line) => line.join('')),
    );
    for (const [label, text] of lines) {
      await act(async () => void fireEvent.click(within(list).getByRole('button', { name: `${label}: Copy` })));
      expect(mockWriteClipboard).toHaveBeenLastCalledWith(text);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect([...list.querySelectorAll('dt')].map((label) => label.textContent)).toEqual(lines.map(([label]) => label));
    for (const [, gone] of lines) expect(list).not.toHaveTextContent(gone);
    expect(list.querySelectorAll('.wtk-placeholder')).toHaveLength(5);
    for (const button of within(list).getAllByRole('button')) expect(button).toBeDisabled();
  });

  it('says what to do before the details, and beside the QR code in the QR view', () => {
    show(quote());
    fireEvent.click(primary());
    const notice = () => screen.getByTestId('wallet-buy-instruction');
    expect(notice()).toHaveTextContent(
      'Transfer the amount with these details through your bank. The remittance info is important!',
    );
    const details = screen.getByTestId('wallet-buy-details');
    expect(notice().compareDocumentPosition(details)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(notice().closest('.wtk-col')).not.toBe(screen.getByTestId('wallet-buy-qr').closest('.wtk-col'));
  });

  it('leaves out what the recipient does not have, and ends with Done', async () => {
    const some = { street: undefined, number: ' ', zip: '6300', city: '', country: undefined };
    const { onDone } = show(quote({ state: { kind: 'quote', buy: buy(some), final: true, key: 'k' } }));
    fireEvent.click(primary());
    const list = screen.getByTestId('wallet-buy-recipient-list');
    expect([...list.children].map((row) => row.textContent)).toEqual(['NameDFX AG', 'Postal code6300']);
    await transferred();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
