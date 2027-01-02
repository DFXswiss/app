import { act, renderHook } from '@testing-library/react';

const mockReceiveFor = jest.fn();
const mockGetAssets = jest.fn();
const mockGetBalances = jest.fn();
const mockLists = jest.fn();
let mockAssetsLoading = false;
let mockAssetMap = new Map<string, unknown>([['x', {}]]);
let mockPrefCurrency: { name: string } | undefined;
let mockParamIban: string | undefined;
let mockSession: { account?: number } | undefined;
let mockSessionUser: { kyc: { level: number }; mail?: string; capabilities?: unknown } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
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
  useAsset: () => ({ isSameAsset: (asset: { name: string }, name: string) => asset.name === name }),
  useAssetContext: () => ({ assets: mockAssetMap, assetsLoading: mockAssetsLoading, getAssets: mockGetAssets }),
  useAuthContext: () => ({ session: mockSession }),
  useBankAccount: () => ({
    getAccount: (list: { iban: string }[], iban: string) => list.find((item) => item.iban === iban),
  }),
  useFiat: () => ({
    getCurrency: (list: { name: string }[], name?: string) => list.find((item) => item.name === name),
    getDefaultCurrency: (list: { name: string }[]) => list[0],
  }),
  useSell: () => ({ receiveFor: mockReceiveFor }),
}));

jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => ({ currency: mockPrefCurrency }) }));
jest.mock('../contexts/session-user.context', () => ({ useSessionUser: () => ({ user: mockSessionUser }) }));
jest.mock('../contexts/wallet.context', () => ({ useWalletContext: () => ({}) }));
jest.mock('../contexts/app-handling.context', () => ({ useAppHandlingContext: () => ({}) }));
jest.mock('../hooks/app-params.hook', () => ({ useAppParams: () => ({ bankAccount: mockParamIban }) }));
jest.mock('../hooks/tx-helper.hook', () => ({ useTxHelper: () => ({ getBalances: mockGetBalances }) }));
jest.mock('../hooks/sell-shared.hook', () => ({
  ...jest.requireActual('../hooks/sell-shared.hook'),
  useSellLists: (...args: unknown[]) => mockLists(...args),
}));

import {
  judgeSellAnswer,
  SELL_OFFER_INVALID,
  SELL_OFFER_MISMATCH,
  SELL_QUOTE_DEBOUNCE_MS,
  SELL_QUOTE_TIMED_OUT,
  SELL_QUOTE_TIMEOUT_MS,
  useWalletSellQuote,
} from '../components/home/wallet-sell/wallet-sell-quote.hook';
import { EvmLoginError } from '../components/home/wallet-trade-kit/evm-orders.hook';

const CHF = { name: 'CHF', sellable: true };
const EUR = { name: 'EUR', sellable: true };
const BTC = { id: 334, name: 'BTC', uniqueName: 'BitcoinRegtest/BTC', category: 'Public' };
const PRIVATE = { id: 9, name: 'P', uniqueName: 'BitcoinRegtest/P', category: 'Private' };
const MAIN = { id: 1, iban: 'CH0000000000000000001', default: false, active: true, preferredCurrency: EUR };
const OTHER = { id: 2, iban: 'CH0000000000000000002', default: false, active: true };
const ADDED = { id: 3, iban: 'CH0000000000000000003', default: false, active: true };

function sale(overrides: Record<string, unknown> = {}) {
  return {
    id: 815,
    amount: 0.001,
    asset: BTC,
    currency: CHF,
    estimatedAmount: 84.95,
    minVolume: 0.0001,
    maxVolume: 10,
    isValid: true,
    ...overrides,
  };
}

function lists(overrides: Record<string, unknown> = {}) {
  return {
    bankAccounts: [MAIN],
    sellableCurrencies: [CHF, EUR],
    formLoadFailed: false,
    usesOwnAccounts: true,
    reload: jest.fn(),
    addAccount: jest.fn(),
    ...overrides,
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(SELL_QUOTE_DEBOUNCE_MS);
  });
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAssetsLoading = false;
  mockAssetMap = new Map<string, unknown>([['x', {}]]);
  mockPrefCurrency = undefined;
  mockParamIban = undefined;
  mockSession = { account: 7 };
  mockSessionUser = undefined;
  mockGetAssets.mockReturnValue([BTC, PRIVATE]);
  mockGetBalances.mockResolvedValue([{ asset: BTC, amount: 0.0123 }]);
  mockLists.mockReturnValue(lists());
  mockReceiveFor.mockImplementation((data: { exactPrice?: boolean; amount: number; currency: unknown }) =>
    Promise.resolve(sale({ amount: data.amount, currency: data.currency, exactPrice: data.exactPrice === true })),
  );
});

