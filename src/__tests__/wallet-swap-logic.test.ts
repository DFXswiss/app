jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    LIMIT_EXCEEDED: 'LimitExceeded',
    KYC_REQUIRED: 'KycRequired',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    NAME_REQUIRED: 'NameRequired',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
  },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  Utils: {},
}));
// The fee rows of the exchange rate come from the app's component; only what it renders with is stood in.
jest.mock('@dfx.swiss/react-components', () => ({}));
jest.mock('../contexts/settings.context', () => ({}));
jest.mock('../contexts/wallet-design.context', () => ({}));

import {
  checkPreparedDeposit,
  depositOf,
  isOrderExpired,
  orderExpiresAt,
  payCheckedDeposit,
  SwapDepositMismatchError,
  SwapOrderExpiredError,
} from '../components/home/wallet-swap/wallet-swap-deposit';
import {
  choosePair,
  depositMethod,
  offeredPairs,
  sourcesOf,
  targetsOf,
} from '../components/home/wallet-swap/wallet-swap-pairs';
import { isSameReference, judgeSwapOrder, swapRequestFailure } from '../components/home/wallet-swap/wallet-swap-quote';
import {
  swapAmount,
  swapAmountInput,
  swapAmountText,
  swapFeeRows,
  swapRateQuote,
  swapRateText,
  swapUnit,
} from '../components/home/wallet-swap/wallet-swap-texts';
import type { SwapAsset, SwapDeposit, SwapOrder } from '../components/home/wallet-swap/wallet-swap-types';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const LATER = '2026-12-30T12:30:00.000Z';

const BITCOIN: SwapAsset = {
  id: 'Bitcoin:BTC',
  symbol: 'BTC',
  network: 'Bitcoin',
  decimals: 8,
  dfx: { blockchain: 'Bitcoin' },
};
const LIGHTNING: SwapAsset = {
  id: 'Spark:BTC',
  symbol: 'BTC',
  network: 'Lightning',
  decimals: 8,
  dfx: { blockchain: 'Lightning' },
};
const TOKEN: SwapAsset = {
  id: 'Ethereum:USDT',
  symbol: 'USDT',
  network: 'Ethereum',
  decimals: 6,
  dfx: { blockchain: 'Ethereum', chainId: '0xAb' },
};
const TO_BITCOIN = { source: LIGHTNING, target: BITCOIN };
const TO_LIGHTNING = { source: BITCOIN, target: LIGHTNING };
const TO_TOKEN = { source: BITCOIN, target: TOKEN };
const FROM_TOKEN = { source: TOKEN, target: BITCOIN };
const FEES = { rate: 0.005, fixed: 0, min: 0, dfx: 0.00005, bank: 0, network: 0.00001, total: 0.00006, platform: 0 };

function swapOrder(overrides: Partial<SwapOrder> = {}): SwapOrder {
  return {
    id: 7,
    sourceAsset: { blockchain: 'Lightning', chainId: null },
    targetAsset: { blockchain: 'Bitcoin' },
    amount: 0.01,
    estimatedAmount: 0.00994,
    exchangeRate: 1,
    fees: FEES,
    minVolume: 0.0001,
    maxVolume: 1,
    isValid: true,
    depositAddress: 'LNURL1ORDER',
    paymentRequest: 'lnbc10m1order',
    expiryDate: LATER,
    ...overrides,
  };
}
const REQUEST = { ...TO_BITCOIN, amount: 0.01 };
const judge = (overrides: Partial<SwapOrder> = {}, now = NOW) => judgeSwapOrder(swapOrder(overrides), REQUEST, now);

