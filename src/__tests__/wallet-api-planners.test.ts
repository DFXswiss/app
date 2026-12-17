// The guard of the mocked prepare answers (src/test-support/wallet-api-planners.ts). Its transcriptions answer as the
// planners of DFXswiss/wallet-api do: every row of REAL holds the answers that wallet-api's own code gave for the state at
// the rate, develop at b1b46a302036eb412998e438fd4561fa9b2e6dc7 and #204 at 8b89bda5920da39b0e55456217a95d36ab027d2c
// (planSpeedUp and planChildPaysForParent of src/bitcoin/bitcoin-speed-up.ts with the figures of the prepare answers of
// src/bitcoin/bitcoin-send.service.ts). And it fails every answer no wallet-api gives, every state it cannot judge and
// every state that cannot follow the one before it in a test.
import {
  AnswerGuard,
  child204,
  developChild,
  developReplacement,
  ESTIMATES,
  expectedOf,
  feeRateLimits,
  feeRateSteps,
  feesOf,
  isValidFeeRate,
  MODEL,
  PLANNED_CODES,
  refusalOf,
  replacement204,
  type Ancestor,
  type Estimates,
  type Figures,
  type Live,
  type Model,
  type Parent,
  type Refused,
  type Target,
  vsizeOf,
} from '../test-support/wallet-api-planners';

const PARENT = 'c'.repeat(64);
const P = 'a'.repeat(64);
const G = '1'.repeat(64);
const A = '2'.repeat(64);
const H = '3'.repeat(64);
const tx = (txid: string, vsize: number, fee: number | null, parents: string[] = [], unknown = false): Ancestor => ({
  txid,
  fee,
  vsize,
  parents,
  ...(unknown ? { unknownParents: true } : {}),
});
// A chain of `count` unconfirmed transactions of 200 vB paying 1,000 sat each, the oldest first.
const chainId = (index: number) => index.toString(16).padStart(2, '0').repeat(32);
const chain = (count: number): Ancestor[] =>
  Array.from({ length: count }, (_each, i) => tx(chainId(i + 1), 200, 1_000, i === 0 ? [] : [chainId(i)]));
// P: 40,000 sat from one coin of 100,000 sat at 2 sat/vB; SMALL: from a coin of 41,000 sat, with two further coins;
// NO_CHANGE: everything but the fee to the recipient (110 vB, one output).
const LIVE_P: Live = { inputs: [100_000], amount: 40_000, fee: 282, vsize: 141, coins: [] };
const LIVE_SMALL: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [1_500, 1_200] };
const NO_CHANGE: Live = { inputs: [40_282], amount: 40_000, fee: 282, vsize: 110, coins: [] };
// PARENT paying `fee`, after the ancestors `more` (each one its parent), with the wallet's outputs `outputs`.
function parentPaying(
  fee: number,
  {
    more = [],
    vsize = 141,
    outputs = [60_000],
    unknown = false,
  }: Partial<{
    more: Ancestor[];
    vsize: number;
    outputs: number[];
    unknown: boolean;
  }> = {},
): Parent {
  const parents = more.map((each) => each.txid);
  return { txid: PARENT, ancestors: [...more, tx(PARENT, vsize, fee, parents, unknown)], outputs };
}
// The tie of DFXswiss/wallet-api#204's own test ("a tie of ancestors", SHAPES.rate): txids that Bitcoin Core sorts in
// the order of their index (it compares the last byte of the shown hex first), the shown hex the other way round.
const tiedId = (index: number) => (0x50 - index).toString(16) + '00'.repeat(30) + index.toString(16).padStart(2, '0');
const TIED: Ancestor[] = [
  tx(tiedId(0), 200, 200),
  tx(tiedId(1), 200, 800, [tiedId(0)]),
  tx(tiedId(2), 200, 1_000, [tiedId(0)]),
  tx(tiedId(3), 200, 200, [tiedId(1), tiedId(2)]),
  tx(tiedId(4), 100, 500, [tiedId(1), tiedId(3)]),
];
// Two children of one transaction that pays nothing, and their common child; one more that pays nothing.
const DIAMOND: Ancestor[] = [
  tx('a'.repeat(64), 100, 0),
  tx('b'.repeat(64), 100, 300, ['a'.repeat(64)]),
  tx('d'.repeat(64), 100, 300, ['a'.repeat(64)]),
  tx('e'.repeat(64), 100, 175, ['b'.repeat(64), 'd'.repeat(64)]),
  tx('f'.repeat(64), 100, 0),
];
// The ancestors of #204's test of the 1-sat child: together they pay more than the rate, the parent itself less.
const liftedId = (index: number) => (0x10 + index).toString(16).repeat(32);
const LIFTED: Ancestor[] = [
  tx(liftedId(0), 500, 3_500),
  tx(liftedId(1), 200, 1_000, [liftedId(0)]),
  tx(liftedId(2), 500, 20_000, [liftedId(1)]),
  tx(liftedId(3), 400, 12_000, [liftedId(1)]),
];

// The same with the parent of that test (SIX) as the version's ancestor.
const SIX = '6'.repeat(64);
// A rich ancestor of 96,421 vB paying exactly 10 sat/vB beside poorer ones (a state where the parent is taken after it).
const RICH: Ancestor[] = [
  tx('5'.repeat(64), 200, 600),
  tx('6'.repeat(64), 141, 0, ['5'.repeat(64)]),
  tx('7'.repeat(64), 96421, 964210),
  tx('8'.repeat(64), 200, 0, ['5'.repeat(64), '7'.repeat(64)]),
];
// Seven ancestors whose order of taking decides the score of the parent.
const SCORED: Ancestor[] = [
  tx('9'.repeat(64), 1000, 0),
  tx('a'.repeat(64), 100, 150, ['9'.repeat(64)]),
  tx('b'.repeat(64), 100, 300, ['9'.repeat(64), 'a'.repeat(64)]),
  tx('d'.repeat(64), 5000, 25000, ['a'.repeat(64)]),
  tx('e'.repeat(64), 2763, 0, ['9'.repeat(64), 'b'.repeat(64), 'd'.repeat(64)]),
  tx('f'.repeat(64), 24375, 619750, ['9'.repeat(64)]),
  tx('0'.repeat(64), 16014, 37972, ['d'.repeat(64)]),
];

// Two rich transactions behind a poor parent, their child paying 6.5 sat/vB, and a poor transaction beside them: a
// replacement at 6.5 sat/vB is cheapest when a miner takes it before that child, not after.
const BEHIND: Ancestor[] = [
  tx('4'.repeat(64), 1000, 0),
  tx('5'.repeat(64), 100, 5000, ['4'.repeat(64)]),
  tx('6'.repeat(64), 100, 5000, ['4'.repeat(64)]),
  tx('7'.repeat(64), 100, 650, ['5'.repeat(64), '6'.repeat(64)]),
  tx('8'.repeat(64), 1000, 0),
];

type Answer = Figures | Refused;
// [name, kind, rate, state, develop's answer, #204's answer]
const REAL: Array<
  [string, 'replacement', number, Live, Answer, Answer] | [string, 'child', number, Parent, Answer, Answer]
