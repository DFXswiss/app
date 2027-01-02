// The prepare answers of wallet-api's two speed-up routes, as its planners compute them, for the mocked answers of the
// app's tests, and the guard that checks every mocked answer against them.
//
// Two contracts, each a model of its own (`api`): `develop`, the planners of DFXswiss/wallet-api#204, which was merged
// into wallet-api develop on 2026-12-23 (2b29dc0), so it is the current contract (develop at e2f8b71 implements it);
// and `before #204`, the planners of wallet-api develop before that merge, historical, kept because the app still reads
// such an answer and most of the app's cases were written against it. The guard's messages name the model the same way
// (`wallet-api develop answers ...`, `wallet-api before #204 refuses ...`).
//
// Transcribed from DFXswiss/wallet-api, file by file:
// - develop before #204, at b1b46a302036eb412998e438fd4561fa9b2e6dc7: src/bitcoin/bitcoin-speed-up.ts
//   (minimumSpeedUpRate, planSpeedUp, childInputs, planChildPaysForParent), src/bitcoin/package-fee.ts
//   (packageFeeDeficit, the ancestor limits), src/bitcoin/fee-estimates.ts (feeForVsize, feeRateOf, feeRateSteps,
//   isValidFeeRate, customFeeRateLimits), src/bitcoin/coin-selection.ts (estimateVsize,
//   MAX_INPUTS), src/bitcoin/bitcoin-limits.ts (MAX_PREVIOUS_TRANSACTIONS_BYTES) and the answers of prepareSpeedUp and
//   prepareChildPaysForParent in src/bitcoin/bitcoin-send.service.ts (speedUpRate before either plan; the child's route
//   refuses `unknownParents` with AncestryUnknown before it plans);
// - DFXswiss/wallet-api#204, its branch at 8d4d984aebe7a98f54c6eb295d57e3540afeef4d (merged since; the transcription
//   was not compared again line by line with develop after the merge): src/bitcoin/bitcoin-speed-up.ts
//   (assertAncestorLimits, assertAncestryKnown, AncestorPackage with its order by ancestor score and txid, leastFee and
//   takenWith from its take-points, planSpeedUp
//   with lowestAcceptedRate and highestAcceptedBelow, planCoins, ownRateAbove, planChildPaysForParent),
//   src/bitcoin/fee-estimates.ts (reachedFeeRateOf) and the same two answers of src/bitcoin/bitcoin-send.service.ts
//   (currentFeeRate, packageFeeRate, the child's feeRate).
// The answers of both routes (every key, `kind`, `totalInput`, `inputs`, `outputs`) and the HTTP status and `retryable`
// of the planned refusals (src/common/wallet-error-catalog.ts) are of the same two commits.
// #204's search for the rate a refusal of the asked rate names (FeeRateTooLow, FeeRateOutOfRange below the asked rate,
// SpeedUpNotPossible) is one function, {@link rateToName}, transcribed as a scan of every step; #204 skips the steps
// whose outcome cannot change, with the same result.

/** An unconfirmed transaction a payment depends on, as wallet-api's sync service stores it (`MempoolAncestor`). */
export type Ancestor = {
  txid: string;
  /** Sats; null while the sync service does not know it. */
  fee: number | null;
  vsize: number;
  /** The txids of its own unconfirmed parents, each one an ancestor of the same list. */
  parents: string[];
  unknownParents?: boolean;
};

/** A further confirmed coin of the wallet: its value, or its value and the bytes of its previous transaction. */
export type Coin = number | { value: number; previousBytes: number };

/**
 * The live version of an outgoing payment and the wallet's further confirmed coins (largest first), as planSpeedUp reads
 * them: its inputs (all P2WPKH), the amount to a P2WPKH destination, its fee and vsize, and the unconfirmed ancestors of
 * its inputs. The previous transactions of its inputs take {@link PREVIOUS_BYTES} each of the PSBT bound.
 */
export type Live = {
  inputs: number[];
  amount: number;
  fee: number;
  vsize: number;
  coins: Coin[];
  ancestors?: Ancestor[];
};

/**
 * An incoming payment: its txid, it and its unconfirmed ancestors, the wallet's free outputs of it, and the bytes of its
 * raw transaction (the PSBT carries it once per input; {@link PREVIOUS_BYTES} unless named).
 */
export type Parent = { txid: string; ancestors: Ancestor[]; outputs: number[]; bytes?: number };

/**
 * The fee estimates a prepare reads (`fast`, `normal`, `slow` in sat/vB, multiples of 0.1 from 0.1: wallet-api stores
 * the estimates as the node gives them and rounds each one up with `roundUpRate` when it reads it, in `pick`) and
 * whether its feature `nextBlockFee` widens the bounds of a rate (`wide`).
 */
export type Estimates = { fast: number; normal: number; slow: number; wide?: boolean };

/** The estimates of a modelled state unless it names its own: a quiet network, `nextBlockFee` off. */
export const ESTIMATES: Estimates = { fast: 10, normal: 5, slow: 1 };

export type Refused = { refused: string; min?: number; max?: number };
export type Figures = Record<string, unknown>;

export const DUST = 294;
export const MAX_INPUTS = 200;
export const MAX_ANCESTOR_COUNT = 25;
export const MAX_ANCESTOR_VSIZE = 101_000;
export const MAX_PREVIOUS_TRANSACTIONS_BYTES = 600_000;
/** The bytes without witness of a transaction of one input and two P2WPKH outputs: a coin's previous transaction. */
export const PREVIOUS_BYTES = 113;
const INPUT_VBYTES = 68;
const P2WPKH_SCRIPT_LENGTH = 22;

/** The bounds of a rate in sat/vB (fee-estimates.ts): the relay minimum and the bound of `feeRateSatPerVb` itself. */
export const MIN_RELAY_RATE = 0.1;
export const MAX_FEE_RATE = 1000;
const CUSTOM_FEE_RATE_FAST_MULTIPLE = 5;
const CUSTOM_FEE_RATE_MAX_FLOOR = 10;

/**
 * feeRateSteps: the rate in steps of 0.1 sat/vB, or undefined for anything that is no finite number or no whole multiple
 * of the step (within float precision, as wallet-api compares it).
 */
export function feeRateSteps(rate: unknown): number | undefined {
  // wallet-api also refuses a number that is not finite first; here NaN and ±Infinity fail the step test below.
  if (typeof rate !== 'number') return undefined;
  const steps = Math.round(rate * 10);
  return Math.abs(rate * 10 - steps) < 1e-6 && Number.isSafeInteger(steps) ? steps : undefined;
}

/** isValidFeeRate: a multiple of 0.1 sat/vB from {@link MIN_RELAY_RATE} to {@link MAX_FEE_RATE}. */
export function isValidFeeRate(rate: unknown): rate is number {
  const steps = feeRateSteps(rate);
  return steps !== undefined && steps >= MIN_RELAY_RATE * 10 && steps <= MAX_FEE_RATE * 10;
}

/**
 * customFeeRateLimits: the bounds of a speed-up's rate, `feeRateLimits` of its answer and `custom` of `GET fees`: from
 * the relay minimum to five times `fast` (at least 10, at most {@link MAX_FEE_RATE}), or to {@link MAX_FEE_RATE} while
 * `nextBlockFee` is on.
 */
export function feeRateLimits(estimates: Estimates): { min: number; max: number } {
  if (estimates.wide) return { min: MIN_RELAY_RATE, max: MAX_FEE_RATE };
  const max = Math.min(
    MAX_FEE_RATE,
    Math.max(CUSTOM_FEE_RATE_MAX_FLOOR, CUSTOM_FEE_RATE_FAST_MULTIPLE * estimates.fast),
  );
  return { min: MIN_RELAY_RATE, max: Math.round(max * 10) / 10 };
}

