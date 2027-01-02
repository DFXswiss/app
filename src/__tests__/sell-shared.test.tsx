import { act, renderHook, waitFor } from '@testing-library/react';

const mockGetAccounts = jest.fn();
const mockGetCurrencies = jest.fn();
const mockReceiveFor = jest.fn();
const mockUpdateAccount = jest.fn();
const mockHandOff = jest.fn();
const mockSend = jest.fn();
const mockResubmit = jest.fn();
const mockCanSend = jest.fn();
const mockKeep = jest.fn();
const mockDrop = jest.fn();
let mockKept: unknown;
let mockOpen: unknown;
let mockSession: { account?: unknown } | undefined;
let mockLoggedIn = true;
let mockContextAccounts: unknown[] | undefined;
let mockContextAccountsError: unknown;
let mockContextCurrencies: unknown[] | undefined;
let mockActiveWallet: string | undefined;
let mockFollowed: { txid?: string };
let mockRowStatus = 'broadcast';
let mockRowCancellation: { state: string } | undefined;

// The real passkey-submit (the cases of a payment that paid as its faster version) reads its texts from passkey-host,
// which imports the wallet package; nothing here uses its keys.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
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
  useAuthContext: () => ({ session: mockSession, isLoggedIn: mockLoggedIn }),
  useBankAccount: () => ({ getAccounts: mockGetAccounts }),
  useBankAccountContext: () => ({
    bankAccounts: mockContextAccounts,
    error: mockContextAccountsError,
    updateAccount: mockUpdateAccount,
  }),
  useFiat: () => ({ getCurrencies: mockGetCurrencies }),
  useSell: () => ({ currencies: mockContextCurrencies, receiveFor: mockReceiveFor }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (scope: string, text: string) => `${scope}:${text}` }),
}));
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { SELL: 'sell' },
  useAppHandlingContext: () => ({ handOff: mockHandOff }),
}));
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey' },
  useWalletContext: () => ({ activeWallet: mockActiveWallet }),
}));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({
  useSubmittedPayment: (txid: string | undefined) => {
    mockFollowed = { txid };
    return txid && { txid, status: mockRowStatus, ...(mockRowCancellation && { cancellation: mockRowCancellation }) };
  },
}));
jest.mock('../hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({
    sendTransaction: mockSend,
    resubmitTransaction: mockResubmit,
    canSendTransaction: mockCanSend,
  }),
}));
jest.mock('../components/home/wallet/passkey-session', () => ({
  getOpenPasskey: () => mockOpen,
  keptSellPayment: () => mockKept,
  keepSellPayment: (...args: unknown[]) => mockKeep(...args),
  dropKeptSellPayment: (...args: unknown[]) => mockDrop(...args),
}));
jest.mock('../components/home/wallet/passkey-submit', () => ({
  endedNote: () => undefined,
  paymentAlreadyOut: (error: { out?: boolean }) => !!error?.out,
  prepareEnded: (error: { ended?: boolean }) => !!error?.ended,
  submitFailureCode: (error: { code?: string }) => (error?.code?.startsWith('submit-') ? error.code : undefined),
  keptPaymentTxid: (error?: { code?: string; prepared?: { prepare?: { txid?: string } } }) =>
    error?.code === 'submit-unknown' ? error.prepared?.prepare?.txid : undefined,
  paymentFailure: (error: { retry?: boolean; text?: string }) => ({
    text: error.text ?? 'failure',
    retry: !!error.retry,
  }),
  paymentCause: (error: { refusal?: { userMessage: string }; known?: string }) =>
    error?.refusal?.userMessage ?? error?.known,
}));
jest.mock('../hooks/wallets/injected-provider', () => {
  class WalletChoiceRequiredError extends Error {}
  return {
    WALLET_CHOICE_REQUIRED: 'Choose your wallet.',
    WalletChoiceRequiredError,
    isWalletChoiceRequiredError: (error: unknown) => error instanceof WalletChoiceRequiredError,
  };
});

import { EvmSaleFailure } from '../components/home/wallet/passkey-sale';
import {
  defaultSellAmount,
  exceedsSellBalance,
  filterSellAssets,
  offeredSellAssets,
  receiveSellQuote,
  SELL_FAILED_MANUAL,
  sellBalance,
  sellQuoteFailure,
  sellQuoteProblem,
  useSellLists,
  useSellPayment,
  WALLET_SELL_FAILED,
} from '../hooks/sell-shared.hook';
import { WalletChoiceRequiredError } from '../hooks/wallets/injected-provider';
import { SALE_CHANGES } from '../__fixtures__/sale-changes';
import { SALE_PREPARE_ENDED, shownSale } from '../util/sell-failure';

const BTC = { id: 1, name: 'BTC', category: 'Public' };
const ETH = { id: 2, name: 'ETH', category: 'Public' };
const SECRET = { id: 3, name: 'SECRET', category: 'Private' };
const CHF = { name: 'CHF', sellable: true };
const USD = { name: 'USD', sellable: false };
const ACCOUNT = { id: 5, iban: 'CH01', active: true };
const QUOTE = {
  id: 815,
  amount: 0.001,
  asset: BTC,
  currency: CHF,
  estimatedAmount: 80,
  depositAddress: 'bcrt1qdeposit',
  isValid: true,
};
const ORDER = QUOTE as never;
const same = (asset: { name: string }, name: string) => asset.name === name;