> = [
  [
    'P at 10',
    'replacement',
    10,
    LIVE_P,
    {
      addedInputs: 0,
      additionalFee: 1128,
      amount: 40000,
      change: 58590,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1410,
      feeRate: 10,
      remaining: 58590,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 1128,
      amount: 40000,
      change: 58590,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1410,
      feeRate: 10,
      packageFeeRate: 10,
      remaining: 58590,
      vsize: 141,
    },
  ],
  [
    'P at 2, its own rate',
    'replacement',
    2,
    LIVE_P,
    { min: 2.1, refused: 'FeeRateTooLow' },
    { min: 2.1, refused: 'FeeRateTooLow' },
  ],
  [
    'P at 1, below the floor',
    'replacement',
    1,
    LIVE_P,
    { min: 2.1, refused: 'FeeRateTooLow' },
    { min: 2.1, refused: 'FeeRateTooLow' },
  ],
  [
    'small at 10, a coin added',
    'replacement',
    10,
    LIVE_SMALL,
    {
      addedInputs: 1,
      additionalFee: 1808,
      amount: 40000,
      change: 410,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2090,
      feeRate: 10,
      remaining: 410,
      vsize: 209,
    },
    {
      addedInputs: 1,
      additionalFee: 1808,
      amount: 40000,
      change: 410,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2090,
      feeRate: 10,
      packageFeeRate: 10,
      remaining: 410,
      vsize: 209,
    },
  ],
  [
    'small at 10, the rest to the fee',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [1200] },
    {
      addedInputs: 1,
      additionalFee: 1918,
      amount: 40000,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2200,
      feeRate: 10.6,
      remaining: 0,
      vsize: 209,
    },
    {
      addedInputs: 1,
      additionalFee: 1918,
      amount: 40000,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2200,
      feeRate: 10.6,
      packageFeeRate: 10.5,
      remaining: 0,
      vsize: 209,
    },
  ],
  [
    'small at 10, a coin worth less than its input',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [600] },
    { refused: 'InsufficientFunds' },
    { refused: 'InsufficientFunds' },
  ],
  [
    'no change and no coin at 5',
    'replacement',
    5,
    NO_CHANGE,
    { refused: 'SpeedUpSendsEverything' },
    { refused: 'SpeedUpSendsEverything' },
  ],
  [
    'no change and no coin at 1, below the floor',
    'replacement',
    1,
    NO_CHANGE,
    { min: 2.7, refused: 'FeeRateTooLow' },
    { min: 2.7, refused: 'FeeRateTooLow' },
  ],
  [
    '300 coins of 1,370 at 20: more than 200 inputs',
    'replacement',
    20,
    { ...NO_CHANGE, inputs: [41000], amount: 40718, coins: Array(300).fill(1370) },
    { refused: 'InsufficientFunds' },
    { refused: 'InsufficientFunds' },
  ],
  [
    '300 coins of 1,400 at 20',
    'replacement',
    20,
    { ...NO_CHANGE, inputs: [41000], amount: 40718, coins: Array(300).fill(1400) },
    {
      addedInputs: 64,
      additionalFee: 89600,
      amount: 40718,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2.6,
      fee: 89882,
      feeRate: 20.1,
      remaining: 0,
      vsize: 4493,
    },
    {
      addedInputs: 64,
      additionalFee: 89600,
      amount: 40718,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2.6,
      fee: 89882,
      feeRate: 20.1,
      packageFeeRate: 20,
      remaining: 0,
      vsize: 4493,
    },
  ],
  [
    'a coin skipped for the PSBT bound',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [{ value: 5000, previousBytes: 700000 }, 1500] },
    {
      addedInputs: 1,
      additionalFee: 1808,
      amount: 40000,
      change: 410,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2090,
      feeRate: 10,
      remaining: 410,
      vsize: 209,
    },
    {
      addedInputs: 1,
      additionalFee: 1808,
      amount: 40000,
      change: 410,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2090,
      feeRate: 10,
      packageFeeRate: 10,
      remaining: 410,
      vsize: 209,
    },
  ],
  [
    'only a coin beyond the PSBT bound',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [{ value: 5000, previousBytes: 700000 }] },
    { refused: 'PsbtTooLarge' },
    { refused: 'PsbtTooLarge' },
  ],
  [
    'an ancestor of 18,000 vB paying 26,497 at 2',
    'replacement',
    2,
    { ...LIVE_P, ancestors: [tx(G, 18000, 26497)] },
    { min: 2.1, refused: 'FeeRateTooLow' },
    {
      addedInputs: 0,
      additionalFee: 9503,
      amount: 40000,
      change: 50215,
      currentFee: 282,
      currentFeeRate: 1.5,
      fee: 9785,
      feeRate: 69.4,
      packageFee: { ancestorCount: 1, ancestorVsize: 18000, fee: 9503 },
      packageFeeRate: 2,
      remaining: 50215,
      vsize: 141,
    },
  ],
  [
    'an ancestor of 18,000 vB paying 100 at 3',
    'replacement',
    3,
    { ...LIVE_P, ancestors: [tx(G, 18000, 100)] },
    {
      addedInputs: 0,
      additionalFee: 54041,
      amount: 40000,
      change: 5677,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 54323,
      feeRate: 385.3,
      packageFee: { ancestorCount: 1, ancestorVsize: 18000, fee: 53900 },
      remaining: 5677,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 54041,
      amount: 40000,
      change: 5677,
      currentFee: 282,
      currentFeeRate: 0.1,
      fee: 54323,
      feeRate: 385.3,
      packageFee: { ancestorCount: 1, ancestorVsize: 18000, fee: 53900 },
      packageFeeRate: 3,
      remaining: 5677,
      vsize: 141,
    },
  ],
  [
    'an ancestor of 18,000 vB paying 100 at 10',
    'replacement',
    10,
    { ...LIVE_P, ancestors: [tx(G, 18000, 100)] },
    { refused: 'InsufficientFunds' },
    { refused: 'InsufficientFunds' },
  ],
  [
    'an ancestor paying the rate itself',
    'replacement',
    3,
    { ...LIVE_P, ancestors: [tx(G, 100859, 400000)] },
    {
      addedInputs: 0,
      additionalFee: 141,
      amount: 40000,
      change: 59577,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 423,
      feeRate: 3,
      packageFee: { ancestorCount: 1, ancestorVsize: 0, fee: 0 },
      remaining: 59577,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 141,
      amount: 40000,
      change: 59577,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 423,
      feeRate: 3,
      packageFee: { ancestorCount: 1, ancestorVsize: 0, fee: 0 },
      packageFeeRate: 3,
      remaining: 59577,
      vsize: 141,
    },
  ],
  [
    'an ancestor whose fee is not stored',
    'replacement',
    3,
    { ...LIVE_P, ancestors: [tx(G, 1000, null)] },
    {
      addedInputs: 0,
      additionalFee: 3141,
      amount: 40000,
      change: 56577,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 3423,
      feeRate: 24.3,
      packageFee: { ancestorCount: 1, ancestorVsize: 1000, fee: 3000 },
      remaining: 56577,
      vsize: 141,
    },
    { refused: 'AncestryUnknown' },
  ],
  [
    'an ancestor whose parents are not stored',
    'replacement',
    3,
    { ...LIVE_P, ancestors: [tx(G, 1000, 2000, [], true)] },
    {
      addedInputs: 0,
      additionalFee: 1141,
      amount: 40000,
      change: 58577,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1423,
      feeRate: 10.1,
      packageFee: { ancestorCount: 1, ancestorVsize: 1000, fee: 1000 },
      remaining: 58577,
      vsize: 141,
    },
    { refused: 'AncestryUnknown' },
  ],
  [
    '24 ancestors',
    'replacement',
    10,
    { ...LIVE_P, ancestors: chain(24) },
    {
      addedInputs: 0,
      additionalFee: 25128,
      amount: 40000,
      change: 34590,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 25410,
      feeRate: 180.3,
      packageFee: { ancestorCount: 24, ancestorVsize: 4800, fee: 24000 },
      remaining: 34590,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 25128,
      amount: 40000,
      change: 34590,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 25410,
      feeRate: 180.3,
      packageFee: { ancestorCount: 24, ancestorVsize: 4800, fee: 24000 },
      packageFeeRate: 10,
      remaining: 34590,
      vsize: 141,
    },
  ],
  [
    '25 ancestors',
    'replacement',
    10,
    { ...LIVE_P, ancestors: chain(25) },
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'ancestors of 100,860 vB',
    'replacement',
    3,
    { ...LIVE_P, ancestors: [tx(G, 100860, 400000)] },
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'ancestors within the limits only without an added coin',
    'replacement',
    1.2,
    { ...LIVE_SMALL, coins: [50000], ancestors: [tx(G, 100800, 100800)] },
    { min: 2.1, refused: 'FeeRateTooLow' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'ancestors within the limits only without an added coin, at 2.1',
    'replacement',
    2.1,
    { ...LIVE_SMALL, coins: [50000], ancestors: [tx(G, 100800, 100800)] },
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'an ancestor mined alone, its child not',
    'replacement',
    10,
    { ...LIVE_P, ancestors: [tx(G, 1000, 20000), tx(A, 1000, 100, [G])] },
    {
      addedInputs: 0,
      additionalFee: 11028,
      amount: 40000,
      change: 48690,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 11310,
      feeRate: 80.3,
      packageFee: { ancestorCount: 2, ancestorVsize: 1000, fee: 9900 },
      remaining: 48690,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 11028,
      amount: 40000,
      change: 48690,
      currentFee: 282,
      currentFeeRate: 0.4,
      fee: 11310,
      feeRate: 80.3,
      packageFee: { ancestorCount: 2, ancestorVsize: 1000, fee: 9900 },
      packageFeeRate: 10,
      remaining: 48690,
      vsize: 141,
    },
  ],
  [
    'G and A, A paying for G',
    'replacement',
    2,
    { ...LIVE_P, ancestors: [tx(G, 1000, 100), tx(A, 17000, 26397, [G])] },
    { min: 2.1, refused: 'FeeRateTooLow' },
    {
      addedInputs: 0,
      additionalFee: 9503,
      amount: 40000,
      change: 50215,
      currentFee: 282,
      currentFeeRate: 1.5,
      fee: 9785,
      feeRate: 69.4,
      packageFee: { ancestorCount: 2, ancestorVsize: 18000, fee: 9503 },
      packageFeeRate: 2,
      remaining: 50215,
      vsize: 141,
    },
  ],
  [
    'A alone',
    'replacement',
    2,
    { ...LIVE_P, ancestors: [tx(A, 17000, 26397)] },
    { min: 2.1, refused: 'FeeRateTooLow' },
    {
      addedInputs: 0,
      additionalFee: 7603,
      amount: 40000,
      change: 52115,
      currentFee: 282,
      currentFeeRate: 1.6,
      fee: 7885,
      feeRate: 56,
      packageFee: { ancestorCount: 1, ancestorVsize: 17000, fee: 7603 },
      packageFeeRate: 2,
      remaining: 52115,
      vsize: 141,
    },
  ],
  [
    'every ancestor taken before the version',
    'replacement',
    1.5,
    { inputs: [2245, 1000, 56306], amount: 24812, fee: 554, vsize: 277, coins: [16749], ancestors: [tx(G, 100, 1000)] },
    { min: 2.1, refused: 'FeeRateTooLow' },
    { min: 2.1, refused: 'FeeRateTooLow' },
  ],
  [
    'a diamond of ancestors whose scores tie',
    'replacement',
    3,
    { ...LIVE_P, inputs: [50000, 50000], fee: 464, vsize: 208, ancestors: DIAMOND },
    {
      addedInputs: 0,
      additionalFee: 888,
      amount: 40000,
      change: 58648,
      currentFee: 464,
      currentFeeRate: 2.3,
      fee: 1352,
      feeRate: 6.5,
      packageFee: { ancestorCount: 5, ancestorVsize: 500, fee: 725 },
      remaining: 58648,
      vsize: 209,
    },
    {
      addedInputs: 0,
      additionalFee: 888,
      amount: 40000,
      change: 58648,
      currentFee: 464,
      currentFeeRate: 1.8,
      fee: 1352,
      feeRate: 6.5,
      packageFee: { ancestorCount: 5, ancestorVsize: 500, fee: 725 },
      packageFeeRate: 3,
      remaining: 58648,
      vsize: 209,
    },
  ],
  [
    'a version smaller than the replacement: its own rate first',
    'replacement',
    1.2,
    { ...NO_CHANGE, inputs: [41650], fee: 1650, coins: [50000], ancestors: [tx(A, 1000, 1000)] },
    { min: 15.1, refused: 'FeeRateTooLow' },
    { min: 3.5, refused: 'FeeRateTooLow' },
  ],
  [
    'a version smaller than the replacement, the coin short later',
    'replacement',
    1.2,
    { ...NO_CHANGE, inputs: [41650], fee: 1650, coins: [1300], ancestors: [tx(A, 1000, 1000)] },
    { min: 15.1, refused: 'FeeRateTooLow' },
    { min: 3.3, refused: 'FeeRateTooLow' },
  ],
  [
    'a version smaller than the replacement at its floor: the own rate refuses it',
    'replacement',
    2.5,
    { ...NO_CHANGE, inputs: [41650], fee: 1650, coins: [50000], ancestors: [tx(A, 1000, 1000)] },
    { min: 15.1, refused: 'FeeRateTooLow' },
    { min: 3.5, refused: 'FeeRateTooLow' },
  ],
  [
    'two ancestors of the same score, one paying less',
    'replacement',
    1.1,
    { ...LIVE_P, ancestors: [tx(G, 1000, 3000), tx(A, 1000, 3000), tx(H, 1000, 1500)] },
    { min: 2.1, refused: 'FeeRateTooLow' },
    { min: 1.7, refused: 'FeeRateTooLow' },
  ],
  [
    'three inputs, a coin, below the floor',
    'replacement',
    2.1,
    { ...LIVE_P, inputs: [100000, 1000, 19818], amount: 83904, fee: 3296, vsize: 277, coins: [15202] },
    { min: 12, refused: 'FeeRateTooLow' },
    { min: 12, refused: 'FeeRateTooLow' },
  ],
  [
    'no rate up to the maximum',
    'replacement',
    1.1,
    { ...NO_CHANGE, inputs: [41000], amount: 11314, fee: 29686, vsize: 109 },
    { min: 272.5, refused: 'FeeRateTooLow' },
    { refused: 'SpeedUpNotPossible' },
  ],
  [
    'a parent paying 141 at 10',
    'child',
    10,
    parentPaying(141),
    {
      additionalFee: 2369,
      amount: 57631,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2369,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 57631,
      vsize: 110,
    },
    {
      additionalFee: 2369,
      amount: 57631,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2369,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 57631,
      vsize: 110,
    },
  ],
  [
    'a parent paying 141 at 6.1',
    'child',
    6.1,
    parentPaying(141),
    {
      additionalFee: 1391,
      amount: 58609,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 1391,
      feeRate: 6.2,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 720 },
      remaining: 58609,
      vsize: 110,
    },
    {
      additionalFee: 1391,
      amount: 58609,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 1391,
      feeRate: 6.1,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 720 },
      remaining: 58609,
      vsize: 110,
    },
  ],
  [
    'a parent paying 211 at 10',
    'child',
    10,
    parentPaying(211),
    {
      additionalFee: 2299,
      amount: 57701,
      currentFee: 211,
      currentFeeRate: 1.5,
      fee: 2299,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1199 },
      remaining: 57701,
      vsize: 110,
    },
    {
      additionalFee: 2299,
      amount: 57701,
      currentFee: 211,
      currentFeeRate: 1.5,
      fee: 2299,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1199 },
      remaining: 57701,
      vsize: 110,
    },
  ],
  [
    'a parent paying 211 at 12',
    'child',
    12,
    parentPaying(211),
    {
      additionalFee: 2801,
      amount: 57199,
      currentFee: 211,
      currentFeeRate: 1.5,
      fee: 2801,
      feeRate: 12,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1481 },
      remaining: 57199,
      vsize: 110,
    },
    {
      additionalFee: 2801,
      amount: 57199,
      currentFee: 211,
      currentFeeRate: 1.5,
      fee: 2801,
      feeRate: 12,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1481 },
      remaining: 57199,
      vsize: 110,
    },
  ],
  [
    'a parent paying 245 at 2.1',
    'child',
    2.1,
    parentPaying(245),
    {
      additionalFee: 283,
      amount: 59717,
      currentFee: 245,
      currentFeeRate: 1.8,
      fee: 283,
      feeRate: 2.2,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 52 },
      remaining: 59717,
      vsize: 110,
    },
    {
      additionalFee: 283,
      amount: 59717,
      currentFee: 245,
      currentFeeRate: 1.8,
      fee: 283,
      feeRate: 2.1,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 52 },
      remaining: 59717,
      vsize: 110,
    },
  ],
  [
    'a parent paying 310 at 10',
    'child',
    10,
    parentPaying(310),
    {
      additionalFee: 2200,
      amount: 57800,
      currentFee: 310,
      currentFeeRate: 2.2,
      fee: 2200,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1100 },
      remaining: 57800,
      vsize: 110,
    },
    {
      additionalFee: 2200,
      amount: 57800,
      currentFee: 310,
      currentFeeRate: 2.2,
      fee: 2200,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1100 },
      remaining: 57800,
      vsize: 110,
    },
  ],
  [
    'a parent paying 310 at 2.2',
    'child',
    2.2,
    parentPaying(310),
    {
      additionalFee: 243,
      amount: 59757,
      currentFee: 310,
      currentFeeRate: 2.2,
      fee: 243,
      feeRate: 2.3,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1 },
      remaining: 59757,
      vsize: 110,
    },
    { refused: 'ParentFeeSufficient' },
  ],
  [
    'a parent paying 1,410, the rate of 10',
    'child',
    10,
    parentPaying(1410),
    { refused: 'ParentFeeSufficient' },
    { refused: 'ParentFeeSufficient' },
  ],
  [
    'a grandparent mined alone at 10',
    'child',
    10,
    parentPaying(200, { more: [tx(G, 100, 5000)], vsize: 100 }),
    {
      additionalFee: 1900,
      amount: 58100,
      currentFee: 5200,
      currentFeeRate: 26,
      fee: 1900,
      feeRate: 23,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 800 },
      remaining: 58100,
      vsize: 110,
    },
    {
      additionalFee: 1900,
      amount: 58100,
      currentFee: 5200,
      currentFeeRate: 2,
      fee: 1900,
      feeRate: 10,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 800 },
      remaining: 58100,
      vsize: 110,
    },
  ],
  [
    'a grandparent mined alone at 2.1',
    'child',
    2.1,
    parentPaying(200, { more: [tx(G, 100, 5000)], vsize: 100 }),
    {
      additionalFee: 241,
      amount: 59759,
      currentFee: 5200,
      currentFeeRate: 26,
      fee: 241,
      feeRate: 17.6,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 10 },
      remaining: 59759,
      vsize: 110,
    },
    {
      additionalFee: 241,
      amount: 59759,
      currentFee: 5200,
      currentFeeRate: 2,
      fee: 241,
      feeRate: 2.1,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 10 },
      remaining: 59759,
      vsize: 110,
    },
  ],
  [
    'a grandparent whose fee is not stored',
    'child',
    10,
    parentPaying(141, { more: [tx(G, 100, null)] }),
    {
      additionalFee: 3369,
      amount: 56631,
      currentFee: 141,
      currentFeeRate: 0.6,
      fee: 3369,
      feeRate: 10,
      packageFee: { ancestorCount: 2, ancestorVsize: 241, fee: 2269 },
      remaining: 56631,
      vsize: 110,
    },
    { refused: 'AncestryUnknown' },
  ],
  [
    'a parent whose parents are not stored',
    'child',
    10,
    parentPaying(141, { unknown: true }),
    { refused: 'AncestryUnknown' },
    { refused: 'AncestryUnknown' },
  ],
  [
    'an output that the fee would use up',
    'child',
    10,
    parentPaying(141, { outputs: [1000] }),
    { refused: 'OutputBelowCost' },
    { refused: 'OutputBelowCost' },
  ],
  [
    'two outputs of the parent',
    'child',
    10,
    parentPaying(141, { outputs: [30000, 30000] }),
    {
      additionalFee: 3049,
      amount: 56951,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 3049,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 56951,
      vsize: 178,
    },
    {
      additionalFee: 3049,
      amount: 56951,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 3049,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 56951,
      vsize: 178,
    },
  ],
  [
    '23 ancestors and the parent',
    'child',
    10,
    parentPaying(141, { more: chain(23) }),
    {
      additionalFee: 25369,
      amount: 34631,
      currentFee: 23141,
      currentFeeRate: 4.9,
      fee: 25369,
      feeRate: 10,
      packageFee: { ancestorCount: 24, ancestorVsize: 4741, fee: 24269 },
      remaining: 34631,
      vsize: 110,
    },
    {
      additionalFee: 25369,
      amount: 34631,
      currentFee: 23141,
      currentFeeRate: 1,
      fee: 25369,
      feeRate: 10,
      packageFee: { ancestorCount: 24, ancestorVsize: 4741, fee: 24269 },
      remaining: 34631,
      vsize: 110,
    },
  ],
  [
    '24 ancestors and the parent',
    'child',
    10,
    parentPaying(141, { more: chain(24) }),
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'ancestors that lack nothing, a parent below the rate',
    'child',
    20.5,
    parentPaying(2000, { more: LIFTED, vsize: 100, outputs: [30000] }),
    { refused: 'ParentFeeSufficient' },
    {
      additionalFee: 2256,
      amount: 27744,
      currentFee: 38500,
      currentFeeRate: 20,
      fee: 2256,
      feeRate: 20.5,
      packageFee: { ancestorCount: 5, ancestorVsize: 1700, fee: 1 },
      remaining: 27744,
      vsize: 110,
    },
  ],
  [
    'ancestors whose scores tie, ordered by txid',
    'child',
    10,
    parentPaying(593, { more: TIED, vsize: 200 }),
    {
      additionalFee: 8807,
      amount: 51193,
      currentFee: 3293,
      currentFeeRate: 3,
      fee: 8807,
      feeRate: 10,
      packageFee: { ancestorCount: 6, ancestorVsize: 1100, fee: 7707 },
      remaining: 51193,
      vsize: 110,
    },
    {
      additionalFee: 8807,
      amount: 51193,
      currentFee: 3293,
      currentFeeRate: 2.6,
      fee: 8807,
      feeRate: 10,
      packageFee: { ancestorCount: 6, ancestorVsize: 1100, fee: 7707 },
      remaining: 51193,
      vsize: 110,
    },
  ],
  [
    'a parent in a block meanwhile',
    'child',
    10,
    { txid: G, ancestors: [tx(PARENT, 141, 141)], outputs: [60000] },
    {
      additionalFee: 2369,
      amount: 57631,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2369,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 57631,
      vsize: 110,
    },
    { refused: 'ParentConfirmed' },
  ],
  [
    'the rest exactly 294 sat: change',
    'replacement',
    10,
    { ...LIVE_P, amount: 98296 },
    {
      addedInputs: 0,
      additionalFee: 1128,
      amount: 98296,
      change: 294,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1410,
      feeRate: 10,
      remaining: 294,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 1128,
      amount: 98296,
      change: 294,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1410,
      feeRate: 10,
      packageFeeRate: 10,
      remaining: 294,
      vsize: 141,
    },
  ],
  [
    'the rest exactly 293 sat: to the fee',
    'replacement',
    10,
    { ...LIVE_P, amount: 98297 },
    {
      addedInputs: 0,
      additionalFee: 1421,
      amount: 98297,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1703,
      feeRate: 12.1,
      remaining: 0,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 1421,
      amount: 98297,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1703,
      feeRate: 12.1,
      packageFeeRate: 12,
      remaining: 0,
      vsize: 141,
    },
  ],
  [
    'the rest exactly 0 sat',
    'replacement',
    10,
    { ...LIVE_P, amount: 98590 },
    {
      addedInputs: 0,
      additionalFee: 1128,
      amount: 98590,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1410,
      feeRate: 10,
      remaining: 0,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 1128,
      amount: 98590,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1410,
      feeRate: 10,
      packageFeeRate: 10,
      remaining: 0,
      vsize: 141,
    },
  ],
  [
    'a coin exactly at the PSBT bound',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [{ value: 5000, previousBytes: 599887 }] },
    {
      addedInputs: 1,
      additionalFee: 1808,
      amount: 40000,
      change: 3910,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2090,
      feeRate: 10,
      remaining: 3910,
      vsize: 209,
    },
    {
      addedInputs: 1,
      additionalFee: 1808,
      amount: 40000,
      change: 3910,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2090,
      feeRate: 10,
      packageFeeRate: 10,
      remaining: 3910,
      vsize: 209,
    },
  ],
  [
    'a coin 1 byte beyond the PSBT bound',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [{ value: 5000, previousBytes: 599888 }] },
    { refused: 'PsbtTooLarge' },
    { refused: 'PsbtTooLarge' },
  ],
  [
    'two coins that together pass the PSBT bound',
    'replacement',
    10,
    {
      ...LIVE_SMALL,
      coins: [
        { value: 1000, previousBytes: 300000 },
        { value: 1000, previousBytes: 300000 },
      ],
    },
    { refused: 'PsbtTooLarge' },
    { refused: 'PsbtTooLarge' },
  ],
  [
    'no change and a coin worth exactly its own fee',
    'replacement',
    5,
    { ...NO_CHANGE, coins: [340] },
    { refused: 'SpeedUpSendsEverything' },
    { refused: 'SpeedUpSendsEverything' },
  ],
  [
    'the rest of 60 sat to the fee, rounded rates',
    'replacement',
    10,
    { ...LIVE_SMALL, coins: [1150] },
    {
      addedInputs: 1,
      additionalFee: 1868,
      amount: 40000,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2150,
      feeRate: 10.3,
      remaining: 0,
      vsize: 209,
    },
    {
      addedInputs: 1,
      additionalFee: 1868,
      amount: 40000,
      change: 0,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2150,
      feeRate: 10.3,
      packageFeeRate: 10.2,
      remaining: 0,
      vsize: 209,
    },
  ],
  [
    'a version paying 2.3 at 2',
    'replacement',
    2,
    { ...LIVE_P, fee: 324 },
    { min: 2.4, refused: 'FeeRateTooLow' },
    { min: 2.4, refused: 'FeeRateTooLow' },
  ],
  [
    'a version paying 1.1 at 1',
    'replacement',
    1,
    { ...LIVE_P, fee: 155 },
    { min: 1.2, refused: 'FeeRateTooLow' },
    { min: 1.2, refused: 'FeeRateTooLow' },
  ],
  [
    'a parent paying nothing at 1.1',
    'child',
    1.1,
    parentPaying(0),
    {
      additionalFee: 277,
      amount: 59723,
      currentFee: 0,
      currentFeeRate: 0,
      fee: 277,
      feeRate: 1.2,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 156 },
      remaining: 59723,
      vsize: 110,
    },
    {
      additionalFee: 277,
      amount: 59723,
      currentFee: 0,
      currentFeeRate: 0,
      fee: 277,
      feeRate: 1.1,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 156 },
      remaining: 59723,
      vsize: 110,
    },
  ],
  [
    'a rate between two steps: 12.34',
    'child',
    12.34,
    parentPaying(141),
    {
      additionalFee: 2972,
      amount: 57028,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2972,
      feeRate: 12.5,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1608 },
      remaining: 57028,
      vsize: 110,
    },
    {
      additionalFee: 2972,
      amount: 57028,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2972,
      feeRate: 12.4,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1608 },
      remaining: 57028,
      vsize: 110,
    },
  ],
  [
    'a rate between two steps: 12.30005',
    'child',
    12.30005,
    parentPaying(141),
    {
      additionalFee: 2972,
      amount: 57028,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2972,
      feeRate: 12.5,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1608 },
      remaining: 57028,
      vsize: 110,
    },
    {
      additionalFee: 2972,
      amount: 57028,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2972,
      feeRate: 12.4,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1608 },
      remaining: 57028,
      vsize: 110,
    },
  ],
  [
    'a rate between two steps: 12.3000005',
    'child',
    12.3000005,
    parentPaying(141),
    {
      additionalFee: 2972,
      amount: 57028,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2972,
      feeRate: 12.5,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1608 },
      remaining: 57028,
      vsize: 110,
    },
    {
      additionalFee: 2972,
      amount: 57028,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2972,
      feeRate: 12.4,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1608 },
      remaining: 57028,
      vsize: 110,
    },
  ],
  [
    'a rate between two steps: 12.30000005',
    'child',
    12.30000005,
    parentPaying(141),
    {
      additionalFee: 2947,
      amount: 57053,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2947,
      feeRate: 12.4,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1594 },
      remaining: 57053,
      vsize: 110,
    },
    {
      additionalFee: 2947,
      amount: 57053,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2947,
      feeRate: 12.3,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1594 },
      remaining: 57053,
      vsize: 110,
    },
  ],
  [
    'an ancestor whose fee is not stored, its child just below the rate',
    'replacement',
    10,
    { ...LIVE_P, ancestors: [tx(G, 100, null), tx(A, 100, 1999, [G])] },
    {
      addedInputs: 0,
      additionalFee: 1129,
      amount: 40000,
      change: 58589,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1411,
      feeRate: 10.1,
      packageFee: { ancestorCount: 2, ancestorVsize: 200, fee: 1 },
      remaining: 58589,
      vsize: 141,
    },
    { refused: 'AncestryUnknown' },
  ],
  [
    'a poor ancestor listed before a rich one',
    'replacement',
    10,
    { ...LIVE_P, ancestors: [tx(G, 100, 100), tx(A, 100, 5000)] },
    {
      addedInputs: 0,
      additionalFee: 2028,
      amount: 40000,
      change: 57690,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2310,
      feeRate: 16.4,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 900 },
      remaining: 57690,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 2028,
      amount: 40000,
      change: 57690,
      currentFee: 282,
      currentFeeRate: 1.6,
      fee: 2310,
      feeRate: 16.4,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 900 },
      packageFeeRate: 10,
      remaining: 57690,
      vsize: 141,
    },
  ],
  [
    'an ancestor paying the rate exactly, its child nothing',
    'replacement',
    10,
    { ...LIVE_P, ancestors: [tx(G, 100, 1000), tx(A, 100, 0, [G])] },
    {
      addedInputs: 0,
      additionalFee: 2128,
      amount: 40000,
      change: 57590,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 2410,
      feeRate: 17.1,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 1000 },
      remaining: 57590,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 2128,
      amount: 40000,
      change: 57590,
      currentFee: 282,
      currentFeeRate: 1.2,
      fee: 2410,
      feeRate: 17.1,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 1000 },
      packageFeeRate: 10,
      remaining: 57590,
      vsize: 141,
    },
  ],
  [
    'two children of one paying nothing, together the rate',
    'replacement',
    2.1,
    { ...LIVE_P, ancestors: [tx(H, 100, 0), tx(G, 100, 320, [H]), tx(A, 100, 320, [H])] },
    {
      addedInputs: 0,
      additionalFee: 15,
      amount: 40000,
      change: 59703,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 297,
      feeRate: 2.2,
      packageFee: { ancestorCount: 3, ancestorVsize: 0, fee: 0 },
      remaining: 59703,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 15,
      amount: 40000,
      change: 59703,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 297,
      feeRate: 2.2,
      packageFee: { ancestorCount: 3, ancestorVsize: 0, fee: 0 },
      packageFeeRate: 2.1,
      remaining: 59703,
      vsize: 141,
    },
  ],
  [
    'ancestors that lack nothing, for a replacement',
    'replacement',
    20.5,
    {
      ...LIVE_P,
      fee: 2820,
      ancestors: [
        ...LIFTED,
        tx(
          SIX,
          100,
          2000,
          LIFTED.map((each) => each.txid),
        ),
      ],
    },
    {
      addedInputs: 0,
      additionalFee: 71,
      amount: 40000,
      change: 57109,
      currentFee: 2820,
      currentFeeRate: 20,
      fee: 2891,
      feeRate: 20.6,
      packageFee: { ancestorCount: 5, ancestorVsize: 0, fee: 0 },
      remaining: 57109,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 71,
      amount: 40000,
      change: 57109,
      currentFee: 2820,
      currentFeeRate: 20,
      fee: 2891,
      feeRate: 20.6,
      packageFee: { ancestorCount: 5, ancestorVsize: 0, fee: 0 },
      packageFeeRate: 20.5,
      remaining: 57109,
      vsize: 141,
    },
  ],
  [
    '25 ancestors, one fee not stored',
    'replacement',
    10,
    { ...LIVE_P, ancestors: chain(25).map((each, i) => (i === 3 ? { ...each, fee: null } : each)) },
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'ancestors of 100,860 vB whose fee is not stored',
    'replacement',
    3,
    { ...LIVE_P, ancestors: [tx(G, 100860, null)] },
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    '24 ancestors and the parent, one fee not stored',
    'child',
    10,
    {
      ...parentPaying(141, { more: chain(24) }),
      ancestors: parentPaying(141, { more: chain(24) }).ancestors.map((each, i) =>
        i === 3 ? { ...each, fee: null } : each,
      ),
    },
    { refused: 'TooManyUnconfirmedAncestors' },
    { refused: 'TooManyUnconfirmedAncestors' },
  ],
  [
    'a parent whose parents are not stored, its grandparent stored',
    'child',
    10,
    parentPaying(141, { more: [tx(G, 100, 100)], unknown: true }),
    { refused: 'AncestryUnknown' },
    { refused: 'AncestryUnknown' },
  ],
  [
    'an ancestor exactly at the rate, beaten before it',
    'child',
    10,
    parentPaying(0, { more: RICH, vsize: 110, outputs: [48353] }),
    {
      additionalFee: 7010,
      amount: 41343,
      currentFee: 964810,
      currentFeeRate: 10,
      fee: 7010,
      feeRate: 10,
      packageFee: { ancestorCount: 5, ancestorVsize: 651, fee: 5910 },
      remaining: 41343,
      vsize: 110,
    },
    {
      additionalFee: 7010,
      amount: 41343,
      currentFee: 964810,
      currentFeeRate: 0,
      fee: 7010,
      feeRate: 10,
      packageFee: { ancestorCount: 5, ancestorVsize: 651, fee: 5910 },
      remaining: 41343,
      vsize: 110,
    },
  ],
  [
    'ancestors whose order decides the score of the parent',
    'child',
    15,
    parentPaying(3706, { more: SCORED, vsize: 200, outputs: [600000] }),
    {
      additionalFee: 297177,
      amount: 302823,
      currentFee: 686878,
      currentFeeRate: 13.9,
      fee: 297177,
      feeRate: 19.9,
      packageFee: { ancestorCount: 8, ancestorVsize: 24177, fee: 295527 },
      remaining: 302823,
      vsize: 110,
    },
    {
      additionalFee: 297177,
      amount: 302823,
      currentFee: 686878,
      currentFeeRate: 1.3,
      fee: 297177,
      feeRate: 15,
      packageFee: { ancestorCount: 8, ancestorVsize: 24177, fee: 295527 },
      remaining: 302823,
      vsize: 110,
    },
  ],
  [
    'an output that leaves exactly 294 sat',
    'child',
    10,
    parentPaying(141, { outputs: [2663] }),
    {
      additionalFee: 2369,
      amount: 294,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2369,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 294,
      vsize: 110,
    },
    {
      additionalFee: 2369,
      amount: 294,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 2369,
      feeRate: 10,
      packageFee: { ancestorCount: 1, ancestorVsize: 141, fee: 1269 },
      remaining: 294,
      vsize: 110,
    },
  ],
  [
    'an output that leaves exactly 293 sat',
    'child',
    10,
    parentPaying(141, { outputs: [2662] }),
    { refused: 'OutputBelowCost' },
    { refused: 'OutputBelowCost' },
  ],
  [
    'a rich transaction behind a poor parent, a poor one beside',
    'replacement',
    6.5,
    { ...LIVE_P, ancestors: BEHIND },
    {
      addedInputs: 0,
      additionalFee: 7135,
      amount: 40000,
      change: 52583,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 7417,
      feeRate: 52.7,
      packageFee: { ancestorCount: 5, ancestorVsize: 1000, fee: 6500 },
      remaining: 52583,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 4935,
      amount: 40000,
      change: 54783,
      currentFee: 282,
      currentFeeRate: 0.3,
      fee: 5217,
      feeRate: 37,
      packageFee: { ancestorCount: 5, ancestorVsize: 2300, fee: 4300 },
      packageFeeRate: 6.5,
      remaining: 54783,
      vsize: 141,
    },
  ],
  [
    'an ancestor 1 sat short of the rate',
    'replacement',
    10,
    { ...LIVE_P, ancestors: [tx(G, 100, 999)] },
    {
      addedInputs: 0,
      additionalFee: 1129,
      amount: 40000,
      change: 58589,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1411,
      feeRate: 10.1,
      packageFee: { ancestorCount: 1, ancestorVsize: 100, fee: 1 },
      remaining: 58589,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 1129,
      amount: 40000,
      change: 58589,
      currentFee: 282,
      currentFeeRate: 2,
      fee: 1411,
      feeRate: 10.1,
      packageFee: { ancestorCount: 1, ancestorVsize: 100, fee: 1 },
      packageFeeRate: 10,
      remaining: 58589,
      vsize: 141,
    },
  ],
  [
    'a smaller version paying 301 sat, the own rate at its margin',
    'replacement',
    1,
    { ...NO_CHANGE, inputs: [40301], fee: 301, coins: [50000], ancestors: [tx(A, 1000, 1000)] },
    { min: 2.9, refused: 'FeeRateTooLow' },
    { min: 1.4, refused: 'FeeRateTooLow' },
  ],
  [
    'a smaller version paying 428 sat, the own rate at its margin',
    'replacement',
    1,
    { ...NO_CHANGE, inputs: [40428], fee: 428, coins: [50000], ancestors: [tx(A, 1000, 1000)] },
    { min: 4, refused: 'FeeRateTooLow' },
    { min: 1.5, refused: 'FeeRateTooLow' },
  ],
  [
    'a smaller version paying 492 sat, the own rate at its margin',
    'replacement',
    1,
    { ...NO_CHANGE, inputs: [40492], fee: 492, coins: [50000], ancestors: [tx(A, 1000, 1000)] },
    { min: 4.6, refused: 'FeeRateTooLow' },
    { min: 1.6, refused: 'FeeRateTooLow' },
  ],
  [
    'two take-points of the same least fee',
    'replacement',
    2.5,
    { ...LIVE_P, fee: 141, ancestors: [tx(G, 100, 250), tx(A, 100, 0)] },
    {
      addedInputs: 0,
      additionalFee: 462,
      amount: 40000,
      change: 59397,
      currentFee: 141,
      currentFeeRate: 1,
      fee: 603,
      feeRate: 4.3,
      packageFee: { ancestorCount: 2, ancestorVsize: 100, fee: 250 },
      remaining: 59397,
      vsize: 141,
    },
    {
      addedInputs: 0,
      additionalFee: 462,
      amount: 40000,
      change: 59397,
      currentFee: 141,
      currentFeeRate: 0.6,
      fee: 603,
      feeRate: 4.3,
      packageFee: { ancestorCount: 2, ancestorVsize: 200, fee: 250 },
      packageFeeRate: 2.5,
      remaining: 59397,
      vsize: 141,
    },
  ],
  [
    'two take-points of the same least fee, for a child',
    'child',
    2.5,
    parentPaying(141, { more: [tx(G, 100, 250), tx(A, 100, 0)] }),
    {
      additionalFee: 737,
      amount: 59263,
      currentFee: 391,
      currentFeeRate: 1.2,
      fee: 737,
      feeRate: 2.6,
      packageFee: { ancestorCount: 3, ancestorVsize: 241, fee: 462 },
      remaining: 59263,
      vsize: 110,
    },
    {
      additionalFee: 737,
      amount: 59263,
      currentFee: 391,
      currentFeeRate: 0.6,
      fee: 737,
      feeRate: 2.5,
      packageFee: { ancestorCount: 3, ancestorVsize: 341, fee: 462 },
      remaining: 59263,
      vsize: 110,
    },
  ],
  [
    'the own rate passes exactly at the highest rate',
    'replacement',
    1,
    { ...NO_CHANGE, inputs: [50989], amount: 40000, fee: 10989, coins: [50000] },
    { min: 100, refused: 'FeeRateTooLow' },
    { min: 100, refused: 'FeeRateTooLow' },
  ],
  [
    'the own rate passes just above the highest rate',
    'replacement',
    1,
    { ...NO_CHANGE, inputs: [51005], amount: 40000, fee: 11005, coins: [50000] },
    { min: 100.2, refused: 'FeeRateTooLow' },
    { refused: 'SpeedUpNotPossible' },
  ],
];