/** `GET fees` of wallet-api for `estimates`: the three rates and the bounds of a custom rate. */
export function feesOf(estimates: Estimates = ESTIMATES) {
  const { fast, normal, slow } = estimates;
  return { rates: { fast, normal, slow }, custom: feeRateLimits(estimates) };
}

/**
 * speedUpRate: 400 FeeRateChoiceInvalid for a rate off the 0.1 grid or outside 0.1 to 1000 sat/vB, 422
 * FeeRateOutOfRange with `min` and `max` for one outside the bounds; null for a rate both routes plan at.
 */
function rateRefusal(rate: number, limits: { min: number; max: number }): Refused | null {
  if (!isValidFeeRate(rate)) return { refused: 'FeeRateChoiceInvalid' };
  if (rate < limits.min || rate > limits.max) return { refused: 'FeeRateOutOfRange', ...limits };
  return null;
}

/** feeForVsize: `ceil(rate × vsize)` with the rate in steps of 0.1 sat/vB (a rate between steps counts as the next). */
export const feeFor = (vsize: number, rate: number): number => {
  const steps = Math.ceil(rate * 10 - 1e-6);
  return Math.ceil((vsize * steps) / 10);
};
/** feeRateOf: the rate `fee` pays for `vsize`, rounded up to 0.1. */
export const rateOf = (fee: number, vsize: number): number => Math.ceil((fee * 10) / vsize) / 10;
/** reachedFeeRateOf (#204): rounded down to 0.1. */
const reachedRateOf = (fee: number, vsize: number): number => Math.floor((fee * 10) / vsize) / 10;
const stepsOf = (rate: number): number => Math.round(rate * 10);
const ofSteps = (steps: number): number => steps / 10;

/**
 * estimateVsize for P2WPKH inputs and `outputs` P2WPKH outputs: 141 vB for one input and two outputs, 110 for 1/1. The
 * counts are one byte each: a plan has at most {@link MAX_INPUTS} inputs and two outputs.
 */
export function vsizeOf(inputs: number, outputs: number): number {
  const base = 4 + 1 + inputs * 41 + 1 + outputs * (8 + 1 + P2WPKH_SCRIPT_LENGTH) + 4;
  return Math.ceil((base * 4 + 2 + inputs * 108) / 4);
}

class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly min?: number,
    readonly max?: number,
  ) {
    super(code);
  }
}

const valueOf = (coin: Coin): number => (typeof coin === 'number' ? coin : coin.value);
const bytesOf = (coin: Coin): number => (typeof coin === 'number' ? PREVIOUS_BYTES : coin.previousBytes);
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const mapOf = (ancestors: Ancestor[] = []): Map<string, Ancestor> =>
  new Map(ancestors.map((each) => [each.txid, each]));

function exceedsLimits(ancestors: Map<string, Ancestor>, vsize: number): boolean {
  const total = sum([...ancestors.values()].map((each) => each.vsize));
  return ancestors.size + 1 > MAX_ANCESTOR_COUNT || total + vsize > MAX_ANCESTOR_VSIZE;
}

// Every parent is an ancestor of the same list (the guard refuses any other state).
function ancestorSet(txid: string, ancestors: Map<string, Ancestor>, left?: Set<string>): Set<string> {
  const set = new Set<string>();
  const queue = [txid];
  while (queue.length > 0) {
    const next = queue.pop() as string;
    if (set.has(next) || (left && !left.has(next))) continue;
    set.add(next);
    queue.push(...(ancestors.get(next) as Ancestor).parents);
  }
  return set;
}

// ---------------------------------------------------------------------------------------------------------------------
// develop before DFXswiss/wallet-api#204 (historical)

/** packageFeeDeficit before #204:the ancestor sets a miner takes alone at the rate leave; the rest lacks the deficit. */
function packageFeeDeficit(ancestors: Map<string, Ancestor>, childVsize: number, rate: number) {
  if (exceedsLimits(ancestors, childVsize)) throw new Refusal('TooManyUnconfirmedAncestors');
  const all = [...ancestors.values()];
  const minedAlone = new Set<string>();
  for (;;) {
    let best: { set: Ancestor[]; fee: number; vsize: number } | undefined;
    for (const ancestor of all) {
      if (minedAlone.has(ancestor.txid)) continue;
      const set = [...ancestorSet(ancestor.txid, ancestors)]
        .filter((txid) => !minedAlone.has(txid))
        .map((txid) => ancestors.get(txid) as Ancestor);
      const vsize = sum(set.map((each) => each.vsize));
      const fee = sum(set.map((each) => each.fee ?? 0));
      if (!best || fee * best.vsize > best.fee * vsize) best = { set, fee, vsize };
    }
    if (!best || best.fee < feeFor(best.vsize, rate)) break;
    best.set.forEach((each) => minedAlone.add(each.txid));
  }
  const unpaid = all.filter((each) => !minedAlone.has(each.txid));
  const vsize = sum(unpaid.map((each) => each.vsize));
  const fee = Math.max(0, feeFor(vsize, rate) - sum(unpaid.map((each) => each.fee ?? 0)));
  return { fee, ancestorCount: all.length, ancestorVsize: fee > 0 ? vsize : 0 };
}

type PackageFee = { fee: number; ancestorCount: number; ancestorVsize: number };
type CoinPlan = {
  added: number;
  addedValues: number[];
  totalInput: number;
  changeAddedToFee: number;
  vsize: number;
  fee: number;
  change: number;
  packageFee: PackageFee | null;
};

/** The coins of a replacement: the change pays the fee, else the next coin; a rest below 294 sat goes to the fee. */
function planCoins(live: Live, rate: number, feeAt: (vsize: number) => [fee: number, packageFee: PackageFee | null]) {
  const candidates = live.coins.filter((coin) => valueOf(coin) > feeFor(INPUT_VBYTES, rate));
  const hasChange = sum(live.inputs) - live.amount - live.fee > 0;
  let budget = MAX_PREVIOUS_TRANSACTIONS_BYTES - live.inputs.length * PREVIOUS_BYTES;
  let skipped = false;
  let next = 0;
  const added: Coin[] = [];
  for (;;) {
    const inputCount = live.inputs.length + added.length;
    const vsize = vsizeOf(inputCount, 2);
    const [fee, packageFee] = feeAt(vsize);
    const addedValues = added.map(valueOf);
    const totalInput = sum([...live.inputs, ...addedValues]);
    const rest = totalInput - live.amount - fee;
    const plan = { added: added.length, addedValues, totalInput, vsize, packageFee };
    if (rest >= DUST) return { ...plan, fee, change: rest, changeAddedToFee: 0 } as CoinPlan;
    if (rest >= 0) return { ...plan, fee: fee + rest, change: 0, changeAddedToFee: rest } as CoinPlan;
    while (next < candidates.length && bytesOf(candidates[next]) > budget) {
      next++;
      skipped = true;
    }
    if (next === candidates.length || inputCount === MAX_INPUTS) {
      if (!hasChange && candidates.length === 0) throw new Refusal('SpeedUpSendsEverything');
      throw new Refusal(skipped ? 'PsbtTooLarge' : 'InsufficientFunds');
    }
    budget -= bytesOf(candidates[next]);
    added.push(candidates[next]);
    next++;
  }
}

function replacementFigures(live: Live, plan: CoinPlan, currentFeeRate: number): Figures {
  return {
    fee: plan.fee,
    feeRate: rateOf(plan.fee, plan.vsize),
    currentFee: live.fee,
    currentFeeRate,
    additionalFee: plan.fee - live.fee,
    remaining: plan.change,
    change: plan.change,
    vsize: plan.vsize,
    addedInputs: plan.added,
    amount: live.amount,
    ...(plan.packageFee ? { packageFee: plan.packageFee } : {}),
  };
}

/**
 * What an answer holds besides its figures, as wallet-api builds it: its `kind`, `totalInput`, the values of its
 * `inputs` (largest first) and its `outputs` (the destination first), and a replacement's `changeAddedToFee`.
 */
