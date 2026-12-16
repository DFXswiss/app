import { act, fireEvent, render, screen } from '@testing-library/react';

const mockQuote = jest.fn();
const mockRunAction = jest.fn();
const mockCopy = jest.fn();
const mockReport = jest.fn();
const mockSetBack = jest.fn();
let mockPageStep: { report: jest.Mock; setBack: jest.Mock } | undefined;
let mockUser: { kyc: { level: number } } | undefined;
let mockIsComplete = false;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  PersonalIbanProvider: { FRICK: 'Frick', YAPEAL: 'Yapeal' },
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    KYC_REQUIRED: 'KycRequired',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    LIMIT_EXCEEDED: 'LimitExceeded',
  },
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
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
}));

jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => <svg data-testid="qr-code" data-value={value} />,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (scope: string, value: string, interpolation?: Record<string, string | number>) =>
      Object.entries(interpolation ?? {}).reduce(
        (text, [key, replacement]) => text.split(`{{${key}}}`).join(String(replacement)),
        scope === 'screens/home' && value === 'Try again' ? 'Try again' : value,
      ),
  }),
}));

jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: mockCopy, isCopying: false }) }));
jest.mock('../hooks/kyc-helper.hook', () => ({ useKycHelper: () => ({ isComplete: mockIsComplete }) }));

jest.mock('../components/quote-error-hint', () => ({
  QUOTE_ERROR_ACTION_LABELS: { kyc: 'Complete KYC', limit: 'Increase limit', userData: 'Enter user data' },
  quoteErrorAction: (error: string, complete: boolean) =>
    error === 'NationalityNotAllowed' ? 'none' : error === 'KycDataRequired' ? 'userData' : complete ? 'limit' : 'kyc',
  useQuoteErrorActions: () => mockRunAction,
  useQuoteErrorText: () => (error: string) => (error === 'KycDataRequired' ? '' : `hint ${error}`),
}));

jest.mock('../components/home/wallet/passkey-wallet-page', () => ({ useSendPageStep: () => mockPageStep }));

jest.mock('../components/home/wallet-buy/use-wallet-buy-quote', () => ({
  useWalletBuyQuote: (...args: unknown[]) => mockQuote(...args),
}));

import WalletBuyFlow, { COPIED_MS, decimalInput } from '../components/home/wallet-buy/wallet-buy-flow';

const CHF = { name: 'CHF' };
const EUR = { name: 'EUR' };
const USD = { name: 'USD' };
const GBP = { name: 'GBP' };
const BTC = { name: 'BTC', uniqueName: 'BitcoinRegtest/BTC', description: 'Bitcoin', blockchain: 'BitcoinRegtest' };
const ETH = { name: 'ETH', uniqueName: 'Ethereum/ETH', description: 'Ether', blockchain: 'Ethereum' };

const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.99, bank: 0, network: 0.45, total: 1.44, platform: 0 };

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
    paymentRequest: 'SPC',
    name: 'DFX AG',
    street: 'Bahnhofstrasse',
    number: '7',
    zip: '6300',
    city: 'Zug',
    country: 'Switzerland',
    ...overrides,
  };
}

function quote(overrides: Record<string, unknown> = {}) {
  return {
    assets: [BTC],
    assetsLoaded: true,
    currencies: [CHF, EUR],
    amount: '100',
    currency: CHF,
    asset: BTC,
    state: { kind: 'quote', buy: buy(), final: true },
    setAmount: jest.fn(),
    setCurrency: jest.fn(),
    setAsset: jest.fn(),
    retry: jest.fn(),
    needsPersonalIbanAcknowledgement: false,
    personalIbanVerificationFailed: false,
    personalIbanMismatch: false,
    frickFallbackHint: false,
    showBank: false,
    providerSwitchTarget: undefined,
    frickCurrencies: ['EUR', 'CHF'],
    activeFiatNames: ['CHF', 'EUR'],
    continueWithoutPersonalIban: jest.fn(),
    showAvailableIban: jest.fn(),
    switchProvider: jest.fn(),
    confirm: jest.fn().mockResolvedValue('confirmed'),
    confirmError: undefined,
    ...overrides,
  };
}

function show(value: Record<string, unknown>, props: { onDone?: () => void; onBusy?: () => void } = {}) {
  mockQuote.mockReturnValue(value);
  const onDone = props.onDone ?? jest.fn();
  const onBusy = props.onBusy ?? jest.fn();
  const view = render(<WalletBuyFlow blockchain={'BitcoinRegtest' as never} onDone={onDone} onBusy={onBusy} />);
  return { ...view, onDone, onBusy };
}

const primary = () => screen.getByTestId('wallet-buy-primary');