describe('the pairs of a swap', () => {
  const ids = [BITCOIN.id, LIGHTNING.id];

  it('offers the pairs whose assets the wallet serves and whose source it can pay, each once', () => {
    const answer = [
      TO_BITCOIN,
      TO_TOKEN,
      FROM_TOKEN,
      { source: BITCOIN, target: BITCOIN },
      TO_LIGHTNING,
      { ...TO_BITCOIN },
    ];
    expect(offeredPairs(answer, ids)).toEqual([TO_BITCOIN, TO_LIGHTNING]);
    // With EVM assets served a token can be bought; the wallet has no way to pay from one yet.
    expect(offeredPairs(answer, [...ids, TOKEN.id])).toEqual([TO_BITCOIN, TO_TOKEN, TO_LIGHTNING]);
    expect(offeredPairs(answer, [BITCOIN.id])).toEqual([]);
    expect(offeredPairs([], ids)).toEqual([]);
  });

  it('knows the payment way of a chain by its own name only', () => {
    expect(depositMethod({ blockchain: 'BitcoinRegtest' })).toBe('bitcoin');
    expect(depositMethod({ blockchain: 'Lightning' })).toBe('lightning');
    expect(depositMethod({ blockchain: 'Monero' })).toBeUndefined();
    expect(depositMethod({ blockchain: 'constructor' })).toBeUndefined();
  });

  it('names the sources and the targets of a source', () => {
    const pairs = [TO_LIGHTNING, TO_TOKEN, TO_BITCOIN];
    expect(sourcesOf(pairs)).toEqual([BITCOIN, LIGHTNING]);
    expect(targetsOf(pairs, BITCOIN.id)).toEqual([LIGHTNING, TOKEN]);
    expect(targetsOf(pairs, TOKEN.id)).toEqual([]);
  });

  it('keeps the chosen source and takes its first target where the chosen one has no pair', () => {
    const pairs = [TO_LIGHTNING, TO_TOKEN, TO_BITCOIN];
    expect(choosePair(pairs, {})).toBe(TO_LIGHTNING);
    expect(choosePair(pairs, { sourceId: BITCOIN.id, targetId: TOKEN.id })).toBe(TO_TOKEN);
    expect(choosePair(pairs, { sourceId: LIGHTNING.id, targetId: TOKEN.id })).toBe(TO_BITCOIN);
    expect(choosePair(pairs, { sourceId: 'gone' })).toBe(TO_LIGHTNING);
    expect(choosePair([], {})).toBeUndefined();
  });
});

describe('the answer of the DFX API', () => {
  it('offers an order that is valid, complete and exactly the one asked for', () => {
    const order = swapOrder();
    expect(judgeSwapOrder(order, REQUEST, NOW)).toEqual({ kind: 'quote', order });
  });

  it.each([
    ['AmountTooLow', { kind: 'amount', bound: 'low', limit: 0.0001 }],
    ['AmountTooHigh', { kind: 'amount', bound: 'high', limit: 1 }],
    ['LimitExceeded', { kind: 'limit' }],
    ['KycRequired', { kind: 'verification', needs: 'kyc' }],
    ['TradingNotAllowed', { kind: 'verification', needs: 'kyc' }],
    ['KycDataRequired', { kind: 'verification', needs: 'userData' }],
    ['NameRequired', { kind: 'verification', needs: 'userData' }],
    ['BankTransactionOrVideoMissing', { kind: 'verification', needs: 'video' }],
    ['VideoIdentRequired', { kind: 'verification', needs: 'video' }],
    ['RecommendationRequired', { kind: 'verification', needs: 'recommendation' }],
    ['TaxResidenceRequired', { kind: 'verification', needs: 'taxResidence' }],
    ['EmailRequired', { kind: 'verification', needs: 'email' }],
    ['PrimaryEmailRequired', { kind: 'verification', needs: 'email' }],
    ['PrimaryEmailNotConfirmed', { kind: 'verification', needs: 'email' }],
    ['NationalityNotAllowed', { kind: 'restricted' }],
    ['PaymentMethodNotAllowed', { kind: 'restricted' }],
    ['CountryNotAllowed', { kind: 'restricted' }],
    ['AssetUnsupported', { kind: 'fault', fault: 'invalid' }],
    ['constructor', { kind: 'fault', fault: 'invalid' }],
  ])('turns the reason %s into its state', (error, state) => {
    expect(judge({ error, isValid: false })).toEqual(state);
    // The reason counts also when the answer calls itself valid.
    expect(judge({ error })).toEqual(state);
  });

  it('refuses an order for another amount or other assets', () => {
    const mismatch = { kind: 'fault', fault: 'mismatch' };
    expect(judge({ amount: 0.02 })).toEqual(mismatch);
    expect(judge({ sourceAsset: { blockchain: 'Bitcoin' } })).toEqual(mismatch);
    expect(judge({ targetAsset: { blockchain: 'Lightning' } })).toEqual(mismatch);
    expect(judge({ targetAsset: { blockchain: 'Bitcoin', chainId: '0xab' } })).toEqual(mismatch);
  });

  it('checks the limits the order names itself', () => {
    expect(judge({ minVolume: 0.02 })).toEqual({ kind: 'amount', bound: 'low', limit: 0.02 });
    expect(judge({ maxVolume: 0.005 })).toEqual({ kind: 'amount', bound: 'high', limit: 0.005 });
  });

  it('refuses an order that is not valid, incomplete or expired', () => {
    const invalid = { kind: 'fault', fault: 'invalid' };
    expect(judge({ isValid: false })).toEqual(invalid);
    expect(judge({ estimatedAmount: 0 })).toEqual(invalid);
    expect(judge({ exchangeRate: 0 })).toEqual(invalid);
    expect(judge({ paymentRequest: undefined })).toEqual(invalid);
    expect(judge({ expiryDate: undefined })).toEqual(invalid);
    expect(judge({}, Date.parse(LATER))).toEqual(invalid);
  });

  it('compares a contract without regard to case', () => {
    expect(isSameReference(TOKEN.dfx, { blockchain: 'Ethereum', chainId: '0xaB' })).toBe(true);
    expect(isSameReference(TOKEN.dfx, { blockchain: 'Polygon', chainId: '0xAb' })).toBe(false);
    expect(isSameReference(TOKEN.dfx, { blockchain: 'Ethereum' })).toBe(false);
  });

  it.each([
    [{ statusCode: 401 }, { kind: 'signedOut' }],
    [{ statusCode: 403 }, { kind: 'restricted' }],
    [{ statusCode: 503, code: 'TRANSACTIONS_PAUSED' }, { kind: 'fault', fault: 'paused' }],
    [{ statusCode: 503 }, { kind: 'fault', fault: 'unreachable' }],
    [{ statusCode: 500 }, { kind: 'fault', fault: 'unreachable' }],
    [{ statusCode: 0 }, { kind: 'fault', fault: 'unreachable' }],
    [{}, { kind: 'fault', fault: 'unreachable' }],
    [{ statusCode: 400 }, { kind: 'fault', fault: 'invalid' }],
    [{ statusCode: 409 }, { kind: 'fault', fault: 'invalid' }],
  ])('turns the refusal %p into its state', (error, state) => {
    expect(swapRequestFailure(error)).toEqual(state);
  });
});