export type Shape = {
  kind: 'speedUp' | 'childPaysForParent';
  totalInput: number;
  changeAddedToFee?: number;
  inputs: number[];
  outputs: { kind: 'destination' | 'change'; value: number }[];
};
type Planned = { figures: Figures; shape: Shape };

const largestFirst = (values: number[]): number[] => [...values].sort((a, b) => b - a);

function replacementShape(live: Live, plan: CoinPlan): Shape {
  return {
    kind: 'speedUp',
    totalInput: plan.totalInput,
    changeAddedToFee: plan.changeAddedToFee,
    inputs: largestFirst([...live.inputs, ...plan.addedValues]),
    outputs: [
      { kind: 'destination', value: live.amount },
      ...(plan.change > 0 ? [{ kind: 'change' as const, value: plan.change }] : []),
    ],
  };
}

const childShape = (inputs: number[], amount: number): Shape => ({
  kind: 'childPaysForParent',
  totalInput: sum(inputs),
  inputs: largestFirst(inputs),
  outputs: [{ kind: 'destination', value: amount }],
});

// The planners throw only their refusals; like the routes, they refuse a rate off the grid first (speedUpRate).
const refused = (rate: number, run: () => Planned): Planned | Refused => {
  try {
    if (!isValidFeeRate(rate)) throw new Refusal('FeeRateChoiceInvalid');
    return run();
  } catch (error) {
    const { code, min, max } = error as Refusal;
    return { refused: code, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  }
};
const figuresOnly = (planned: Planned | Refused): Figures | Refused =>
  'refused' in planned ? planned : planned.figures;

function plannedBefore204Replacement(live: Live, rate: number): Planned | Refused {
  return refused(rate, () => {
    const min = ofSteps(stepsOf(rateOf(live.fee, live.vsize)) + 1);
    if (rate < min) throw new Refusal('FeeRateTooLow', min);
    const ancestors = mapOf(live.ancestors);
    const plan = planCoins(live, rate, (vsize) => {
      const packageFee = ancestors.size > 0 ? packageFeeDeficit(ancestors, vsize, rate) : null;
      return [Math.max(feeFor(vsize, rate), live.fee + feeFor(vsize, 0.1)) + (packageFee?.fee ?? 0), packageFee];
    });
    return {
      figures: replacementFigures(live, plan, rateOf(live.fee, live.vsize)),
      shape: replacementShape(live, plan),
    };
  });
}

/** The answer of prepareSpeedUp before #204 at `rate` for `live`, or its refusal. */
export const before204Replacement = (live: Live, rate: number): Figures | Refused =>
  figuresOnly(plannedBefore204Replacement(live, rate));

/**
 * childInputs: the free outputs of the parent a child spends, as many of the largest as the PSBT bound holds copies of
 * the parent (at most {@link MAX_INPUTS}); 422 PsbtTooLarge when not one fits.
 */
function childInputs(parent: Parent): number[] {
  const fitting = Math.min(MAX_INPUTS, Math.floor(MAX_PREVIOUS_TRANSACTIONS_BYTES / (parent.bytes ?? PREVIOUS_BYTES)));
  if (fitting === 0) throw new Refusal('PsbtTooLarge');
  return [...parent.outputs].sort((a, b) => b - a).slice(0, fitting);
}

function plannedBefore204Child(parent: Parent, rate: number): Planned | Refused {
  return refused(rate, () => {
    const inputs = childInputs(parent);
    const ancestors = mapOf(parent.ancestors);
    if (parent.ancestors.some((each) => each.unknownParents === true)) throw new Refusal('AncestryUnknown');
    const vsize = vsizeOf(inputs.length, 1);
    const packageFee = packageFeeDeficit(ancestors, vsize, rate);
    if (packageFee.fee === 0) throw new Refusal('ParentFeeSufficient');
    const fee = feeFor(vsize, rate) + packageFee.fee;
    const amount = sum(inputs) - fee;
    if (amount < DUST) throw new Refusal('OutputBelowCost');
    const currentFee = sum(parent.ancestors.map((each) => each.fee ?? 0));
    const currentVsize = sum(parent.ancestors.map((each) => each.vsize));
    return {
      figures: {
        fee,
        feeRate: rateOf(currentFee + fee, currentVsize + vsize),
        currentFee,
        currentFeeRate: rateOf(currentFee, currentVsize),
        additionalFee: fee,
        amount,
        remaining: amount,
        vsize,
        packageFee,
      },
      shape: childShape(inputs, amount),
    };
  });
}

/** The answer of prepareChildPaysForParent before #204 at `rate` for `parent`, or its refusal. */
export const before204Child = (parent: Parent, rate: number): Figures | Refused =>
  figuresOnly(plannedBefore204Child(parent, rate));

// ---------------------------------------------------------------------------------------------------------------------
// DFXswiss/wallet-api#204 (merged: the contract of wallet-api develop)

type Rate = { fee: number; vsize: number };
const above = (a: Rate, b: Rate): boolean => a.fee * b.vsize > b.fee * a.vsize;
const feeAbove = (score: Rate, vsize: number): number => Math.floor((score.fee * vsize) / score.vsize) + 1;
const lowerOf = (own: Rate, withAncestors: Rate): Rate => (above(own, withAncestors) ? withAncestors : own);
const reversed = (txid: string): string => (txid.match(/../g) as string[]).reverse().join('');
/** txidBefore: Bitcoin Core's order of two txids whose scores tie (the bytes of the hex from the last one). */
const txidBefore = (a: string, b: string): boolean => reversed(a) < reversed(b);

/** AncestorPackage of #204: the ancestors in the order a miner takes them, by ancestor score and then by txid. */
class AncestorPackage {
  private readonly taken: { set: Rate; score: Rate }[] = [];
  private readonly total: Rate;

  constructor(private readonly ancestors: Map<string, Ancestor>) {
    const left = new Set(ancestors.keys());
    const of = (txids: Iterable<string>): Rate =>
      [...txids].reduce(
        (total, txid) => {
          const ancestor = ancestors.get(txid) as Ancestor;
          return { fee: total.fee + (ancestor.fee as number), vsize: total.vsize + ancestor.vsize };
        },
        { fee: 0, vsize: 0 },
      );
    this.total = of(left);
    while (left.size > 0) {
      let best: { txid: string; txids: Set<string>; set: Rate; score: Rate } | undefined;
      for (const txid of left) {
        const txids = ancestorSet(txid, ancestors, left);
        const set = of(txids);
        const score = lowerOf(of([txid]), set);
        if (!best || above(score, best.score) || (!above(best.score, score) && txidBefore(txid, best.txid))) {
          best = { txid, txids, set, score };
        }
      }
      const chosen = best as { txids: Set<string>; set: Rate; score: Rate };
      chosen.txids.forEach((txid) => left.delete(txid));
      this.taken.push({ set: chosen.set, score: chosen.score });
    }
  }

  deficit(vsize: number, rate: number): PackageFee {
    if (exceedsLimits(this.ancestors, vsize)) throw new Refusal('TooManyUnconfirmedAncestors');
    const least = this.leastFee(vsize, rate);
    const fee = least.fee - feeFor(vsize, rate);
    return { fee, ancestorCount: this.ancestors.size, ancestorVsize: fee > 0 ? least.ancestorVsize : 0 };
  }

  leastFee(vsize: number, rate: number): { fee: number; ancestorVsize: number } {
    let best = { fee: Number.POSITIVE_INFINITY, ancestorVsize: 0 };
    for (const point of this.takePoints(vsize, rate)) if (point.fee < best.fee) best = point;
    return best;
  }

  /**
   * The vsize of the ancestors a miner takes with a transaction of `vsize` vB paying `fee` (at least its least fee): the
   * first take-point, in the order a miner meets them, whose least fee it pays.
   */
  takenWith(vsize: number, fee: number, rate: number): number {
    return (this.takePoints(vsize, rate).find((point) => point.fee <= fee) as { ancestorVsize: number }).ancestorVsize;
  }

  /** For each j up to the sets taken alone at the rate: the least fee taken right after the first j, and what is left. */
  private takePoints(vsize: number, rate: number): { fee: number; ancestorVsize: number }[] {
    const index = this.taken.findIndex((step) => step.score.fee < feeFor(step.score.vsize, rate));
    const prefix = index < 0 ? this.taken.length : index;
    let left = this.total;
    const points: { fee: number; ancestorVsize: number }[] = [];
    for (let j = 0; j <= prefix; j++) {
      let fee = Math.max(feeFor(vsize, rate), feeFor(vsize + left.vsize, rate) - left.fee);
      const next = this.taken[j];
      if (j < prefix)
        fee = Math.max(fee, feeAbove(next.score, vsize), feeAbove(next.score, vsize + left.vsize) - left.fee);
      points.push({ fee, ancestorVsize: left.vsize });
      if (j < prefix) left = { fee: left.fee - next.set.fee, vsize: left.vsize - next.set.vsize };
    }
    return points;
  }

  /** The package rate of a live version, a tie counted for it, rounded up (`currentFeeRate`). */
  rateOf(fee: number, vsize: number): number {
    const score = this.scoreOf(fee, vsize, 'for');
    return rateOf(score.fee, score.vsize);
  }

  /** The package rate a new transaction reaches, a tie counted against it, rounded down (`packageFeeRate`). */
  reachedRateOf(fee: number, vsize: number): number {
    const score = this.scoreOf(fee, vsize, 'against');
    return reachedRateOf(score.fee, score.vsize);
  }

  private scoreOf(fee: number, vsize: number, tie: 'for' | 'against'): Rate {
    let left = this.total;
    for (const step of this.taken) {
      const score = lowerOf({ fee, vsize }, { fee: fee + left.fee, vsize: vsize + left.vsize });
      if (tie === 'for' ? !above(step.score, score) : above(score, step.score)) return score;
      left = { fee: left.fee - step.set.fee, vsize: left.vsize - step.set.vsize };
    }
    return { fee, vsize };
  }
}

function assertKnown(ancestors: Ancestor[]): void {
  if (ancestors.some((each) => each.fee === null || each.unknownParents === true)) throw new Refusal('AncestryUnknown');
}

const ownRateAbove = (fee: number, vsize: number, currentFee: number, currentVsize: number): boolean =>
  Math.floor((fee * 1000) / vsize) > Math.floor((currentFee * 1000) / currentVsize);

/**
 * #204's refusal of a rate whose replacement the rate guards refuse (below `floor`, the live version's package rate plus
 * 0.1, or no own rate above the live version's), from the steps that `passes` (a plan at that step that the guards let
 * through, or a refusal for another reason): 422 FeeRateTooLow with `min` the lowest step from the asked rate (and the
 * floor) up to `maxFeeRate` that passes; else 422 FeeRateOutOfRange with `min` and `max` the lowest and the highest
 * step from the floor up to below the asked rate that passes; else 409 SpeedUpNotPossible.
 */
function rateToName(passes: (steps: number) => boolean, floor: number, rate: number, maxFeeRate: number): Refusal {
  const first = (from: number, to: number): number | undefined => {
    for (let steps = from; steps <= to; steps++) if (passes(steps)) return steps;
    return undefined;
  };
  const min = first(stepsOf(Math.max(floor, rate)), stepsOf(maxFeeRate));
  if (min !== undefined) return new Refusal('FeeRateTooLow', ofSteps(min));
  let max: number | undefined;
  for (let steps = Math.min(stepsOf(rate) - 1, stepsOf(maxFeeRate)); steps >= stepsOf(floor); steps--) {
    if (passes(steps)) {
      max = steps;
      break;
    }
  }
  if (max === undefined) return new Refusal('SpeedUpNotPossible');
  return new Refusal('FeeRateOutOfRange', ofSteps(first(stepsOf(floor), max) as number), ofSteps(max));
}

function planned204Replacement(live: Live, rate: number, maxFeeRate: number): Planned | Refused {
  return refused(rate, () => {
    const ancestors = mapOf(live.ancestors);
    if (exceedsLimits(ancestors, vsizeOf(live.inputs.length, 2))) throw new Refusal('TooManyUnconfirmedAncestors');
    assertKnown(live.ancestors ?? []);
    const pack = new AncestorPackage(ancestors);
    const floor = ofSteps(stepsOf(pack.rateOf(live.fee, live.vsize)) + 1);
    const planAt = (at: number) =>
      planCoins(live, at, (vsize) => {
        const packageFee = ancestors.size > 0 ? pack.deficit(vsize, at) : null;
        return [Math.max(feeFor(vsize, at) + (packageFee?.fee ?? 0), live.fee + feeFor(vsize, 0.1)), packageFee];
      });
    if (rate >= floor) {
      const plan = planAt(rate);
      if (ownRateAbove(plan.fee, plan.vsize, live.fee, live.vsize)) {
        return {
          figures: {
            ...replacementFigures(live, plan, pack.rateOf(live.fee, live.vsize)),
            packageFeeRate: pack.reachedRateOf(plan.fee, plan.vsize),
          },
          shape: replacementShape(live, plan),
        };
      }
    }
    const passes = (steps: number): boolean => {
      let plan: CoinPlan;
      try {
        plan = planAt(ofSteps(steps));
      } catch {
        return true;
      }
      return ownRateAbove(plan.fee, plan.vsize, live.fee, live.vsize);
    };
    throw rateToName(passes, floor, rate, maxFeeRate);
  });
}

/**
 * The answer of #204's prepareSpeedUp at `rate` for `live` (the search for the rate to name up to `maxFeeRate`, the
 * highest rate of the bounds), or its refusal.
 */
export const replacement204 = (live: Live, rate: number, maxFeeRate: number): Figures | Refused =>
  figuresOnly(planned204Replacement(live, rate, maxFeeRate));

function planned204Child(parent: Parent, rate: number): Planned | Refused {
  return refused(rate, () => {
    const inputs = childInputs(parent);
    const ancestors = mapOf(parent.ancestors);
    const own = ancestors.get(parent.txid);
    if (own === undefined) throw new Refusal('ParentConfirmed');
    const vsize = vsizeOf(inputs.length, 1);
    if (exceedsLimits(ancestors, vsize)) throw new Refusal('TooManyUnconfirmedAncestors');
    assertKnown(parent.ancestors);
    const ofParent = new Map([...ancestors].filter(([txid]) => txid !== parent.txid));
    const currentFeeRate = new AncestorPackage(ofParent).rateOf(own.fee as number, own.vsize);
    if (stepsOf(rate) <= stepsOf(currentFeeRate)) throw new Refusal('ParentFeeSufficient');
    const pack = new AncestorPackage(ancestors);
    const deficit = pack.deficit(vsize, rate);
    // The 1 sat for the ancestors: they are named as a miner takes them with the child at the fee it pays (takenWith).
    const packageFee =
      deficit.fee > 0
        ? deficit
        : { ...deficit, fee: 1, ancestorVsize: pack.takenWith(vsize, feeFor(vsize, rate) + 1, rate) };
    const fee = feeFor(vsize, rate) + packageFee.fee;
    const amount = sum(inputs) - fee;
    if (amount < DUST) throw new Refusal('OutputBelowCost');
    return {
      figures: {
        fee,
        feeRate: pack.reachedRateOf(fee, vsize),
        currentFee: sum(parent.ancestors.map((each) => each.fee as number)),
        currentFeeRate,
        additionalFee: fee,
        amount,
        remaining: amount,
        vsize,
        packageFee,
      },
      shape: childShape(inputs, amount),
    };
  });
}

/** The answer of #204's prepareChildPaysForParent at `rate` for `parent`, or its refusal. */
export const child204 = (parent: Parent, rate: number): Figures | Refused => figuresOnly(planned204Child(parent, rate));

// ---------------------------------------------------------------------------------------------------------------------
// The guard of the mocked answers

/**
 * How a mocked answer or refusal came about: the answer of wallet-api `api` (`before #204`: historical; `develop`: the
 * current contract of wallet-api develop, the planners of #204) at `rate` for the state of
 * a replacement (`live`) or a child (`parent`) and the stored fee estimates (`fees`, {@link ESTIMATES} unless named),
 * with `hypothetical` naming fields a later wallet-api might send and that api does not (left out of the check); a
 * refusal of the route's own guards and states, which the planners do not decide (`state`: the payment, the parent, the
 * sync, the budget; `why` names the state); or no answer of wallet-api at all, on purpose (`deliberate`, `why`: a test
 * of the app's defensive handling of an answer wallet-api cannot give).
 */
export type Planner = {
  api: 'before #204' | 'develop';
  rate: number;
  state: { kind: 'replacement'; live: Live } | { kind: 'child'; parent: Parent };
  fees?: Estimates;
  hypothetical?: string[];
};
export type Model = Planner | { api: 'deliberate'; why: string } | { api: 'state'; why: string };

export const MODEL = Symbol('how wallet-api answered');

/** What a prepare asked for: the direction of the speed-up and the transaction it speeds up. */
export type Target = { direction: string; txid: string };

export const FIGURES = [
  'fee',
  'feeRate',
  'currentFee',
  'currentFeeRate',
  'additionalFee',
  'remaining',
  'change',
  'vsize',
  'addedInputs',
  'amount',
  'packageFee',
  'packageFeeRate',
  'feeRateLimits',
] as const;

/**
 * The keys of the answer of each route (bitcoin-send.service.ts of both commits), besides `packageFee` and
 * `packageFeeRate`, which a plan names when it has them, and `fiat`, which wallet-api adds with its feature `fiatValues`.
 */
export const ANSWER_KEYS: Readonly<Record<Shape['kind'], readonly string[]>> = {
  speedUp: [
    'prepareId',
    'expiresAt',
    'blockchain',
    'kind',
    'replacesTxid',
    'currentTxid',
    'versionTransactionsHex',
    'psbt',
    'txid',
    'destination',
    'amount',
    'change',
    'changeAddress',
    'changeAddedToFee',
    'currentFee',
    'currentFeeRate',
    'fee',
    'feeRate',
    'additionalFee',
    'remaining',
    'vsize',
    'totalInput',
    'addedInputs',
    'inputs',
    'outputs',
    'feeRateLimits',
    'originalTransactionHex',
  ],
  childPaysForParent: [
    'prepareId',
    'expiresAt',
    'blockchain',
    'kind',
    'parentTxid',
    'psbt',
    'txid',
    'destination',
    'amount',
    'currentFee',
    'currentFeeRate',
    'fee',
    'feeRate',
    'additionalFee',
    'remaining',
    'vsize',
    'totalInput',
    'inputs',
    'outputs',
    'feeRateLimits',
    'originalTransactionHex',
    'packageFee',
  ],
};

/**
 * The codes only the rate check and the planners of the two prepare routes answer (`speedUpRate`, `planSpeedUp`,
 * `childInputs`, `planChildPaysForParent`, the ancestor checks): a mocked refusal with one of them must name its planner
 * model. #204's planners also answer 409 SpeedUpNotPossible (no rate up to the bounds' maximum speeds the payment up)
 * and 409 ParentConfirmed (the parent is not among its unconfirmed ancestors); the route's guards answer both as well
 * (`speedUpRefusal`, `parentStateRefusal`), so a refusal of either names a planner model or a state of the route. Every
 * other code comes only from the route's guards and states, and a refusal of it names a state of the route (or is
 * `deliberate`): the guard requires a model of every refusal with a code.
 */
export const PLANNED_CODES: ReadonlySet<string> = new Set([
  'FeeRateChoiceInvalid',
  'FeeRateOutOfRange',
  'FeeRateTooLow',
  'InsufficientFunds',
  'SpeedUpSendsEverything',
  'PsbtTooLarge',
  'OutputBelowCost',
  'ParentFeeSufficient',
  'TooManyUnconfirmedAncestors',
  'AncestryUnknown',
]);

/** The planned codes wallet-api's catalog marks `retryable` (src/common/wallet-error-catalog.ts, both commits). */
const RETRYABLE_CODES: ReadonlySet<string> = new Set(['TooManyUnconfirmedAncestors', 'AncestryUnknown']);

/**
 * The refusals of a prepare that the routes' own guards and states answer, besides the planners: the HTTP status of
 * their `walletError`, `retryable` of the catalog (absent, so false, for a code the catalog does not name), the route
 * that answers it (`prepareSpeedUp` of a payment, outgoing; `prepareChildPaysForParent`, incoming; or both) and the
 * state each names; the same in both commits. A refusal of a state model must be one of them, of the route asked, with
 * that status and `retryable`.
 */
export const ROUTE_REFUSALS: Readonly<
  Record<string, { route: 'outgoing' | 'incoming' | 'both'; status: number; retryable: boolean; state: string }>
> = {
  PaymentNotFound: {
    route: 'outgoing',
    status: 404,
    retryable: false,
    state: 'no unconfirmed payment of the account with this txid',
  },
  SpeedUpNotPossible: {
    route: 'outgoing',
    status: 409,
    retryable: false,
    state: 'a payment not broadcast or a replacement itself',
  },
  PaymentAlreadyConfirmed: {
    route: 'outgoing',
    status: 409,
    retryable: false,
    state: 'a version of the payment is in a block',
  },
  PaymentCancelled: {
    route: 'outgoing',
    status: 409,
    retryable: false,
    state: 'the cancellation of the payment is in a block',
  },
  PaymentNotBroadcast: {
    route: 'outgoing',
    status: 409,
    retryable: true,
    state: 'the payment or its live version is still queued',
  },
  CancelPending: {
    route: 'outgoing',
    status: 409,
    retryable: false,
    state: 'a cancellation of the payment is on its way',
  },
  PaymentSpentOnward: {
    route: 'outgoing',
    status: 409,
    retryable: false,
    state: 'another payment spends an output of the payment',
  },
  PaymentNotReplaceable: {
    route: 'outgoing',
    status: 409,
    retryable: false,
    state: 'the payment does not signal BIP 125',
  },
  ParentNotFound: {
    route: 'incoming',
    status: 404,
    retryable: false,
    state: 'no stored transaction pays the addresses',
  },
  ParentConfirmed: {
    route: 'incoming',
    status: 409,
    retryable: false,
    state: 'the incoming transaction is in a block',
  },
  ParentReplaced: {
    route: 'incoming',
    status: 409,
    retryable: false,
    state: 'the incoming transaction left the mempool',
  },
  ParentIsOutgoingPayment: {
    route: 'incoming',
    status: 409,
    retryable: false,
    state: 'the transaction is a payment of the account',
  },
  OutputNotSpendable: {
    route: 'incoming',
    status: 409,
    retryable: false,
    state: 'no output of the transaction pays the addresses',
  },
  OutputAlreadySpent: {
    route: 'incoming',
    status: 409,
    retryable: false,
    state: 'every output to the wallet is spent or reserved',
  },
  PaymentUnresolved: {
    route: 'both',
    status: 409,
    retryable: true,
    state: 'another payment of the account is still being sent',
  },
  TooManyAddresses: {
    route: 'both',
    status: 409,
    retryable: false,
    state: 'the service follows no more addresses for the wallet',
  },
  PrepareRateLimited: {
    route: 'both',
    status: 429,
    retryable: true,
    state: 'too many prepares of the account in a short time',
  },
  FeeEstimatesUnavailable: { route: 'both', status: 503, retryable: true, state: 'no fee estimates are stored' },
  AccountSyncPending: {
    route: 'both',
    status: 409,
    retryable: true,
    state: 'the sync service has not read the addresses yet',
  },
  ChainSyncStale: { route: 'both', status: 503, retryable: true, state: 'the chain view is a moment old' },
  FeeEstimatesStale: { route: 'both', status: 503, retryable: true, state: 'the fee estimates are a moment old' },
  SpendLockBusy: {
    route: 'both',
    status: 503,
    retryable: true,
    state: 'another prepare of the wallet holds the spend lock',
  },
  WalletFeatureDisabled: { route: 'both', status: 403, retryable: false, state: 'the feature bitcoinSpeedUp is off' },
  WalletFamilyDisabled: { route: 'both', status: 403, retryable: false, state: 'the bitcoin family is off' },
  SessionRequired: { route: 'both', status: 401, retryable: false, state: 'no wallet session' },
  SessionInvalid: { route: 'both', status: 401, retryable: false, state: 'a wallet session that ended' },
  AddressInvalid: { route: 'both', status: 400, retryable: false, state: 'an address of the request is no address' },
  AddressesOfSeveralWallets: {
    route: 'both',
    status: 400,
    retryable: false,
    state: 'the addresses belong to several wallets',
  },
  DerivationUnknown: { route: 'both', status: 422, retryable: false, state: 'an address without a stored derivation' },
  BadRequest: { route: 'both', status: 400, retryable: false, state: 'a request the route does not read' },
};

/**
 * The refusal with a `reason` whose `retryable` is not its code's (WALLET_ERROR_REASONS of the catalog,
 * DFXswiss/wallet-api#430): `PaymentUnresolved` of a prepare that built exactly a transaction that was sent already.
 */
export const ALREADY_SENT = {
  code: 'PaymentUnresolved',
  reason: 'alreadySent',
  status: 409,
  retryable: false,
  state: 'the prepare built exactly a transaction that was sent already',
} as const;

export function figuresOf(prepare: Record<string, unknown>): Figures {
  return Object.fromEntries(FIGURES.filter((key) => key in prepare).map((key) => [key, prepare[key]]));
}

/** The figures and the shape of the answer of `model`'s wallet-api for its state at its rate, or its refusal. */
function plannedOf(model: Planner): Planned | Refused {
  const { state, rate } = model;
  const limits = feeRateLimits(model.fees ?? ESTIMATES);
  const refusal = rateRefusal(rate, limits);
  if (refusal) return refusal;
  const planned =
    state.kind === 'replacement'
      ? model.api === 'before #204'
        ? plannedBefore204Replacement(state.live, rate)
        : planned204Replacement(state.live, rate, limits.max)
      : model.api === 'before #204'
        ? plannedBefore204Child(state.parent, rate)
        : planned204Child(state.parent, rate);
  return 'refused' in planned ? planned : { ...planned, figures: { ...planned.figures, feeRateLimits: limits } };
}

/** The answer of `model`'s wallet-api for its state at its rate: its figures, or its refusal. */
export const expectedOf = (model: Planner): Figures | Refused => figuresOnly(plannedOf(model));

/**
 * The refusal of `model`'s wallet-api at its rate for its state: the HTTP status, the code, the fields it names (`min`,
 * `max`) and `retryable`; throws when that wallet-api answers with figures instead.
 */
export function refusalOf(model: Planner): {
  status: number;
  code: string;
  fields: { min?: number; max?: number };
  retryable: boolean;
} {
  const expected = expectedOf(model);
  if (!('refused' in expected)) {
    throw new Error(`wallet-api ${model.api} answers ${model.rate} sat/vB here with figures, no refusal`);
  }
  const { refused: code, ...fields } = expected as Refused;
  const status =
    code === 'FeeRateChoiceInvalid' ? 400 : code === 'SpeedUpNotPossible' || code === 'ParentConfirmed' ? 409 : 422;
  return { status, code, fields, retryable: RETRYABLE_CODES.has(code) };
}

/** The values a mocked answer names that are no figure of the plan: ids, the PSBT, the raw transactions, the expiry. */
export type WireIds = {
  prepareId: string;
  /** The payment a replacement replaces, or the parent a child pays for. */
  target: string;
  /** The txid of the prepared transaction. */
  txid: string;
  /** The destination: the recipient of a replacement, the wallet's own address for a child. */
  destination: string;
  /** The wallet's address of a replacement's change and of the inputs (the destination unless named). */
  own?: string;
  /** The live version a replacement replaces (`target` unless named). */
  currentTxid?: string;
};

/** A txid of the payment's inputs in a mocked replacement (wallet-api names the coins it spends). */
const INPUT_TXID = 'f'.repeat(64);

/**
 * The answer of `model`'s wallet-api as its route sends it: every key, the figures, `kind`, `totalInput`, the `inputs`
 * and `outputs` of the plan, and the values of `ids` and placeholders for what no plan decides (the PSBT, the raw
 * transactions, the expiry). Throws when that wallet-api refuses.
 */
export function wireAnswerOf(model: Planner, ids: WireIds): Record<string, unknown> {
  const planned = plannedOf(model);
  if ('refused' in planned)
    throw new Error(`wallet-api ${model.api} refuses ${model.rate} sat/vB here: ${planned.refused}`);
  const { figures, shape } = planned;
  const own = ids.own ?? ids.destination;
  const common = {
    prepareId: ids.prepareId,
    expiresAt: '2026-12-15T00:15:00.000Z',
    blockchain: 'BitcoinRegtest',
    kind: shape.kind,
    psbt: 'cHNidP8B',
    txid: ids.txid,
    destination: ids.destination,
    ...figures,
    totalInput: shape.totalInput,
    inputs: shape.inputs.map((value, vout) => ({
      txid: shape.kind === 'childPaysForParent' ? ids.target : INPUT_TXID,
      vout,
      value,
      address: own,
    })),
    outputs: shape.outputs.map(({ kind, value }) => ({
      address: kind === 'change' ? own : ids.destination,
      value,
      kind,
    })),
    originalTransactionHex: '00',
  };
  return shape.kind === 'speedUp'
    ? {
        ...common,
        replacesTxid: ids.target,
        currentTxid: ids.currentTxid ?? ids.target,
        versionTransactionsHex: [],
        changeAddress: (figures.change as number) > 0 ? own : null,
        changeAddedToFee: shape.changeAddedToFee,
      }
    : { ...common, parentTxid: ids.target };
}

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, each) =>
    each && typeof each === 'object' && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => a.localeCompare(b)))
      : each,
  );

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