afterEach(() => {
  jest.useRealTimers();
});

describe('judgeSellAnswer', () => {
  it.each([
    [sale({ error: 'AmountTooLow' }), { kind: 'amount', error: 'AmountTooLow', limit: 0.0001 }],
    [sale({ error: 'AmountTooHigh' }), { kind: 'amount', error: 'AmountTooHigh', limit: 10 }],
    [sale({ error: 'KycRequired', isValid: false }), { kind: 'kyc', error: 'KycRequired' }],
    [sale({ amount: 0.00001 }), { kind: 'amount', error: 'AmountTooLow', limit: 0.0001 }],
    [sale({ amount: 11 }), { kind: 'amount', error: 'AmountTooHigh', limit: 10 }],
    // an invalid answer the page has no sentence for gets the general one, never the API's code
    [sale({ isValid: false, error: 'AssetNotSellable' }), { kind: 'error', message: SELL_OFFER_INVALID }],
    [sale({ isValid: false }), { kind: 'error', message: SELL_OFFER_INVALID }],
  ])('refuses %p', (answer, expected) => {
    expect(judgeSellAnswer(answer as never, (answer as { amount: number }).amount)).toMatchObject(expected);
  });

  it('refuses an answer of a higher amount than the one entered or of none, and passes a good one', () => {
    for (const answer of [sale(), sale({ amount: 0, minVolume: 0 })]) {
      expect(judgeSellAnswer(answer as never, 0.0005)).toEqual({
        kind: 'error',
        message: SELL_OFFER_MISMATCH,
        unreachable: false,
      });
    }
    expect(judgeSellAnswer(sale() as never, 0.001)).toBeUndefined();
  });

  it('names the amount DFX rounded down to, in full and never in exponent form', () => {
    expect(judgeSellAnswer(sale({ amount: 0.12345 }) as never, 0.12345678)).toEqual({
      kind: 'rounded',
      amount: '0.12345',
    });
    const small = sale({ amount: 1e-7, minVolume: 0 });
    expect(judgeSellAnswer(small as never, 1.1e-7)).toEqual({ kind: 'rounded', amount: '0.0000001' });
    // What stands before a sale of the rounded amount comes first.
    expect(judgeSellAnswer(sale({ amount: 0.00001 }) as never, 0.000010001)).toMatchObject({ kind: 'amount' });
  });
});

