// The prepare answers of wallet-api's two speed-up routes, as its planners compute them, for the mocked answers of the
// app's tests, and the guard that checks every mocked answer against them.
//
// Transcribed from DFXswiss/wallet-api, file by file:
// - develop at b1b46a302036eb412998e438fd4561fa9b2e6dc7: src/bitcoin/bitcoin-speed-up.ts (minimumSpeedUpRate,
//   planSpeedUp, childInputs, planChildPaysForParent), src/bitcoin/package-fee.ts (packageFeeDeficit, the ancestor
//   limits), src/bitcoin/fee-estimates.ts (feeForVsize, feeRateOf, feeRateSteps, isValidFeeRate,
//   customFeeRateLimits), src/bitcoin/coin-selection.ts (estimateVsize,
//   MAX_INPUTS), src/bitcoin/bitcoin-limits.ts (MAX_PREVIOUS_TRANSACTIONS_BYTES) and the answers of prepareSpeedUp and
//   prepareChildPaysForParent in src/bitcoin/bitcoin-send.service.ts (speedUpRate before either plan; the child's route
//   refuses `unknownParents` with AncestryUnknown before it plans);
// - DFXswiss/wallet-api#204 at 8b89bda5920da39b0e55456217a95d36ab027d2c: src/bitcoin/bitcoin-speed-up.ts
//   (assertAncestorLimits, assertAncestryKnown, AncestorPackage with its order by ancestor score and txid, planSpeedUp
//   with lowestAcceptedRate, planCoins, ownRateAbove, planChildPaysForParent), src/bitcoin/fee-estimates.ts
//   (reachedFeeRateOf) and the same two answers of src/bitcoin/bitcoin-send.service.ts (currentFeeRate, packageFeeRate,
//   the child's feeRate).
// The search of #204 for the `min` of FeeRateTooLow is transcribed as a scan of every step from the first one on; #204
// skips the steps whose outcome cannot change, with the same result.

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
 * The stored fee estimates a prepare reads (`fast`, `normal`, `slow` in sat/vB, multiples of 0.1 from 0.1, as
 * wallet-api's `roundUpRate` stores them) and whether its feature `nextBlockFee` widens the bounds of a rate (`wide`).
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
// develop

/** packageFeeDeficit of develop: the ancestor sets a miner takes alone at the rate leave; the rest lacks the deficit. */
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
type CoinPlan = { added: number; vsize: number; fee: number; change: number; packageFee: PackageFee | null };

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
    const rest = sum([...live.inputs, ...added.map(valueOf)]) - live.amount - fee;
    if (rest >= DUST) return { added: added.length, vsize, fee, change: rest, packageFee } as CoinPlan;
    if (rest >= 0) return { added: added.length, vsize, fee: fee + rest, change: 0, packageFee } as CoinPlan;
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

// The planners throw only their refusals.
const refused = (run: () => Figures): Figures | Refused => {
  try {
    return run();
  } catch (error) {
    const { code, min } = error as Refusal;
    return min === undefined ? { refused: code } : { refused: code, min };
  }
};

/** The answer of develop's prepareSpeedUp at `rate` for `live`, or its refusal. */
export function developReplacement(live: Live, rate: number): Figures | Refused {
  return refused(() => {
    const min = ofSteps(stepsOf(rateOf(live.fee, live.vsize)) + 1);
    if (rate < min) throw new Refusal('FeeRateTooLow', min);
    const ancestors = mapOf(live.ancestors);
    const plan = planCoins(live, rate, (vsize) => {
      const packageFee = ancestors.size > 0 ? packageFeeDeficit(ancestors, vsize, rate) : null;
      return [Math.max(feeFor(vsize, rate), live.fee + feeFor(vsize, 0.1)) + (packageFee?.fee ?? 0), packageFee];
    });
    return replacementFigures(live, plan, rateOf(live.fee, live.vsize));
  });
}

/**
 * childInputs: the free outputs of the parent a child spends, as many of the largest as the PSBT bound holds copies of
 * the parent (at most {@link MAX_INPUTS}); 422 PsbtTooLarge when not one fits.
 */
function childInputs(parent: Parent): number[] {
  const fitting = Math.min(MAX_INPUTS, Math.floor(MAX_PREVIOUS_TRANSACTIONS_BYTES / (parent.bytes ?? PREVIOUS_BYTES)));
  if (fitting === 0) throw new Refusal('PsbtTooLarge');
  return [...parent.outputs].sort((a, b) => b - a).slice(0, fitting);
}

/** The answer of develop's prepareChildPaysForParent at `rate` for `parent`, or its refusal. */
export function developChild(parent: Parent, rate: number): Figures | Refused {
  return refused(() => {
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
      fee,
      feeRate: rateOf(currentFee + fee, currentVsize + vsize),
      currentFee,
      currentFeeRate: rateOf(currentFee, currentVsize),
      additionalFee: fee,
      amount,
      remaining: amount,
      vsize,
      packageFee,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// DFXswiss/wallet-api#204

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
    const index = this.taken.findIndex((step) => step.score.fee < feeFor(step.score.vsize, rate));
    const prefix = index < 0 ? this.taken.length : index;
    let left = this.total;
    let best = { fee: Number.POSITIVE_INFINITY, ancestorVsize: 0 };
    for (let j = 0; j <= prefix; j++) {
      let fee = Math.max(feeFor(vsize, rate), feeFor(vsize + left.vsize, rate) - left.fee);
      const next = this.taken[j];
      if (j < prefix)
        fee = Math.max(fee, feeAbove(next.score, vsize), feeAbove(next.score, vsize + left.vsize) - left.fee);
      if (fee < best.fee) best = { fee, ancestorVsize: left.vsize };
      if (j < prefix) left = { fee: left.fee - next.set.fee, vsize: left.vsize - next.set.vsize };
    }
    return best;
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
 * The answer of #204's prepareSpeedUp at `rate` for `live` (the search for `min` up to `maxFeeRate`, the highest rate of
 * the bounds), or its refusal.
 */
export function replacement204(live: Live, rate: number, maxFeeRate: number): Figures | Refused {
  return refused(() => {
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
          ...replacementFigures(live, plan, pack.rateOf(live.fee, live.vsize)),
          packageFeeRate: pack.reachedRateOf(plan.fee, plan.vsize),
        };
      }
    }
    for (let steps = stepsOf(Math.max(floor, rate)); steps <= stepsOf(maxFeeRate); steps++) {
      let plan: CoinPlan;
      try {
        plan = planAt(ofSteps(steps));
      } catch {
        throw new Refusal('FeeRateTooLow', ofSteps(steps));
      }
      if (ownRateAbove(plan.fee, plan.vsize, live.fee, live.vsize)) throw new Refusal('FeeRateTooLow', ofSteps(steps));
    }
    throw new Refusal('SpeedUpNotPossible');
  });
}