/** The destination first, then the change (wallet-api orders a replacement's outputs as the live version did). */
const destinationFirst = <T extends { kind?: unknown }>(outputs: T[]): T[] =>
  [...outputs].sort((a, b) => Number(a.kind !== 'destination') - Number(b.kind !== 'destination'));

/** What the guard judges of an answer besides its figures: its keys, `kind`, `totalInput`, inputs, outputs, target. */
function shapeOfAnswer(prepare: Record<string, unknown>): unknown {
  const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : undefined);
  const inputs = list(prepare.inputs);
  const outputs = list(prepare.outputs);
  return {
    keys: Object.keys(prepare)
      .filter((key) => key !== 'fiat')
      .sort(),
    kind: prepare.kind,
    totalInput: prepare.totalInput,
    changeAddedToFee: prepare.changeAddedToFee,
    inputs: inputs ? inputs.map((each) => each?.value).sort((a, b) => Number(b) - Number(a)) : prepare.inputs,
    outputs: outputs
      ? destinationFirst(outputs.map((each) => ({ kind: each?.kind, value: each?.value })))
      : prepare.outputs,
    changeAddress:
      prepare.changeAddress === null || prepare.changeAddress === undefined
        ? prepare.changeAddress
        : typeof prepare.changeAddress,
    target: prepare.kind === 'childPaysForParent' ? prepare.parentTxid : prepare.replacesTxid,
  };
}

