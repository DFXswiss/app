// The guard of the mocked prepare answers (src/test-support/wallet-api-planners.ts): its transcriptions of wallet-api's
// planners answer as the planners of DFXswiss/wallet-api develop and #204 do (the literal figures below are those
// planners' answers for the same states), and it fails every answer no wallet-api gives, every state it cannot judge and
// every state that cannot follow the one before it in a test.
import {
  AnswerGuard,
  child204,
  developChild,
  developReplacement,
  expectedOf,
  MODEL,
  replacement204,
  type Ancestor,
  type Live,
  type Model,
  type Parent,
} from '../test-support/wallet-api-planners';

const PARENT = 'c'.repeat(64);
const G = '1'.repeat(64);
const A = '2'.repeat(64);
const FUNDING = '4'.repeat(64);
const tx = (txid: string, vsize: number, fee: number | null, parents: string[] = []): Ancestor => ({
  txid,
  fee,
  vsize,
  parents,
});
const LIVE_P: Live = { inputs: [100_000], amount: 40_000, fee: 282, vsize: 141, coins: [] };
const LIVE_SMALL: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [1_500, 1_200] };
const parentPaying = (fee: number, more: Ancestor[] = []): Parent => ({
  txid: PARENT,
  ancestors: [
    ...more,
    tx(
      PARENT,
      141,
      fee,
      more.map((each) => each.txid),
    ),
  ],
  outputs: [60_000],
});
// A chain of `count` unconfirmed transactions of 200 vB paying 1,000 sat each, the oldest first.
const chain = (count: number): Ancestor[] =>
  Array.from({ length: count }, (_each, i) =>
    tx(
      (i + 1).toString(16).padStart(2, '0').repeat(32),
      200,
      1_000,
      i === 0 ? [] : [i.toString(16).padStart(2, '0').repeat(32)],
    ),
  );

type Judged = Exclude<Model, { api: 'deliberate' }>;
const replacement = (api: Judged['api'], rate: number, live: Live): Judged => ({
  api,
  rate,
  state: { kind: 'replacement', live },
});
const child = (api: Judged['api'], rate: number, parent: Parent): Judged => ({
  api,
  rate,
  state: { kind: 'child', parent },
});

type Mocked = { prepare: Record<string, unknown>; [MODEL]: Model };

// A mocked answer: the figures of the model's wallet-api, with `change` laid over them.
function answer(model: Model, change: Record<string, unknown> = {}): Mocked {
  const plan = model.api === 'deliberate' ? {} : expectedOf(model);
  return { prepare: { prepareId: 'x', ...plan, ...change }, [MODEL]: model };
}

// The faults of the guard for the answers, each given at the rate of its model.
function faultsOf(...answers: Mocked[]): string[] {
  const guard = new AnswerGuard();
  for (const each of answers) {
    const model = each[MODEL];
    guard.check(each, { feeRateSatPerVb: model.api === 'deliberate' ? 10 : model.rate });
  }
  return guard.faults;
}

