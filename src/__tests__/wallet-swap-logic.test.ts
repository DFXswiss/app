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
  checkBeforeSigning,
  depositDestination,
  depositOf,
  isOrderExpired,
  orderExpiresAt,
  paymentSwap,
  SwapDepositMismatchError,
  SwapOrderExpiredError,
} from '../components/home/wallet-swap/wallet-swap-deposit';
import { choosePair, sourcesOf, targetsOf } from '../components/home/wallet-swap/wallet-swap-pairs';
import { isOrderOf, judgeSwapOrder, swapRequestFailure } from '../components/home/wallet-swap/wallet-swap-quote';
import {
  swapAmount,
  swapAmountInput,
  swapAmountText,
  swapFeeRows,
  swapRateQuote,
  swapRateText,
  swapUnit,
} from '../components/home/wallet-swap/wallet-swap-texts';
import type { SwapAsset, SwapDeposit, SwapOrder, SwapPair } from '../components/home/wallet-swap/wallet-swap-types';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const LATER = '2026-12-30T12:30:00.000Z';

const BITCOIN: SwapAsset = {
  id: 'Bitcoin:BTC@Bitcoin',
  symbol: 'BTC',
  network: 'Bitcoin',
  decimals: 8,
  dfxAssetId: 1,
};
const LIGHTNING: SwapAsset = {
  id: 'Spark:BTC@Lightning',
  symbol: 'BTC',
  network: 'Lightning',
  decimals: 8,
  dfxAssetId: 2,
};
const TOKEN: SwapAsset = {
  id: 'Ethereum:USDT@Ethereum',
  symbol: 'USDT',
  network: 'Ethereum',
  decimals: 6,
  dfxAssetId: 3,
};
const TO_BITCOIN: SwapPair = { source: LIGHTNING, target: BITCOIN, payment: 'lightning', login: 'bitcoin' };
const TO_LIGHTNING: SwapPair = { source: BITCOIN, target: LIGHTNING, payment: 'bitcoin', login: 'spark' };
const TO_TOKEN: SwapPair = { source: BITCOIN, target: TOKEN, payment: 'bitcoin', login: 'bitcoin' };
const FEES = { rate: 0.005, fixed: 0, min: 0, dfx: 0.00005, bank: 0, network: 0.00001, total: 0.00006, platform: 0 };

function swapOrder(overrides: Partial<SwapOrder> = {}): SwapOrder {
  return {
    id: 7,
    uid: 'Q7',
    sourceAsset: { id: 2 },
    targetAsset: { id: 1 },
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
    expect(judge({ sourceAsset: { id: 1 } })).toEqual(mismatch);
    expect(judge({ targetAsset: { id: 2 } })).toEqual(mismatch);
    expect(judge({ targetAsset: undefined })).toEqual(mismatch);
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

  // An answer that lacks what the page lists is never offered: the page renders no part of it.
  it.each([
    ['no fees', { fees: undefined }],
    ['fees that are no object', { fees: 'none' }],
    ['fees without the rate', { fees: { ...FEES, rate: undefined } }],
    ['fees without the DFX fee', { fees: { ...FEES, dfx: undefined } }],
    ['fees without the network fee', { fees: { ...FEES, network: null } }],
    ['fees without the total', { fees: { ...FEES, total: undefined } }],
    ['a total that is text', { fees: { ...FEES, total: '0.00006' } }],
    ['a negative network fee', { fees: { ...FEES, network: -1 } }],
    ['a minimum fee that is text', { fees: { ...FEES, min: 'low' } }],
    ['a platform fee that is no number', { fees: { ...FEES, platform: Number.NaN } }],
    ['a start fee of the network that is text', { fees: { ...FEES, networkStart: '1' } }],
    ['no amount it gives', { estimatedAmount: undefined }],
    ['an amount it gives that is text', { estimatedAmount: '0.00994' }],
    ['no rate', { exchangeRate: undefined }],
    ['a rate that is not finite', { exchangeRate: Number.POSITIVE_INFINITY }],
    ['no lower limit', { minVolume: undefined }],
    ['an upper limit that is text', { maxVolume: '1' }],
    // Its payment could not name the order to wallet-api and would not be found again after a reload of the tab.
    ['no public id', { uid: undefined }],
    ['an empty public id', { uid: '' }],
    ['a public id that is no text', { uid: 7 }],
  ])('refuses an answer with %s', (_what, malformed) => {
    expect(judge(malformed as unknown as Partial<SwapOrder>)).toEqual({ kind: 'fault', fault: 'invalid' });
  });

  it('offers an order whose fees leave out what the API names only sometimes', () => {
    const fees = { ...FEES, min: undefined, platform: null, networkStart: 0.00002 };
    const order = swapOrder({ fees: fees as unknown as SwapOrder['fees'] });
    expect(judgeSwapOrder(order, REQUEST, NOW)).toEqual({ kind: 'quote', order });
  });

  it('refuses a limit the API names as the reason without its number', () => {
    const invalid = { kind: 'fault', fault: 'invalid' };
    expect(judge({ error: 'AmountTooLow', minVolume: undefined } as unknown as Partial<SwapOrder>)).toEqual(invalid);
    expect(judge({ error: 'AmountTooHigh', maxVolume: null } as unknown as Partial<SwapOrder>)).toEqual(invalid);
  });

  it('names an order by the ids of both assets', () => {
    expect(isOrderOf(swapOrder(), TO_BITCOIN)).toBe(true);
    expect(isOrderOf(swapOrder(), TO_LIGHTNING)).toBe(false);
    expect(isOrderOf(swapOrder({ sourceAsset: undefined }), TO_BITCOIN)).toBe(false);
  });

  it.each([
    [{ statusCode: 401 }, { kind: 'signedOut' }],
    [{ statusCode: 403 }, { kind: 'restricted' }],
    [
      { statusCode: 503, code: 'TRANSACTIONS_PAUSED' },
      { kind: 'fault', fault: 'paused' },
    ],
    [{ statusCode: 503 }, { kind: 'fault', fault: 'unreachable' }],
    [{ statusCode: 500 }, { kind: 'fault', fault: 'unreachable' }],
    [{ statusCode: 0 }, { kind: 'fault', fault: 'unreachable' }],
    [{}, { kind: 'fault', fault: 'unreachable' }],
    [{ statusCode: 400 }, { kind: 'fault', fault: 'invalid' }],
    // Without the code of the sign-in a 409 is one of the order itself, which a new try may lift.
    [{ statusCode: 409 }, { kind: 'fault', fault: 'invalid' }],
    [{ statusCode: 409, code: 'ADDRESS_LINKED_TO_OTHER_ACCOUNT' }, { kind: 'otherAccount' }],
  ])('turns the refusal %p into its state', (error, state) => {
    expect(swapRequestFailure(error)).toEqual(state);
  });
});