/** The answer of #204's prepareChildPaysForParent at `rate` for `parent`, or its refusal. */
export function child204(parent: Parent, rate: number): Figures | Refused {
  return refused(() => {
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
    const packageFee =
      deficit.fee > 0 ? deficit : { ...deficit, fee: 1, ancestorVsize: pack.leastFee(vsize, rate).ancestorVsize };
    const fee = feeFor(vsize, rate) + packageFee.fee;
    const amount = sum(inputs) - fee;
    if (amount < DUST) throw new Refusal('OutputBelowCost');
    return {
      fee,
      feeRate: pack.reachedRateOf(fee, vsize),
      currentFee: sum(parent.ancestors.map((each) => each.fee as number)),
      currentFeeRate,
      additionalFee: fee,
      amount,
      remaining: amount,
      vsize,
      packageFee,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The guard of the mocked answers

/**
 * How a mocked answer or refusal came about: the answer of wallet-api `api` (develop or #204) at `rate` for the state of
 * a replacement (`live`) or a child (`parent`) and the stored fee estimates (`fees`, {@link ESTIMATES} unless named),
 * with `hypothetical` naming fields a later wallet-api might send and that api does not (left out of the check); or no
 * answer of wallet-api at all, on purpose (`why`: a test of the app's defensive handling of an answer wallet-api cannot
 * give).
 */
export type Model =
  | {
      api: 'develop' | '204';
      rate: number;
      state: { kind: 'replacement'; live: Live } | { kind: 'child'; parent: Parent };
      fees?: Estimates;
      hypothetical?: string[];
    }
  | { api: 'deliberate'; why: string };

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
 * The codes only the rate check and the planners of the two prepare routes answer (`speedUpRate`, `planSpeedUp`,
 * `childInputs`, `planChildPaysForParent`, the ancestor checks): a mocked refusal with one of them must name its model.
 * Every other code comes from the route's guards and states (the payment, the parent, the sync, the budget), which the
 * planners do not decide.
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

export function figuresOf(prepare: Record<string, unknown>): Figures {
  return Object.fromEntries(FIGURES.filter((key) => key in prepare).map((key) => [key, prepare[key]]));
}

/** The answer of `model`'s wallet-api for its state at its rate. */
export function expectedOf(model: Exclude<Model, { api: 'deliberate' }>): Figures | Refused {
  const { state, rate } = model;
  const limits = feeRateLimits(model.fees ?? ESTIMATES);
  const refusal = rateRefusal(rate, limits);
  if (refusal) return refusal;
  const answer =
    state.kind === 'replacement'
      ? model.api === 'develop'
        ? developReplacement(state.live, rate)
        : replacement204(state.live, rate, limits.max)
      : model.api === 'develop'
        ? developChild(state.parent, rate)
        : child204(state.parent, rate);
  return 'refused' in answer ? answer : { ...answer, feeRateLimits: limits };
}

/**
 * The refusal of `model`'s wallet-api at its rate for its state: the HTTP status, the code and the fields it names
 * (`min`, `max`); throws when that wallet-api answers with figures instead.
 */
export function refusalOf(model: Exclude<Model, { api: 'deliberate' }>): {
  status: number;
  code: string;
  fields: { min?: number; max?: number };
} {
  const expected = expectedOf(model);
  if (!('refused' in expected)) {
    throw new Error(`wallet-api ${model.api} answers ${model.rate} sat/vB here with figures, no refusal`);
  }
  const { refused: code, ...fields } = expected as Refused;
  const status =
    code === 'FeeRateChoiceInvalid' ? 400 : code === 'SpeedUpNotPossible' || code === 'ParentConfirmed' ? 409 : 422;
  return { status, code, fields };
}

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, each) =>
    each && typeof each === 'object' && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => a.localeCompare(b)))
      : each,
  );

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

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