function expectedShape(planned: Planned, target: Target): unknown {
  const { figures, shape } = planned;
  const replacement = shape.kind === 'speedUp';
  return {
    keys: [...new Set([...ANSWER_KEYS[shape.kind], ...Object.keys(figures)])].sort(),
    kind: shape.kind,
    totalInput: shape.totalInput,
    changeAddedToFee: shape.changeAddedToFee,
    inputs: shape.inputs,
    outputs: destinationFirst(shape.outputs),
    changeAddress: replacement ? ((figures.change as number) > 0 ? 'string' : null) : undefined,
    target: target.txid,
  };
}

/** Why the guard cannot judge an ancestor list (a state wallet-api's sync service never stores), or null. */
function ancestorsFault(ancestors: Ancestor[]): string | null {
  const byTxid = mapOf(ancestors);
  if (byTxid.size !== ancestors.length) return 'an ancestor listed twice';
  for (const each of ancestors) {
    if (!/^[0-9a-f]{64}$/.test(each.txid)) return `an ancestor txid that is no txid: ${each.txid}`;
    if (!isCount(each.vsize) || each.vsize === 0 || (each.fee !== null && !isCount(each.fee))) {
      return `an ancestor of ${each.vsize} vB paying ${each.fee}`;
    }
    if (each.parents.some((txid) => !byTxid.has(txid))) return `an ancestor whose parent is not listed: ${each.txid}`;
  }
  for (const each of ancestors) {
    const reach = new Set<string>();
    const queue = [...each.parents];
    while (queue.length > 0) {
      const next = queue.pop() as string;
      if (next === each.txid) return `an ancestor that is its own ancestor: ${each.txid}`;
      if (reach.has(next)) continue;
      reach.add(next);
      queue.push(...(byTxid.get(next) as Ancestor).parents);
    }
  }
  return null;
}