describe("the transcriptions answer as wallet-api's planners", () => {
  it.each(REAL)('%s (%s at %s sat/vB)', (_name, kind, rate, state, develop, pr204) => {
    if (kind === 'replacement') {
      expect([developReplacement(state as Live, rate), replacement204(state as Live, rate, 100)]).toEqual([
        develop,
        pr204,
      ]);
    } else {
      expect([developChild(state as Parent, rate), child204(state as Parent, rate)]).toEqual([develop, pr204]);
    }
  });

  it("#204's search for `min` stops at the highest rate a prepare offers", () => {
    // The version smaller than its replacement, whose own rate the replacement passes at 3.5 sat/vB (row above).
    const live: Live = {
      ...NO_CHANGE,
      inputs: [41_650],
      fee: 1_650,
      coins: [50_000],
      ancestors: [tx(A, 1_000, 1_000)],
    };
    expect(replacement204(live, 1.2, 3.5)).toEqual({ refused: 'FeeRateTooLow', min: 3.5 });
    expect(replacement204(live, 1.2, 3.4)).toEqual({ refused: 'SpeedUpNotPossible' });
  });
});

type Judged = Exclude<Model, { api: 'deliberate' }>;
const replacement = (api: Judged['api'], rate: number, live: Live, fees?: Estimates): Judged => ({
  api,
  rate,
  state: { kind: 'replacement', live },
  ...(fees ? { fees } : {}),
});
const child = (api: Judged['api'], rate: number, parent: Parent, fees?: Estimates): Judged => ({
  api,
  rate,
  state: { kind: 'child', parent },
  ...(fees ? { fees } : {}),
});
const WIDE: Estimates = { ...ESTIMATES, wide: true };