beforeEach(() => {
  jest.clearAllMocks();
  mockKept = undefined;
  mockOpen = { token: 't' };
  mockSession = { account: 7 };
  mockLoggedIn = true;
  mockContextAccounts = [ACCOUNT];
  mockContextAccountsError = undefined;
  mockContextCurrencies = [CHF, USD];
  mockActiveWallet = 'Passkey';
  mockRowStatus = 'broadcast';
  mockRowCancellation = undefined;
  mockCanSend.mockReturnValue(true);
  mockUpdateAccount.mockResolvedValue(ACCOUNT);
  mockReceiveFor.mockResolvedValue(ORDER);
  mockSend.mockResolvedValue('txid');
  mockResubmit.mockResolvedValue('txid-2');
});

describe('the pure parts of a sell', () => {
  it('starts with an amount per asset', () => {
    expect(defaultSellAmount({ name: 'BTC' })).toBe('0.001');
    expect(defaultSellAmount({ name: 'ETH' })).toBe('0.1');
    expect(defaultSellAmount({ name: 'USDT' })).toBe('300');
  });

  it('offers public sellable assets and the asked one, within the filter', () => {
    const getAssets = jest.fn(() => [BTC, ETH, SECRET] as never[]);
    expect(offeredSellAssets(getAssets, ['Bitcoin' as never], undefined, undefined, same as never)).toEqual([BTC, ETH]);
    expect(getAssets).toHaveBeenCalledWith(['Bitcoin'], { sellable: true, comingSoon: false });
    expect(offeredSellAssets(getAssets, [], 'SECRET', 'BTC,SECRET', same as never)).toEqual([BTC, SECRET]);
    expect(filterSellAssets([BTC, ETH] as never[], undefined, same as never)).toEqual([BTC, ETH]);
    expect(filterSellAssets([BTC, ETH] as never[], '', same as never)).toEqual([BTC, ETH]);
  });

  it('reads a balance only where the answer names the asset, and blocks only a paying wallet above it', () => {
    const balances = [{ asset: BTC, amount: 0.01 }] as never[];
    expect(sellBalance(balances, BTC)).toBe(0.01);
    expect(sellBalance(balances, ETH)).toBeUndefined();
    expect(sellBalance(undefined, BTC)).toBeUndefined();
    expect(exceedsSellBalance({ asset: BTC, amount: 0.02 } as never, balances, true)).toBe(true);
    expect(exceedsSellBalance({ asset: BTC, amount: 0.02 } as never, balances, false)).toBe(false);
    expect(exceedsSellBalance({ asset: BTC, amount: 0.01 } as never, balances, true)).toBe(false);
    expect(exceedsSellBalance({ asset: ETH, amount: 5 } as never, balances, true)).toBe(false);
  });

  it.each([
    ['AmountTooLow', { kind: 'amount', error: 'AmountTooLow', limit: 0.0001 }],
    ['AmountTooHigh', { kind: 'amount', error: 'AmountTooHigh', limit: 10 }],
    ...[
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
      'TaxResidenceRequired',
    ].map((error) => [error, { kind: 'kyc', error }]),
    [undefined, undefined],
    ['SomethingNew', undefined],
  ])('reads the quote error %p', (error, expected) => {
    expect(sellQuoteProblem({ error, minVolume: 0.0001, maxVolume: 10 } as never)).toEqual(expected);
  });

  it.each([
    [{ statusCode: 401, message: 'Unauthorized' }, { kind: 'expired' }],
    // The quote refuses no KYC case by status or message: it names them in its error field (sellQuoteProblem).
    [
      { statusCode: 400, message: 'Ident data incomplete' },
      { kind: 'error', message: 'Ident data incomplete', unreachable: false },
    ],
    [
      { statusCode: 403, message: 'KycRequired' },
      { kind: 'error', message: 'KycRequired', unreachable: false },
    ],
    [
      { statusCode: 500, message: 'down' },
      { kind: 'error', message: 'down', unreachable: true },
    ],
    [{}, { kind: 'error', message: 'Unknown error', unreachable: true }],
    [
      { statusCode: 400, message: 'bad' },
      { kind: 'error', message: 'bad', unreachable: false },
    ],
  ])('reads the refusal %p', (error, expected) => {
    expect(sellQuoteFailure(error as never)).toEqual(expected);
  });

  it('asks the exact price only when the plain quote lets it', async () => {
    const receiveFor = jest.fn((info: { exactPrice?: boolean }) =>
      Promise.resolve({ exact: info.exactPrice } as never),
    );
    await expect(receiveSellQuote(receiveFor, { amount: 1 } as never, () => true)).resolves.toEqual({ exact: true });
    expect(receiveFor).toHaveBeenLastCalledWith({ amount: 1, exactPrice: true });
    receiveFor.mockClear();
    const plain = jest.fn(() => false);
    await expect(receiveSellQuote(receiveFor, { amount: 1 } as never, plain)).resolves.toBeUndefined();
    expect(receiveFor).toHaveBeenCalledTimes(1);
    expect(plain).toHaveBeenCalledWith({ exact: undefined });
  });
});

