// The prepare answers of wallet-api's two speed-up routes, as its planners compute them, for the mocked answers of the
// app's tests, and the guard that checks every mocked answer against them.
//
// Transcribed from DFXswiss/wallet-api, file by file:
// - develop at b1b46a302036eb412998e438fd4561fa9b2e6dc7: src/bitcoin/bitcoin-speed-up.ts (minimumSpeedUpRate,
//   planSpeedUp, childInputs, planChildPaysForParent), src/bitcoin/package-fee.ts (packageFeeDeficit, the ancestor
//   limits), src/bitcoin/fee-estimates.ts (feeForVsize, feeRateOf), src/bitcoin/coin-selection.ts (estimateVsize,
//   MAX_INPUTS), src/bitcoin/bitcoin-limits.ts (MAX_PREVIOUS_TRANSACTIONS_BYTES) and the answers of prepareSpeedUp and
//   prepareChildPaysForParent in src/bitcoin/bitcoin-send.service.ts (the child's route refuses `unknownParents` with
//   AncestryUnknown before it plans);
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

/** An incoming payment: its txid, it and its unconfirmed ancestors, and the wallet's free outputs of it. */
export type Parent = { txid: string; ancestors: Ancestor[]; outputs: number[] };

export type Refused = { refused: string; min?: number };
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

/** childInputs: the free outputs of the parent a child spends (every one: the tests' parents fit the PSBT bound). */
const childVsize = (parent: Parent): number => vsizeOf(parent.outputs.length, 1);

/** The answer of develop's prepareChildPaysForParent at `rate` for `parent`, or its refusal. */
export function developChild(parent: Parent, rate: number): Figures | Refused {
  return refused(() => {
    const ancestors = mapOf(parent.ancestors);
    if (parent.ancestors.some((each) => each.unknownParents === true)) throw new Refusal('AncestryUnknown');
    const vsize = childVsize(parent);
    const packageFee = packageFeeDeficit(ancestors, vsize, rate);
    if (packageFee.fee === 0) throw new Refusal('ParentFeeSufficient');
    const fee = feeFor(vsize, rate) + packageFee.fee;
    const amount = sum(parent.outputs) - fee;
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

/** The answer of #204's prepareSpeedUp at `rate` for `live` (the rates of a prepare up to `maxFeeRate`), or its refusal. */
export function replacement204(live: Live, rate: number, maxFeeRate = 100): Figures | Refused {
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
    const ancestors = mapOf(parent.ancestors);
    const own = ancestors.get(parent.txid);
    if (own === undefined) throw new Refusal('ParentConfirmed');
    const vsize = childVsize(parent);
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
    const amount = sum(parent.outputs) - fee;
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
 * How a mocked answer came about: the answer of wallet-api `api` (develop or #204) at `rate` for the state of a
 * replacement (`live`) or a child (`parent`), with `hypothetical` naming fields a later wallet-api might send and that
 * api does not (left out of the check); or no answer of wallet-api at all, on purpose (`why`).
 */
export type Model =
  | {
      api: 'develop' | '204';
      rate: number;
      state: { kind: 'replacement'; live: Live } | { kind: 'child'; parent: Parent };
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
] as const;

export function figuresOf(prepare: Record<string, unknown>): Figures {
  return Object.fromEntries(FIGURES.filter((key) => key in prepare).map((key) => [key, prepare[key]]));
}

/** The answer of `model`'s wallet-api for its state at its rate. */
export function expectedOf(model: Exclude<Model, { api: 'deliberate' }>): Figures | Refused {
  const { state, rate } = model;
  if (state.kind === 'replacement') {
    return model.api === 'develop' ? developReplacement(state.live, rate) : replacement204(state.live, rate);
  }
  return model.api === 'develop' ? developChild(state.parent, rate) : child204(state.parent, rate);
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
function stateFault(state: Exclude<Model, { api: 'deliberate' }>['state']): string | null {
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
  if (!parent.ancestors.some((each) => each.txid === parent.txid)) return 'a parent not among its own ancestors';
  return ancestorsFault(parent.ancestors);
}

/**
 * The guard of a test's mocked prepare answers: every answer must be the answer of its wallet-api for its state at the
 * rate the review asked, and the states of one test must follow each other as the chain allows: a new live version of
 * the payment keeps its inputs and pays at least the earlier one's fee plus 0.1 sat/vB of its own size (BIP 125 rule 4,
 * as both wallet-apis plan it), never less; an unconfirmed transaction keeps its size, its fee (once known) and its
 * parents while it waits (its txid commits to them; a parent may only leave, into a block).
 */
export class AnswerGuard {
  readonly answers: { rate: number; model: Model; figures: Figures }[] = [];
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
    if (model.api === 'deliberate') return;
    if (model.rate !== rate) this.faults.push(`an answer for ${model.rate} sat/vB to a prepare at ${rate}`);
    const answered =
      model.state.kind === 'replacement'
        ? { direction: 'outgoing', txid: target.txid }
        : { direction: 'incoming', txid: model.state.parent.txid };
    if (answered.direction !== target.direction || answered.txid !== target.txid) {
      this.faults.push(`an ${answered.direction} answer for ${answered.txid} to a prepare of ${canonical(target)}`);
    }
    const fault = stateFault(model.state);
    if (fault) {
      this.faults.push(`a state the guard cannot judge: ${fault}`);
      return;
    }
    this.follow(model.state);
    const expected = expectedOf(model);
    if ('refused' in expected) {
      this.faults.push(`an answer at ${rate} sat/vB that wallet-api ${model.api} refuses: ${JSON.stringify(expected)}`);
      return;
    }
    const want = canonical(figuresOf(expected as Figures));
    if (canonical(figures) !== want) {
      this.faults.push(`an answer at ${rate} sat/vB: ${canonical(figures)}, wallet-api ${model.api} answers ${want}`);
    }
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