/** Why the guard cannot judge a state, or null: only what wallet-api's stores can hold is judged. */
function stateFault(model: Exclude<Model, { api: 'deliberate' }>): string | null {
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
  if (parent.outputs.length === 0 || parent.outputs.length > MAX_INPUTS)
    return `a parent of ${parent.outputs.length} free outputs`;
  if (!parent.outputs.every((value) => isCount(value) && value > 0)) return 'a parent output without value';
  if (parent.bytes !== undefined && (!isCount(parent.bytes) || parent.bytes < 60)) {
    return `a parent of ${parent.bytes} bytes`;
  }
  if (!parent.ancestors.some((each) => each.txid === parent.txid)) return 'a parent not among its own ancestors';
  return ancestorsFault(parent.ancestors);
}

/**
 * The guard of a test's mocked prepares: every answer and every refusal of a planned code ({@link PLANNED_CODES}) must
 * be what its wallet-api answers for its state at the rate the review asked, the rate must be one the app sends (a
 * multiple of 0.1 sat/vB from 0.1 to 1000), and the states of one test must follow each other as the chain allows: a
 * new live version of the payment keeps its inputs and pays at least the earlier one's fee plus 0.1 sat/vB of its own
 * size (BIP 125 rule 4, as both wallet-apis plan it), never less; an unconfirmed transaction keeps its size, its fee
 * (once known) and its parents while it waits (its txid commits to them; a parent may only leave, into a block). Only a
 * model `deliberate` (a test of the app's defensive handling of what wallet-api cannot answer) is exempt.
 */