type Mocked = { prepare?: Record<string, unknown>; [MODEL]?: Model };

// A mocked answer: the figures of the model's wallet-api, with `change` laid over them.
function answer(model: Model, change: Record<string, unknown> = {}): Mocked {
  const plan = model.api === 'deliberate' ? {} : expectedOf(model);
  return { prepare: { prepareId: 'x', ...plan, ...change }, [MODEL]: model };
}

// The prepare a model answers: a replacement of P, or a child of its parent.
const targetOf = (model: Model | undefined): Target =>
  model?.api !== 'deliberate' && model?.state.kind === 'child'
    ? { direction: 'incoming', txid: model.state.parent.txid }
    : { direction: 'outgoing', txid: P };

// The faults of one guard for the answers, each given at the rate of its model to the prepare it answers.
function faultsOf(...answers: Mocked[]): string[] {
  const guard = new AnswerGuard();
  for (const each of answers) {
    const model = each[MODEL];
    guard.check(each, { feeRateSatPerVb: model && model.api !== 'deliberate' ? model.rate : 10 }, targetOf(model));
  }
  return guard.faults;
}

describe('the guard fails what no wallet-api answers', () => {
  it('passes the answers of either wallet-api, an answer given on purpose and no answer, and keeps them', () => {
    const guard = new AnswerGuard();
    const develop = answer(replacement('develop', 10, LIVE_P));
    guard.check(develop, { feeRateSatPerVb: 10 }, { direction: 'outgoing', txid: P });
    guard.check(
      answer(child('204', 10, parentPaying(211))),
      { feeRateSatPerVb: 10 },
      targetOf(child('204', 10, parentPaying(211))),
    );
    guard.check(answer({ api: 'deliberate', why: 'a test of the guard' }, { fee: 1 }), undefined, {
      direction: 'outgoing',
      txid: P,
    });
    guard.check(undefined, { feeRateSatPerVb: 10 }, { direction: 'outgoing', txid: P });
    expect(guard.faults).toEqual([]);
    expect(guard.answers.map((each) => [each.rate, each.model.api, each.figures.fee])).toEqual([
      [10, 'develop', 1_410],
      [10, '204', 2_299],
      [NaN, 'deliberate', 1],
    ]);
    guard.reset();
    expect([guard.answers, guard.faults]).toEqual([[], []]);
  });

  it('fails a #204 answer whose figures are not its planner’s (a fee of 1 sat, 281 sat less than the live one)', () => {
    expect(faultsOf(answer(replacement('204', 10, LIVE_P), { fee: 1, additionalFee: -281 }))).toEqual([
      expect.stringContaining('wallet-api 204 answers'),
    ]);
    // A figure #204 does not send fails as well, unless it is named as a field of a later wallet-api.
    expect(faultsOf(answer(child('204', 10, parentPaying(211)), { packageFeeRate: 10.5 }))).toHaveLength(1);
    const hypothetical = { ...child('204', 10, parentPaying(211)), hypothetical: ['packageFeeRate'] };
    expect(faultsOf(answer(hypothetical, { packageFeeRate: 10.5 }))).toEqual([]);
  });

  it('fails a develop answer that leaves out what an unconfirmed ancestor lacks (18,000 vB paying 100 sat)', () => {
    const live = { ...LIVE_P, ancestors: [tx(G, 18_000, 100)] };
    const withoutAncestor = developReplacement(LIVE_P, 3) as Record<string, unknown>;
    expect(faultsOf(answer(replacement('develop', 3, live), withoutAncestor))).toEqual([
      expect.stringContaining('wallet-api develop answers'),
    ]);
    expect(faultsOf(answer(replacement('develop', 3, live)))).toEqual([]);
    // At 10 sat/vB develop refuses it: no answer at all.
    expect(faultsOf({ prepare: { fee: 1_410 }, [MODEL]: replacement('develop', 10, live) })).toEqual([
      expect.stringContaining('refuses'),
    ]);
  });

  it('fails a child answer computed for another parent than its state (the parent paying 211, not 141)', () => {
    const forAnother = developChild(parentPaying(141), 10) as Record<string, unknown>;
    expect(faultsOf(answer(child('develop', 10, parentPaying(211)), forAnother))).toEqual([
      expect.stringContaining('wallet-api develop answers'),
    ]);
  });

  it('fails an answer without a model or without figures, and one for another rate than the prepare asked', () => {
    const guard = new AnswerGuard();
    const outgoing = { direction: 'outgoing', txid: P };
    guard.check({ prepare: { fee: 1_410 } }, { feeRateSatPerVb: 10 }, outgoing);
    guard.check(answer(replacement('develop', 10, LIVE_P)), { feeRateSatPerVb: 12 }, outgoing);
    guard.check({ [MODEL]: replacement('develop', 10, LIVE_P) }, { feeRateSatPerVb: 10 }, outgoing);
    expect(guard.faults).toEqual([
      'an answer at 10 sat/vB without a model: {"fee":1410}',
      'an answer for 10 sat/vB to a prepare at 12',
      expect.stringMatching(/^an answer at 10 sat\/vB: \{\}, wallet-api develop answers \{/),
    ]);
  });

  it('fails an answer of another direction or of another parent than the prepare asked for', () => {
    const guard = new AnswerGuard();
    const childAnswer = answer(child('develop', 10, parentPaying(141)));
    guard.check(childAnswer, { feeRateSatPerVb: 10 }, { direction: 'outgoing', txid: PARENT });
    guard.check(childAnswer, { feeRateSatPerVb: 10 }, { direction: 'incoming', txid: G });
    guard.check(
      answer(replacement('develop', 10, LIVE_P)),
      { feeRateSatPerVb: 10 },
      { direction: 'incoming', txid: P },
    );
    expect(guard.faults).toEqual([
      `an incoming answer for ${PARENT} to a prepare of {"direction":"outgoing","txid":"${PARENT}"}`,
      `an incoming answer for ${PARENT} to a prepare of {"direction":"incoming","txid":"${G}"}`,
      `an outgoing answer for ${P} to a prepare of {"direction":"incoming","txid":"${P}"}`,
    ]);
  });

  it.each<[string, Judged]>([
    ['an input without value', replacement('develop', 10, { ...LIVE_P, inputs: [0], amount: 1 })],
    ['an input of a fraction of a sat', replacement('develop', 10, { ...LIVE_P, inputs: [100_000.5] })],
    ['no amount', replacement('develop', 10, { ...LIVE_P, amount: 0 })],
    ['more than 200 inputs', replacement('develop', 10, { ...LIVE_P, inputs: Array(201).fill(1_000), amount: 1_000 })],
    ['no fee', replacement('develop', 10, { ...LIVE_P, fee: 0 })],
    ['a fee of a fraction of a sat', replacement('develop', 10, { ...LIVE_P, fee: 282.5 })],
    ['a fee above the inputs', replacement('develop', 10, { ...LIVE_P, fee: 60_001 })],
    ['a change of 100 sat, below the dust limit', replacement('develop', 10, { ...LIVE_P, fee: 59_900 })],
    ['a size above the estimate', replacement('develop', 10, { ...LIVE_P, vsize: 142 })],
    ['a size below the estimate less a byte per input', replacement('develop', 10, { ...LIVE_P, vsize: 139 })],
    ['a size of a fraction of a byte', replacement('develop', 10, { ...LIVE_P, vsize: 140.5 })],
    [
      'a size above the estimate of one output, without change',
      replacement('develop', 10, { ...NO_CHANGE, vsize: 111 }),
    ],
    ['a coin without value', replacement('develop', 10, { ...LIVE_SMALL, coins: [1_500, 0] })],
    [
      'a coin of a fraction of a sat',
      replacement('develop', 10, { ...LIVE_SMALL, coins: [{ value: 1_500.5, previousBytes: 113 }] }),
    ],
    ['coins not largest first', replacement('develop', 10, { ...LIVE_SMALL, coins: [1_200, 1_500] })],
    [
      'an ancestor listed twice',
      replacement('develop', 10, { ...LIVE_P, ancestors: [tx(G, 100, 100), tx(G, 100, 100)] }),
    ],
    ['an ancestor txid that is no txid', replacement('204', 10, { ...LIVE_P, ancestors: [tx('g', 100, 100)] })],
    ['an ancestor of 0 vB', replacement('develop', 10, { ...LIVE_P, ancestors: [tx(G, 0, 100)] })],
    ['an ancestor of a fraction of a byte', replacement('develop', 10, { ...LIVE_P, ancestors: [tx(G, 100.5, 100)] })],
    ['an ancestor paying less than nothing', replacement('develop', 10, { ...LIVE_P, ancestors: [tx(G, 100, -1)] })],
    [
      'an ancestor whose parent is not listed',
      replacement('develop', 10, { ...LIVE_P, ancestors: [tx(A, 100, 100, [G])] }),
    ],
    [
      'an ancestor that is its own ancestor',
      replacement('204', 10, { ...LIVE_P, ancestors: [tx(G, 100, 100, [A]), tx(A, 100, 100, [G])] }),
    ],
    ['a parent without free output', child('develop', 10, parentPaying(141, { outputs: [] }))],
    [
      'a parent of more than 200 free outputs',
      child('develop', 10, parentPaying(141, { outputs: Array(201).fill(1_000) })),
    ],
    ['an output without value', child('develop', 10, parentPaying(141, { outputs: [0] }))],
    [
      'a parent not among its own ancestors',
      child('develop', 10, { ...parentPaying(141), ancestors: [tx(G, 141, 141)] }),
    ],
    [
      'a parent whose ancestor is listed twice',
      child('204', 10, parentPaying(141, { more: [tx(G, 100, 100), tx(G, 100, 100)] })),
    ],
  ])('fails a state it cannot judge: %s', (_name, state) => {
    expect(faultsOf({ prepare: {}, [MODEL]: state })).toEqual([
      expect.stringContaining('a state the guard cannot judge'),
    ]);
  });

  it('judges a state whose ancestors meet again (a diamond)', () => {
    expect(
      faultsOf(
        answer(
          replacement('204', 3, { ...LIVE_P, inputs: [50_000, 50_000], fee: 464, vsize: 208, ancestors: DIAMOND }),
        ),
      ),
    ).toEqual([]);
  });

  it('judges the smallest values: an input, a coin and an output of 1 sat, equal coins, txids with zeros', () => {
    const tiny: Live = { ...LIVE_P, inputs: [100_000, 1], vsize: 209, fee: 418, coins: [1_500, 1_500, 1] };
    expect(faultsOf(answer(replacement('develop', 10, tiny)))).toEqual([]);
    const tied = parentPaying(593, { more: TIED, vsize: 200, outputs: [60_000, 1] });
    expect(faultsOf(answer(child('204', 10, tied)))).toEqual([]);
  });

  it('fails a change of 1 sat, an output of 0 sat after one with value, and 201 inputs of the right size', () => {
    expect(faultsOf({ prepare: {}, [MODEL]: replacement('develop', 10, { ...LIVE_P, fee: 59_999 }) })).toEqual([
      'a state the guard cannot judge: a live version with a change of 1 sat',
    ]);
    expect(
      faultsOf({ prepare: {}, [MODEL]: child('develop', 10, parentPaying(141, { outputs: [1_000, 0] })) }),
    ).toEqual(['a state the guard cannot judge: a parent output without value']);
    const many: Live = {
      inputs: Array(201).fill(1_000),
      amount: 1_000,
      fee: 13_000,
      vsize: vsizeOf(201, 2),
      coins: [],
    };
    expect(faultsOf({ prepare: {}, [MODEL]: replacement('develop', 10, many) })).toEqual([
      'a state the guard cannot judge: a live version of 201 inputs',
    ]);
  });

  it('judges a dense set of ancestors, each a child of all before it, at once', () => {
    const dense = (count: number) =>
      Array.from({ length: count }, (_each, i) =>
        tx(
          chainId(i + 1),
          100,
          100,
          Array.from({ length: i }, (_parent, j) => chainId(j + 1)),
        ),
      );
    const started = Date.now();
    expect(faultsOf(answer(replacement('develop', 3, { ...LIVE_P, ancestors: dense(24) })))).toEqual([]);
    // 40 of them: more than a payment may have, judged as fast (each one reached once, not along every path).
    expect(faultsOf({ prepare: {}, [MODEL]: replacement('develop', 3, { ...LIVE_P, ancestors: dense(40) }) })).toEqual([
      expect.stringContaining('TooManyUnconfirmedAncestors'),
    ]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('forgets every fault and every answer when it is reset', () => {
    const guard = new AnswerGuard();
    const outgoing = { direction: 'outgoing', txid: P };
    guard.check({ prepare: { fee: 1 } }, { feeRateSatPerVb: 10 }, outgoing);
    guard.check({ prepare: { fee: 2 } }, { feeRateSatPerVb: 10 }, outgoing);
    guard.check(answer(replacement('develop', 10, LIVE_P)), { feeRateSatPerVb: 10 }, outgoing);
    expect([guard.faults.length, guard.answers.length]).toEqual([2, 1]);
    guard.reset();
    expect([guard.faults, guard.answers]).toEqual([[], []]);
    // Its live versions too: after the reset an older version is no step back.
    guard.check(answer(replacement('develop', 10, { ...LIVE_P, fee: 846 })), { feeRateSatPerVb: 10 }, outgoing);
    guard.reset();
    guard.check(answer(replacement('develop', 10, LIVE_P)), { feeRateSatPerVb: 10 }, outgoing);
    expect(guard.faults).toEqual([]);
  });

  it('judges the edges of a state: a size a byte per input below the estimate, a fee of the whole change', () => {
    expect(faultsOf(answer(replacement('develop', 10, { ...LIVE_P, vsize: 140 })))).toEqual([]);
    expect(faultsOf(answer(replacement('develop', 10, { ...LIVE_P, fee: 60_000, vsize: 110 })))).toEqual([
      expect.stringContaining('refuses'),
    ]);
    expect(faultsOf(answer(replacement('develop', 423.6, { ...LIVE_P, fee: 59_706 }, WIDE)))).toEqual([]);
    expect(faultsOf(answer(child('develop', 10, parentPaying(141, { outputs: Array(200).fill(1_000) }))))).toEqual([]);
    expect(
      faultsOf(
        answer(
          replacement('develop', 10, {
            ...LIVE_P,
            inputs: Array(200).fill(1_000),
            amount: 100_000,
            fee: 13_651,
            vsize: 13_651,
          }),
        ),
      ),
    ).toEqual([expect.stringContaining('refuses')]);
  });
});

describe('the guard fails a state that cannot follow the one before', () => {
  it('a live version that pays less than the earlier one plus 0.1 sat/vB of its size (1,670, then 1,675 sat)', () => {
    expect(
      faultsOf(
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_670 })),
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_675 })),
      ),
    ).toEqual([
      "a live version paying 1675 sat for 141 vB after one paying 1670 sat: wallet-api's replacements pay at least 1685",
    ]);
    // 1,685 sat follows (wallet-api then asks 12.1 sat/vB), and the same version again.
    expect(
      faultsOf(
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_670 })),
        answer(replacement('develop', 12.1, { ...LIVE_P, fee: 1_685 })),
        answer(replacement('develop', 12.1, { ...LIVE_P, fee: 1_685 })),
      ),
    ).toEqual([]);
    // Never back to an older version, also after another one in between.
    expect(
      faultsOf(
        answer(replacement('develop', 10, { ...LIVE_P, fee: 846 })),
        answer(replacement('develop', 12.1, { ...LIVE_P, fee: 1_685 })),
        answer(replacement('develop', 13, { ...LIVE_P, fee: 1_699 })),
      ),
    ).toEqual([expect.stringContaining('after one paying 1685 sat')]);
  });

  it('a live version of another payment: another amount, or without an input of the earlier one', () => {
    const another = (live: Live, rate = 10) =>
      faultsOf(answer(replacement('develop', 10, LIVE_SMALL)), answer(replacement('develop', rate, live)));
    expect(another({ ...LIVE_SMALL, amount: 39_000, fee: 600 })).toEqual([expect.stringContaining('another payment')]);
    expect(another({ ...LIVE_P, fee: 600 })).toEqual([expect.stringContaining('another payment')]);
    // A version that added a coin keeps every input of the earlier one.
    expect(another({ ...LIVE_SMALL, inputs: [41_000, 1_500], fee: 2_090, vsize: 209, coins: [1_200] }, 10.1)).toEqual(
      [],
    );
    // A version of two inputs that added a third keeps both of the earlier one.
    const two: Live = { ...LIVE_P, inputs: [50_000, 10_000], amount: 40_000, vsize: 209, fee: 418 };
    expect(
      faultsOf(
        answer(replacement('develop', 10, two)),
        answer(replacement('develop', 10, { ...two, inputs: [50_000, 10_000, 1_200], fee: 2_700, vsize: 277 })),
      ),
    ).toEqual([]);
    // The same input value twice: the newer version must keep both.
    expect(
      faultsOf(
        answer(replacement('develop', 10, { ...LIVE_P, inputs: [50_000, 50_000], vsize: 209, fee: 418 })),
        answer(
          replacement('develop', 10, { ...LIVE_P, inputs: [50_000, 10_000], amount: 40_000, vsize: 209, fee: 1_000 }),
        ),
      ),
    ).toEqual([expect.stringContaining('another payment')]);
  });

  it('an unconfirmed transaction whose fee, size or parents changed under the same txid', () => {
    const twice = (before: Ancestor[], after: Ancestor[]) =>
      faultsOf(
        answer(replacement('develop', 3, { ...LIVE_P, ancestors: before })),
        answer(replacement('develop', 3, { ...LIVE_P, ancestors: after })),
      );
    expect(twice([tx(G, 18_000, 26_497)], [tx(G, 18_000, 30_000)])).toEqual([
      expect.stringContaining(`the unconfirmed ${G} changed`),
    ]);
    expect(twice([tx(G, 18_000, 26_497)], [tx(G, 18_001, 26_497)])).toHaveLength(1);
    expect(twice([tx(G, 100, 100), tx(A, 100, 100)], [tx(G, 100, 100, [A]), tx(A, 100, 100)])).toHaveLength(1);
  });

  it('passes what the chain allows: an ancestor in a block, a coin spent, a fee learned later', () => {
    expect(
      faultsOf(
        answer(replacement('204', 2, { ...LIVE_P, ancestors: [tx(G, 1_000, 100), tx(A, 17_000, 26_397, [G])] })),
        answer(replacement('204', 2, { ...LIVE_P, ancestors: [tx(A, 17_000, 26_397)] })),
      ),
    ).toEqual([]);
    expect(
      faultsOf(
        answer(replacement('develop', 10, LIVE_SMALL)),
        answer(replacement('develop', 10, { ...LIVE_SMALL, coins: [1_200] })),
      ),
    ).toEqual([]);
    expect(
      faultsOf(
        answer(child('develop', 10, parentPaying(141, { more: [tx(G, 100, null)] }))),
        answer(child('develop', 10, parentPaying(141, { more: [tx(G, 100, 50)] }))),
      ),
    ).toEqual([]);
  });
});