describe('the payment of an order', () => {
  const DEPOSIT: SwapDeposit = { method: 'lightning', destination: 'lnbc10m1order', sats: 1_000_000 };

  it('pays the address of a Bitcoin order and the invoice of a Lightning order', () => {
    expect(depositOf(swapOrder())).toEqual(DEPOSIT);
    expect(
      depositOf(
        swapOrder({ sourceAsset: BITCOIN.dfx, depositAddress: 'bc1qorder', paymentRequest: 'bitcoin:bc1qother' }),
      ),
    ).toEqual({ method: 'bitcoin', destination: 'bc1qorder', sats: 1_000_000 });
  });

  it('names no payment for an unknown chain, a missing destination or an amount that is no whole sat', () => {
    expect(depositOf(swapOrder({ sourceAsset: { blockchain: 'Monero' } }))).toBeUndefined();
    expect(depositOf(swapOrder({ paymentRequest: undefined }))).toBeUndefined();
    expect(depositOf(swapOrder({ sourceAsset: BITCOIN.dfx, depositAddress: '' }))).toBeUndefined();
    expect(depositOf(swapOrder({ amount: 0.000000015 }))).toBeUndefined();
    expect(depositOf(swapOrder({ amount: 0 }))).toBeUndefined();
    expect(depositOf(swapOrder({ amount: NaN }))).toBeUndefined();
    // 0.1 + 0.2 in floating point is no amount of sats either: it is refused, never rounded.
    expect(depositOf(swapOrder({ amount: 0.1 + 0.2 }))).toBeUndefined();
  });

  it('reads when an order runs out, and takes one without a readable time as expired', () => {
    expect(orderExpiresAt({ expiryDate: LATER })).toBe(Date.parse(LATER));
    expect(orderExpiresAt({ expiryDate: new Date(NOW) })).toBe(NOW);
    expect(orderExpiresAt({ expiryDate: null as unknown as undefined })).toBeUndefined();
    expect(isOrderExpired({ expiryDate: LATER }, NOW)).toBe(false);
    expect(isOrderExpired({ expiryDate: LATER }, Date.parse(LATER))).toBe(true);
    expect(isOrderExpired({ expiryDate: 'soon' }, NOW)).toBe(true);
    expect(isOrderExpired({}, NOW)).toBe(true);
  });

  it('accepts only the exact payment', () => {
    expect(() => checkPreparedDeposit({ ...DEPOSIT }, DEPOSIT)).not.toThrow();
    expect(() => checkPreparedDeposit({ ...DEPOSIT, method: 'bitcoin' }, DEPOSIT)).toThrow('method');
    expect(() => checkPreparedDeposit({ ...DEPOSIT, destination: 'lnbc10m1other' }, DEPOSIT)).toThrow('destination');
    expect(() => checkPreparedDeposit({ ...DEPOSIT, sats: DEPOSIT.sats + 1 }, DEPOSIT)).toThrow('amount');
  });

  function payer(read: Partial<SwapDeposit> = {}) {
    return {
      prepare: jest.fn(async (deposit: SwapDeposit) => ({ payment: 'prepared', read: { ...deposit, ...read } })),
      send: jest.fn(async () => 'payment-1'),
    };
  }

  it('prepares, checks and sends the payment of the order', async () => {
    const way = payer();
    await expect(payCheckedDeposit(swapOrder(), way, () => NOW)).resolves.toBe('payment-1');
    expect(way.prepare).toHaveBeenCalledWith(DEPOSIT);
    expect(way.send).toHaveBeenCalledWith('prepared');
  });

  it.each([{ destination: 'lnbc10m1other' }, { sats: 1_000_001 }, { method: 'bitcoin' as const }])(
    'signs nothing when the prepared payment differs: %p',
    async (read) => {
      const way = payer(read);
      await expect(payCheckedDeposit(swapOrder(), way, () => NOW)).rejects.toBeInstanceOf(SwapDepositMismatchError);
      expect(way.send).not.toHaveBeenCalled();
    },
  );

  it('prepares nothing for an order without a payment', async () => {
    const way = payer();
    await expect(
      payCheckedDeposit(swapOrder({ paymentRequest: undefined }), way, () => NOW),
    ).rejects.toBeInstanceOf(SwapDepositMismatchError);
    expect(way.prepare).not.toHaveBeenCalled();
  });

  it('signs nothing for an order that ran out before or while the payment was prepared', async () => {
    const before = payer();
    await expect(payCheckedDeposit(swapOrder(), before, () => Date.parse(LATER))).rejects.toBeInstanceOf(
      SwapOrderExpiredError,
    );
    expect(before.prepare).not.toHaveBeenCalled();

    const during = payer();
    const times = [NOW, Date.parse(LATER)];
    await expect(payCheckedDeposit(swapOrder(), during, () => times.shift() as number)).rejects.toBeInstanceOf(
      SwapOrderExpiredError,
    );
    expect(during.prepare).toHaveBeenCalledTimes(1);
    expect(during.send).not.toHaveBeenCalled();
  });

  it('takes the clock of the device where none is given', async () => {
    await expect(
      payCheckedDeposit(swapOrder({ expiryDate: new Date(Date.now() + 60_000) }), payer()),
    ).resolves.toBe('payment-1');
  });
});