/**
 * Why the guard cannot judge a state, or null: only what wallet-api's stores can hold is judged. A parent may have any
 * number of free outputs (the child spends the largest that fit, {@link childInputs}); its ancestors are the parent and
 * its unconfirmed ancestors, nothing else (`speedUpParents` walks them from the parent).
 */
function stateFault(model: Planner): string | null {
  const { state, fees = ESTIMATES } = model;
  if (![fees.fast, fees.normal, fees.slow].every(isValidFeeRate)) {
    return `fee estimates wallet-api never stores: ${canonical(fees)}`;
  }
  if (state.kind === 'replacement') {
    const { live } = state;
    if (![...live.inputs, live.amount].every((value) => isCount(value) && value > 0))
      return 'a live version without value';
    if (live.inputs.length > MAX_INPUTS) return `a live version of ${live.inputs.length} inputs`;
    if (!isCount(live.fee) || live.fee === 0) return `a live version paying ${live.fee}`;
    const change = sum(live.inputs) - live.amount - live.fee;
    if (change < 0 || (change > 0 && change < DUST)) return `a live version with a change of ${change} sat`;
    const estimate = vsizeOf(live.inputs.length, change > 0 ? 2 : 1);
    if (!isCount(live.vsize) || live.vsize > estimate || live.vsize < estimate - live.inputs.length) {
      return `a live version of ${live.vsize} vB for ${live.inputs.length} inputs (at most ${estimate})`;
    }
    const values = live.coins.map(valueOf);
    if (!values.every((value) => isCount(value) && value > 0)) return 'a coin without value';
    if (values.some((value, i) => i > 0 && value > values[i - 1])) return 'coins not in the order largest first';
    return ancestorsFault(live.ancestors ?? []);
  }
  const { parent } = state;
  if (parent.outputs.length === 0) return 'a parent without free output';
  if (!parent.outputs.every((value) => isCount(value) && value > 0)) return 'a parent output without value';
  if (parent.bytes !== undefined && (!isCount(parent.bytes) || parent.bytes < 60)) {
    return `a parent of ${parent.bytes} bytes`;
  }
  if (!parent.ancestors.some((each) => each.txid === parent.txid)) return 'a parent not among its own ancestors';
  const fault = ancestorsFault(parent.ancestors);
  if (fault) return fault;
  const ofParent = ancestorSet(parent.txid, mapOf(parent.ancestors));
  const unrelated = parent.ancestors.find((each) => !ofParent.has(each.txid));
  return unrelated ? `an ancestor that is no ancestor of the parent: ${unrelated.txid}` : null;
}

