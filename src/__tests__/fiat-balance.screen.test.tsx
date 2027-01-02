// Unit test of the fiat balance order page. The DFX API calls, the session, the asset and bank-account contexts and the
// wallet payment are replaced here; the real orders run in e2e-stack/specs/fiat-balance.spec.ts.

// passkey-submit reads its texts from passkey-host, which imports the wallet package; the page uses none of its keys.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

const mockGetDeposit = jest.fn();
const mockBuy = jest.fn();
const mockSell = jest.fn();
const mockPayout = jest.fn();
const mockGetAssets = jest.fn();
const mockSendTransaction = jest.fn();
const mockCanSendTransaction = jest.fn();
const mockNavigate = jest.fn();
const mockLayoutOptions = jest.fn();
let mockSession: { blockchains: string[]; address?: string } | undefined;
let mockLoggedIn: boolean;
let mockInitialized: boolean;
let mockActiveWallet: string | undefined;
let mockBankAccounts: { bankAccounts?: unknown[]; isLoading: boolean; error?: string };

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ isLoggedIn: mockLoggedIn }),
  useAssetContext: () => ({ getAssets: mockGetAssets }),
  useBankAccountContext: () => mockBankAccounts,
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({
    label,
    onClick,
    disabled,
    isLoading,
  }: {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    isLoading?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled} aria-busy={isLoading || undefined}>
      {label}
    </button>
  ),
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

// The page's own session guard runs as it is; only the contexts it reads are replaced.
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey' },
  useWalletContext: () => ({ isInitialized: mockInitialized, activeWallet: mockActiveWallet }),
}));

// The payment the page follows after its submit (passkey-payment-status.ts, with its own test).
let mockFollowed: { txid?: string };
let mockRow: Record<string, unknown> | undefined;
jest.mock('../components/home/wallet/passkey-payment-status', () => ({
  useSubmittedPayment: (txid: string | undefined) => {
    mockFollowed = { txid };
    return txid && mockRow;
  },
}));

// The app's locales are en-US, de-DE, fr-FR and it-IT (settings.context.tsx). Texts of the passkey desk's namespace
// (screens/home) are marked, so a test sees where a text is translated.
let mockLocale = 'en-US';
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: mockLocale,
    translate: (ns: string, key: string, values?: Record<string, string | number>) =>
      `${ns === 'screens/home' ? '[home] ' : ''}${key.replace(/{{(\w+)}}/g, (match, name: string) =>
        values?.[name] === undefined ? match : String(values[name]),
      )}`,
  }),
}));

