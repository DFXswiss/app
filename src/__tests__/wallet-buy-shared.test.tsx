import { act, renderHook } from '@testing-library/react';

// The parts of the app's buy form the wallet's own bank purchase reuses: the fee lines of the exchange rate, the
// actions of a quote error and the IBAN switch of the payment information.

const mockStart = jest.fn();
const mockStartStep = jest.fn();
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  KycStepName: {
    RECOMMENDATION: 'Recommendation',
    TAX_RESIDENCE: 'TaxResidence',
    CONTACT_DATA: 'ContactData',
    IDENT: 'Ident',
  },
  KycStepType: { SUMSUB_VIDEO: 'SumsubVideo' },
  PersonalIbanProvider: { FRICK: 'Frick', YAPEAL: 'Yapeal' },
  TransactionError: {
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    BANK_TRANSACTION_MISSING: 'BankTransactionMissing',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    KYC_REQUIRED: 'KycRequired',
    LIMIT_EXCEEDED: 'LimitExceeded',
  },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  Utils: { formatAmount: (value: number) => value.toFixed(2), formatAmountCrypto: String },
  useFiat: () => ({ toSymbol: () => '' }),
}));
jest.mock('@dfx.swiss/react-components', () => ({}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_scope: string, value: string, interpolation?: Record<string, string | number>) =>
      Object.entries(interpolation ?? {}).reduce(
        (text, [key, replacement]) => text.split(`{{${key}}}`).join(String(replacement)),
        value,
      ),
  }),
}));
jest.mock('../contexts/wallet-design.context', () => ({ useWalletDesign: () => true }));
jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({ start: mockStart, startStep: mockStartStep, canRequestLimitIncrease: false }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: jest.fn() }));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn() }) }));
jest.mock('../components/already-verified-link', () => ({ AlreadyVerifiedLink: () => null }));
jest.mock('../components/payment/payment-qr-code', () => ({ PaymentQrCode: () => null }));

import { TransactionType } from '@dfx.swiss/react';
import { layerTwoReplacement, RATE_NOT_GUARANTEED, walletFeeRows } from '../components/exchange-rate';
import { cryptoAmount, fiatAmount, rateQuote } from '../components/home/wallet-buy/wallet-buy-texts';
import {
  applyIbanSwitchTarget,
  ibanSwitchLabelKey,
  nextIbanSwitchTarget,
} from '../components/payment/payment-info-buy';
import {
  QUOTE_ERROR_ACTION_LABELS,
  quoteErrorAction,
  useQuoteErrorActions,
  useQuoteErrorText,
} from '../components/quote-error-hint';

const CHF = { name: 'CHF' } as never;
const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.99, bank: 0, network: 0.45, total: 1.44, platform: 0 };

describe('walletFeeRows', () => {
  it('lists the DFX, platform, bank, network and total fee as the details of the wallet design show them', () => {
    expect(walletFeeRows(FEES as never, CHF, TransactionType.BUY)).toEqual([
      { label: 'DFX fee', value: '0.99 CHF (0.99%)' },
      { label: 'Platform fee', value: '0 CHF' },
      { label: 'Bank fee', value: '0 CHF' },
      { label: 'Network fee', value: '0.45 CHF' },
      { label: 'Total fee', value: '1.44 CHF', total: true },
    ]);
  });

  it('adds the minimum and the network start fee, sums a fixed and a variable bank fee, and leaves out what is missing', () => {
    const fees = {
      ...FEES,
      min: 5,
      platform: undefined,
      bank: undefined,
      bankFixed: 1,
      bankVariable: 0.5,
      networkStart: 0.05,
    };
    expect(walletFeeRows(fees as never, CHF, TransactionType.BUY)).toEqual([
      { label: 'DFX fee', value: '0.99 CHF (0.99%, min. 5 CHF)' },
      { label: 'Bank fee', value: '1.5 CHF' },
      { label: 'Network fee', value: '0.5 CHF' },
      { label: 'Total fee', value: '1.44 CHF', total: true },
    ]);
    const noBank = { ...FEES, bank: undefined, bankFixed: undefined, bankVariable: undefined };
    expect(walletFeeRows(noBank as never, CHF, TransactionType.BUY).map((row) => row.label)).not.toContain('Bank fee');
    expect(walletFeeRows({ ...fees, bankVariable: undefined } as never, CHF, TransactionType.BUY)[1].value).toBe(
      '1 CHF',
    );
    expect(walletFeeRows({ ...fees, bankFixed: undefined } as never, CHF, TransactionType.BUY)[1].value).toBe(
      '0.5 CHF',
    );
    expect(walletFeeRows(FEES as never, CHF, TransactionType.SWAP).map((row) => row.label)).not.toContain('Bank fee');
  });

  it('names the Layer 2 of Bitcoin and Ethereum and none for others or a currency', () => {
    expect(layerTwoReplacement({ name: 'BTC', blockchain: 'Bitcoin' } as never)).toBe('Lightning');
    expect(layerTwoReplacement({ name: 'ETH', blockchain: 'Ethereum' } as never)).toBe('Arbitrum / Optimism');
    expect(layerTwoReplacement({ name: 'BTC', blockchain: 'BitcoinRegtest' } as never)).toBeUndefined();
    expect(layerTwoReplacement(CHF)).toBeUndefined();
  });
});