beforeEach(() => {
  jest.clearAllMocks();
  mockPageStep = { report: mockReport, setBack: mockSetBack };
  mockUser = { kyc: { level: 50 } };
  mockIsComplete = false;
});

describe('decimalInput', () => {
  it.each([
    ['100', '100'],
    ['1,5', '1.5'],
    ['1.2.3', '1.23'],
    ['abc12x', '12'],
    ['', ''],
  ])('reads %p as %p', (typed, read) => {
    expect(decimalInput(typed)).toBe(read);
  });
});

describe('WalletBuyFlow', () => {
  it('waits for the asset and currency lists, and says when the chain sells nothing', () => {
    const { rerender } = show(quote({ assetsLoaded: false }));
    expect(screen.getByTestId('wallet-buy-loading')).toBeInTheDocument();

    mockQuote.mockReturnValue(quote({ currency: undefined }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-buy-loading')).toBeInTheDocument();

    mockQuote.mockReturnValue(quote({ assets: [] }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-trade-unavailable')).toHaveTextContent(
      'Buying into this wallet is not available yet.',
    );
    expect(mockQuote).toHaveBeenLastCalledWith('Bitcoin');
  });

  it('shows the offer of step 1: amount, currency segment, what it buys and the exchange rate', () => {
    const value = quote();
    show(value);
    expect(screen.getByRole('textbox', { name: 'You spend' })).toHaveValue('100');
    expect(screen.getByRole('group', { name: 'Pay with' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.00114047');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');
    expect(screen.getByRole('img', { name: 'Bitcoin' })).toBeInTheDocument();
    expect(primary()).toHaveTextContent('Continue to transfer');
    expect(primary()).toBeEnabled();
    expect(screen.getByText('Not binding yet. In the next step you will see the bank details.')).toBeInTheDocument();
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
    expect(mockSetBack).toHaveBeenLastCalledWith(undefined);

    fireEvent.change(screen.getByRole('textbox', { name: 'You spend' }), { target: { value: '25,5' } });
    expect(value.setAmount).toHaveBeenCalledWith('25.5');
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(value.setCurrency).toHaveBeenCalledWith('EUR');
  });

  it('offers no segment for one currency and a menu at the unit for more than three, and several assets as a menu', () => {
    const one = quote({ currencies: [CHF] });
    const { rerender } = show(one);
    expect(screen.queryByRole('group', { name: 'Pay with' })).not.toBeInTheDocument();

    const many = quote({ currencies: [CHF, EUR, USD, GBP], assets: [BTC, ETH] });
    mockQuote.mockReturnValue(many);
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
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

  it('names an asset without a description by its symbol and an unknown asset with no unit', () => {
    show(quote({ assets: [{ ...BTC, description: '' }, ETH], asset: undefined }));
    expect(screen.getByRole('button', { name: 'BTC, change' })).toBeInTheDocument();
  });

  it('holds the button while the offer loads or is not final yet', () => {
    const { rerender } = show(quote({ state: { kind: 'loading' } }));
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Loading offer');
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0');
    expect(primary()).toBeDisabled();
    fireEvent.click(primary());

    mockQuote.mockReturnValue(quote({ state: { kind: 'quote', buy: buy(), final: false } }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(primary()).toBeDisabled();
  });

  it('shows the minimum and the maximum in the card', () => {
    const { rerender } = show(quote({ state: { kind: 'amount', buy: buy({ amount: 5 }), error: 'AmountTooLow' } }));
    expect(screen.getByTestId('wallet-buy-limit')).toHaveTextContent('Minimum amount: 10.00 CHF');
    expect(primary()).toBeDisabled();
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86420.50 CHF');

    mockQuote.mockReturnValue(quote({ state: { kind: 'amount', buy: buy(), error: 'AmountTooHigh' } }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-buy-limit')).toHaveTextContent('Maximum amount: 50000.00 CHF');
  });

  it('asks to verify the identity first and leads into the KYC path, with the estimate as the amount', () => {
    show(
      quote({
        state: { kind: 'kyc', error: 'KycRequired', estimate: { estimatedAmount: 0.001 } },
      }),
    );
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent('Verify identity');
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent('hint KycRequired');
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0.001');
    expect(screen.queryByTestId('wallet-buy-rate')).not.toBeInTheDocument();
    fireEvent.click(primary());
    expect(primary()).toHaveTextContent('Verify identity');
    expect(mockRunAction).toHaveBeenCalledWith('kyc');
  });

  it('names the action of other quote errors, the message of a personal IBAN, and none for a restriction', () => {
    mockIsComplete = true;
    const { rerender } = show(quote({ state: { kind: 'kyc', error: 'LimitExceeded' } }));
    expect(screen.getByTestId('wallet-buy-kyc')).not.toHaveTextContent('Verify identity');
    expect(screen.getByTestId('wallet-buy-received')).toHaveTextContent('0');
    fireEvent.click(primary());
    expect(primary()).toHaveTextContent('Increase limit');
    expect(mockRunAction).toHaveBeenCalledWith('limit');

    mockQuote.mockReturnValue(quote({ state: { kind: 'kyc', error: 'KycDataRequired' } }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(primary()).toHaveTextContent('Enter user data');
    expect(screen.getByTestId('wallet-buy-kyc').querySelector('span')).toBeNull();

    mockQuote.mockReturnValue(quote({ state: { kind: 'kyc', error: 'KycRequired', message: 'Personal IBAN KYC' } }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-buy-kyc')).toHaveTextContent('Personal IBAN KYC');

    mockQuote.mockReturnValue(quote({ state: { kind: 'kyc', error: 'NationalityNotAllowed' } }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(primary()).toHaveTextContent('Continue to transfer');
    expect(primary()).toBeDisabled();
  });

  it('says when DFX cannot be reached and tries again, and shows a refusal with its message', () => {
    const value = quote({
      state: { kind: 'error', message: 'Service Unavailable', providerUnavailable: false, unreachable: true },
    });
    const { rerender } = show(value);
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('DFX could not be reached');
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    fireEvent.click(primary());
    expect(primary()).toHaveTextContent('Try again');
    expect(value.retry).toHaveBeenCalled();

    const refused = quote({
      state: {
        kind: 'error',
        message: 'Personal IBAN not available for {{currencies}}',
        providerUnavailable: true,
        unreachable: false,
      },
    });
    mockQuote.mockReturnValue(refused);
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-buy-error')).toHaveTextContent('Personal IBAN not available for EUR, CHF');
    expect(screen.getByTestId('wallet-buy-error')).not.toHaveTextContent('DFX could not be reached');
    fireEvent.click(screen.getByRole('button', { name: 'Show available IBAN' }));
    expect(refused.showAvailableIban).toHaveBeenCalled();
  });

  it('leads back into the wallet when the DFX login expired', () => {
    const { onDone } = show(quote({ state: { kind: 'expired' } }));
    expect(screen.getByTestId('wallet-buy-expired')).toHaveTextContent('Your login has expired. Please sign in again.');
    fireEvent.click(primary());
    expect(primary()).toHaveTextContent('Back to wallet');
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

  it('asks to acknowledge a personal IBAN that does not apply or could not be verified', () => {
    const value = quote({ needsPersonalIbanAcknowledgement: true });
    const { rerender } = show(value);
    expect(screen.getByTestId('wallet-buy-personal-iban')).toHaveTextContent('only available for EUR and CHF');
    expect(primary()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue without personal IBAN' }));
    expect(value.continueWithoutPersonalIban).toHaveBeenCalled();

    mockQuote.mockReturnValue(quote({ needsPersonalIbanAcknowledgement: true, personalIbanVerificationFailed: true }));
    rerender(<WalletBuyFlow blockchain={'Bitcoin' as never} onDone={jest.fn()} onBusy={jest.fn()} />);
    expect(screen.getByTestId('wallet-buy-personal-iban')).toHaveTextContent('could not be verified');
  });

  it('shows the bank transfer of step 2, copies each field and confirms the purchase', async () => {
    jest.useFakeTimers();
    const value = quote();
    const { onBusy, onDone } = show(value);
    fireEvent.click(primary());

    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();
    expect(mockReport).toHaveBeenLastCalledWith('Transfer');
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('100.00 CHF');
    expect(screen.getByTestId('wallet-buy-summary')).toHaveTextContent('for ≈ 0.00114047 BTC');
    expect(screen.getByTestId('wallet-buy-remittance')).toHaveClass('wtk-key');
    expect(screen.getByTestId('wallet-buy-iban')).toHaveTextContent('CH00 0000 0000 0000 0000 0');
    // The groups of four are the only places the IBAN may break; it shrinks to 12px first.
    const iban = screen.getByTestId('wallet-buy-iban').querySelector('.wtk-iban') as HTMLElement;
    expect(iban.querySelectorAll('.wtk-iban-group')).toHaveLength(6);
    expect(iban).toHaveAttribute('data-fit-min', '12');
    expect(iban).toHaveAttribute('data-fit-wrap');
    expect(screen.getByTestId('wallet-buy-recipient')).toHaveTextContent('Bahnhofstrasse 7, 6300 Zug, Switzerland');
    expect(screen.queryByTestId('wallet-buy-bank')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-instruction')).toHaveTextContent('The remittance info is important!');
    expect(screen.queryByTestId('wallet-buy-sanction')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remittance info: Copy' }));
    expect(mockCopy).toHaveBeenCalledWith('8A6F-2C1D-94B7');
    expect(screen.getByRole('button', { name: 'Remittance info: Copied' })).toHaveAttribute('data-copied', 'true');
    fireEvent.click(
      screen.getByRole('button', { name: 'Amount in {{currency}}'.replace('{{currency}}', 'CHF') + ': Copy' }),
    );
    expect(mockCopy).toHaveBeenCalledWith('100');
    act(() => {
      jest.advanceTimersByTime(COPIED_MS);
    });
    expect(screen.queryByRole('button', { name: /Copied/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'IBAN: Copy' }));
    expect(mockCopy).toHaveBeenCalledWith('CH0000000000000000000');
    fireEvent.click(screen.getByRole('button', { name: 'BIC: Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recipient: Copy' }));
    expect(mockCopy).toHaveBeenCalledWith('DFX AG');

    // The QR code tab and back to the details.
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code')).toHaveAttribute('data-value', 'SPC');
    expect(screen.getByTestId('wallet-buy-transfer')).toHaveAttribute('data-qr', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByTestId('wallet-buy-details')).toBeInTheDocument();

    jest.useRealTimers();
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
    });
    expect(value.confirm).toHaveBeenCalledWith(value.state.buy);
    expect(onBusy).toHaveBeenNthCalledWith(1, true);
    expect(onBusy).toHaveBeenNthCalledWith(2, false);

    expect(screen.getByText('Purchase confirmed')).toBeInTheDocument();
    expect(screen.getByText('≈ 0.00114047 BTC')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the payment')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent(
      'As soon as your 100.00 CHF arrive at DFX, the Bitcoin come',
    );
    expect(mockSetBack).toHaveBeenLastCalledWith(onDone);
    fireEvent.click(screen.getByTestId('wallet-buy-to-wallet'));
    expect(onDone).toHaveBeenCalled();
  });

  it('returns from step 2 by Back of the page and of the screen, and stays on a failed confirmation', async () => {
    const value = quote({
      confirm: jest.fn().mockResolvedValue('failed'),
      confirmError: 'Transaction request is deactivated',
    });
    show(value);
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-confirm-error')).toHaveTextContent('Transaction request is deactivated');
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
    });
    expect(screen.getByTestId('wallet-buy-transfer')).toBeInTheDocument();

    const back = mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as () => void;
    act(() => back());
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
    fireEvent.click(primary());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('wallet-buy-form')).toBeInTheDocument();
  });

  it('shows the hints of a provisional, unverified, personal IBAN account without confirmation', () => {
    mockUser = { kyc: { level: 20 } };
    show(
      quote({
        state: {
          kind: 'quote',
          buy: buy({
            provisionalApproval: true,
            remittanceInfo: undefined,
            paymentRequest: undefined,
            bank: 'Bank Frick',
          }),
          final: true,
        },
        frickFallbackHint: true,
        personalIbanMismatch: true,
        showBank: true,
      }),
    );
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-provisional')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-sanction')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-frick-fallback')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-mismatch')).toHaveTextContent('only available for EUR and CHF');
    expect(screen.getByTestId('wallet-buy-bank')).toHaveTextContent('Bank Frick');
    expect(screen.queryByTestId('wallet-buy-transferred')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wallet-buy-remittance')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'View' })).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-buy-instruction')).toHaveTextContent('no remittance info is required');
  });

  it('switches to the collection IBAN and to the other personal IBAN provider', () => {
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
    expect(screen.getByTestId('wallet-buy-recipient')).toHaveTextContent('6300 Zug, Switzerland');
    const toCollection = screen.getByRole('button', { name: 'Show collection IBAN' });
    fireEvent.click(toCollection);
    expect(screen.getByTestId('wallet-buy-iban')).not.toHaveTextContent('LI00 0000');
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    expect(screen.getByTestId('qr-code').getAttribute('data-value')).not.toContain('LI0000000000000000000');
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show legacy Yapeal IBAN' }));
    expect(value.switchProvider).toHaveBeenCalledWith('Yapeal');
  });

  it('offers no copy of a missing IBAN and runs without a page around it', () => {
    mockPageStep = undefined;
    show(quote({ state: { kind: 'quote', buy: buy({ iban: undefined }), final: true } }));
    fireEvent.click(primary());
    expect(screen.getByTestId('wallet-buy-iban')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'IBAN: Copy' })).not.toBeInTheDocument();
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
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-buy-transferred'));
    });
    expect(screen.getByTestId('wallet-buy-done')).toHaveTextContent('the BTC come into this wallet');
  });

  it('resets the title bar and Back of the page when it leaves', () => {
    const { unmount } = show(quote());
    unmount();
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
    expect(mockSetBack).toHaveBeenLastCalledWith(undefined);
  });
});