describe('useSellLists', () => {
  it('uses the app-wide accounts and currencies, and loads its own after Try again', async () => {
    mockGetAccounts.mockResolvedValue([ACCOUNT, { id: 6, iban: 'CH02', active: false }]);
    const { result } = renderHook(() => useSellLists(false));
    expect(result.current.usesOwnAccounts).toBe(false);
    expect(result.current.bankAccounts).toEqual([ACCOUNT]);
    expect(result.current.sellableCurrencies).toEqual([CHF]);
    expect(result.current.formLoadFailed).toBe(false);
    expect(mockGetAccounts).not.toHaveBeenCalled();
    expect(mockGetCurrencies).not.toHaveBeenCalled();
    act(() => result.current.reload());
    expect(result.current.usesOwnAccounts).toBe(true);
    await waitFor(() => expect(result.current.bankAccounts).toEqual([ACCOUNT]));
  });

  it('loads the accounts of the signed-in account itself, joins an added one once, and drops another account', async () => {
    mockGetAccounts.mockResolvedValue([ACCOUNT]);
    const { result, rerender } = renderHook(() => useSellLists(true));
    expect(result.current.bankAccounts).toBeUndefined();
    await waitFor(() => expect(result.current.bankAccounts).toEqual([ACCOUNT]));
    const added = { id: 9, iban: 'CH09', active: true };
    act(() => result.current.addAccount(added as never));
    act(() => result.current.addAccount(added as never));
    expect(result.current.bankAccounts).toEqual([ACCOUNT, added]);
    mockSession = { account: 'other' };
    mockGetAccounts.mockReturnValue(new Promise(() => undefined));
    rerender();
    expect(result.current.bankAccounts).toBeUndefined();
  });

  it('adds nothing before its own list is there, and loads nothing signed out', () => {
    mockLoggedIn = false;
    const { result } = renderHook(() => useSellLists(true));
    act(() => result.current.addAccount(ACCOUNT as never));
    expect(result.current.bankAccounts).toBeUndefined();
    expect(mockGetAccounts).not.toHaveBeenCalled();
  });

  it('says when its own accounts or the currencies could not be loaded, and loads them again on Try again', async () => {
    mockContextCurrencies = undefined;
    mockGetAccounts.mockRejectedValue(new Error('down'));
    mockGetCurrencies.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useSellLists(true));
    await waitFor(() => expect(result.current.formLoadFailed).toBe(true));
    mockGetCurrencies.mockResolvedValue([CHF]);
    mockGetAccounts.mockResolvedValue([ACCOUNT]);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.sellableCurrencies).toEqual([CHF]));
    await waitFor(() => expect(result.current.formLoadFailed).toBe(false));
    expect(result.current.bankAccounts).toEqual([ACCOUNT]);
  });

  it('says when only the currencies could not be loaded', async () => {
    mockContextCurrencies = undefined;
    mockGetCurrencies.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useSellLists(false));
    await waitFor(() => expect(result.current.formLoadFailed).toBe(true));
    expect(result.current.bankAccounts).toEqual([ACCOUNT]);
  });

  it('says when the app-wide accounts failed', () => {
    mockContextAccounts = undefined;
    mockContextAccountsError = new Error('down');
    const { result } = renderHook(() => useSellLists(false));
    expect(result.current.formLoadFailed).toBe(true);
  });

  it('drops answers that arrive after the screen closed', async () => {
    mockContextCurrencies = undefined;
    let accounts: (list: unknown[]) => void = () => undefined;
    let currencies: (list: unknown[]) => void = () => undefined;
    mockGetAccounts.mockReturnValue(new Promise((resolve) => (accounts = resolve)));
    mockGetCurrencies.mockReturnValue(new Promise((resolve) => (currencies = resolve)));
    const { result, unmount } = renderHook(() => useSellLists(true));
    unmount();
    await act(async () => {
      accounts([ACCOUNT]);
      currencies([CHF]);
    });
    expect(result.current.bankAccounts).toBeUndefined();

    let failAccounts: (error: unknown) => void = () => undefined;
    let failCurrencies: (error: unknown) => void = () => undefined;
    mockGetAccounts.mockReturnValue(new Promise((_, reject) => (failAccounts = reject)));
    mockGetCurrencies.mockReturnValue(new Promise((_, reject) => (failCurrencies = reject)));
    const second = renderHook(() => useSellLists(true));
    second.unmount();
    await act(async () => {
      failAccounts(new Error('late'));
      failCurrencies(new Error('late'));
    });
    expect(second.result.current.formLoadFailed).toBe(false);
  });
});