/**
 * The guard of a test's mocked prepares. Every answer must be exactly what its wallet-api answers for its state at the
 * rate the review asked: its figures and its whole shape (every key of the route's answer and no other, `kind`,
 * `totalInput`, the values of its inputs and outputs, the transaction it replaces or pays for), wrapped as the wallet
 * package wraps it (`direction`, and `feeRate`, the rate asked). Every refusal with a code must name how it came about:
 * a planner model, whose refusal must be exactly its wallet-api's (HTTP status, code, `min`, `max`, `retryable`); a
 * state of the route, whose refusal must be one of {@link ROUTE_REFUSALS} with its status and `retryable` (so never a
 * code only the planners answer); or `deliberate`. A state model and a deliberate one
 * must say why. The rate must be a number the app sends (a multiple of 0.1 sat/vB from 0.1 to 1000), all planner models
 * of one test must be of one wallet-api unless the test declares both ({@link bothContracts}), and the states of one
 * test must follow each other as the chain allows: a new live version of the payment keeps its inputs and pays at
 * least the earlier one's fee plus 0.1 sat/vB of its own size (BIP 125 rule 4, as both wallet-apis plan it), never
 * less; an unconfirmed transaction keeps its size, its fee (once known) and its parents while it waits (its txid commits
 * to them; a parent may only leave, into a block). Only a model `deliberate` (a test of the app's defensive handling of
 * what wallet-api cannot answer) is exempt from the checks of its answer.
 */
export class AnswerGuard {
  readonly answers: { rate: number; model: Model; figures: Figures | Refused }[] = [];
  readonly faults: string[] = [];
  private lives: Live[] = [];
  private known = new Map<string, Ancestor>();
  private apis = new Set<string>();
  private both = false;

  /** Declares that this test mocks the answers of both wallet-apis on purpose (a test of both contracts at once). */
  bothContracts(): void {
    this.both = true;
  }

  /**
   * Checks the answer a prepare gave for `target` (the direction and txid the review asked for) at the rate of
   * `options`: an outgoing prepare is answered by a replacement, an incoming one by a child of exactly that parent.
   */
  check(answer: unknown, options: { feeRateSatPerVb?: unknown } | undefined, target: Target): void {
    if (answer === undefined) return;
    const rate = this.rateOf(options);
    const model = (answer as { [MODEL]?: Model })[MODEL];
    const prepare = { ...((answer as { prepare?: Record<string, unknown> }).prepare ?? {}) };
    if (model && model.api !== 'deliberate' && model.api !== 'state') {
      model.hypothetical?.forEach((key) => delete prepare[key]);
    }
    const figures = figuresOf(prepare);
    if (!model) {
      this.faults.push(`an answer at ${rate} sat/vB without a model: ${JSON.stringify(figures)}`);
      return;
    }
    this.answers.push({ rate, model, figures });
    if (model.api === 'state') {
      this.faults.push(`an answer at ${rate} sat/vB that names a state of the route, which only refuses`);
      return;
    }
    const expected = this.expected(model, rate, target);
    if (expected === null) return;
    if ('refused' in expected) {
      this.faults.push(`an answer at ${rate} sat/vB that wallet-api ${model.api} refuses: ${JSON.stringify(expected)}`);
      return;
    }
    const wrapped = answer as { direction?: unknown; feeRate?: unknown };
    if (wrapped.direction !== target.direction || wrapped.feeRate !== rate) {
      this.faults.push(
        `an answer at ${rate} sat/vB that the wallet package wraps as ${canonical({
          direction: wrapped.direction,
          feeRate: wrapped.feeRate,
        })}, not as ${canonical({ direction: target.direction, feeRate: rate })}`,
      );
    }
    const want = canonical(figuresOf(expected.figures));
    if (canonical(figures) !== want) {
      this.faults.push(`an answer at ${rate} sat/vB: ${canonical(figures)}, wallet-api ${model.api} answers ${want}`);
    }
    const shape = canonical(shapeOfAnswer(prepare));
    const wantShape = canonical(expectedShape(expected, target));
    if (shape !== wantShape) {
      this.faults.push(
        `an answer at ${rate} sat/vB of the shape ${shape}, wallet-api ${model.api} answers ${wantShape}`,
      );
    }
  }