describe('useWalletSellQuote with the EVM side of the wallet', () => {
  const CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
  const DEPOSIT = '0x1111111111111111111111111111111111111111';
  const COIN = { ...BTC, blockchain: 'Bitcoin', uniqueName: 'Bitcoin/BTC' };
  const USDC = {
    id: 2,
    name: 'USDC',
    uniqueName: 'Ethereum/USDC',
    category: 'Public',
    blockchain: 'Ethereum',
    type: 'Token',
    chainId: CONTRACT,
    decimals: 6,
  };
  const BROKEN = { ...USDC, id: 3, uniqueName: 'Ethereum/X', name: 'X', chainId: undefined };
  const receiveSell = jest.fn();
  const spendable = jest.fn();
  const check = jest.fn();
  // The registry may spell a contract in another case than DFX, and name an asset DFX does not sell.
  const sent = [
    { network: 'Ethereum', contract: null },
    { network: 'Ethereum', contract: CONTRACT.toLowerCase() },
  ];
  const evm = {
    networks: ['Ethereum'],
    address: '0xown',
    payments: { assets: sent, spendable },
    receiveSell,
    check,
  };
  const show = (side: unknown = evm) => renderHook(() => useWalletSellQuote('Bitcoin' as never, false, side as never));
  const answer = (overrides: Record<string, unknown> = {}) =>
    sale({ asset: USDC, blockchain: 'Ethereum', depositAddress: DEPOSIT, maxVolume: 10000, ...overrides });

  beforeEach(() => {
    receiveSell.mockReset();
    spendable.mockReset();
    spendable.mockResolvedValue({ amount: '500.25', feeCoinMissing: false });
    check.mockReset();
    check.mockResolvedValue('payable');
    mockGetAssets.mockImplementation((chains: string[]) => (chains[0] === 'Bitcoin' ? [COIN] : [USDC, BROKEN]));
    receiveSell.mockImplementation((data: { amount: number }) => Promise.resolve(answer({ amount: data.amount })));
  });

  it('offers the assets the wallet can pay, with their own balance, decimals and way of the quote', async () => {
    const { result } = show();
    expect(result.current.assets).toEqual([COIN, USDC]);
    await settle();
    expect(receiveSell).not.toHaveBeenCalled();
    act(() => result.current.setAmount('0.002'));
    mockReceiveFor.mockClear();

    act(() => result.current.setAsset('Ethereum/USDC'));
    // The amount typed for Bitcoin is none of this asset, and neither is its balance.
    expect(result.current.amount).toBe('300');
    expect(result.current.balanceLoading).toBe(true);
    expect(result.current.balance).toBeUndefined();
    await settle();
    expect(spendable).toHaveBeenCalledWith({ network: 'Ethereum', contract: CONTRACT });
    expect(result.current).toMatchObject({ balance: 500.25, balanceLoading: false, feeCoinMissing: false });
    expect(mockReceiveFor).not.toHaveBeenCalled();
    expect(receiveSell).toHaveBeenCalledTimes(2);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, sell: { asset: USDC } });

    act(() => result.current.setAmount('1.1234567'));
    expect(result.current.amount).toBe('300');
    act(() => result.current.setAmount('1.123456'));
    expect(result.current.amount).toBe('1.123456');
  });

  it.each([
    ['the family is off', { ...evm, networks: [], payments: undefined }],
    ['the wallet cannot pay on it yet', { ...evm, payments: undefined }],
    ['wallet-api lets it send none of them', { ...evm, payments: { assets: [sent[0]], spendable } }],
    ['the network of its asset is another one', { ...evm, payments: { assets: [{ ...sent[1], network: 'Base' }] } }],
  ])('is the sale of Bitcoin alone while %s', (_name, side) => {
    const { result } = show(side);
    expect(result.current.assets).toEqual([COIN]);
  });

  it('says when the coin for the network fee is missing, and knows no balance without an answer', async () => {
    spendable.mockResolvedValue({ amount: '500', feeCoinMissing: true });
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current.feeCoinMissing).toBe(true);
    act(() => result.current.setAsset('Bitcoin/BTC'));
    expect(result.current.feeCoinMissing).toBe(false);
    await settle();

    for (const none of [() => Promise.resolve(undefined), () => Promise.reject(new Error('down'))]) {
      spendable.mockImplementation(none);
      act(() => result.current.setAsset('Ethereum/USDC'));
      await settle();
      expect(result.current).toMatchObject({ balance: undefined, balanceLoading: false, feeCoinMissing: false });
      act(() => result.current.setAsset('Bitcoin/BTC'));
      await settle();
    }
  });

  it('offers the amount DFX rounded to, and refuses an order the wallet must not pay', async () => {
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    act(() => result.current.setAmount('123.4567'));
    receiveSell.mockResolvedValue(answer({ amount: 123.45 }));
    await settle();
    expect(result.current.state).toEqual({ kind: 'rounded', amount: '123.45' });

    receiveSell.mockResolvedValue(answer({ amount: 124 }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', message: SELL_OFFER_MISMATCH });

    receiveSell.mockResolvedValue(answer({ amount: 123.4567, depositAddress: 'bc1qdeposit' }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', message: SELL_OFFER_INVALID });
  });

  it.each([
    'taken',
    'denied',
    'session',
    'merged',
    'busy',
    'signature',
    'country',
    'blocked',
    'failed',
    'refused',
  ] as const)('says when the EVM address could not be used (%s)', async (fault) => {
    receiveSell.mockRejectedValue(new EvmLoginError(fault));
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'evmLogin', fault });
  });

  it('knows the network fee of an EVM sale only once the wallet answered, and asks it again', async () => {
    const answered = deferred<{ amount: string; feeCoinMissing: boolean } | undefined>();
    spendable.mockReturnValue(answered.promise);
    const { result } = show();
    // Bitcoin pays its fee from itself.
    expect(result.current.feeCheck).toBe('known');
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
    expect(result.current.feeCheck).toBe('pending');
    await act(async () => answered.resolve(undefined));
    expect(result.current.feeCheck).toBe('unknown');

    const again = deferred<{ amount: string; feeCoinMissing: boolean }>();
    spendable.mockReturnValue(again.promise);
    act(() => result.current.retryFeeCheck());
    expect(result.current.feeCheck).toBe('pending');
    await act(async () => again.resolve({ amount: '500', feeCoinMissing: true }));
    expect(result.current).toMatchObject({ feeCheck: 'known', feeCoinMissing: true, balance: 500 });
  });

  // The fee depends on the amount and the deposit address, so only the final offer can be checked.
  it('checks the network fee once for every final offer, as exactly its payment, and keeps the balance shown', async () => {
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ amount: 300, depositAddress: DEPOSIT }), USDC, 300);
    expect(result.current.feeCheck).toBe('known');

    const again = deferred<string>();
    check.mockReturnValue(again.promise);
    act(() => result.current.setAmount('2'));
    act(() => result.current.setAmount('20'));
    expect(check).toHaveBeenCalledTimes(1);
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 20 }), USDC, 20);
    expect(result.current).toMatchObject({ feeCheck: 'pending', feeCoinMissing: false, balance: 500.25 });
    await act(async () => again.resolve('feeCoinMissing'));
    expect(result.current).toMatchObject({ feeCheck: 'known', feeCoinMissing: true, balance: 500.25 });

    // Without an amount there is no offer, and nothing is checked.
    act(() => result.current.setAmount(''));
    await settle();
    expect(result.current).toMatchObject({ feeCheck: 'known', feeCoinMissing: false });
    expect(check).toHaveBeenCalledTimes(2);
    expect(spendable).toHaveBeenCalledTimes(1);
  });

  it('says when an earlier payment is open or the fee could not be checked, and checks the same offer again', async () => {
    check.mockResolvedValueOnce('open');
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current.feeCheck).toBe('open');
    check.mockRejectedValueOnce(new Error('down'));
    act(() => result.current.retryFeeCheck());
    expect(result.current.feeCheck).toBe('pending');
    await settle();
    expect(result.current.feeCheck).toBe('unknown');
    act(() => result.current.retryFeeCheck());
    await settle();
    expect(result.current.feeCheck).toBe('known');
    expect(check).toHaveBeenCalledTimes(3);
    expect(receiveSell).toHaveBeenCalledTimes(2);
  });

  it.each(['answer', 'failure'])('drops the late %s of the check of an earlier offer', async (kind) => {
    const first = deferred<string>();
    check.mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => undefined));
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    act(() => result.current.setAmount('20'));
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    await act(async () => (kind === 'answer' ? first.resolve('open') : first.reject(new Error('down'))));
    expect(result.current.feeCheck).toBe('pending');
  });

  it('checks nothing while the coin is missing anyway, and never for Bitcoin', async () => {
    spendable.mockResolvedValue({ amount: '500', feeCoinMissing: true });
    const { result } = show();
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current).toMatchObject({ feeCheck: 'known', feeCoinMissing: true });
    expect(check).not.toHaveBeenCalled();
  });

  it('waits on where a newer request made the check pointless', async () => {
    check.mockResolvedValue(undefined);
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current.feeCheck).toBe('pending');
  });

  it('asks for the network fee again on the return to an asset, never with the answer of the visit before', async () => {
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(result.current.feeCheck).toBe('known');

    // Bitcoin's own balance has not answered when the customer returns.
    mockGetBalances.mockReturnValue(new Promise(() => undefined));
    act(() => result.current.setAsset('Bitcoin/BTC'));
    expect(result.current.feeCheck).toBe('known');
    const again = deferred<{ amount: string; feeCoinMissing: boolean }>();
    spendable.mockReturnValue(again.promise);
    act(() => result.current.setAsset('Ethereum/USDC'));
    expect(result.current).toMatchObject({ feeCheck: 'pending', balanceLoading: true });
    await act(async () => again.resolve({ amount: '1', feeCoinMissing: true }));
    expect(result.current).toMatchObject({ feeCheck: 'known', feeCoinMissing: true });
    expect(spendable).toHaveBeenCalledTimes(2);
  });

  // An asset of 18 decimals: only the precision of a number can refuse these amounts, never the asset's own limit.
  it.each([
    ['999999999.99999999', '999999999.9999999', 1000000000],
    // The first integer a number cannot hold, and the last one before it.
    ['9007199254740993', '9007199254740992', 9007199254740992],
  ])('quotes no amount a number would change (%s), and the one beside it', async (lossy, exact, rounded) => {
    const ETH = {
      ...USDC,
      id: 4,
      name: 'ETH',
      uniqueName: 'Ethereum/ETH',
      type: 'Coin',
      chainId: undefined,
      decimals: 18,
    };
    mockGetAssets.mockImplementation((chains: string[]) => (chains[0] === 'Bitcoin' ? [COIN] : [ETH]));
    expect(Number(lossy)).toBe(rounded);
    spendable.mockResolvedValue(undefined);
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/ETH'));
    act(() => result.current.setAmount('1'));
    act(() => result.current.setAmount(lossy));
    expect(result.current.amount).toBe('1');
    await settle();
    expect(receiveSell).toHaveBeenCalledWith(expect.objectContaining({ amount: 1 }));
    expect(receiveSell).not.toHaveBeenCalledWith(expect.objectContaining({ amount: rounded }));

    act(() => result.current.setAmount(exact));
    expect(result.current.amount).toBe(exact);
    await settle();
    expect(receiveSell).toHaveBeenCalledWith(expect.objectContaining({ amount: Number(exact) }));
  });
});