describe("the transcriptions answer as wallet-api's planners", () => {
  it('develop: a replacement from the change, with added coins, the rest to the fee', () => {
    expect(developReplacement(LIVE_P, 10)).toEqual({
      fee: 1_410,
      feeRate: 10,
      currentFee: 282,
      currentFeeRate: 2,
      additionalFee: 1_128,
      remaining: 58_590,
      change: 58_590,
      vsize: 141,
      addedInputs: 0,
      amount: 40_000,
    });
    expect(developReplacement(LIVE_SMALL, 10)).toMatchObject({ fee: 2_090, vsize: 209, addedInputs: 1, change: 410 });
    expect(developReplacement({ ...LIVE_SMALL, coins: [1_200] }, 10)).toMatchObject({ fee: 2_200, change: 0 });
    expect(developReplacement(LIVE_P, 2)).toEqual({ refused: 'FeeRateTooLow', min: 2.1 });
  });

  it('develop: what the unconfirmed ancestors of the inputs lack is added to the fee', () => {
    // An ancestor of 18,000 vB paying 100 sat lacks 53,900 sat at 3 sat/vB (179,900 at 10: more than P's change).
    const live = { ...LIVE_P, ancestors: [tx(G, 18_000, 100)] };
    expect(developReplacement(live, 3)).toMatchObject({
      fee: 54_323,
      additionalFee: 54_041,
      change: 5_677,
      packageFee: { fee: 53_900, ancestorCount: 1, ancestorVsize: 18_000 },
    });
    expect(developReplacement(live, 10)).toEqual({ refused: 'InsufficientFunds' });
    // An ancestor that pays the rate itself adds nothing, and the answer names it all the same.
    expect(developReplacement({ ...LIVE_P, ancestors: [tx(G, 100_859, 400_000)] }, 3)).toMatchObject({
      fee: 423,
      packageFee: { fee: 0, ancestorCount: 1, ancestorVsize: 0 },
    });
  });

  it('both: the ancestor limits, 25 transactions and 101,000 vB with the payment', () => {
    for (const plan of [developReplacement, replacement204]) {
      expect(plan({ ...LIVE_P, ancestors: chain(24) }, 10)).toMatchObject({
        fee: 25_410,
        packageFee: { fee: 24_000, ancestorCount: 24, ancestorVsize: 4_800 },
      });
      expect(plan({ ...LIVE_P, ancestors: chain(25) }, 10)).toEqual({ refused: 'TooManyUnconfirmedAncestors' });
      expect(plan({ ...LIVE_P, ancestors: [tx(G, 100_860, 400_000)] }, 3)).toEqual({
        refused: 'TooManyUnconfirmedAncestors',
      });
    }
    for (const plan of [developChild, child204]) {
      const parent = parentPaying(141, chain(23));
      expect(plan(parent, 10)).not.toHaveProperty('refused');
      expect(plan(parentPaying(141, chain(24)), 10)).toEqual({ refused: 'TooManyUnconfirmedAncestors' });
    }
  });

  it('both: at most 200 inputs, and coins whose previous transaction does not fit the PSBT bound are skipped', () => {
    // No change; at 20 sat/vB a coin of 1,370 sat adds 10 sat, so about 258 coins would pay the fee: more than 200
    // inputs. Coins of 1,400 sat pay it with 64.
    const live: Live = { inputs: [41_000], amount: 40_718, fee: 282, vsize: 110, coins: Array(300).fill(1_370) };
    for (const plan of [developReplacement, replacement204]) {
      expect(plan(live, 20)).toEqual({ refused: 'InsufficientFunds' });
      expect(plan({ ...live, coins: Array(300).fill(1_400) }, 20)).toMatchObject({ addedInputs: 64, fee: 89_882 });
      const large = { value: 5_000, previousBytes: 700_000 };
      expect(plan({ ...LIVE_SMALL, coins: [large, 1_500] }, 10)).toMatchObject({ addedInputs: 1, fee: 2_090 });
      expect(plan({ ...LIVE_SMALL, coins: [large] }, 10)).toEqual({ refused: 'PsbtTooLarge' });
    }
  });

  it('develop: a child pays for its parent and the ancestors taken with it; unknown parents are refused', () => {
    expect(developChild(parentPaying(141), 10)).toEqual({
      fee: 2_369,
      feeRate: 10,
      currentFee: 141,
      currentFeeRate: 1,
      additionalFee: 2_369,
      amount: 57_631,
      remaining: 57_631,
      vsize: 110,
      packageFee: { fee: 1_269, ancestorCount: 1, ancestorVsize: 141 },
    });
    // A grandparent of 5,000 sat / 100 vB is mined alone at 10 sat/vB; the parent of 200 sat / 100 vB lacks 800.
    const family = parentPaying(200, [tx(G, 100, 5_000)]);
    family.ancestors[1] = { ...family.ancestors[1], vsize: 100 };
    expect(developChild(family, 10)).toMatchObject({ fee: 1_900, currentFee: 5_200, currentFeeRate: 26 });
    const unknown = parentPaying(141);
    unknown.ancestors[0] = { ...unknown.ancestors[0], unknownParents: true };
    expect(developChild(unknown, 10)).toEqual({ refused: 'AncestryUnknown' });
  });

  it("#204: the example of the pull request, the package rates and the floor of the live version's package", () => {
    expect(replacement204({ ...LIVE_P, ancestors: [tx(G, 18_000, 26_497)] }, 2)).toEqual({
      fee: 9_785,
      feeRate: 69.4,
      currentFee: 282,
      currentFeeRate: 1.5,
      additionalFee: 9_503,
      remaining: 50_215,
      change: 50_215,
      vsize: 141,
      addedInputs: 0,
      amount: 40_000,
      packageFeeRate: 2,
      packageFee: { fee: 9_503, ancestorCount: 1, ancestorVsize: 18_000 },
    });
    // develop refuses 2 sat/vB there: its floor is the live version's own rate.
    expect(developReplacement({ ...LIVE_P, ancestors: [tx(G, 18_000, 26_497)] }, 2)).toEqual({
      refused: 'FeeRateTooLow',
      min: 2.1,
    });
    expect(replacement204({ ...LIVE_P, ancestors: [tx(A, 17_000, 26_397)] }, 2)).toMatchObject({
      fee: 7_885,
      feeRate: 56,
      currentFeeRate: 1.6,
      packageFeeRate: 2,
    });
    expect(replacement204({ ...LIVE_P, ancestors: [tx(G, 18_000, null)] }, 2)).toEqual({ refused: 'AncestryUnknown' });
    // The rest of 110 sat goes to the fee: 2,200 sat for 209 vB, its own rate rounded up, the package rate down.
    expect(replacement204({ ...LIVE_SMALL, coins: [1_200] }, 10)).toMatchObject({
      fee: 2_200,
      feeRate: 10.6,
      packageFeeRate: 10.5,
    });
  });

  it('#204: a child rounds the parent’s rate up and its own down, and refuses a rate up to the parent’s', () => {
    expect(child204(parentPaying(211), 10)).toMatchObject({
      fee: 2_299,
      feeRate: 10,
      currentFeeRate: 1.5,
      packageFee: { fee: 1_199, ancestorCount: 1, ancestorVsize: 141 },
    });
    expect(child204(parentPaying(310), 10)).toMatchObject({ fee: 2_200, currentFeeRate: 2.2 });
    // 528 sat for 251 vB: 2.1 rounded down (develop's feeRate rounds up: 6.2 for the child at 6.1 sat/vB).
    expect(child204(parentPaying(245), 2.1)).toMatchObject({ fee: 283, feeRate: 2.1, currentFeeRate: 1.8 });
    expect(child204(parentPaying(141), 6.1)).toMatchObject({ fee: 1_391, feeRate: 6.1 });
    expect(developChild(parentPaying(141), 6.1)).toMatchObject({ fee: 1_391, feeRate: 6.2 });
    expect(child204(parentPaying(310), 2.2)).toEqual({ refused: 'ParentFeeSufficient' });
    expect(child204({ ...parentPaying(141), txid: G }, 10)).toEqual({ refused: 'ParentConfirmed' });
  });
});