export class AnswerGuard {
  readonly answers: { rate: number; model: Model; figures: Figures | Refused }[] = [];
  readonly faults: string[] = [];
  private lives: Live[] = [];
  private known = new Map<string, Ancestor>();

  /**
   * Checks the answer a prepare gave for `target` (the direction and txid the review asked for) at the rate of
   * `options`: an outgoing prepare is answered by a replacement, an incoming one by a child of exactly that parent.
   */
  check(answer: unknown, options: { feeRateSatPerVb?: number } | undefined, target: Target): void {
    if (answer === undefined) return;
    const rate = Number(options?.feeRateSatPerVb);
    const model = (answer as { [MODEL]?: Model })[MODEL];
    const prepare = { ...((answer as { prepare?: Record<string, unknown> }).prepare ?? {}) };
    if (model && model.api !== 'deliberate') model.hypothetical?.forEach((key) => delete prepare[key]);
    const figures = figuresOf(prepare);
    if (!model) {
      this.faults.push(`an answer at ${rate} sat/vB without a model: ${JSON.stringify(figures)}`);
      return;
    }
    this.answers.push({ rate, model, figures });
    const expected = this.expected(model, rate, target);
    if (expected === null) return;
    if ('refused' in expected) {
      this.faults.push(`an answer at ${rate} sat/vB that wallet-api ${model.api} refuses: ${JSON.stringify(expected)}`);
      return;
    }
    const want = canonical(figuresOf(expected as Figures));
    if (canonical(figures) !== want) {
      this.faults.push(`an answer at ${rate} sat/vB: ${canonical(figures)}, wallet-api ${model.api} answers ${want}`);
    }
  }

  /**
   * Checks a refusal a prepare threw for `target` at the rate of `options`: a refusal of a planned code must name its
   * model and be exactly the refusal (code, `min`, `max`) its wallet-api answers there; a refusal of another code is
   * checked only when it names a model.
   */
  checkRefusal(error: unknown, options: { feeRateSatPerVb?: number } | undefined, target: Target): void {
    const code = (error as { code?: unknown })?.code;
    if (typeof code !== 'string') return;
    const rate = Number(options?.feeRateSatPerVb);
    const model = (error as { [MODEL]?: Model })[MODEL];
    const { min, max } = error as { min?: number; max?: number };
    const got: Refused = {
      refused: code,
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
    };
    if (!model) {
      if (PLANNED_CODES.has(code)) this.faults.push(`a refusal at ${rate} sat/vB without a model: ${canonical(got)}`);
      else if (!isValidFeeRate(rate)) this.faults.push(`a prepare at ${rate} sat/vB, a rate the app never sends`);
      return;
    }
    this.answers.push({ rate, model, figures: got });
    const expected = this.expected(model, rate, target);
    if (expected === null) return;
    if (canonical(expected) !== canonical(got)) {
      this.faults.push(
        `a refusal at ${rate} sat/vB: ${canonical(got)}, wallet-api ${model.api} answers ${canonical(expected)}`,
      );
    }
  }

  /** What `model`'s wallet-api answers, after the checks of rate, target and state; null when it is not judged. */
  private expected(model: Model, rate: number, target: Target): Figures | Refused | null {
    if (model.api === 'deliberate') return null;
    if (!isValidFeeRate(rate)) this.faults.push(`a prepare at ${rate} sat/vB, a rate the app never sends`);
    if (model.rate !== rate) this.faults.push(`an answer for ${model.rate} sat/vB to a prepare at ${rate}`);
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
    return expectedOf(model);
  }

  reset(): void {
    this.answers.splice(0);
    this.faults.splice(0);
    this.lives = [];
    this.known = new Map();
  }

  private follow(state: Exclude<Model, { api: 'deliberate' }>['state']): void {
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