describe('useSellPayment', () => {
  function pay(wallet = true) {
    const setErrorMessage = jest.fn();
    const onBusy = jest.fn();
    const onRequote = jest.fn();
    const onQuoteFailed = jest.fn();
    const hook = renderHook(() =>
      useSellPayment({ wallet, onBusy, setErrorMessage, onRequote, onQuoteFailed, externalTransactionId: 'ext-1' }),
    );
    return { ...hook, setErrorMessage, onBusy, onRequote, onQuoteFailed };
  }

  it('asks the DFX API for the quote again at the confirmation and pays the newest order that holds', async () => {
    const newest = { ...QUOTE, id: 816 };
    mockReceiveFor.mockResolvedValue(newest);
    const { result, onRequote } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    expect(mockReceiveFor).toHaveBeenCalledWith({
      amount: 0.001,
      asset: BTC,
      currency: CHF,
      iban: 'CH01',
      externalTransactionId: 'ext-1',
      exactPrice: true,
    });
    expect(mockSend).toHaveBeenCalledWith(newest);
    expect(result.current.confirmedPaymentInfo).toBe(newest);
    expect(onRequote).not.toHaveBeenCalled();
  });

  it('asks by the payout the customer entered, never by the rounded amount of its quote', async () => {
    mockReceiveFor.mockResolvedValue({ ...QUOTE, id: 816 });
    const { result } = pay();
    await act(async () =>
      expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never, { targetAmount: 80 })).toBe('done'),
    );
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
    expect(mockReceiveFor.mock.calls[0][0]).toMatchObject({ targetAmount: 80, exactPrice: true });
    expect(mockReceiveFor.mock.calls[0][0]).not.toHaveProperty('amount');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('compares with what the page shows, not with the figures of its quote', async () => {
    const { result, onRequote } = pay();
    const shown = { ...shownSale(QUOTE, { account: 'CH01' }), amount: 0.002 };
    await act(async () =>
      expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never, { amount: 0.001 }, shown)).toBe(
        'requoted',
      ),
    );
    expect(onRequote).toHaveBeenCalledWith(ORDER, 'changed');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each(SALE_CHANGES)('signs nothing and hands over the new quote with %s, as %s', async (_name, kind, change) => {
    const newest = { ...QUOTE, id: 816, ...change(QUOTE) };
    mockReceiveFor.mockResolvedValue(newest);
    const { result, onRequote } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('requoted'));
    expect(onRequote).toHaveBeenCalledWith(newest, kind);
    expect(mockSend).not.toHaveBeenCalled();
    expect(result.current.isTxDone).toBe(false);
    expect(result.current.isProcessing).toBe(false);

    // The new quote is paid only after its own confirmation.
    mockReceiveFor.mockResolvedValue({ ...QUOTE, estimatedAmount: 79.99 });
    await act(async () =>
      expect(
        await result.current.pay({ ...QUOTE, estimatedAmount: 79.99 } as never, ACCOUNT as never, CHF as never),
      ).toBe('done'),
    );
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  // Confirming twice changes nothing: an order that pays out otherwise than chosen on the page is never paid.
  it.each([
    ['in another currency', { currency: { name: 'EUR' } }],
    ['to another account', { beneficiary: { iban: 'DE02' } }],
  ])('never pays an order that pays out %s than the one chosen, also when it is confirmed', async (_case, change) => {
    const order = { ...QUOTE, ...change };
    mockReceiveFor.mockResolvedValue(order);
    const { result, onRequote } = pay();
    for (let click = 0; click < 2; click += 1) {
      await act(async () =>
        expect(await result.current.pay(order as never, ACCOUNT as never, CHF as never)).toBe('requoted'),
      );
    }
    expect(onRequote).toHaveBeenCalledTimes(2);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('takes another spelling of the chosen IBAN for the same account', async () => {
    const order = { ...QUOTE, beneficiary: { iban: 'CH01' } };
    mockReceiveFor.mockResolvedValue({ ...order, beneficiary: { iban: 'ch 01' } });
    const { result } = pay();
    await act(async () =>
      expect(await result.current.pay(order as never, ACCOUNT as never, CHF as never)).toBe('done'),
    );
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the DFX API gives no quote at the confirmation, and hands over its error', async () => {
    const down = Object.assign(new Error('down'), { statusCode: 500 });
    mockReceiveFor.mockRejectedValue(down);
    const { result, setErrorMessage, onQuoteFailed } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(onQuoteFailed).toHaveBeenCalledWith(down);
    // No failure of the wallet's payment: none was started.
    expect(setErrorMessage).toHaveBeenLastCalledWith(undefined);
    expect(result.current.walletError).toBeUndefined();
    expect(result.current.isProcessing).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('pays the confirmed order of another wallet without asking for the quote again', async () => {
    mockActiveWallet = 'MetaMask';
    const { result } = pay(false);
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(mockReceiveFor).not.toHaveBeenCalled();
    expect(mockSend).toHaveBeenCalledWith(ORDER);
  });

  it.each([
    ['before the signature', {}],
    ['at the submit', { code: 'submit-refused' }],
  ])('says so when the prepared payment ended %s and pays anew on the next confirmation', async (_when, fields) => {
    mockSend.mockRejectedValueOnce({ ended: true, ...fields });
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(result.current.walletError).toBe(`screens/sell:${SALE_PREPARE_ENDED}`);
    expect(result.current.keptPayment).toBeUndefined();
    expect(mockSend).toHaveBeenCalledTimes(1);
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('keeps the payout currency, pays with the wallet and holds the way back meanwhile', async () => {
    let sent: (txId: string) => void = () => undefined;
    mockSend.mockReturnValue(new Promise((resolve) => (sent = resolve)));
    const { result, onBusy, unmount } = pay();
    let running: Promise<unknown> = Promise.resolve();
    await act(async () => {
      running = result.current.pay(ORDER, ACCOUNT as never, CHF as never);
    });
    expect(mockUpdateAccount).toHaveBeenCalledWith(5, { preferredCurrency: CHF });
    expect(mockSend).toHaveBeenCalledWith(ORDER);
    expect(result.current.isProcessing).toBe(true);
    expect(onBusy).toHaveBeenLastCalledWith(true);
    let outcome: unknown;
    await act(async () => {
      sent('txid');
      outcome = await running;
    });
    expect(outcome).toBe('done');
    expect(result.current.isTxDone).toBe(true);
    expect(result.current.sellTxId).toBe('txid');
    expect(result.current.confirmedPaymentInfo).toBe(ORDER);
    expect(onBusy).toHaveBeenLastCalledWith(false);
    unmount();
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  describe('of an EVM asset', () => {
    const EVM_ORDER = { ...(ORDER as object), asset: { ...ETH, blockchain: 'Ethereum' } } as never;
    const evmPay = jest.fn();
    const evmResubmit = jest.fn();
    const evmReceive = jest.fn();
    const route = { receive: evmReceive, pay: evmPay, resubmit: evmResubmit };
    const show = (evm?: typeof route) => {
      const setErrorMessage = jest.fn();
      const onRequote = jest.fn();
      const onQuoteFailed = jest.fn();
      return {
        ...renderHook(() => useSellPayment({ wallet: true, setErrorMessage, onRequote, onQuoteFailed, evm })),
        setErrorMessage,
        onRequote,
        onQuoteFailed,
      };
    };
    beforeEach(() => {
      evmPay.mockReset();
      evmReceive.mockReset().mockResolvedValue(EVM_ORDER);
    });

    // The DFX API binds an order to the address that asks for it: never the wallet's Bitcoin address for an EVM order.
    it('asks for the quote again with the EVM address of the wallet and pays the newest order that holds', async () => {
      const newest = { ...(EVM_ORDER as object), id: 816 };
      evmReceive.mockResolvedValue(newest);
      evmPay.mockResolvedValue('0xhash');
      const { result } = show(route);
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
      expect(evmReceive).toHaveBeenCalledTimes(1);
      expect(evmReceive.mock.calls[0][0]).toMatchObject({ amount: 0.001, iban: 'CH01', exactPrice: true });
      expect(mockReceiveFor).not.toHaveBeenCalled();
      expect(evmPay).toHaveBeenCalledWith(newest);
    });

    it.each([
      ['pays out less', { estimatedAmount: 79.99 }, 'changed'],
      ['names another asset at the same address', { asset: { ...ETH, id: 4, blockchain: 'Ethereum' } }, 'other'],
      ['names another address', { depositAddress: '0xother' }, 'other'],
      ['sells another amount', { amount: 0.002 }, 'changed'],
      ['names the asset on another network', { asset: { ...ETH, blockchain: 'Bitcoin' } }, 'other'],
      ['pays out in another currency', { currency: { name: 'EUR' }, estimatedAmount: 90 }, 'other'],
      ['pays out to another account', { beneficiary: { iban: 'DE02' }, estimatedAmount: 90 }, 'other'],
    ])('sends nothing when that quote %s', async (_case, change, answer) => {
      const newest = { ...(EVM_ORDER as object), ...change };
      evmReceive.mockResolvedValue(newest);
      const { result, onRequote } = show(route);
      await act(async () =>
        expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('requoted'),
      );
      expect(onRequote).toHaveBeenCalledWith(newest, answer);
      expect(evmPay).not.toHaveBeenCalled();
    });

    it('sends nothing when that quote cannot be asked for, and hands over the error', async () => {
      const refused = new Error('login refused');
      evmReceive.mockRejectedValue(refused);
      const { result, onQuoteFailed } = show(route);
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
      expect(onQuoteFailed).toHaveBeenCalledWith(refused);
      expect(evmPay).not.toHaveBeenCalled();
    });

    it('pays and submits again on the EVM side only, and Bitcoin as before', async () => {
      evmPay.mockRejectedValueOnce({ code: 'submit-unknown', retry: true });
      evmResubmit.mockResolvedValue('0xhash');
      const { result } = show(route);
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('kept'));
      expect(evmPay).toHaveBeenCalledWith(EVM_ORDER);
      const kept = result.current.keptPayment as never;
      await act(async () => expect(await result.current.resubmitKept(kept)).toBe('done'));
      expect(evmResubmit).toHaveBeenCalledWith({ code: 'submit-unknown', retry: true });
      expect(result.current.sellTxId).toBe('0xhash');
      expect(mockSend).not.toHaveBeenCalled();
      expect(mockResubmit).not.toHaveBeenCalled();
      // wallet-api's Bitcoin account is never asked for an EVM payment.
      expect(mockFollowed.txid).toBeUndefined();
      expect(result.current.sentPayment).toBeUndefined();

      await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
      expect(mockFollowed.txid).toBe('txid');
      expect(mockSend).toHaveBeenCalledWith(ORDER);
      expect(evmPay).toHaveBeenCalledTimes(1);
    });

    it('names why a payment failed before it was signed, and says so in general where it has no sentence', async () => {
      const shown = { text: 'The fee is paid in {{coin}}.', values: { coin: 'ETH' } };
      evmPay.mockRejectedValueOnce(new EvmSaleFailure(new Error('x'), 'InsufficientFundsForFee', shown));
      const { result, setErrorMessage } = show(route);
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
      expect(result.current.walletError).toBe('screens/home:The fee is paid in {{coin}}.');
      expect(result.current.keptPayment).toBeUndefined();

      evmPay.mockRejectedValueOnce(new EvmSaleFailure('no error', undefined));
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
      expect(result.current.walletError).toBeUndefined();
      expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${WALLET_SELL_FAILED}`);
    });

    it('asks to confirm the sale again when its prepared payment ended before the signature', async () => {
      const ended = new EvmSaleFailure(new Error('x'), 'PrepareExpired', { text: 'other' });
      evmPay.mockRejectedValueOnce(Object.assign(ended, { ended: true }));
      const { result } = show(route);
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
      expect(result.current.walletError).toBe(`screens/sell:${SALE_PREPARE_ENDED}`);
    });

    it('ends a kept payment whose outcome became known, as sold or as not sent', async () => {
      const keep = async () => {
        evmPay.mockRejectedValueOnce({ code: 'submit-unknown', retry: true });
        const view = show(route);
        await act(async () => void (await view.result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)));
        return { ...view, kept: view.result.current.keptPayment as never };
      };
      const sold = await keep();
      act(() => expect(sold.result.current.settleKept(sold.kept, { txId: '0xhash' })).toBe('done'));
      expect(sold.result.current).toMatchObject({ isTxDone: true, sellTxId: '0xhash', keptPayment: undefined });
      sold.unmount();

      const unsent = await keep();
      const failure = { code: 'submit-refused', text: 'Not sent.' };
      act(() => expect(unsent.result.current.settleKept(unsent.kept, { failure })).toBe('failed'));
      expect(unsent.result.current).toMatchObject({ isTxDone: false, keptPayment: undefined });
      expect(unsent.result.current.walletError).toBe('screens/home:Not sent.');
      unsent.unmount();

      // Try again settles the payment itself.
      const busy = await keep();
      let answer: (txId: string) => void = () => undefined;
      evmResubmit.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      let again: Promise<unknown> = Promise.resolve();
      act(() => void (again = busy.result.current.resubmitKept(busy.kept)));
      expect(busy.result.current.settleKept(busy.kept, { txId: '0xother' })).toBeUndefined();
      await act(async () => {
        answer('0xhash');
        await again;
      });
      expect(busy.result.current.sellTxId).toBe('0xhash');
    });

    it('sends nothing without the EVM side of the wallet', async () => {
      const { result, setErrorMessage } = show();
      await act(async () => expect(await result.current.pay(EVM_ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
      expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${WALLET_SELL_FAILED}`);
      expect(mockSend).not.toHaveBeenCalled();
      expect(result.current.isTxDone).toBe(false);
    });
  });

  it('works without a Back to hold', async () => {
    const { result } = renderHook(() =>
      useSellPayment({ wallet: false, setErrorMessage: jest.fn(), onRequote: jest.fn(), onQuoteFailed: jest.fn() }),
    );
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
  });

  it('sends nothing from a wallet that cannot pay on the wallet page', async () => {
    mockCanSend.mockReturnValue(false);
    const { result, setErrorMessage } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${WALLET_SELL_FAILED}`);
    expect(mockSend).not.toHaveBeenCalled();
    expect(result.current.isTxDone).toBe(false);
  });

  it('hands the order off to an integrator without a wallet, and confirms a manual transfer elsewhere', async () => {
    mockActiveWallet = undefined;
    const { result } = pay(false);
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('handoff'));
    expect(mockHandOff).toHaveBeenCalledWith({ type: 'sell', isComplete: false, sell: ORDER });
    expect(result.current.isTxDone).toBe(false);

    mockActiveWallet = 'MetaMask';
    mockCanSend.mockReturnValue(false);
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(mockSend).not.toHaveBeenCalled();
    expect(result.current.isTxDone).toBe(true);
    expect(result.current.sellTxId).toBeUndefined();
  });

  it('stays on the form when the customer refused in the wallet', async () => {
    mockSend.mockRejectedValue({ code: 4001 });
    const { result, setErrorMessage } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(setErrorMessage).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(undefined);
    expect(result.current.walletError).toBeUndefined();
  });

  it.each([true, false])('asks for the wallet to be chosen again (wallet page %p)', async (wallet) => {
    mockSend.mockRejectedValue(new WalletChoiceRequiredError());
    const { result, setErrorMessage } = pay(wallet);
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(result.current.walletError).toBe('general/errors:Choose your wallet.');
    expect(setErrorMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps a signed payment wallet-api allows again, and names a final refusal', async () => {
    mockSend.mockRejectedValueOnce({ code: 'submit-unknown', retry: true });
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('kept'));
    expect(result.current.keptPayment).toEqual({
      failure: { code: 'submit-unknown', retry: true },
      paymentInfo: ORDER,
      iban: 'CH01',
    });
    expect(mockKeep).toHaveBeenCalledWith({ token: 't' }, result.current.keptPayment);

    mockSend.mockRejectedValueOnce({ code: 'submit-refused', text: 'refused for good' });
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(result.current.walletError).toBe('screens/home:refused for good');

    // Without an account the payout currency cannot be kept: nothing is sent.
    await act(async () => expect(await result.current.pay(ORDER, undefined, CHF as never)).toBe('failed'));
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  // Review 2 at 289a2d3b: the transaction of a kept payment is known, so it is followed from the moment it is kept. The
  // double of the hook names every transaction it is asked for at once, as wallet-api does for a payment it took.
  it('follows the prepared transaction of a kept payment and shows the sale as paid once wallet-api names it', async () => {
    const failure = { code: 'submit-unknown', retry: true, prepared: { prepare: { txid: 'txid-9' } } };
    mockSend.mockRejectedValueOnce(failure);
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('kept'));

    expect(result.current.keptPayment).toBeUndefined();
    expect(result.current.isTxDone).toBe(true);
    expect(result.current.sellTxId).toBe('txid-9');
    expect(result.current.confirmedPaymentInfo).toBe(ORDER);
    expect(mockFollowed.txid).toBe('txid-9');
    expect(mockResubmit).not.toHaveBeenCalled();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  // Review 2 at b82aa665: the row that ends a lost submit can say that the payment is being or was cancelled. The hook
  // passes that row on, so that the page shows the cancellation instead of a success (saleCancellationTitle).
  it.each([
    ['replaced', 'cancelled'],
    ['broadcast', 'cancelled'],
    ['broadcast', 'pending'],
  ])('passes the cancellation of a lost submit on (row %s, cancellation %s)', async (status, state) => {
    mockRowStatus = status;
    mockRowCancellation = { state };
    mockSend.mockRejectedValueOnce({ code: 'submit-unknown', retry: true, prepared: { prepare: { txid: 'txid-9' } } });
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('kept'));

    expect(result.current.keptPayment).toBeUndefined();
    expect(result.current.sellTxId).toBe('txid-9');
    expect(mockFollowed.txid).toBe('txid-9');
    expect(result.current.sentPayment).toEqual({ txid: 'txid-9', status, cancellation: { state } });
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('follows no transaction for a kept refusal, whose outcome is known', async () => {
    mockSend.mockRejectedValueOnce({ code: 'submit-refused', retry: true, prepared: { prepare: { txid: 'txid-9' } } });
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('kept'));
    expect(mockFollowed.txid).toBeUndefined();
    expect(result.current.keptPayment).toBeDefined();
    expect(result.current.isTxDone).toBe(false);
  });

  it('offers the manual transfer for a final refusal and an unknown failure on the app page', async () => {
    mockSend.mockRejectedValueOnce({ code: 'submit-refused' }).mockRejectedValueOnce(new Error('x'));
    const { result, setErrorMessage } = pay(false);
    await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${SELL_FAILED_MANUAL}`);
    await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${SELL_FAILED_MANUAL}`);
    expect(result.current.walletError).toBeUndefined();
  });

  // wallet-api says that the payment is out already: never the manual transfer, which would pay the order twice.
  it.each<[string, boolean, object]>([
    ['before the signature on the wallet page', true, {}],
    ['before the signature on the app page', false, {}],
    ['at the submit on the wallet page', true, { code: 'submit-refused' }],
    ['at the submit on the app page', false, { code: 'submit-refused' }],
  ])('says that the payment of the order is out already, %s', async (_when, wallet, fields) => {
    mockSend.mockRejectedValueOnce({ out: true, text: 'already submitted', ...fields });
    const { result, setErrorMessage } = pay(wallet);
    expect(result.current.alreadyOut).toBe(false);
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(result.current.walletError).toBe('screens/home:already submitted');
    expect(result.current.alreadyOut).toBe(true);
    expect(result.current.keptPayment).toBeUndefined();
    expect(setErrorMessage).toHaveBeenCalledTimes(1);
    expect(setErrorMessage).toHaveBeenCalledWith(undefined);
    // A new quote or amount clears the sentence, and with it the state.
    act(() => result.current.setWalletError(undefined));
    expect(result.current.alreadyOut).toBe(false);
  });

  // Back clears the sentence and Continue takes the same offer to the review again: it must not pay twice.
  it('pays no order again whose payment is out already, by none of its quotes, and still pays a new sale', async () => {
    const newest = { ...QUOTE, id: 816 };
    mockReceiveFor.mockResolvedValue(newest);
    mockSend.mockRejectedValueOnce({ out: true, text: 'already submitted' });
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(mockSend).toHaveBeenCalledTimes(1);
    mockReceiveFor.mockClear();

    // The confirmed quote and the one that was paid.
    for (const order of [ORDER, newest]) {
      act(() => result.current.setWalletError(undefined));
      expect(result.current.alreadyOut).toBe(false);
      await act(async () =>
        expect(await result.current.pay(order as never, ACCOUNT as never, CHF as never)).toBe('failed'),
      );
      expect(result.current.walletError).toBe('screens/home:already submitted');
      expect(result.current.alreadyOut).toBe(true);
      expect(result.current.isProcessing).toBe(false);
    }
    expect(mockReceiveFor).not.toHaveBeenCalled();

    // The DFX API answers a new offer with the order that is out.
    const next = { ...QUOTE, id: 900 };
    mockReceiveFor.mockResolvedValueOnce(newest);
    await act(async () =>
      expect(await result.current.pay(next as never, ACCOUNT as never, CHF as never)).toBe('failed'),
    );
    expect(result.current.alreadyOut).toBe(true);
    expect(mockSend).toHaveBeenCalledTimes(1);

    mockReceiveFor.mockResolvedValueOnce({ ...QUOTE, id: 901 });
    await act(async () => expect(await result.current.pay(next as never, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('pays no order again whose kept payment turned out to be out already', async () => {
    mockReceiveFor.mockResolvedValue({ ...QUOTE, id: 816 });
    mockSend.mockRejectedValueOnce({ code: 'submit-unknown', retry: true });
    mockResubmit.mockRejectedValueOnce({ code: 'submit-refused', out: true, text: 'sped up' });
    const { result } = pay();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('kept'));
    const kept = result.current.keptPayment as never;
    await act(async () => expect(await result.current.resubmitKept(kept)).toBe('failed'));
    act(() => result.current.setWalletError(undefined));
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('failed'));
    expect(result.current.walletError).toBe('screens/home:sped up');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it("names wallet-api's sentence, the code's text or the general failure of a payment that sent nothing", async () => {
    mockSend
      .mockRejectedValueOnce({ refusal: { userMessage: 'Your balance is not enough.' } })
      .mockRejectedValueOnce({ known: 'Open your passkey wallet first.' })
      .mockRejectedValueOnce(new Error('x'));
    const { result, setErrorMessage } = pay();
    await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
    expect(result.current.walletError).toBe('screens/home:Your balance is not enough.');
    await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
    expect(result.current.walletError).toBe('screens/home:Open your passkey wallet first.');
    await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${WALLET_SELL_FAILED}`);
    act(() => result.current.setWalletError('x'));
    expect(result.current.walletError).toBe('x');
    act(() => result.current.setWalletError(undefined));
    expect(result.current.walletError).toBeUndefined();
  });

  it('restores a kept payment of the open session and submits exactly it again, once at a time', async () => {
    const kept = { failure: { code: 'submit-unknown' }, paymentInfo: ORDER, iban: 'CH01' };
    mockKept = kept;
    let finish: (txid: string) => void = () => undefined;
    mockResubmit.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const { result, onBusy } = pay();
    expect(result.current.keptPayment).toBe(kept);
    expect(onBusy).toHaveBeenCalledWith(true);
    let first: Promise<unknown> = Promise.resolve();
    let second: unknown;
    await act(async () => {
      first = result.current.resubmitKept(kept);
      second = await result.current.resubmitKept(kept);
    });
    expect(second).toBeUndefined();
    await act(async () => {
      finish('txid-3');
      expect(await first).toBe('done');
    });
    expect(mockResubmit).toHaveBeenCalledTimes(1);
    expect(mockResubmit).toHaveBeenCalledWith(kept.failure);
    expect(mockDrop).toHaveBeenCalled();
    expect(result.current.keptPayment).toBeUndefined();
    expect(result.current.sellTxId).toBe('txid-3');
    expect(result.current.confirmedPaymentInfo).toBe(ORDER);
    expect(result.current.isTxDone).toBe(true);
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it('keeps the payment after a resubmit without an answer or one wallet-api allows again, and drops a final refusal', async () => {
    const kept = { failure: { code: 'submit-unknown' }, paymentInfo: ORDER, iban: 'CH01' };
    mockKept = kept;
    mockResubmit
      .mockRejectedValueOnce(new Error('in flight'))
      .mockRejectedValueOnce({ code: 'submit-unknown', retry: true })
      .mockRejectedValueOnce({ code: 'submit-refused', text: 'gone' });
    const { result } = pay();
    await act(async () => expect(await result.current.resubmitKept(kept)).toBe('kept'));
    expect(result.current.keptError).toBe(`screens/sell:${WALLET_SELL_FAILED}`);
    expect(result.current.keptPayment).toBe(kept);
    await act(async () => expect(await result.current.resubmitKept(kept)).toBe('kept'));
    expect(result.current.keptError).toBeUndefined();
    expect(result.current.keptPayment?.failure).toEqual({ code: 'submit-unknown', retry: true });
    await act(async () => expect(await result.current.resubmitKept(kept)).toBe('failed'));
    expect(result.current.keptPayment).toBeUndefined();
    expect(result.current.walletError).toBe('screens/home:gone');
  });

  // The order of events: the submit got no answer and wallet-api had queued the payment; it was sped up and the faster
  // version is in a block, so DFX is paid. Try again asks wallet-api, which answers 409 PaymentSpedUp (from the outcome
  // after a refused confirmation, or from the repeated submit). With the wallet's real retry (retryKeptPayment; only
  // the package's sender is scripted) the sale ends as paid: it is never shown as refused, and never free for a second
  // transfer.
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
    const lost = (refusal?: unknown) => ({
      code: 'submit-unknown',
      retry: true,
      prepared: { prepare: { prepareId: 'p-1', txid: OWN } },
      signed: {},
      ...(refusal === undefined ? {} : { refusal }),
    });
    const senders = {
      outcome: {
        failure: lost({ code: 'TransactionConfirmationInvalid' }),
        submit: () => Promise.reject(new Error('not submitted again')),
        outcome: () => Promise.reject(paid),
      },
      submit: {
        failure: lost(),
        submit: () =>
          Promise.reject({ code: 'submit-refused', refusal: { code: 'PaymentSpedUp', retryable: false }, cause: paid }),
        outcome: () => Promise.reject(new Error('not asked')),
      },
    };

    it.each([
      ['outcome', true],
      ['outcome', false],
      ['submit', true],
      ['submit', false],
    ] as const)('ends the sale as paid when the %s names it (wallet page %p)', async (way, wallet) => {
      const { retryKeptPayment } = jest.requireActual('../components/home/wallet/passkey-submit');
      const { failure, ...sender } = senders[way];
      const kept = { failure, paymentInfo: ORDER, iban: 'CH01' };
      mockKept = kept;
      mockResubmit.mockImplementationOnce(async (again: unknown) => (await retryKeptPayment(sender, again)).txid);
      const { result, setErrorMessage } = pay(wallet);
      await act(async () => expect(await result.current.resubmitKept(kept)).toBe('done'));

      expect(result.current.sellTxId).toBe(FASTER);
      expect(result.current.isTxDone).toBe(true);
      expect(result.current.confirmedPaymentInfo).toBe(ORDER);
      expect(result.current.keptPayment).toBeUndefined();
      expect(result.current.walletError).toBeUndefined();
      expect(result.current.keptError).toBeUndefined();
      expect(setErrorMessage).not.toHaveBeenCalledWith(`screens/sell:${SELL_FAILED_MANUAL}`);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  it('offers the manual transfer for a resubmit wallet-api refused for good on the app page', async () => {
    const kept = { failure: { code: 'submit-unknown' }, paymentInfo: ORDER, iban: 'CH01' };
    mockKept = kept;
    mockResubmit.mockRejectedValueOnce({ code: 'submit-refused', text: 'gone' });
    const { result, setErrorMessage } = pay(false);
    await act(async () => expect(await result.current.resubmitKept(kept)).toBe('failed'));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${SELL_FAILED_MANUAL}`);
    expect(result.current.walletError).toBeUndefined();
  });

  it('keeps a sale done when the network refuses its payment after the submit, and follows only a passkey payment', async () => {
    const { result, rerender } = pay();
    expect(mockFollowed.txid).toBeUndefined();
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(mockFollowed.txid).toBe('txid');
    expect(result.current.sentPayment).toEqual({ txid: 'txid', status: 'broadcast' });
    mockRowStatus = 'rejected';
    rerender();
    expect(result.current.sentPayment).toEqual({ txid: 'txid', status: 'rejected' });
    expect(result.current.isTxDone).toBe(true);
    expect(result.current.confirmedPaymentInfo).toBe(ORDER);
    expect(result.current.sellTxId).toBe('txid');
    expect(result.current.walletError).toBeUndefined();

    mockActiveWallet = 'MetaMask';
    const other = pay(false);
    await act(async () => expect(await other.result.current.pay(ORDER, ACCOUNT as never, CHF as never)).toBe('done'));
    expect(other.result.current.sellTxId).toBe('txid');
    expect(mockFollowed.txid).toBeUndefined();
  });

  it('keeps no payment in a session store that is gone', async () => {
    mockOpen = undefined;
    mockSend.mockRejectedValueOnce({ code: 'submit-unknown', retry: true });
    const { result } = pay();
    await act(async () => void (await result.current.pay(ORDER, ACCOUNT as never, CHF as never)));
    expect(mockKeep).not.toHaveBeenCalled();
    expect(mockDrop).toHaveBeenCalledWith(undefined);
    expect(result.current.keptPayment).toBeDefined();
  });
});