describe('useWalletSellQuote', () => {
  it('offers the public sellable asset of the chain with its default amount, the balance and the account', async () => {
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    expect(mockGetAssets).toHaveBeenCalledWith(['BitcoinRegtest'], { sellable: true, comingSoon: false });
    expect(mockLists).toHaveBeenCalledWith(true);
    expect(result.current.asset).toBe(BTC);
    expect(result.current.amount).toBe('0.001');
    expect(result.current.account).toBe(MAIN);
    // The account's preferred currency, without a choice.
    expect(result.current.currency).toBe(EUR);
    expect(result.current.listsLoaded).toBe(true);
    expect(result.current.state).toEqual({ kind: 'loading' });
    expect(result.current.balanceLoading).toBe(true);
    await settle();
    expect(result.current.balance).toBe(0.0123);
    expect(result.current.balanceLoading).toBe(false);
    expect(mockGetBalances).toHaveBeenCalledWith([BTC], undefined);
    expect(mockReceiveFor).toHaveBeenNthCalledWith(1, { amount: 0.001, currency: EUR, asset: BTC, iban: MAIN.iban });
    expect(mockReceiveFor).toHaveBeenNthCalledWith(2, {
      amount: 0.001,
      currency: EUR,
      asset: BTC,
      iban: MAIN.iban,
      exactPrice: true,
    });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, sell: { exactPrice: true } });
  });

  it('waits for the assets and offers nothing on a chain without a sellable asset', () => {
    mockAssetsLoading = true;
    mockGetAssets.mockReturnValue([]);
    const { result, rerender } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    expect(result.current.assetsLoaded).toBe(false);
    expect(result.current.asset).toBeUndefined();
    expect(result.current.amount).toBe('');
    expect(result.current.state).toEqual({ kind: 'idle' });
    mockAssetsLoading = false;
    mockAssetMap = new Map();
    rerender();
    expect(result.current.assetsLoaded).toBe(false);
    expect(mockGetBalances).not.toHaveBeenCalled();
  });

  it('takes only amounts, never with more than 8 decimals, and asks for nothing without one', async () => {
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    act(() => result.current.setAmount('-1'));
    expect(result.current.amount).toBe('0.001');
    act(() => result.current.setAmount("1'000"));
    expect(result.current.amount).toBe('0.001');
    act(() => result.current.setAmount('0.123456789'));
    expect(result.current.amount).toBe('0.001');
    act(() => result.current.setAmount('0,002'));
    expect(result.current.amount).toBe('0.002');
    act(() => result.current.setAmount(''));
    expect(result.current.amount).toBe('');
    expect(result.current.state).toEqual({ kind: 'idle' });
    await settle();
    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  it('offers the amount DFX rounded down to, and sells it once it is taken over', async () => {
    mockReceiveFor.mockImplementation((data: { amount: number; currency: unknown }) =>
      Promise.resolve(sale({ amount: Number(data.amount.toFixed(6)), currency: data.currency })),
    );
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    act(() => result.current.setAmount('0.01134512'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'rounded', amount: '0.011345' });
    // No exact price is asked for an amount nobody chose.
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);

    act(() => result.current.setAmount('0.011345'));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, sell: { amount: 0.011345 } });
  });

  it('asks for no quote above the balance', async () => {
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    mockReceiveFor.mockClear();
    act(() => result.current.setAmount('0.02'));
    expect(result.current.overBalance).toBe(true);
    expect(result.current.state).toEqual({ kind: 'idle' });
    await settle();
    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  // The page shows a kept or finished payment instead of the form: no offer is asked for behind it.
  it('asks for no quote while it is paused, and for one again afterwards', async () => {
    const { result, rerender } = renderHook(({ paused }) => useWalletSellQuote('BitcoinRegtest' as never, paused), {
      initialProps: { paused: true },
    });
    expect(result.current.state).toEqual({ kind: 'idle' });
    await settle();
    expect(mockReceiveFor).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ kind: 'idle' });
    // the lists and the balance are still read: the form shows them as soon as it is back
    expect(result.current.account).toBe(MAIN);
    expect(result.current.balance).toBe(0.0123);

    rerender({ paused: false });
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });

    // paused again while an offer stands: the offer is dropped and nothing more is asked for
    mockReceiveFor.mockClear();
    rerender({ paused: true });
    expect(result.current.state).toEqual({ kind: 'idle' });
    await settle();
    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  it('checks no balance the wallet does not know', async () => {
    mockGetBalances.mockResolvedValue(undefined);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    act(() => result.current.setAmount('5'));
    expect(result.current.balance).toBeUndefined();
    expect(result.current.balanceLoading).toBe(false);
    expect(result.current.overBalance).toBe(false);
  });

  it('drops a balance that arrives after the page closed', async () => {
    const balance = deferred<unknown>();
    mockGetBalances.mockReturnValue(balance.promise);
    const { result, unmount } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    unmount();
    await act(async () => balance.resolve([{ asset: BTC, amount: 1 }]));
    expect(result.current.balance).toBeUndefined();
  });

  it('stops at what the plain answer says stands before the sale, and checks the exact answer as well', async () => {
    mockReceiveFor.mockResolvedValueOnce(sale({ error: 'KycRequired', isValid: false }));
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired' });
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);

    mockReceiveFor
      .mockResolvedValueOnce(sale())
      .mockResolvedValueOnce(sale({ isValid: false, error: 'AmountTooHigh', maxVolume: 0.0005 }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'amount', error: 'AmountTooHigh', limit: 0.0005 });
  });

  it('keeps a plain quote that is not final while the exact price is asked for', async () => {
    const exact = deferred<unknown>();
    mockReceiveFor.mockResolvedValueOnce(sale()).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
    await act(async () => exact.resolve(undefined));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
  });

  it('says DFX could not be reached when no answer came in time, drops the late one and asks anew on Try again', async () => {
    const plain = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(plain.promise);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'loading' });
    await act(async () => {
      jest.advanceTimersByTime(SELL_QUOTE_TIMEOUT_MS - 1);
    });
    expect(result.current.state).toEqual({ kind: 'loading' });
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.state).toEqual({ kind: 'error', message: SELL_QUOTE_TIMED_OUT, unreachable: true });

    // the late answer of that request changes nothing and asks for no exact price
    await act(async () => plain.resolve(sale()));
    expect(result.current.state).toEqual({ kind: 'error', message: SELL_QUOTE_TIMED_OUT, unreachable: true });
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);

    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('counts the exact price into the same time, and ends the time with a decided answer', async () => {
    const exact = deferred<unknown>();
    mockReceiveFor.mockResolvedValueOnce(sale()).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
    await act(async () => {
      jest.advanceTimersByTime(SELL_QUOTE_TIMEOUT_MS);
    });
    expect(result.current.state).toEqual({ kind: 'error', message: SELL_QUOTE_TIMED_OUT, unreachable: true });

    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
    await act(async () => {
      jest.advanceTimersByTime(SELL_QUOTE_TIMEOUT_MS);
    });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('drops a plain answer without content', async () => {
    mockReceiveFor.mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'loading' });
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
  });

  it('reads the screening notice from the capability of the session user and the e-mail sentence from its mail', () => {
    const { result, rerender } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    // Without the user of this session: no notice, no promise of a mail.
    expect(result.current.screeningNotice).toBe(false);
    expect(result.current.hasMail).toBe(false);
    // A KYC level decides nothing: only the capability of the DFX API does.
    mockSessionUser = { kyc: { level: 0 }, mail: '', capabilities: { screeningNoticeRequired: false } };
    rerender();
    expect(result.current.screeningNotice).toBe(false);
    expect(result.current.hasMail).toBe(false);
    mockSessionUser = { kyc: { level: 50 }, mail: 'a@example.com', capabilities: { screeningNoticeRequired: true } };
    rerender();
    expect(result.current.screeningNotice).toBe(true);
    expect(result.current.hasMail).toBe(true);
  });

  it.each([
    // The request carries no coded KYC refusal: DFX's message shows as it came, whatever its words.
    [
      { statusCode: 400, message: 'Ident data incomplete' },
      { kind: 'error', message: 'Ident data incomplete', unreachable: false },
    ],
    [{ statusCode: 401, message: 'Unauthorized' }, { kind: 'expired' }],
    [
      { statusCode: 403, message: 'KYC required' },
      { kind: 'error', message: 'KYC required', unreachable: false },
    ],
    [
      { statusCode: 503, message: 'Service Unavailable' },
      { kind: 'error', message: 'Service Unavailable', unreachable: true },
    ],
    [{ message: 'Failed to fetch' }, { kind: 'error', message: 'Failed to fetch', unreachable: true }],
    [
      { statusCode: 400, message: 'Asset not sellable' },
      { kind: 'error', message: 'Asset not sellable', unreachable: false },
    ],
  ])('names a refused request %p', async (error, expected) => {
    mockReceiveFor.mockRejectedValueOnce(error);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    expect(result.current.state).toEqual(expected);
  });

  it('drops the answer of a request that is no longer current, and asks anew for a new currency', async () => {
    const first = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    act(() => result.current.setCurrency('CHF'));
    expect(result.current.currency).toBe(CHF);
    expect(result.current.state).toEqual({ kind: 'loading' });
    await act(async () => first.resolve(sale({ currency: EUR })));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.objectContaining({ currency: CHF, exactPrice: true }));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, sell: { currency: CHF } });

    const late = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(late.promise);
    act(() => result.current.retry());
    await settle();
    act(() => result.current.setAmount('0.002'));
    await act(async () => late.reject({ statusCode: 503, message: 'late' }));
    expect(result.current.state).toEqual({ kind: 'loading' });
  });

  it('asks anew for another DFX session', async () => {
    const { result, rerender } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    await settle();
    const calls = mockReceiveFor.mock.calls.length;
    mockSession = { account: 8 };
    rerender();
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    expect(mockReceiveFor.mock.calls.length).toBe(calls + 2);
  });

  it('chooses the account of the link, the chosen one, and joins an added one; a choice resets the currency', async () => {
    mockLists.mockReturnValue(lists({ bankAccounts: [MAIN, OTHER] }));
    mockParamIban = OTHER.iban;
    mockPrefCurrency = CHF;
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    expect(result.current.account).toBe(OTHER);
    expect(result.current.currency).toBe(CHF);
    act(() => result.current.setCurrency('EUR'));
    expect(result.current.currency).toBe(EUR);
    act(() => result.current.setAccount(MAIN));
    expect(result.current.account).toBe(MAIN);
    expect(result.current.currency).toBe(EUR);
    act(() => result.current.addAccount(ADDED));
    expect(mockLists.mock.results[0].value.addAccount).toHaveBeenCalledWith(ADDED);
  });

  it('chooses no account among several without a default, and quotes nothing then', async () => {
    mockLists.mockReturnValue(lists({ bankAccounts: [MAIN, OTHER] }));
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    expect(result.current.account).toBeUndefined();
    await settle();
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('reports lists that load or failed, and reloads them', () => {
    const failed = lists({ bankAccounts: undefined, sellableCurrencies: undefined, formLoadFailed: true });
    mockLists.mockReturnValue(failed);
    const { result } = renderHook(() => useWalletSellQuote('BitcoinRegtest' as never));
    expect(result.current.listsLoaded).toBe(false);
    expect(result.current.listsFailed).toBe(true);
    expect(result.current.currencies).toEqual([]);
    expect(result.current.currency).toBeUndefined();
    result.current.reloadLists();
    expect(failed.reload).toHaveBeenCalledTimes(1);
  });
});