describe('the texts of a swap', () => {
  const translate = (_scope: string, text: string) => `t:${text}`;

  it('takes an amount with at most the decimals of the asset', () => {
    expect(swapAmountInput('', '0,5', 8)).toBe('0.5');
    expect(swapAmountInput('0.12345678', '0.123456789', 8)).toBe('0.12345678');
    expect(swapAmountInput('1', '1e5', 8)).toBe('1');
    expect(swapAmountInput('1', '-1', 8)).toBe('1');
    expect(swapAmountInput('1.123456', '1.1234567', 6)).toBe('1.123456');
  });

  it('quotes an amount above zero that the asset can carry', () => {
    expect(swapAmount('0.01', 8)).toBe(0.01);
    expect(swapAmount('.5', 8)).toBe(0.5);
    for (const text of ['', '.', '0', '0,1', '0.0', '1e5', '9'.repeat(400)]) expect(swapAmount(text, 8)).toBeUndefined();
    // Typed for an asset with 8 decimals, then changed to one with 6.
    expect(swapAmount('0.00000001', 6)).toBeUndefined();
  });

  it('names the network only where both assets have one symbol', () => {
    expect(swapUnit(LIGHTNING, TO_BITCOIN)).toBe('BTC (Lightning)');
    expect(swapUnit(BITCOIN, TO_TOKEN)).toBe('BTC');
    expect(swapAmountText(0.00000001, BITCOIN, TO_TOKEN)).toBe('0.00000001 BTC');
  });

  it('shows the base rate in the target asset, cut to its decimals', () => {
    expect(swapRateText({ exchangeRate: 1 }, TO_BITCOIN)).toBe('1 BTC (Lightning) = 1 BTC (Bitcoin)');
    expect(swapRateText({ exchangeRate: 0.00001 }, TO_TOKEN)).toBe('1 BTC = 100000 USDT');
    expect(swapRateText({ exchangeRate: 3 }, TO_TOKEN)).toBe('1 BTC = 0.333333 USDT');
  });

  it('shows every fee of the order with their total and no bank fee', () => {
    expect(swapFeeRows({ fees: FEES }, TO_BITCOIN)).toEqual([
      { label: 'DFX fee', value: '0.00005 BTC (0.50%)' },
      { label: 'Platform fee', value: '0 BTC' },
      { label: 'Network fee', value: '0.00001 BTC' },
      { label: 'Total fee', value: '0.00006 BTC', total: true },
    ]);
    const quote = swapRateQuote(swapOrder(), TO_BITCOIN, translate);
    expect(quote.rate).toBe('1 BTC (Lightning) = 1 BTC (Bitcoin)');
    expect(quote.rows.map((row) => row.label)).toEqual([
      't:DFX fee',
      't:Platform fee',
      't:Network fee',
      't:Total fee',
    ]);
    expect(quote.disclaimerShort).toBe('t:Rate not guaranteed, it applies on receipt at DFX.');
  });
});