describe('the guard fails what no wallet-api answers', () => {
  it('passes the answers of either wallet-api and an answer given on purpose', () => {
    expect(
      faultsOf(
        answer(replacement('develop', 10, LIVE_P)),
        answer(replacement('204', 2, { ...LIVE_P, ancestors: [tx(G, 18_000, 26_497)] })),
        answer(child('develop', 10, parentPaying(141))),
        answer({ api: 'deliberate', why: 'a test of the guard' }, { fee: 1 }),
      ),
    ).toEqual([]);
    expect(faultsOf(answer(child('204', 10, parentPaying(211))))).toEqual([]);
  });

  it('fails a #204 answer whose figures are not its planner’s (a fee of 1 sat, 281 sat less than the live one)', () => {
    const model = replacement('204', 10, LIVE_P);
    expect(faultsOf(answer(model, { fee: 1, additionalFee: -281 }))).toEqual([
      expect.stringContaining('wallet-api 204 answers'),
    ]);
    // A figure #204 does not send fails as well, unless it is named as a field of a later wallet-api.
    expect(faultsOf(answer(child('204', 10, parentPaying(211)), { packageFeeRate: 10.5 }))).toHaveLength(1);
    expect(
      faultsOf(
        answer({ ...child('204', 10, parentPaying(211)), hypothetical: ['packageFeeRate'] }, { packageFeeRate: 10.5 }),
      ),
    ).toEqual([]);
  });

  it('fails a develop answer that leaves out what an unconfirmed ancestor lacks (18,000 vB paying 100 sat)', () => {
    const live = { ...LIVE_P, ancestors: [tx(G, 18_000, 100)] };
    const withoutAncestor = developReplacement(LIVE_P, 3);
    expect(faultsOf(answer(replacement('develop', 3, live), withoutAncestor as Record<string, unknown>))).toEqual([
      expect.stringContaining('wallet-api develop answers'),
    ]);
    // At 10 sat/vB develop refuses it: no answer at all.
    expect(faultsOf(answer(replacement('develop', 3, live)))).toEqual([]);
    const at10 = { prepare: { fee: 1_410 }, [MODEL]: replacement('develop', 10, live) };
    expect(faultsOf(at10)).toEqual([expect.stringContaining('refuses')]);
  });

  it('fails a child answer computed for another parent than its state (the parent paying 211, not 141)', () => {
    const forAnother = developChild(parentPaying(141), 10) as Record<string, unknown>;
    expect(faultsOf(answer(child('develop', 10, parentPaying(211)), forAnother))).toEqual([
      expect.stringContaining('wallet-api develop answers'),
    ]);
  });

  it('fails an answer without a model, and one for another rate than the prepare asked', () => {
    const guard = new AnswerGuard();
    guard.check({ prepare: { fee: 1_410 } }, { feeRateSatPerVb: 10 });
    guard.check(answer(replacement('develop', 10, LIVE_P)), { feeRateSatPerVb: 12 });
    expect(guard.faults).toEqual([
      expect.stringContaining('without a model'),
      expect.stringContaining('an answer for 10 sat/vB to a prepare at 12'),
    ]);
  });

  it('fails a state it cannot judge', () => {
    const states: Judged[] = [
      replacement('develop', 10, { ...LIVE_P, fee: 59_900 }), // a change of 100 sat, below the dust limit
      replacement('develop', 10, { ...LIVE_P, vsize: 150 }), // larger than its inputs and outputs allow
      replacement('develop', 10, { ...LIVE_SMALL, coins: [1_200, 1_500] }), // coins not largest first
      replacement('develop', 10, { ...LIVE_P, ancestors: [tx(A, 100, 100, [G])] }), // a parent not listed
      replacement('204', 10, { ...LIVE_P, ancestors: [tx(G, 100, 100, [A]), tx(A, 100, 100, [G])] }), // a cycle
      replacement('204', 10, { ...LIVE_P, ancestors: [tx('g', 100, 100)] }), // no txid
      child('develop', 10, { ...parentPaying(141), ancestors: [tx(G, 141, 141)] }), // the parent not among them
      child('develop', 10, { ...parentPaying(141), outputs: [] }),
    ];
    for (const state of states) {
      expect(faultsOf({ prepare: {}, [MODEL]: state })).toEqual([expect.stringContaining('cannot judge')]);
    }
  });
});