const mockResubmitSellPayment = jest.fn();
jest.mock('../components/home/wallet/passkey-payment', () => ({
  resubmitSellPayment: (failure: unknown) => mockResubmitSellPayment(failure),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

jest.mock('../hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({ sendTransaction: mockSendTransaction, canSendTransaction: mockCanSendTransaction }),
}));

jest.mock('../hooks/fiat-balance.hook', () => ({
  ...jest.requireActual('../hooks/fiat-balance.hook'),
  useFiatBalance: () => ({ getDeposit: mockGetDeposit, buy: mockBuy, sell: mockSell, payout: mockPayout }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { webcrypto } from 'crypto';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import {
  dropKeptSellPayment,
  keepSellPayment,
  keptSellPayment,
  setOpenPasskey,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import { retryKeptPayment } from '../components/home/wallet/passkey-submit';
import FiatBalanceScreen, {
  fiatErrorCode,
  fiatNotAvailable,
  formatAssetAmount,
  KEPT_PAYMENT_WAITS,
  keptFiatSale,
  formatFiat,
  numberSeparators,
  parseFiatAction,
  parseFiatAmount,
  parseFiatCurrency,
  plainTransfer,
  sellRefusalCode,
  WALLET_SELL_PAYMENT_KEPT,
  walletPaymentText,
  walletSellPaymentKept,
} from '../screens/fiat-balance.screen';
import { SALE_CHANGES } from '../__fixtures__/sale-changes';

const ASSETS = [
  { id: 1, name: 'BTC', blockchain: 'Bitcoin', chainId: undefined, decimals: 8 },
  { id: 2, name: 'ZCHF', blockchain: 'Ethereum', chainId: '0xzchf', decimals: 18 },
];

const APP_LOCALES = ['en-US', 'de-DE', 'fr-FR', 'it-IT'];

// The tests compare the formatter's own output in the locale of the page.
const fiat = (value: number, currency: 'EUR' | 'CHF') => formatFiat(value, currency, mockLocale);

// A failure of BitcoinSend after signing: it keeps the prepared payment and the signed transaction.
function submitError(code: 'submit-unknown' | 'submit-refused'): Error {
  return Object.assign(new Error('submit failed'), { code, prepared: { prepare: {} }, signed: { txid: 't' } });
}

// A submit wallet-api refused with its sentence: `retryable` says whether the same payment may be submitted again.
function refusedSubmit(userMessage: string, retryable: boolean): Error {
  return Object.assign(submitError('submit-refused'), { refusal: { userMessage, retryable } });
}

const ORDER = {
  id: 7,
  type: 'Buy',
  status: 'Reserved',
  currency: 'EUR',
  amount: 25.5,
  created: '2026-12-08T08:00:00.000Z',
  updated: '2026-12-08T08:00:00.000Z',
};

const SELL = {
  id: 9,
  depositAddress: 'bcrt1qdeposit',
  blockchain: 'Bitcoin',
  asset: { id: 1, name: 'BTC', blockchain: 'Bitcoin' },
  amount: 0.001,
  // The API answers the target currency as FiatDto, an object.
  currency: { id: 1, name: 'CHF' },
  estimatedAmount: 80.12,
  isValid: true,
};

// jsdom has no Web Crypto; the browser's random source of the order keys is Node's here.
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

// An Idempotency-Key the DFX API accepts: 16 to 64 letters, digits, - or _.
const KEY = /^[A-Za-z0-9_-]{16,64}$/;

function apiError(code: string, message = 'refused'): Error {
  return Object.assign(new Error(message), { code });
}

function renderAt(search: string) {
  const router = createMemoryRouter([{ path: '/wallet/fiat-balance', element: <FiatBalanceScreen /> }], {
    initialEntries: [`/wallet/fiat-balance${search}`],
  });
  return render(<RouterProvider router={router} />);
}

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

// The open wallet session whose tab memory keeps a sale payment (passkey-session.ts, the real store).
const WALLET: OpenPasskey = { token: 'wallet-session', bitcoinNetwork: 'regtest' } as OpenPasskey;

afterEach(() => {
  dropKeptSellPayment(WALLET);
  setOpenPasskey(undefined);
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLocale = 'en-US';
  mockSession = { blockchains: ['Bitcoin'], address: 'bcrt1qcustomer' };
  mockLoggedIn = true;
  mockInitialized = true;
  mockActiveWallet = 'Passkey';
  mockBankAccounts = {
    isLoading: false,
    bankAccounts: [
      { id: 3, iban: 'CH9300762011623852957', label: 'Salary', active: true },
      { id: 4, iban: 'DE89370400440532013000', active: true },
      { id: 5, iban: 'CH5604835012345678009', active: false },
    ],
  };
  mockGetAssets.mockReturnValue(ASSETS);
  mockCanSendTransaction.mockReturnValue(true);
});

describe('parsers', () => {
  it('reads only the four actions and the two currencies', () => {
    expect(parseFiatAction('payout')).toBe('payout');
    expect(parseFiatAction('swap')).toBeUndefined();
    expect(parseFiatAction(null)).toBeUndefined();
    expect(parseFiatCurrency('CHF')).toBe('CHF');
    expect(parseFiatCurrency('USD')).toBeUndefined();
  });

  it('takes the separators of the locale', () => {
    expect(numberSeparators('en-US')).toEqual({ group: ',', decimal: '.' });
    expect(numberSeparators('de-DE')).toEqual({ group: '.', decimal: ',' });
    expect(numberSeparators('it-IT')).toEqual({ group: '.', decimal: ',' });
    // fr groups with a narrow no-break space, which stands for any space.
    expect(numberSeparators('fr-FR')).toEqual({ group: ' ', decimal: ',' });
  });

  it.each(APP_LOCALES)('reads back every amount the page shows in %s', (locale) => {
    for (const value of [0.01, 1, 25.5, 999.99, 1234.5, 12345678.9]) {
      const shown = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
      expect(parseFiatAmount(shown, locale)).toBe(value);
      // The digits of the page without the currency, also typed without the grouping.
      expect(parseFiatAmount(shown.replace(/[^\d.,]/g, '').replace(/[.,](?=\d{3})/g, ''), locale)).toBe(value);
    }
    for (const value of [0.00012345, 1.5, 1234.5678, 1e-8]) {
      const shown = new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(value);
      expect(parseFiatAmount(shown, locale, 'any')).toBe(value);
    }
  });

  it.each([
    ['en-US', '25', 25],
    ['en-US', '25.5', 25.5],
    ['en-US', ' 1,000.25 ', 1000.25],
    ['en-US', '1,234', 1234],
    ['en-US', '12,345,678', 12345678],
    // A keypad of another language: an ungrouped number with a comma.
    ['en-US', '25,50', 25.5],
    ['de-DE', '1.234,50', 1234.5],
    ['de-DE', '1.234', 1234],
    ['de-DE', '25,5', 25.5],
    ['de-DE', '25.5', 25.5],
    ['it-IT', '12.345,67', 12345.67],
    ['fr-FR', '1 234,50', 1234.5],
    ['fr-FR', '1 234,50', 1234.5],
    ['fr-FR', '1 234', 1234],
  ])('reads the amount %p %p', (locale, input, amount) => {
    expect(parseFiatAmount(input, locale)).toBe(amount);
  });

  it.each([
    ['en-US', ''],
    ['en-US', '0'],
    ['en-US', '0.00'],
    ['en-US', '-5'],
    ['en-US', '1e3'],
    ['en-US', 'abc'],
    ['en-US', '1,0000'],
    ['en-US', '1,000,00'],
    ['en-US', '1.000,50'],
    ['en-US', "1'000"],
    ['en-US', '0.001'],
    ['de-DE', '1,000.50'],
    ['de-DE', '1.0000'],
    ['de-DE', '1 234'],
    ['fr-FR', '1.234,50'],
    // A leading 0 group is no grouping: these are never 500.
    ['en-US', '0,500'],
    ['de-DE', '0.500'],
    ['it-IT', '0.500'],
  ])('refuses %p %p', (locale, input) => {
    expect(parseFiatAmount(input, locale)).toBeUndefined();
  });

  it('reads every decimal of an asset amount and leaves the precision to the API', () => {
    expect(parseFiatAmount('0.00012345', 'en-US', 'any')).toBe(0.00012345);
    expect(parseFiatAmount('0,000000000000000001', 'de-DE', 'any')).toBe(1e-18);
    expect(parseFiatAmount('1,000.123', 'en-US', 'any')).toBe(1000.123);
    expect(parseFiatAmount('1.000,123', 'de-DE', 'any')).toBe(1000.123);
    expect(parseFiatAmount('1234,567', 'en-US', 'any')).toBe(1234.567);
    expect(parseFiatAmount('0.5', 'de-DE', 'any')).toBe(0.5);
    expect(parseFiatAmount('0.', 'en-US', 'any')).toBeUndefined();
    expect(parseFiatAmount('0.000', 'en-US', 'any')).toBeUndefined();
  });

  it('refuses an asset amount whose one point or comma could group or separate decimals', () => {
    // "1,234" is 1234 in en and 1.234 for a German keypad; such an amount is not guessed.
    expect(parseFiatAmount('1,234', 'en-US', 'any')).toBeUndefined();
    expect(parseFiatAmount('1.234', 'de-DE', 'any')).toBeUndefined();
    // A leading 0 cannot start a group, so its one point or comma separates the decimals.
    expect(parseFiatAmount('0.123', 'it-IT', 'any')).toBe(0.123);
    expect(parseFiatAmount('0,500', 'en-US', 'any')).toBe(0.5);
    expect(parseFiatAmount('0,000,500', 'en-US', 'any')).toBeUndefined();
    // With a decimal part or a second group it is clear.
    expect(parseFiatAmount('1,234.5', 'en-US', 'any')).toBe(1234.5);
    expect(parseFiatAmount('1,234,567', 'en-US', 'any')).toBe(1234567);
    // A space group of fr is never a decimal separator.
    expect(parseFiatAmount('1 234', 'fr-FR', 'any')).toBe(1234);
  });

  it('translates the texts of a failed wallet payment', () => {
    const translate = (ns: string, key: string) => `${ns}:${key}`;
    expect(walletPaymentText(submitError('submit-unknown'), translate)).toBe(
      'screens/home:The payment may have been sent.',
    );
    expect(walletPaymentText(submitError('submit-refused'), translate)).toBe('screens/home:The payment was refused.');
    // wallet-api's own sentence of a refused submit, as the wallet's sell page shows it.
    expect(walletPaymentText(refusedSubmit('The payment cannot be sent.', false), translate)).toBe(
      'screens/home:The payment cannot be sent.',
    );
    expect(walletPaymentText(new Error('Open your DFX Web Wallet first.'), translate)).toBe(
      'screens/home:Open your DFX Web Wallet first.',
    );
    expect(walletPaymentText(Object.assign(new Error('x'), { code: 'InsufficientFunds' }), translate)).toBe(
      'screens/fiat-balance:Your wallet does not hold enough for this payment and its network fee.',
    );
    // wallet-api's sentence of a refusal before the signature, never its code (the message of its ApiException).
    const pending = {
      code: 'AccountSyncPending',
      userMessage: 'Your wallet is still being synchronised.',
      retryable: true,
    };
    expect(walletPaymentText(Object.assign(new Error('AccountSyncPending'), pending), translate)).toBe(
      'screens/home:Your wallet is still being synchronised.',
    );
    expect(walletPaymentText(new Error(' '), translate)).toBe(
      'screens/fiat-balance:Something went wrong. Please try again.',
    );
    expect(walletPaymentText({ code: 4001 }, translate)).toBe(
      'screens/fiat-balance:Something went wrong. Please try again.',
    );
  });

  // The re-check of @dfx.swiss/wallet 2.0.0-beta.10 between the confirmation and the signature (DFXswiss/packages#405):
  // the sale's passkey payment (sendPasskeyPayment, BitcoinSend of wallet-client.ts) can end with these codes after the
  // customer confirmed. The page shows the wallet's text of the code, translated, never the package's English sentence.
  it.each([
    [
      'prepare-changed',
      'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.',
    ],
    ['sign-check-refused', 'This payment can no longer be signed. Nothing was sent. Please start it again.'],
    ['send-cancelled', 'The payment was cancelled. Nothing was sent.'],
  ])('shows the translated text of the device refusal %s of a wallet payment', (code, text) => {
    const translate = (ns: string, key: string) => `${ns}:${key}`;
    const refused = Object.assign(new Error('The prepared transaction expired before its signature'), { code });
    expect(walletPaymentText(refused, translate)).toBe(`screens/home:${text}`);
  });

  it.each(['prepare-expired', 'PrepareExpired', 'PrepareNotFound'])(
    'says that nothing was sent and asks for a new confirmation when the prepared payment ended (%s)',
    (code) => {
      const translate = (ns: string, key: string) => `${ns}:${key}`;
      const ended = Object.assign(new Error('gone'), { code });
      expect(walletPaymentText(ended, translate)).toBe(
        'screens/sell:The payment for this sale had to be stopped. Nothing was sent. Check the sale and confirm it again.',
      );
      expect(walletPaymentText(Object.assign(ended, { reason: 'inputsSpent' }), translate)).toBe(
        'screens/sell:The payment for this sale had to be stopped. Nothing was sent. Check the sale and confirm it again. screens/home:Another payment already used the Bitcoin chosen for it.',
      );
    },
  );

  it('leaves a pending wallet request as the key, so ErrorHint shows its hint and reports the key', () => {
    const german = (ns: string, key: string) =>
      key === 'Please confirm or close the pending request in your wallet.'
        ? 'Bitte bestätige oder schliesse die offene Anfrage in deiner Wallet.'
        : `${ns}:${key}`;
    const key = 'Please confirm or close the pending request in your wallet.';
    expect(walletPaymentText(new Error(key), german)).toBe(key);
    expect(walletPaymentText(new Error('Already processing eth_sendTransaction. Please wait.'), german)).toBe(key);
  });

  it('formats fiat amounts like the wallet and asset amounts with every decimal', () => {
    expect(formatFiat(1234.5, 'CHF', 'en-US')).toBe('CHF 1,234.50');
    expect(formatFiat(1, 'EUR', 'en-US')).toBe('€ 1.00');
    expect(formatAssetAmount(0.00012345, 'en-US')).toBe('0.00012345');
    expect(formatAssetAmount(1234, 'en-US')).toBe('1,234');
  });

  it('builds the plain transfer of a sale from the session asset, without id or gasless data', () => {
    const transfer = plainTransfer(SELL as never, ASSETS as never);
    expect(transfer).toEqual({ asset: ASSETS[0], amount: 0.001, depositAddress: 'bcrt1qdeposit' });
    const foreign = { ...SELL, asset: { id: 99, name: 'X', blockchain: 'Y' } };
    expect(plainTransfer(foreign as never, ASSETS as never)).toBeUndefined();
    const elsewhere = { ...SELL, asset: { ...SELL.asset, blockchain: 'Lightning' } };
    expect(plainTransfer(elsewhere as never, ASSETS as never)).toBeUndefined();
    // The API may leave the deposit address out (optional in SellPaymentInfoDto): nothing to transfer to.
    const { depositAddress: _address, ...withoutAddress } = SELL;
    expect(plainTransfer(withoutAddress as never, ASSETS as never)).toBeUndefined();
  });

  it('reads the code of an API failure', () => {
    expect(fiatErrorCode(apiError('KYC_REQUIRED'))).toBe('KYC_REQUIRED');
    // A quote error of a refused sale: only those with a text of the page are named, never an inherited key.
    expect(sellRefusalCode('LimitExceeded')).toBe('LIMIT_EXCEEDED');
    expect(sellRefusalCode('KycDataRequired')).toBe('KYC_REQUIRED');
    expect(sellRefusalCode('toString')).toBeUndefined();
    expect(sellRefusalCode(undefined)).toBeUndefined();
    expect(fiatErrorCode({ code: 404 })).toBeUndefined();
    expect(fiatErrorCode(undefined)).toBeUndefined();
    expect(fiatErrorCode(null)).toBeUndefined();
  });

  // The DFX API refuses its fiat balance routes while its own switch FiatBalance is off.
  it('reads a refusal of the DFX API while it does not offer the fiat balances', () => {
    expect(fiatNotAvailable({ statusCode: 404, message: 'Cannot GET /v1/fiatBalance/deposit' })).toBe(true);
    expect(fiatNotAvailable(apiError('TRANSACTIONS_PAUSED'))).toBe(true);
    expect(fiatNotAvailable({ statusCode: 400, code: 'KYC_REQUIRED' })).toBe(false);
    expect(fiatNotAvailable(new Error('Network error: Failed to fetch'))).toBe(false);
    expect(fiatNotAvailable(undefined)).toBe(false);
    expect(fiatNotAvailable(null)).toBe(false);
  });
});

describe('FiatBalanceScreen', () => {
  it('refuses a page without a known action or currency', () => {
    renderAt('?action=swap&currency=EUR');

    expect(screen.getByTestId('error-hint')).toHaveTextContent(
      'This page needs an action and a currency (EUR or CHF).',
    );
    expect(mockLayoutOptions).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cash balance' }));
    // The way back to the wallet, as on every state of the page.
    fireEvent.click(screen.getByRole('button', { name: 'Back to wallet' }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/wallet' }, { clearParams: ['action', 'currency'] });
  });

  it('refuses a page without a currency', () => {
    renderAt('?action=deposit');

    expect(screen.getByTestId('error-hint')).toBeInTheDocument();
    expect(mockGetDeposit).not.toHaveBeenCalled();
  });

  describe('session guard', () => {
    const TO_WALLET = [{ pathname: '/wallet' }, { replace: true, clearParams: ['action', 'currency'] }];

    it('stays on the page with a DFX session that has an address', () => {
      mockGetDeposit.mockReturnValue(new Promise(() => undefined));
      renderAt('?action=deposit&currency=EUR');

      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('decides nothing before the wallet context is initialized', () => {
      mockInitialized = false;
      mockLoggedIn = false;
      mockGetDeposit.mockReturnValue(new Promise(() => undefined));
      renderAt('?action=deposit&currency=EUR');

      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('sends a visit without a DFX session back to the wallet, never to the main app', () => {
      mockLoggedIn = false;
      mockSession = undefined;
      mockGetDeposit.mockReturnValue(new Promise(() => undefined));
      renderAt('?action=deposit&currency=EUR');

      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith(...TO_WALLET);
      expect(mockNavigate).not.toHaveBeenCalledWith('/login', expect.anything());
    });

    it('sends a DFX session without an address back to the wallet, never to /connect', () => {
      mockSession = { blockchains: [] };
      mockGetDeposit.mockReturnValue(new Promise(() => undefined));
      renderAt('?action=deposit&currency=EUR');

      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith(...TO_WALLET);
      expect(mockNavigate).not.toHaveBeenCalledWith('/connect', expect.anything());
    });
  });

  describe('deposit', () => {
    it('shows the bank details of a deposit without choosing an asset', async () => {
      mockGetDeposit.mockResolvedValue({
        currency: 'EUR',
        iban: 'LI95088110104693K000E',
        bic: 'BFRILI22',
        name: 'DFX AG',
        street: 'Bahnhofweg',
        number: '1',
        zip: '9490',
        city: 'Vaduz',
        country: 'Liechtenstein',
        reference: 'FB-1234',
        minAmount: 1,
      });
      renderAt('?action=deposit&currency=EUR');

      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId('fiat-deposit-details')).toBeInTheDocument());
      const details = screen.getByTestId('fiat-deposit-details');
      expect(mockGetDeposit).toHaveBeenCalledWith('EUR');
      expect(details).toHaveTextContent('LI95088110104693K000E');
      expect(details).toHaveTextContent('Bahnhofweg 1, 9490 Vaduz, Liechtenstein');
      expect(details).toHaveTextContent('FB-1234');
      expect(details).toHaveTextContent(fiat(1, 'EUR'));
      expect(mockLayoutOptions).toHaveBeenCalledWith(expect.objectContaining({ title: 'Deposit to your balance' }));

      await press('Back to wallet');
      // The order's action and currency stay behind (navigation-hook.test.tsx runs this with the real router hook).
      expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/wallet' }, { clearParams: ['action', 'currency'] });
    });

    it('leaves out the rows the API does not send', async () => {
      mockGetDeposit.mockResolvedValue({ currency: 'CHF', iban: 'CH93', bic: 'X', name: 'DFX AG' });
      renderAt('?action=deposit&currency=CHF');

      await waitFor(() => expect(screen.getByTestId('fiat-deposit-details')).toBeInTheDocument());
      expect(screen.queryByText('Address')).not.toBeInTheDocument();
      expect(screen.queryByText('Reference')).not.toBeInTheDocument();
      expect(screen.queryByText('Minimum amount')).not.toBeInTheDocument();
    });

    it('offers the verification when the API asks for it', async () => {
      mockGetDeposit.mockRejectedValue(apiError('KYC_REQUIRED'));
      renderAt('?action=deposit&currency=EUR');

      await waitFor(() =>
        expect(screen.getByTestId('error-hint')).toHaveTextContent('Please complete your verification first.'),
      );
      await press('Complete verification');
      expect(mockNavigate).toHaveBeenCalledWith('/kyc', { setRedirect: true });
    });

    it.each([
      ['404', Object.assign(new Error('Cannot GET'), { statusCode: 404 })],
      ['TRANSACTIONS_PAUSED', apiError('TRANSACTIONS_PAUSED')],
    ])('says the function is not available, not an error, on %s of the DFX API', async (_name, refusal) => {
      mockGetDeposit.mockRejectedValue(refusal);
      renderAt('?action=deposit&currency=EUR');

      await waitFor(() =>
        expect(screen.getByTestId('fiat-not-available')).toHaveTextContent(
          'Cash balances are not available at the moment.',
        ),
      );
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Back to wallet' })).toBeInTheDocument();
    });

    it('drops an answer that arrives after the page is gone', async () => {
      let answer: (value: unknown) => void = () => undefined;
      let fail: (reason: unknown) => void = () => undefined;
      mockGetDeposit
        .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
      renderAt('?action=deposit&currency=EUR').unmount();
      renderAt('?action=deposit&currency=EUR').unmount();

      await act(async () => {
        answer({ currency: 'EUR', iban: 'X', bic: 'Y', name: 'Z' });
        fail(new Error('late'));
      });
      expect(screen.queryByTestId('fiat-deposit-details')).not.toBeInTheDocument();
    });
  });

  describe('buy', () => {
    it('places a partial buy from the balance with the chosen asset', async () => {
      mockBuy.mockResolvedValue(ORDER);
      renderAt('?action=buy&currency=EUR');

      expect(mockGetAssets).toHaveBeenCalledWith(['Bitcoin'], { buyable: true, comingSoon: false });
      const button = screen.getByRole('button', { name: 'Buy' });
      expect(button).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount in EUR', 'abc');
      expect(button).toBeDisabled();
      type('Amount in EUR', '25.50');
      expect(button).toBeEnabled();

      await press('Buy');
      expect(mockBuy).toHaveBeenCalledWith({ currency: 'EUR', amount: 25.5, assetId: 1 }, expect.stringMatching(KEY));
      expect(screen.getByRole('status')).toHaveTextContent('Your order was placed.');
      expect(screen.getByTestId('fiat-order')).toHaveTextContent(fiat(25.5, 'EUR'));
      expect(screen.getByTestId('fiat-order')).toHaveTextContent('Reserved');
    });

    it('shows the text of a known code and of an unknown failure', async () => {
      mockBuy.mockRejectedValueOnce(apiError('INSUFFICIENT_BALANCE'));
      mockBuy.mockRejectedValueOnce(apiError('SOMETHING_NEW', 'The API says no.'));
      mockBuy.mockRejectedValueOnce({});
      renderAt('?action=buy&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '2' } });
      type('Amount in CHF', '10');

      await press('Buy');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Your available balance is too low for this amount.');
      expect(screen.queryByRole('button', { name: 'Complete verification' })).not.toBeInTheDocument();
      await press('Buy');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('The API says no.');
      await press('Buy');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Something went wrong. Please try again.');
    });

    it.each([
      ['de-DE', '1.234,50'],
      ['fr-FR', '1 234,50'],
      ['it-IT', '1.234,50'],
      ['en-US', '1,234.50'],
    ])('reads the amount as a %s page shows it', async (locale, input) => {
      mockLocale = locale;
      mockBuy.mockResolvedValue(ORDER);
      renderAt('?action=buy&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount in CHF', input);

      await press('Buy');
      expect(mockBuy).toHaveBeenCalledWith({ currency: 'CHF', amount: 1234.5, assetId: 1 }, expect.stringMatching(KEY));
    });

    it('sends a retry of the same buy with its key and a changed buy with a new one', async () => {
      mockBuy.mockRejectedValueOnce(new Error('Network error: Failed to fetch'));
      mockBuy.mockRejectedValueOnce(apiError('INSUFFICIENT_BALANCE'));
      mockBuy.mockRejectedValueOnce(apiError('INSUFFICIENT_BALANCE'));
      mockBuy.mockResolvedValueOnce(ORDER);
      renderAt('?action=buy&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount in EUR', '25.50');

      await press('Buy');
      await press('Buy');
      type('Amount in EUR', '20');
      await press('Buy');
      type('Amount in EUR', '25.5');
      await press('Buy');

      const [first, retry, changed, back] = mockBuy.mock.calls;
      expect(first).toEqual([{ currency: 'EUR', amount: 25.5, assetId: 1 }, expect.stringMatching(KEY)]);
      expect(retry).toEqual(first);
      expect(changed[0]).toEqual({ currency: 'EUR', amount: 20, assetId: 1 });
      expect(changed[1]).not.toBe(first[1]);
      // The same request again is the same order for the API: it answers the first one instead of placing a second.
      expect(back).toEqual(first);
      expect(screen.getByRole('status')).toHaveTextContent('Your order was placed.');
    });

    it('starts a new order with a new key on the next visit of the page', async () => {
      mockBuy.mockRejectedValue(apiError('INSUFFICIENT_BALANCE'));
      for (let visit = 0; visit < 2; visit++) {
        const view = renderAt('?action=buy&currency=EUR');
        fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
        type('Amount in EUR', '10');
        await press('Buy');
        view.unmount();
      }

      const [first, second] = mockBuy.mock.calls;
      expect(second[0]).toEqual(first[0]);
      expect(second[1]).not.toBe(first[1]);
    });

    it.each(['IDEMPOTENCY_KEY_INVALID', 'IDEMPOTENCY_KEY_REUSED'])(
      'shows the general failure text for the refusal %s',
      async (code) => {
        mockBuy.mockRejectedValue(apiError(code, 'Idempotency-Key refused'));
        renderAt('?action=buy&currency=EUR');
        fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
        type('Amount in EUR', '10');

        await press('Buy');
        expect(screen.getByTestId('error-hint')).toHaveTextContent('Something went wrong. Please try again.');
      },
    );

    it('offers no asset without a session', () => {
      mockSession = undefined;
      renderAt('?action=buy&currency=EUR');

      expect(mockGetAssets).toHaveBeenCalledWith([], { buyable: true, comingSoon: false });
    });
  });

  describe('sell', () => {
    it('places the sale and pays it from the open wallet', async () => {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockResolvedValue('txid');
      renderAt('?action=sell&currency=CHF');

      expect(mockGetAssets).toHaveBeenCalledWith(['Bitcoin'], { sellable: true, comingSoon: false });
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', 'abc');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      type('Amount of the asset', '0.001');
      await press('Continue');
      expect(mockSell).toHaveBeenCalledWith({ assetId: 1, currency: 'CHF', amount: 0.001 });

      const details = screen.getByTestId('fiat-sell-details');
      expect(details).toHaveTextContent('0.001 BTC');
      expect(details).toHaveTextContent(fiat(80.12, 'CHF'));
      expect(details).toHaveTextContent('bcrt1qdeposit');

      await press('Pay from wallet');
      // Only the plain transfer: the session asset, the amount and the address; no id of the order.
      expect(mockSendTransaction).toHaveBeenCalledWith(
        { asset: ASSETS[0], amount: 0.001, depositAddress: 'bcrt1qdeposit' },
        { review: expect.anything() },
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your payment was sent. The proceeds are credited to your CHF balance.',
      );
    });

    async function quotedSale(): Promise<void> {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockResolvedValue('txid');
      renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '0.001');
      await press('Continue');
      mockSell.mockClear();
    }

    it('asks for the quote again at the confirmation and shows a lower one before anything is sent', async () => {
      await quotedSale();
      mockSell.mockResolvedValue({ ...SELL, id: 10, estimatedAmount: 79.5 });
      await press('Pay from wallet');
      expect(mockSell).toHaveBeenCalledTimes(1);
      expect(mockSell).toHaveBeenCalledWith({ assetId: 1, currency: 'CHF', amount: 0.001 });
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(screen.getByTestId('fiat-sell-details')).toHaveTextContent(fiat(79.5, 'CHF'));
      expect(screen.getByRole('status')).toHaveTextContent(
        'The offer for this sale changed. Nothing was sent. Check it and confirm again.',
      );

      await press('Pay from wallet');
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status')).toHaveTextContent('Your payment was sent.');
    });

    // The same changed answer to every request: at the first click, and again after the page showed it.
    it.each(SALE_CHANGES)('sends no sale with %s (%s) the page does not show', async (name, kind, change) => {
      await quotedSale();
      const newest = { ...SELL, id: 10, ...change(SELL) };
      mockSell.mockResolvedValue(newest);
      await press('Pay from wallet');
      expect(mockSendTransaction).not.toHaveBeenCalled();
      if (kind === 'refused') {
        expect(screen.getByTestId('error-hint')).toHaveTextContent('This sale cannot be placed.');
        expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
        return;
      }
      expect(screen.getByRole('status')).toHaveTextContent('The offer for this sale changed. Nothing was sent.');
      if (kind === 'other') {
        // Back at the entry: the new quote is not on the page.
        expect(screen.queryByTestId('fiat-sell-details')).not.toBeInTheDocument();
        await press('Continue');
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
      }
      const details = screen.getByTestId('fiat-sell-details');
      expect(details).toHaveTextContent(
        `${formatAssetAmount(newest.amount, mockLocale)} BTC (${newest.asset.blockchain})`,
      );
      expect(details).toHaveTextContent(fiat(newest.estimatedAmount, newest.currency.name as 'CHF'));
      expect(details).toHaveTextContent(newest.depositAddress);

      const button = screen.queryByRole('button', { name: 'Pay from wallet' });
      if (button) await press('Pay from wallet');
      if (kind === 'changed' || name === 'another deposit address') {
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        const { amount, depositAddress } = newest;
        expect(mockSendTransaction.mock.calls[0][0]).toEqual({ asset: ASSETS[0], amount, depositAddress });
      } else {
        // An asset or network this session cannot send, a payout account the page does not show, or another balance.
        expect(mockSendTransaction).not.toHaveBeenCalled();
      }
    });

    // The payment ended before it was sent and was prepared again: its fee stands on the page before anything is signed.
    it('shows the fee of a payment that was prepared again, and sends it only after a new confirmation', async () => {
      await quotedSale();
      mockSell.mockResolvedValue(SELL);
      const signed = jest.fn();
      mockSendTransaction.mockImplementation(async (_transfer, { review }) => {
        if (!(await review.confirm({ fee: '400', before: '282' }))) throw new Error('declined');
        signed();
        return 'txid';
      });
      await press('Pay from wallet');
      expect(screen.getByTestId('fiat-sell-prepared-again')).toHaveTextContent(
        'The network fee changed from 282 [home] sats to 400 [home] sats.',
      );
      expect(signed).not.toHaveBeenCalled();

      await press('Pay from wallet');
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(signed).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status')).toHaveTextContent('Your payment was sent.');
    });

    it('gives up a payment that was prepared again when the offer changed meanwhile', async () => {
      await quotedSale();
      mockSell.mockResolvedValue(SELL);
      const decided = jest.fn();
      mockSendTransaction.mockImplementation(async (_transfer, { review }) => {
        decided(await review.confirm({ fee: '400' }));
        throw new Error('declined');
      });
      await press('Pay from wallet');
      mockSell.mockResolvedValue({ ...SELL, id: 10, estimatedAmount: 79.5 });
      await press('Pay from wallet');
      expect(decided).toHaveBeenCalledWith(false);
      expect(screen.queryByTestId('fiat-sell-prepared-again')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('The offer for this sale changed.');
    });

    it('goes back to the entry for a kept sale whose payment was refused and whose offer is another one', async () => {
      setOpenPasskey(WALLET);
      const first = await failAfterSigning(submitError('submit-unknown'));
      first.unmount();
      renderAt('?action=sell&currency=CHF');
      mockResubmitSellPayment.mockRejectedValueOnce(refusedSubmit('This payment cannot be sent.', false));
      await press('[home] Try again');
      mockSendTransaction.mockClear();
      mockSell.mockResolvedValue({ ...SELL, id: 10, beneficiary: { iban: 'DE02' } });
      await press('Pay from wallet');
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
      expect(screen.queryByTestId('fiat-sell-details')).not.toBeInTheDocument();
    });

    it('asks again by the amount as entered, not by the rounded one of the quote', async () => {
      mockSell.mockResolvedValue({ ...SELL, amount: 0.0012345 });
      mockSendTransaction.mockResolvedValue('txid');
      renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '0.00123456');
      await press('Continue');
      await press('Pay from wallet');
      expect(mockSell).toHaveBeenCalledTimes(2);
      for (const [request] of mockSell.mock.calls) {
        expect(request).toEqual({ assetId: 1, currency: 'CHF', amount: 0.00123456 });
      }
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    // The API's own answer to the quote, as the form shows it, never a failure of the wallet's payment.
    it.each([
      [new Error('Price service down'), 'Price service down'],
      [apiError('LIMIT_EXCEEDED'), 'The amount is above your limit.'],
    ])('sends nothing when the DFX API gives no quote at the confirmation: %s', async (error, text) => {
      await quotedSale();
      mockSell.mockRejectedValueOnce(error);
      await press('Pay from wallet');
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(screen.getByTestId('error-hint').textContent).toBe(text);
      expect(screen.getByTestId('fiat-sell-details')).toBeInTheDocument();

      // The next click asks again and pays.
      await press('Pay from wallet');
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('asks for no new quote for another wallet', async () => {
      mockActiveWallet = 'MetaMask';
      await quotedSale();
      await press('Pay from wallet');
      expect(mockSell).not.toHaveBeenCalled();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('keeps the sale when the payment fails', async () => {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockRejectedValue(new Error('Open your DFX Web Wallet first.'));
      renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      await press('Pay from wallet');
      // Translated with the passkey desk's texts.
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] Open your DFX Web Wallet first.');
      expect(screen.getByTestId('fiat-sell-details')).toBeInTheDocument();

      // Nothing was signed: the next try is a new payment.
      mockSendTransaction.mockResolvedValueOnce('txid');
      await press('Pay from wallet');
      expect(mockSendTransaction).toHaveBeenCalledTimes(2);
      expect(mockResubmitSellPayment).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Your payment was sent.');
    });

    async function payFromWallet(): Promise<void> {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockResolvedValue('txid');
      renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '0.001');
      await press('Continue');
      await press('Pay from wallet');
      expect(screen.getByRole('status')).toHaveTextContent('Your payment was sent.');
    }

    it('follows the payment of a sale after its submit', async () => {
      await payFromWallet();
      expect(mockFollowed.txid).toBe('txid');
    });

    it.each([
      ['rejected', '2026-12-30T10:00:00.000Z'],
      ['rejected', null],
      ['failed', null],
    ])('brings no sale back for a %s payment (broadcast at %s): the outcome is open', async (status, broadcastAt) => {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockResolvedValue('txid');
      mockRow = { txid: 'txid', status, broadcastAt };
      try {
        renderAt('?action=sell&currency=CHF');
        fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
        type('Amount of the asset', '0.001');
        await press('Continue');
        await press('Pay from wallet');
        const open = screen.getByTestId('fiat-sell-not-final');
        expect(open).toHaveTextContent('[home] Sale sent, outcome open');
        expect(open).toHaveTextContent('please do not pay again');
        expect(screen.queryByText(/Your payment was sent/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Nothing left your wallet/)).not.toBeInTheDocument();
        expect(screen.queryByTestId('fiat-sell-details')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      } finally {
        mockRow = undefined;
      }
    });

    // A cancellation pays the coins back to the wallet: DFX receives nothing and credits nothing.
    it.each([
      ['broadcast', 'pending', '[home] Sale is being cancelled…'],
      ['rejected', 'pending', '[home] Sale is being cancelled…'],
      ['replaced', 'cancelled', '[home] Sale cancelled'],
      ['rejected', 'cancelled', '[home] Sale cancelled'],
    ])('promises no credit for a %s payment whose cancellation is %s', async (status, state, title) => {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockResolvedValue('txid');
      mockRow = { txid: 'txid', status, broadcastAt: null, cancellation: { txid: 'c', state } };
      try {
        renderAt('?action=sell&currency=CHF');
        fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
        type('Amount of the asset', '0.001');
        await press('Continue');
        await press('Pay from wallet');
        expect(screen.getByTestId('fiat-sell-cancelled')).toHaveTextContent(title);
        expect(screen.queryByText(/Your payment was sent/)).not.toBeInTheDocument();
        expect(screen.queryByText(/credited/)).not.toBeInTheDocument();
        expect(screen.queryByTestId('fiat-sell-not-final')).not.toBeInTheDocument();
        expect(screen.queryByTestId('fiat-sell-details')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      } finally {
        mockRow = undefined;
      }
    });

    // A cancellation the network refused, or a sale confirmed before it, leaves the sale as it was.
    it.each(['failed', 'confirmedFirst'])('keeps the promise of a sale whose cancellation is %s', async (state) => {
      mockRow = { txid: 'txid', status: 'broadcast', broadcastAt: null, cancellation: { txid: 'c', state } };
      try {
        await payFromWallet();
        expect(screen.queryByTestId('fiat-sell-cancelled')).not.toBeInTheDocument();
      } finally {
        mockRow = undefined;
      }
    });

    it('follows no payment of another wallet', async () => {
      mockActiveWallet = 'MetaMask';
      await payFromWallet();
      expect(mockFollowed.txid).toBeUndefined();
    });

    async function failAfterSigning(failure: unknown): Promise<ReturnType<typeof renderAt>> {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockRejectedValue(failure);
      const view = renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '0.001');
      await press('Continue');
      await press('Pay from wallet');
      return view;
    }

    it('submits only the kept signed payment again after an unknown outcome, never a new one', async () => {
      const failure = submitError('submit-unknown');
      await failAfterSigning(failure);

      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] The payment may have been sent.');
      expect(screen.getByText('[home] Try again submits this same payment again.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();

      // The wallet was closed in between: the kept payment stays the only one that is ever submitted.
      mockResubmitSellPayment.mockRejectedValueOnce(new Error('Open your DFX Web Wallet first.'));
      await press('[home] Try again');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] Open your DFX Web Wallet first.');

      mockResubmitSellPayment.mockResolvedValueOnce('txid-kept');
      await press('[home] Try again');
      expect(mockResubmitSellPayment).toHaveBeenCalledTimes(2);
      expect(mockResubmitSellPayment).toHaveBeenLastCalledWith(failure);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status')).toHaveTextContent('Your payment was sent.');
    });

    it('follows the prepared transaction of a kept payment at once and shows it as sent when wallet-api names it', async () => {
      const failure = Object.assign(submitError('submit-unknown'), { prepared: { prepare: { txid: 'txid-9' } } });
      await failAfterSigning(failure);
      expect(mockFollowed.txid).toBe('txid-9');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] The payment may have been sent.');

      // wallet-api names the transaction (the hook of the page is a double here and answers on the next render, which
      // a Try again without an answer brings): the sale is paid, although Try again got no answer.
      mockRow = { txid: 'txid-9', status: 'confirmed', broadcastAt: '2026-12-30T10:00:00.000Z' };
      try {
        mockResubmitSellPayment.mockRejectedValueOnce(new Error('Open your DFX Web Wallet first.'));
        await press('[home] Try again');
        expect(screen.getByRole('status')).toHaveTextContent('Your payment was sent.');
        expect(screen.queryByRole('button', { name: '[home] Try again' })).not.toBeInTheDocument();
        expect(mockFollowed.txid).toBe('txid-9');
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      } finally {
        mockRow = undefined;
      }
    });

    it('never asks for a transfer by hand while a payment that may have been sent is kept', async () => {
      await failAfterSigning(submitError('submit-unknown'));

      // The wallet is locked meanwhile: it can no longer submit, and the next answer re-renders the page.
      mockCanSendTransaction.mockReturnValue(false);
      mockResubmitSellPayment.mockRejectedValueOnce(new Error('Open your DFX Web Wallet first.'));
      await press('[home] Try again');

      expect(screen.getByText(KEPT_PAYMENT_WAITS)).toBeInTheDocument();
      expect(screen.queryByText('Send exactly this amount to the deposit address.')).not.toBeInTheDocument();
      expect(screen.getByTestId('fiat-sell-details')).not.toHaveTextContent('bcrt1qdeposit');
      expect(screen.queryByRole('button', { name: '[home] Try again' })).not.toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('keeps the newest kept payment when the resubmission is refused again', async () => {
      // wallet-api refused the submit but allows the same payment again.
      await failAfterSigning(refusedSubmit('Please try again in a moment.', true));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] Please try again in a moment.');
      expect(screen.queryByText('[home] Try again submits this same payment again.')).not.toBeInTheDocument();

      const again = submitError('submit-unknown');
      mockResubmitSellPayment.mockRejectedValueOnce(again);
      await press('[home] Try again');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] The payment may have been sent.');

      mockResubmitSellPayment.mockResolvedValueOnce('txid-kept');
      await press('[home] Try again');
      expect(mockResubmitSellPayment).toHaveBeenLastCalledWith(again);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    // The order of events: the submit got no answer and wallet-api had queued the payment; it was sped up (on another
    // device) and the faster version is in a block, so DFX is paid. Try again asks wallet-api, which answers 409
    // PaymentSpedUp (from the outcome after a refused confirmation, or from the repeated submit). With the wallet's
    // real retry (retryKeptPayment; only the package's sender is scripted) the sale ends as paid, and the page offers
    // no second transfer for it.
    describe('a kept payment that paid as its faster version', () => {
      const OWN = 'cd'.repeat(32);
      const FASTER = 'ab'.repeat(32);
      const paid = Object.assign(new Error('PaymentSpedUp'), {
        statusCode: 409,
        code: 'PaymentSpedUp',
        userMessage: 'This payment was confirmed as its faster version.',
        retryable: false,
        replacedBy: FASTER,
      });
      const lost = (refusal?: unknown) =>
        Object.assign(submitError('submit-unknown'), {
          prepared: { prepare: { prepareId: 'p-1', txid: OWN } },
          ...(refusal === undefined ? {} : { refusal }),
        });

      it.each([
        [
          'the outcome names it',
          lost({ code: 'TransactionConfirmationInvalid', userMessage: 'Not valid.', retryable: false }),
          { submit: () => Promise.reject(new Error('not submitted again')), outcome: () => Promise.reject(paid) },
        ],
        [
          'the repeated submit names it',
          lost(),
          {
            submit: () =>
              Promise.reject(
                Object.assign(submitError('submit-refused'), {
                  refusal: { code: 'PaymentSpedUp', userMessage: paid.userMessage, retryable: false },
                  cause: paid,
                }),
              ),
            outcome: () => Promise.reject(new Error('not asked')),
          },
        ],
      ])('ends the sale as paid when %s, and offers no second transfer', async (_, failure, sender) => {
        setOpenPasskey(WALLET);
        await failAfterSigning(failure);
        expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] The payment may have been sent.');

        const resubmitted: string[] = [];
        mockResubmitSellPayment.mockImplementationOnce(async (kept: unknown) => {
          const { txid } = await retryKeptPayment(sender as never, kept as never);
          resubmitted.push(txid);
          return txid;
        });
        await press('[home] Try again');

        expect(resubmitted).toEqual([FASTER]);
        expect(screen.getByRole('status')).toHaveTextContent(
          'Your payment was sent. The proceeds are credited to your CHF balance.',
        );
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '[home] Try again' })).not.toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(keptSellPayment(WALLET)).toBeUndefined();
      });
    });

    it('keeps no payment that wallet-api refused for good, so the sale can be paid anew', async () => {
      setOpenPasskey(WALLET);
      await failAfterSigning(submitError('submit-refused'));

      // Nothing was sent: no Try again of that payment, and nothing kept for the wallet session.
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] The payment was refused.');
      expect(screen.queryByRole('button', { name: '[home] Try again' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Pay from wallet' })).toBeInTheDocument();
      expect(keptSellPayment(WALLET)).toBeUndefined();
    });

    // DFXswiss/wallet-api#430: the payment of the sale is out already, so neither a second payment nor a transfer by hand.
    it.each([
      [
        'at the submit',
        'Another version of this payment takes its place.',
        (userMessage: string) =>
          Object.assign(submitError('submit-refused'), {
            refusal: { code: 'PaymentSpedUp', userMessage, retryable: false },
          }),
      ],
      [
        'taken by the network, which refuses it now',
        'The Bitcoin network had accepted this payment and now refuses it.',
        (userMessage: string) =>
          Object.assign(submitError('submit-refused'), {
            refusal: { code: 'BroadcastRejected', reason: 'refusedAfterSent', userMessage, retryable: false },
          }),
      ],
      [
        'at the prepare',
        'This payment is already on its way, so it is not sent a second time.',
        (userMessage: string) =>
          Object.assign(new Error('PaymentUnresolved'), {
            statusCode: 409,
            code: 'PaymentUnresolved',
            reason: 'alreadySent',
            userMessage,
            retryable: false,
          }),
      ],
    ])('offers no second payment of a sale that is paid already (%s)', async (_when, sentence, failure) => {
      setOpenPasskey(WALLET);
      await failAfterSigning(failure(sentence));
      expect(screen.getByTestId('error-hint')).toHaveTextContent(`[home] ${sentence}`);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '[home] Try again' })).not.toBeInTheDocument();
      expect(screen.queryByText('Send exactly this amount to the deposit address.')).not.toBeInTheDocument();
      expect(screen.getByTestId('fiat-sell-details')).not.toHaveTextContent('bcrt1qdeposit');
      expect(keptSellPayment(WALLET)).toBeUndefined();
    });

    it('restores a kept payment after the page was left and opened again, and drops it once sent', async () => {
      setOpenPasskey(WALLET);
      const failure = submitError('submit-unknown');
      const first = await failAfterSigning(failure);
      // The payment is kept for the wallet session with the sale it pays, in the shape the wallet's sell page reads.
      expect(keptSellPayment(WALLET)).toEqual({
        failure,
        paymentInfo: { asset: ASSETS[0], amount: 0.001, depositAddress: 'bcrt1qdeposit', currency: SELL.currency },
        fiatSale: { info: SELL, currency: 'CHF' },
      });

      // The customer leaves (Back to wallet, the browser's Back) and opens the sale again.
      await press('Back to wallet');
      first.unmount();
      mockSell.mockClear();
      renderAt('?action=sell&currency=CHF');

      // Only that sale and Try again: no form, no new quote, no new payment.
      const details = screen.getByTestId('fiat-sell-details');
      expect(details).toHaveTextContent('0.001 BTC');
      expect(details).toHaveTextContent(fiat(80.12, 'CHF'));
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] The payment may have been sent.');
      expect(screen.getByText('[home] Try again submits this same payment again.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      expect(mockSell).not.toHaveBeenCalled();

      // A resubmission that gets no answer about the payment keeps it.
      mockResubmitSellPayment.mockRejectedValueOnce(new Error('Open your DFX Web Wallet first.'));
      await press('[home] Try again');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] Open your DFX Web Wallet first.');
      expect(keptSellPayment(WALLET)).toMatchObject({ failure });

      mockResubmitSellPayment.mockResolvedValueOnce('txid-kept');
      await press('[home] Try again');
      expect(mockResubmitSellPayment).toHaveBeenLastCalledWith(failure);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your payment was sent. The proceeds are credited to your CHF balance.',
      );
      expect(keptSellPayment(WALLET)).toBeUndefined();

      // Once sent, the next visit starts a new sale.
      renderAt('?action=sell&currency=CHF');
      expect(screen.getAllByRole('button', { name: 'Continue' })).toHaveLength(1);
    });

    it('shows a restored sale in its own currency and drops it when wallet-api refuses it for good', async () => {
      setOpenPasskey(WALLET);
      const first = await failAfterSigning(submitError('submit-unknown'));
      first.unmount();

      // Opened again from the EUR balance: the kept sale is the CHF one, and it is the only one offered.
      renderAt('?action=sell&currency=EUR');
      expect(screen.getByTestId('fiat-sell-details')).toHaveTextContent(fiat(80.12, 'CHF'));

      mockResubmitSellPayment.mockRejectedValueOnce(refusedSubmit('This payment cannot be sent.', false));
      await press('[home] Try again');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('[home] This payment cannot be sent.');
      expect(keptSellPayment(WALLET)).toBeUndefined();
      // Nothing was sent: the sale stays on the page and may be paid anew.
      expect(screen.getByTestId('fiat-sell-details')).toBeInTheDocument();
      mockSendTransaction.mockResolvedValueOnce('txid-new');
      await press('Pay from wallet');
      expect(screen.getByRole('status')).toHaveTextContent('credited to your CHF balance');
    });

    // One kept payment per wallet session: the wallet sell page's may have been sent, so this page offers no new payment
    // and leaves that one where it is, for the wallet sell page to submit again.
    it('offers no new sale while the wallet sell page keeps a payment, and leaves that payment kept', () => {
      setOpenPasskey(WALLET);
      const walletKept = { failure: submitError('submit-unknown'), paymentInfo: { amount: 1 } };
      keepSellPayment(WALLET, walletKept);
      expect(keptFiatSale()).toBeUndefined();
      expect(walletSellPaymentKept()).toBe(true);

      renderAt('?action=sell&currency=CHF');
      expect(screen.getByTestId('fiat-wallet-sell-kept')).toHaveTextContent(WALLET_SELL_PAYMENT_KEPT);
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Back to wallet' })).toBeInTheDocument();
      expect(keptSellPayment(WALLET)).toEqual(walletKept);
    });

    it('finds no kept payment of the wallet sell page without one or with its own', async () => {
      setOpenPasskey(WALLET);
      expect(walletSellPaymentKept()).toBe(false);
      await failAfterSigning(submitError('submit-unknown'));
      expect(keptFiatSale()).toBeDefined();
      expect(walletSellPaymentKept()).toBe(false);
    });

    it('asks to open the wallet again for a restored payment while the wallet cannot submit', async () => {
      setOpenPasskey(WALLET);
      const first = await failAfterSigning(submitError('submit-unknown'));
      first.unmount();
      mockCanSendTransaction.mockReturnValue(false);

      renderAt('?action=sell&currency=CHF');
      expect(screen.getByText(KEPT_PAYMENT_WAITS)).toBeInTheDocument();
      expect(screen.queryByText('Send exactly this amount to the deposit address.')).not.toBeInTheDocument();
    });

    it('says so when the wallet cannot fund the payment', async () => {
      await failAfterSigning(Object.assign(new Error('x'), { code: 'InsufficientFunds' }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent(
        'Your wallet does not hold enough for this payment and its network fee.',
      );
      expect(screen.getByRole('button', { name: 'Pay from wallet' })).toBeInTheDocument();
    });

    it('reads the amount in the notation of a German page', async () => {
      mockLocale = 'de-DE';
      mockSell.mockResolvedValue(SELL);
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1.234');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      type('Amount of the asset', '0,001');
      await press('Continue');
      expect(mockSell).toHaveBeenCalledWith({ assetId: 1, currency: 'EUR', amount: 0.001 });
    });

    it('asks for a manual transfer when no wallet can pay', async () => {
      mockCanSendTransaction.mockReturnValue(false);
      mockSell.mockResolvedValue(SELL);
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByText('Send exactly this amount to the deposit address.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
    });

    it('asks for a manual transfer when the sold asset is not one of the session', async () => {
      mockSell.mockResolvedValue({ ...SELL, asset: { id: 99, name: 'XYZ', blockchain: 'Other' } });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByText('Send exactly this amount to the deposit address.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
    });

    it('shows the estimate in the currency of the page, not the object the API answers', async () => {
      mockSell.mockResolvedValue({ ...SELL, currency: { id: 2, name: 'EUR' }, estimatedAmount: 70.5 });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      const details = screen.getByTestId('fiat-sell-details');
      expect(details).toHaveTextContent(fiat(70.5, 'EUR'));
      expect(details).not.toHaveTextContent('[object Object]');
    });

    it('offers neither a payment nor a manual transfer for a sale without a deposit address', async () => {
      const { depositAddress: _address, ...withoutAddress } = SELL;
      mockSell.mockResolvedValue(withoutAddress);
      renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('fiat-sell-details')).not.toHaveTextContent('Deposit address');
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      expect(screen.queryByText('Send exactly this amount to the deposit address.')).not.toBeInTheDocument();
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Something went wrong. Please try again.');
      expect(mockSendTransaction).not.toHaveBeenCalled();
    });

    it('shows a sale the API refused without its address, and goes back to the form', async () => {
      // The sell answer names a quote error of the DFX API.
      mockSell.mockResolvedValueOnce({ ...SELL, isValid: false, error: 'AmountTooLow' });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('The amount is too low.');
      expect(screen.queryByTestId('fiat-sell-details')).not.toBeInTheDocument();
      expect(screen.queryByText('bcrt1qdeposit')).not.toBeInTheDocument();
      expect(screen.queryByText('Send exactly this amount to the deposit address.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Back to wallet' })).toBeInTheDocument();

      await press('Change the sale');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('offers the verification for a sale refused with a KYC quote error', async () => {
      mockSell.mockResolvedValueOnce({ ...SELL, isValid: false, error: 'KycRequired' });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Please complete your verification first.');
      expect(screen.getByRole('button', { name: 'Complete verification' })).toBeInTheDocument();
    });

    it('shows the fallback text of a sale refused with a quote error the page has no text for', async () => {
      mockSell.mockResolvedValueOnce({ ...SELL, isValid: false, error: 'AmountTooHigh' });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('This sale cannot be placed.');
      expect(screen.queryByRole('button', { name: 'Complete verification' })).not.toBeInTheDocument();
    });

    it('shows the fallback text of a refused sale without a code', async () => {
      mockSell.mockResolvedValueOnce({ ...SELL, isValid: false });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('This sale cannot be placed.');
    });

    it('shows a refused sale on the form', async () => {
      mockSell.mockRejectedValue(apiError('LIMIT_EXCEEDED'));
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('The amount is above your limit.');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    });

    // TRANSACTIONS_PAUSED: the DFX API has its switch FiatBalance off; the form says so as a note, not as an error.
    it('shows a sale the DFX API does not offer now as not available', async () => {
      mockSell.mockRejectedValue(apiError('TRANSACTIONS_PAUSED'));
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('fiat-not-available')).toHaveTextContent(
        'Cash balances are not available at the moment.',
      );
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });
  });

  describe('payout', () => {
    it('pays out to an active own bank account', async () => {
      mockPayout.mockResolvedValue({ ...ORDER, type: 'Payout', status: 'Processing', currency: 'CHF', amount: 40 });
      renderAt('?action=payout&currency=CHF');

      const select = screen.getByLabelText('Bank account');
      expect(screen.getByRole('option', { name: 'Salary – CH9300762011623852957' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'DE89370400440532013000' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'CH5604835012345678009' })).not.toBeInTheDocument();
      fireEvent.change(select, { target: { value: '3' } });
      type('Amount in CHF', '40');

      await press('Pay out');
      expect(mockPayout).toHaveBeenCalledWith(
        { currency: 'CHF', amount: 40, bankAccountId: 3 },
        expect.stringMatching(KEY),
      );
      expect(screen.getByTestId('fiat-order')).toHaveTextContent('Processing');
    });

    it('sends a retry of the same payout with its key and a payout to another account with a new one', async () => {
      mockPayout.mockRejectedValueOnce(new Error('Network error: Failed to fetch'));
      mockPayout.mockRejectedValueOnce(apiError('BANK_ACCOUNT_NOT_VERIFIED'));
      mockPayout.mockRejectedValueOnce(apiError('BANK_ACCOUNT_NOT_VERIFIED'));
      renderAt('?action=payout&currency=CHF');
      fireEvent.change(screen.getByLabelText('Bank account'), { target: { value: '3' } });
      type('Amount in CHF', '40');

      await press('Pay out');
      await press('Pay out');
      fireEvent.change(screen.getByLabelText('Bank account'), { target: { value: '4' } });
      await press('Pay out');

      const [first, retry, other] = mockPayout.mock.calls;
      expect(first).toEqual([{ currency: 'CHF', amount: 40, bankAccountId: 3 }, expect.stringMatching(KEY)]);
      expect(retry).toEqual(first);
      expect(other[0]).toEqual({ currency: 'CHF', amount: 40, bankAccountId: 4 });
      expect(other[1]).toMatch(KEY);
      expect(other[1]).not.toBe(first[1]);
    });

    it('waits for the bank accounts', () => {
      mockBankAccounts = { isLoading: true };
      renderAt('?action=payout&currency=CHF');

      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });

    it('asks for an own bank account first and keeps the payout disabled', () => {
      mockBankAccounts = { isLoading: false };
      renderAt('?action=payout&currency=EUR');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Add your own bank account first.');
      type('Amount in EUR', '10');
      expect(screen.getByRole('button', { name: 'Pay out' })).toBeDisabled();
    });

    it('says the bank accounts could not be loaded instead of asking for one, and keeps the payout disabled', () => {
      // A failed load of the bank account context leaves no accounts and an error.
      mockBankAccounts = { isLoading: false, error: 'Network error' };
      renderAt('?action=payout&currency=EUR');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Your bank accounts could not be loaded.');
      expect(screen.queryByText('Add your own bank account first.')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Bank account')).not.toBeInTheDocument();
      type('Amount in EUR', '10');
      expect(screen.getByRole('button', { name: 'Pay out' })).toBeDisabled();
    });

    it('offers the bank accounts of a later load although the context still keeps the error of an earlier one', () => {
      mockBankAccounts = { ...mockBankAccounts, error: 'Network error' };
      renderAt('?action=payout&currency=EUR');

      expect(screen.queryByText('Your bank accounts could not be loaded.')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Bank account')).toBeInTheDocument();
    });

    it('shows a refused payout', async () => {
      mockPayout.mockRejectedValue(apiError('BANK_ACCOUNT_NOT_VERIFIED'));
      renderAt('?action=payout&currency=EUR');
      fireEvent.change(screen.getByLabelText('Bank account'), { target: { value: '4' } });
      type('Amount in EUR', '10');

      await press('Pay out');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('This bank account is not verified yet.');
    });
  });
});