describe('wallet buy texts', () => {
  const translate = (_scope: string, value: string, interpolation?: Record<string, string | number>) =>
    Object.entries(interpolation ?? {}).reduce((text, [key, v]) => text.split(`{{${key}}}`).join(String(v)), value);

  it('formats fiat with two decimals and crypto as quoted', () => {
    expect(fiatAmount(100)).toBe('100.00');
    expect(cryptoAmount(1e-7)).toBe('0.0000001');
  });

  it('builds the exchange rate area of a quote, with the Layer 2 hint of Bitcoin', () => {
    const asset = { name: 'BTC', blockchain: 'Bitcoin' } as never;
    const quote = rateQuote({ exchangeRate: 86420.5, fees: FEES as never, currency: CHF, asset }, translate);
    expect(quote.rate).toBe('1 BTC = 86420.50 CHF');
    // The total fee is a line of the details only, never a line under the rate.
    expect(quote).not.toHaveProperty('totalFee');
    expect(quote.rows.filter((row) => row.total)).toEqual([{ label: 'Total fee', value: '1.44 CHF', total: true }]);
    expect(quote.rows[0]).toEqual({ label: 'DFX fee', value: '0.99 CHF (0.99%)' });
    expect(quote.hint).toBe('Use Lightning as a Layer 2 solution to benefit from lower transaction fees');
    expect(quote.disclaimer).toBe(RATE_NOT_GUARANTEED);
    expect(quote.disclaimerShort).toBe('Rate not guaranteed, it applies on receipt at DFX.');

    const regtest = { name: 'BTC', blockchain: 'BitcoinRegtest' } as never;
    expect(
      rateQuote({ exchangeRate: 1, fees: FEES as never, currency: CHF, asset: regtest }, translate).hint,
    ).toBeUndefined();
  });
});

describe('quote error actions', () => {
  it.each([
    ['NationalityNotAllowed', false, 'none'],
    ['IbanCurrencyMismatch', false, 'none'],
    ['BankTransactionMissing', false, 'none'],
    ['PaymentMethodNotAllowed', false, 'none'],
    ['BankTransactionOrVideoMissing', false, 'video'],
    ['VideoIdentRequired', false, 'video'],
    ['RecommendationRequired', false, 'recommendation'],
    ['TaxResidenceRequired', false, 'taxResidence'],
    ['EmailRequired', false, 'email'],
    ['KycDataRequired', true, 'userData'],
    ['KycRequired', false, 'kyc'],
    ['LimitExceeded', true, 'limit'],
  ])('maps %p (complete %p) to %p', (error, complete, action) => {
    expect(quoteErrorAction(error as never, complete)).toBe(action);
  });

  it('labels every action and runs it on the existing KYC path', () => {
    expect(Object.keys(QUOTE_ERROR_ACTION_LABELS)).toEqual([
      'video',
      'recommendation',
      'taxResidence',
      'email',
      'userData',
      'limit',
      'kyc',
    ]);
    const { result } = renderHook(() => useQuoteErrorActions());
    act(() => result.current('video'));
    expect(mockStartStep).toHaveBeenCalledWith('Ident', 'SumsubVideo');
    act(() => result.current('recommendation'));
    expect(mockStartStep).toHaveBeenCalledWith('Recommendation');
    act(() => result.current('taxResidence'));
    expect(mockStartStep).toHaveBeenCalledWith('TaxResidence');
    act(() => result.current('email'));
    expect(mockStartStep).toHaveBeenCalledWith('ContactData');
    act(() => result.current('userData'));
    expect(mockNavigate).toHaveBeenCalledWith('/profile', { setRedirect: true });
    act(() => result.current('limit'));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
    act(() => result.current('kyc'));
    expect(mockStart).toHaveBeenCalled();
  });

  it('gives the sentence of a quote error', () => {
    const { result } = renderHook(() => useQuoteErrorText(TransactionType.BUY));
    expect(result.current('KycRequired' as never)).toContain('verified account');
    expect(result.current('KycDataRequired' as never)).toBe('');
  });
});

describe('IBAN switch', () => {
  // The collection account as the API names it in the quote (getOfferableCollectionAccount).
  const account = { iban: 'LI00', bic: 'BFRILI22', bank: 'Bank Frick', sepaInstant: false, paymentRequest: 'bank://' };

  it('has nothing to switch to without a collection account or another provider', () => {
    expect(nextIbanSwitchTarget(undefined, false, undefined)).toBeUndefined();
  });

  it('cycles personal, collection and provider', () => {
    const onSwitch = jest.fn();
    const provider = { target: 'Yapeal' as never, onSwitch };
    expect(nextIbanSwitchTarget(account, false, undefined)).toEqual({ kind: 'collection' });
    expect(nextIbanSwitchTarget(account, true, undefined)).toEqual({ kind: 'personal' });
    expect(nextIbanSwitchTarget(account, true, provider)).toEqual({ kind: 'provider', provider: 'Yapeal', onSwitch });
    expect(nextIbanSwitchTarget(undefined, true, provider)).toEqual({ kind: 'provider', provider: 'Yapeal', onSwitch });

    const show = jest.fn();
    applyIbanSwitchTarget({ kind: 'collection' }, show);
    expect(show).toHaveBeenLastCalledWith(true);
    applyIbanSwitchTarget({ kind: 'personal' }, show);
    expect(show).toHaveBeenLastCalledWith(false);
    applyIbanSwitchTarget({ kind: 'provider', provider: 'Frick' as never, onSwitch }, show);
    expect(onSwitch).toHaveBeenCalledWith('Frick');

    expect(ibanSwitchLabelKey({ kind: 'personal' })).toBe('Show personal IBAN');
    expect(ibanSwitchLabelKey({ kind: 'collection' })).toBe('Show collection IBAN');
    expect(ibanSwitchLabelKey({ kind: 'provider', provider: 'Yapeal' as never, onSwitch })).toBe(
      'Show legacy Yapeal IBAN',
    );
    expect(ibanSwitchLabelKey({ kind: 'provider', provider: 'Frick' as never, onSwitch })).toBe('Show Bank Frick IBAN');
  });
});