describe('the guard fails a state that cannot follow the one before', () => {
  it('a live version that pays less than the earlier one plus 0.1 sat/vB of its size (1,670, then 1,675 sat)', () => {
    expect(
      faultsOf(
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_670 })),
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_675 })),
      ),
    ).toEqual([expect.stringContaining('replacements pay at least 1685')]);
    // 1,685 sat follows; wallet-api then asks 12.1 sat/vB.
    expect(developReplacement({ ...LIVE_P, fee: 1_685 }, 12)).toEqual({ refused: 'FeeRateTooLow', min: 12.1 });
    expect(
      faultsOf(
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_670 })),
        answer(replacement('develop', 12.1, { ...LIVE_P, fee: 1_685 })),
      ),
    ).toEqual([]);
    // Never back to an older version, and never without an input of the earlier one.
    expect(
      faultsOf(answer(replacement('develop', 10, { ...LIVE_P, fee: 846 })), answer(replacement('develop', 10, LIVE_P))),
    ).toHaveLength(1);
    expect(
      faultsOf(
        answer(replacement('develop', 10, LIVE_P)),
        answer(replacement('develop', 10, { ...LIVE_SMALL, fee: 600 })),
      ),
    ).toEqual([expect.stringContaining('another payment')]);
  });

  it('an unconfirmed transaction whose fee changed under the same txid (26,497, then 30,000 sat)', () => {
    expect(
      faultsOf(
        answer(replacement('204', 2, { ...LIVE_P, ancestors: [tx(G, 18_000, 26_497)] })),
        answer(replacement('204', 2, { ...LIVE_P, ancestors: [tx(G, 18_000, 30_000)] })),
      ),
    ).toEqual([expect.stringContaining(`the unconfirmed ${G} changed`)]);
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
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_670, ancestors: [tx(FUNDING, 1_000, 11_900)] })),
        answer(replacement('develop', 12, { ...LIVE_P, fee: 1_670 })),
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
        answer(child('develop', 10, parentPaying(141, [tx(G, 100, null)]))),
        answer(child('develop', 10, parentPaying(141, [tx(G, 100, 50)]))),
      ),
    ).toEqual([]);
  });
});