describe("the rate check of both routes (wallet-api's speedUpRate before either plan)", () => {
  it('reads a rate in steps of 0.1 sat/vB within float precision, and nothing else', () => {
    expect([0.1, 0.3, 2.2, 1000].map(feeRateSteps)).toEqual([1, 3, 22, 10_000]);
    expect([0.15, 12.34, NaN, Infinity, '2', undefined].map(feeRateSteps)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    // Within float precision of a step (1e-6 of a step): 0.10000005 and 0.09999995 are one step, 0.1000002 is none; a
    // rate beyond the safe integers is none either.
    expect([0.10000005, 0.09999995, 0.1000002, 1e300].map(feeRateSteps)).toEqual([1, 1, undefined, undefined]);
    expect([0.1, 1000, 50].map(isValidFeeRate)).toEqual([true, true, true]);
    expect([0, 0.05, 1000.1, 2_000, 12.34].map(isValidFeeRate)).toEqual([false, false, false, false, false]);
  });

  it('bounds a rate from 0.1 to five times `fast`, at least 10 and at most 1000, or to 1000 with nextBlockFee', () => {
    expect(feeRateLimits(ESTIMATES)).toEqual({ min: 0.1, max: 50 });
    expect(feeRateLimits({ fast: 1, normal: 1, slow: 1 })).toEqual({ min: 0.1, max: 10 });
    expect(feeRateLimits({ fast: 2.3, normal: 1, slow: 1 })).toEqual({ min: 0.1, max: 11.5 });
    expect(feeRateLimits({ fast: 300, normal: 1, slow: 1 })).toEqual({ min: 0.1, max: 1000 });
    expect(feeRateLimits(WIDE)).toEqual({ min: 0.1, max: 1000 });
    expect(feesOf()).toEqual({ rates: { fast: 10, normal: 5, slow: 1 }, custom: { min: 0.1, max: 50 } });
  });

  it('refuses a rate off the grid or outside 0.1 to 1000 (FeeRateChoiceInvalid), then one outside the bounds', () => {
    for (const rate of [12.34, 0.05, 2_000, 10.04]) {
      expect(expectedOf(replacement('develop', rate, LIVE_P))).toEqual({ refused: 'FeeRateChoiceInvalid' });
      expect(expectedOf(child('204', rate, parentPaying(141)))).toEqual({ refused: 'FeeRateChoiceInvalid' });
    }
    expect(expectedOf(replacement('204', 60, LIVE_P))).toEqual({ refused: 'FeeRateOutOfRange', min: 0.1, max: 50 });
    expect(expectedOf(child('develop', 60, parentPaying(141)))).toEqual({
      refused: 'FeeRateOutOfRange',
      min: 0.1,
      max: 50,
    });
    // Both bounds belong to the range: at 0.1 the replacement's floor refuses, at 50 it plans.
    expect(expectedOf(replacement('develop', 0.1, LIVE_P))).toEqual({ refused: 'FeeRateTooLow', min: 2.1 });
    expect(expectedOf(replacement('develop', 50, LIVE_P))).toMatchObject({ fee: 7_050 });
    // The same rate within wider bounds plans, and the answer names them.
    expect(expectedOf(replacement('develop', 60, LIVE_P, WIDE))).toMatchObject({
      feeRateLimits: { min: 0.1, max: 1000 },
    });
    expect(refusalOf(replacement('develop', 60, LIVE_P))).toEqual({
      status: 422,
      code: 'FeeRateOutOfRange',
      fields: { min: 0.1, max: 50 },
    });
    expect(refusalOf(replacement('develop', 12.34, LIVE_P)).status).toBe(400);
    expect(refusalOf(replacement('204', 2, { ...NO_CHANGE, fee: 1_342 }, WIDE))).toMatchObject({ status: 422 });
    expect(refusalOf(child('204', 10, { ...parentPaying(141), ancestors: [] })).status).toBe(409);
    expect(() => refusalOf(replacement('develop', 10, LIVE_P))).toThrow('answers 10 sat/vB here with figures');
  });

  it("searches #204's `min` up to the bounds' maximum", () => {
    // P pays 49.9 sat/vB: 50 is the first rate above it, the highest of the bounds (fast 10); with fast 9 (bounds to 45)
    // no rate works.
    const live = { ...LIVE_P, fee: 7_035 };
    expect(expectedOf(replacement('204', 10, live))).toEqual({ refused: 'FeeRateTooLow', min: 50 });
    expect(expectedOf(replacement('204', 10, live, { fast: 9, normal: 1, slow: 1 }))).toEqual({
      refused: 'SpeedUpNotPossible',
    });
  });

  it("refuses a child whose parent's raw transaction alone fills the PSBT bound, and spends as many outputs as fit", () => {
    expect(expectedOf(child('develop', 10, { ...parentPaying(141), bytes: 600_001 }))).toEqual({
      refused: 'PsbtTooLarge',
    });
    expect(expectedOf(child('204', 10, { ...parentPaying(141), bytes: 600_001 }))).toEqual({ refused: 'PsbtTooLarge' });
    // Two copies fit: the child spends the two largest of three outputs, 50,000 sat, for 178 vB at 10 sat/vB (1,780 sat)
    // and the parent's lack of 1,269 sat.
    const three = { ...parentPaying(141, { outputs: [10_000, 30_000, 20_000] }), bytes: 300_000 };
    expect(expectedOf(child('develop', 10, three))).toMatchObject({ vsize: 178, amount: 50_000 - 1_780 - 1_269 });
    expect(vsizeOf(2, 1)).toBe(178);
  });
});

describe('the guard checks refusals and the rate asked', () => {
  function refusalFaults(error: unknown, rate: number, target: Target = { direction: 'outgoing', txid: P }): string[] {
    const guard = new AnswerGuard();
    guard.checkRefusal(error, { feeRateSatPerVb: rate }, target);
    return guard.faults;
  }
  const refused = (model: Model, fields: Record<string, unknown> = {}) => {
    const expected = model.api === 'deliberate' ? { refused: 'FeeRateTooLow' } : (expectedOf(model) as Refused);
    const { refused: code, ...rest } = expected;
    return Object.assign(new Error(code), { code, ...rest, ...fields, [MODEL]: model });
  };

  it('passes a refusal of the planners exactly as its wallet-api answers it', () => {
    expect(refusalFaults(refused(replacement('develop', 10, { ...LIVE_P, fee: 1_720 })), 10)).toEqual([]);
    expect(refusalFaults(refused(replacement('develop', 60, LIVE_P)), 60)).toEqual([]);
  });

  it('fails a refusal of a planned code without a model, and passes one of another code', () => {
    for (const code of PLANNED_CODES) {
      expect(refusalFaults(Object.assign(new Error(code), { code }), 10)).toEqual([
        expect.stringContaining('without a model'),
      ]);
    }
    expect(refusalFaults(Object.assign(new Error('x'), { code: 'TooManyAddresses' }), 10)).toEqual([]);
    expect(refusalFaults(new Error('no code'), 10)).toEqual([]);
  });

  it('fails a refusal whose code, `min` or bounds differ from its model, or that answers another rate', () => {
    const model = replacement('develop', 10, { ...LIVE_P, fee: 1_720 });
    expect(refusalFaults(refused(model, { min: 12.4 }), 10)).toEqual([expect.stringContaining('develop answers')]);
    expect(refusalFaults(refused(model, { code: 'InsufficientFunds', min: undefined }), 10)).toEqual([
      expect.stringContaining('develop answers'),
    ]);
    expect(refusalFaults(refused(replacement('develop', 60, LIVE_P), { max: 60 }), 60)).toEqual([
      expect.stringContaining('develop answers'),
    ]);
    expect(refusalFaults(refused(model), 11)).toEqual([expect.stringContaining('an answer for 10 sat/vB')]);
    // A modelled refusal at a rate the planners answer with figures.
    expect(
      refusalFaults(
        Object.assign(new Error('x'), { code: 'InsufficientFunds', [MODEL]: replacement('develop', 10, LIVE_P) }),
        10,
      ),
    ).toEqual([expect.stringContaining('develop answers')]);
  });

  it('fails a prepare at a rate the app never sends, also when wallet-api would refuse it as asked', () => {
    expect(refusalFaults(refused(replacement('develop', 12.34, LIVE_P)), 12.34)).toEqual([
      'a prepare at 12.34 sat/vB, a rate the app never sends',
    ]);
    expect(refusalFaults(Object.assign(new Error('x'), { code: 'TooManyAddresses' }), 2_000)).toEqual([
      'a prepare at 2000 sat/vB, a rate the app never sends',
    ]);
    expect(faultsOf(answer(replacement('develop', 12.34, LIVE_P)))).toEqual([
      'a prepare at 12.34 sat/vB, a rate the app never sends',
      expect.stringContaining('refuses'),
    ]);
  });

  it('passes a deliberate refusal and records it', () => {
    const guard = new AnswerGuard();
    const error = Object.assign(new Error('x'), {
      code: 'FeeRateTooLow',
      min: 20,
      [MODEL]: { api: 'deliberate', why: 'a `min` equal to the rate asked' },
    });
    guard.checkRefusal(error, { feeRateSatPerVb: 20 }, { direction: 'outgoing', txid: P });
    expect(guard.faults).toEqual([]);
    expect(guard.answers).toHaveLength(1);
  });

  it('fails an answer whose limits are not the ones of its estimates, and estimates wallet-api never stores', () => {
    const model = replacement('develop', 10, LIVE_P);
    expect(faultsOf(answer(model, { feeRateLimits: { min: 1, max: 100 } }))).toEqual([
      expect.stringContaining('develop answers'),
    ]);
    expect(faultsOf(answer(model))).toEqual([]);
    expect(faultsOf(answer(replacement('develop', 10, LIVE_P, { fast: 10.04, normal: 5, slow: 1 })))).toEqual([
      expect.stringContaining('fee estimates wallet-api never stores'),
    ]);
  });

  it('fails a parent of fewer bytes than any transaction, or of no whole bytes, and an output of no whole sats', () => {
    expect(faultsOf(answer(child('develop', 10, { ...parentPaying(141), bytes: 60 })))).toEqual([]);
    for (const bytes of [59, 10, 141.5]) {
      expect(faultsOf(answer(child('develop', 10, { ...parentPaying(141), bytes })))).toEqual([
        expect.stringContaining(`a parent of ${bytes} bytes`),
      ]);
    }
    expect(faultsOf(answer(child('develop', 10, parentPaying(141, { outputs: [60_000.5] }))))).toEqual([
      expect.stringContaining('a parent output without value'),
    ]);
  });

  it('judges no refusal without an error, a code or a rate option, and forgets the chain on reset', () => {
    const guard = new AnswerGuard();
    const target = { direction: 'outgoing', txid: P };
    guard.checkRefusal(null, { feeRateSatPerVb: 10 }, target);
    guard.checkRefusal(new Error('no code'), { feeRateSatPerVb: 12.34 }, target);
    guard.checkRefusal(Object.assign(new Error('x'), { code: 'TooManyAddresses' }), undefined, target);
    expect(guard.faults).toEqual(['a prepare at NaN sat/vB, a rate the app never sends']);
    // An unconfirmed ancestor keeps its fee within a test; reset starts the next test afresh.
    const live = (fee: number): Live => ({ ...LIVE_P, ancestors: [tx(A, 1_000, fee)] });
    guard.reset();
    guard.check(answer(replacement('develop', 10, live(100))), { feeRateSatPerVb: 10 }, target);
    guard.reset();
    guard.check(answer(replacement('develop', 10, live(200))), { feeRateSatPerVb: 10 }, target);
    expect(guard.faults).toEqual([]);
  });
});