describe('the payment of an order', () => {
  const DEPOSIT: SwapDeposit = { method: 'lightning', destination: 'lnbc10m1order', sats: 1_000_000 };

  it('pays the address of a Bitcoin or Spark order and the invoice of a Lightning order', () => {
    const order = swapOrder({ depositAddress: 'bc1qOrder', paymentRequest: 'lightning:LNBC10M1ORDER ' });
    expect(depositOf(order, 'lightning')).toEqual(DEPOSIT);
    expect(depositOf(order, 'bitcoin')).toEqual({ method: 'bitcoin', destination: 'bc1qOrder', sats: 1_000_000 });
    expect(depositOf(order, 'spark')).toEqual({ method: 'spark', destination: 'bc1qorder', sats: 1_000_000 });
  });

  it('writes a Bitcoin address as it is and every other destination in one form', () => {
    expect(depositDestination('bitcoin', ' 1AbC')).toBe(' 1AbC');
    expect(depositDestination('lightning', ' LIGHTNING:LNBC1 ')).toBe('lnbc1');
    expect(depositDestination('spark', 'SP1Q')).toBe('sp1q');
  });

  it('names no payment for a missing destination or an amount that is no whole sat', () => {
    expect(depositOf(swapOrder({ paymentRequest: undefined }), 'lightning')).toBeUndefined();
    expect(depositOf(swapOrder({ depositAddress: '' }), 'bitcoin')).toBeUndefined();
    expect(depositOf(swapOrder({ amount: 0.000000015 }), 'lightning')).toBeUndefined();
    expect(depositOf(swapOrder({ amount: 0 }), 'lightning')).toBeUndefined();
    expect(depositOf(swapOrder({ amount: NaN }), 'lightning')).toBeUndefined();
    // 0.1 + 0.2 in floating point is no amount of sats either: it is refused, never rounded.
    expect(depositOf(swapOrder({ amount: 0.1 + 0.2 }), 'lightning')).toBeUndefined();
  });

  it('names the order, the target asset of wallet-api and its amount as a decimal text', () => {
    expect(paymentSwap(TO_BITCOIN, swapOrder({ uid: 'Q1', estimatedAmount: 0.00000099 }))).toEqual({
      orderUid: 'Q1',
      targetAssetId: 'Bitcoin:BTC',
      targetAmount: '0.00000099',
    });
    expect(paymentSwap(TO_BITCOIN, swapOrder({ uid: undefined }))).toBeUndefined();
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

  it('accepts only the exact payment of an order that still runs', () => {
    expect(() => checkBeforeSigning(swapOrder(), { ...DEPOSIT }, NOW)).not.toThrow();
    for (const read of [{ destination: 'lnbc10m1other' }, { sats: 1_000_001 }, { sats: NaN }]) {
      expect(() => checkBeforeSigning(swapOrder(), { ...DEPOSIT, ...read }, NOW)).toThrow(SwapDepositMismatchError);
    }
    // An order without a destination for this way is not the one that was prepared.
    expect(() => checkBeforeSigning(swapOrder({ paymentRequest: undefined }), DEPOSIT, NOW)).toThrow('method');
    expect(() => checkBeforeSigning(swapOrder(), DEPOSIT, Date.parse(LATER))).toThrow(SwapOrderExpiredError);
  });

  it('takes the clock of the device where none is given', () => {
    const order = (ms: number) => swapOrder({ expiryDate: new Date(Date.now() + ms) });
    expect(() => checkBeforeSigning(order(60_000), DEPOSIT)).not.toThrow();
    expect(() => checkBeforeSigning(order(-1), DEPOSIT)).toThrow(SwapOrderExpiredError);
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
    for (const text of ['', '.', '0', '0,1', '0.0', '1e5', '9'.repeat(400)])
      expect(swapAmount(text, 8)).toBeUndefined();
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
    expect(quote.rows.map((row) => row.label)).toEqual(['t:DFX fee', 't:Platform fee', 't:Network fee', 't:Total fee']);
    expect(quote.disclaimerShort).toBe('t:Rate not guaranteed, it applies on receipt at DFX.');
  });
});