  /**
   * Checks a refusal a prepare threw for `target` at the rate of `options`: every refusal with a code names its model; a
   * planner model's refusal is exactly the one (HTTP status, code, `min`, `max`, `retryable`) its wallet-api answers
   * there; a planned code is never a state of the route.
   */
  checkRefusal(error: unknown, options: { feeRateSatPerVb?: unknown } | undefined, target: Target): void {
    const code = (error as { code?: unknown })?.code;
    if (typeof code !== 'string') return;
    // The wallet package's own refusal of an answer (its WalletError: a code in lower case with hyphens, no HTTP status)
    // is no refusal of wallet-api.
    if (/^[a-z]+(-[a-z]+)*$/.test(code) && (error as { statusCode?: unknown }).statusCode === undefined) return;
    const rate = this.rateOf(options);
    const model = (error as { [MODEL]?: Model })[MODEL];
    const { statusCode, min, max, retryable } = error as {
      statusCode?: unknown;
      min?: unknown;
      max?: unknown;
      retryable?: unknown;
    };
    const got = {
      status: statusCode,
      refused: code,
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      retryable: retryable === true,
    };
    if (!model) {
      this.faults.push(`a refusal at ${rate} sat/vB without a model: ${canonical(got)}`);
      return;
    }
    this.answers.push({ rate, model, figures: got as Refused });
    if (model.api === 'deliberate' || model.api === 'state') {
      this.expected(model, rate, target);
      if (model.api === 'state') {
        if (!Object.prototype.hasOwnProperty.call(ROUTE_REFUSALS, code)) {
          this.faults.push(`a refusal at ${rate} sat/vB of ${code}, which no guard or state of the route answers`);
        } else {
          const route = ROUTE_REFUSALS[code];
          const sent = code === ALREADY_SENT.code && (error as { reason?: unknown }).reason === ALREADY_SENT.reason;
          const want = { status: route.status, refused: code, retryable: sent ? false : route.retryable };
          if (route.route !== 'both' && route.route !== target.direction) {
            this.faults.push(
              `a refusal at ${rate} sat/vB of ${code} on the ${target.direction} route, which only the ${route.route} route answers`,
            );
          } else if (canonical(want) !== canonical(got)) {
            this.faults.push(`a refusal at ${rate} sat/vB: ${canonical(got)}, the route answers ${canonical(want)}`);
          }
        }
      }
      return;
    }
    const expected = this.expected(model, rate, target);
    if (expected === null) return;
    if (!('refused' in expected)) {
      this.faults.push(
        `a refusal at ${rate} sat/vB: ${canonical(got)}, wallet-api ${model.api} answers ${canonical(
          figuresOf(expected.figures),
        )}`,
      );
      return;
    }
    const { status, code: wantCode, fields, retryable: wantRetryable } = refusalOf(model);
    const want = { status, refused: wantCode, ...fields, retryable: wantRetryable };
    if (canonical(want) !== canonical(got)) {
      this.faults.push(
        `a refusal at ${rate} sat/vB: ${canonical(got)}, wallet-api ${model.api} answers ${canonical(want)}`,
      );
    }
  }

  /** The rate a prepare asked: a number, else NaN and a fault. */
  private rateOf(options: { feeRateSatPerVb?: unknown } | undefined): number {
    const asked = options?.feeRateSatPerVb;
    if (typeof asked === 'number') return asked;
    this.faults.push(`a prepare whose rate is no number: ${JSON.stringify(asked) ?? 'undefined'}`);
    return NaN;
  }

  /**
   * What `model`'s wallet-api answers, after the checks of the reason, rate, target, contract and state; null when it is
   * not judged (a deliberate or state model, or a state the guard cannot judge).
   */
  private expected(model: Model, rate: number, target: Target): Planned | Refused | null {
    if (!isValidFeeRate(rate)) this.faults.push(`a prepare at ${rate} sat/vB, a rate the app never sends`);
    if (model.api === 'deliberate' || model.api === 'state') {
      const { why } = model as { why?: unknown };
      if (typeof why !== 'string' || why.trim() === '') this.faults.push(`a ${model.api} model without a reason`);
      return null;
    }
    if (model.rate !== rate) this.faults.push(`an answer for ${model.rate} sat/vB to a prepare at ${rate}`);
    this.apis.add(model.api);
    if (this.apis.size > 1 && !this.both) {
      this.faults.push(`answers of wallet-api ${[...this.apis].join(' and ')} in one test that declares one contract`);
    }
    const answered =
      model.state.kind === 'replacement'
        ? { direction: 'outgoing', txid: target.txid }
        : { direction: 'incoming', txid: model.state.parent.txid };
    if (answered.direction !== target.direction || answered.txid !== target.txid) {
      this.faults.push(`an ${answered.direction} answer for ${answered.txid} to a prepare of ${canonical(target)}`);
    }
    const fault = stateFault(model);
    if (fault) {
      this.faults.push(`a state the guard cannot judge: ${fault}`);
      return null;
    }
    this.follow(model.state);
    return plannedOf(model);
  }

  reset(): void {
    this.answers.splice(0);
    this.faults.splice(0);
    this.lives = [];
    this.known = new Map();
    this.apis = new Set();
    this.both = false;
  }

  private follow(state: Planner['state']): void {
    const ancestors = state.kind === 'replacement' ? (state.live.ancestors ?? []) : state.parent.ancestors;
    for (const each of ancestors) {
      const before = this.known.get(each.txid);
      if (
        before &&
        (before.vsize !== each.vsize ||
          (before.fee !== null && before.fee !== each.fee) ||
          each.parents.some((txid) => !before.parents.includes(txid)))
      ) {
        this.faults.push(
          `the unconfirmed ${each.txid} changed: ${JSON.stringify(before)}, then ${JSON.stringify(each)}`,
        );
      }
      this.known.set(each.txid, each);
    }
    if (state.kind !== 'replacement') return;
    const { live } = state;
    const last = this.lives[this.lives.length - 1];
    const version = (each: Live) => canonical([each.fee, each.vsize, each.inputs]);
    if (last && version(last) !== version(live)) {
      const kept = [...live.inputs];
      const keepsInputs = last.inputs.every((value) => {
        const at = kept.indexOf(value);
        if (at >= 0) kept.splice(at, 1);
        return at >= 0;
      });
      const paid = Math.max(...this.lives.map((each) => each.fee));
      if (live.amount !== last.amount || !keepsInputs) {
        this.faults.push(`a live version of another payment: ${JSON.stringify(last)}, then ${JSON.stringify(live)}`);
      } else if (live.fee < paid + feeFor(live.vsize, 0.1)) {
        this.faults.push(
          `a live version paying ${live.fee} sat for ${live.vsize} vB after one paying ${paid} sat: wallet-api's ` +
            `replacements pay at least ${paid + feeFor(live.vsize, 0.1)}`,
        );
      }
    }
    this.lives.push(live);
  }
}
