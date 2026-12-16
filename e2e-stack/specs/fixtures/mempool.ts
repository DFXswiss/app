/**
 * Mempool helpers of the regtest chain (bitcoind in compose.yml) for the cases around unconfirmed transactions: an
 * incoming payment at a chosen fee rate, with or without the replaceability signal, its mempool entry and the rate of
 * a package, a node that refuses a replacement, a sender that replaces its payment, and a long unconfirmed chain.
 * Like regtest.ts, these helpers stand in for the Bitcoin network and its other users; the wallet never talks to
 * bitcoind, only wallet-api's sync service reads the chain, through electrs.
 *
 * What Bitcoin Core 31.3 of the harness enforces (read from `getmempoolinfo` and `bitcoind -help-debug` of the image
 * and options of compose.yml, and tried with these helpers against that image; {@link mempoolPolicy} reads the values
 * at run time):
 *
 * - Cluster mempool: a transaction is refused when its cluster (every unconfirmed transaction connected to it through
 *   parents or children) would hold more than 64 transactions (`limitclustercount`) or more than 101 000 vB
 *   (`limitclustersize`, 101 kvB). The refusal reads `too-large-cluster`: a chain of unconfirmed transactions takes 64,
 *   the 65th is refused. The old limits of 25 ancestors and 25 descendants (`-limitancestorcount`,
 *   `-limitdescendantcount`) are deprecated there and only steer the node's own wallet in its coin selection; the
 *   mempool takes the 26th transaction of a chain. wallet-api and `@dfx.swiss/wallet` still bound a spend by 24
 *   unconfirmed ancestors and 101 000 vB (422 `TooManyUnconfirmedAncestors`), which is stricter than the node.
 * - Full replace-by-fee (`fullrbf` true): any unconfirmed transaction can be replaced, whether it signals BIP-125
 *   (`bip125-replaceable`) or not. A replacement must pay more in total than what it evicts plus the incremental relay
 *   rate (`incrementalrelayfee`, 0.1 sat/vB) on its own size, and its cluster must get a better feerate diagram;
 *   `prioritisetransaction` raises the fee of the evicted transaction that counts.
 * - Relay minimum (`minrelaytxfee`, and `mempoolminfee` while the mempool is not full) 0.1 sat/vB; the mempool holds
 *   at most 300 MB (`maxmempool`), which regtest never reaches.
 * - The rate a miner gives a transaction together with its unconfirmed parents is the rate of its chunk (the
 *   linearisation of the cluster mempool): `fees.chunk` over `chunkweight` / 4 of `getmempoolentry`; {@link chunkRate}.
 *
 * Play money only. The funding wallet is the one scripts/up.sh creates and funds (regtest.ts `FUNDING_WALLET`).
 */

import { bitcoinRpc, BitcoinRpcError, FUNDING_WALLET, SATS_PER_BTC } from './regtest';

/** Whole sats of a BTC amount bitcoind reports. */
export function satsOfBtc(btc: number): number {
  return Math.round(btc * SATS_PER_BTC);
}

/** A BTC amount for bitcoind from whole sats, exact to the sat. */
function btcOfSats(sats: number): string {
  if (!Number.isInteger(sats) || sats < 0) throw new Error(`not a whole number of sats: ${sats}`);
  return (sats / SATS_PER_BTC).toFixed(8);
}

/** A rate in sat/vB from a rate in BTC/kvB, as bitcoind reports relay rates. */
function satPerVbOfBtcPerKvb(btcPerKvb: number): number {
  return Math.round(btcPerKvb * SATS_PER_BTC) / 1000;
}

async function loadWallet(name: string): Promise<void> {
  const loaded = await bitcoinRpc<string[]>('listwallets');
  if (loaded.includes(name)) return;
  try {
    await bitcoinRpc('loadwallet', [name]);
  } catch (error) {
    // -18: the wallet does not exist yet.
    if (!(error instanceof BitcoinRpcError) || error.code !== -18) throw error;
    await bitcoinRpc('createwallet', [name]);
  }
}

export type MempoolPolicy = {
  /** At most this many unconfirmed transactions in one cluster. */
  clusterCount: number;
  /** At most this many vB in one cluster. */
  clusterVsize: number;
  /** Relay minimum in sat/vB. */
  minRelayRate: number;
  /** What a replacement pays on its own size on top of what it evicts, in sat/vB. */
  incrementalRate: number;
  /** Every unconfirmed transaction can be replaced, signal or not. */
  fullRbf: boolean;
};

/** The mempool limits the node of the harness enforces now (see the header of this file). */
export async function mempoolPolicy(): Promise<MempoolPolicy> {
  const info = await bitcoinRpc<{
    limitclustercount: number;
    limitclustersize: number;
    minrelaytxfee: number;
    incrementalrelayfee: number;
    fullrbf: boolean;
  }>('getmempoolinfo');
  return {
    clusterCount: info.limitclustercount,
    clusterVsize: info.limitclustersize,
    minRelayRate: satPerVbOfBtcPerKvb(info.minrelaytxfee),
    incrementalRate: satPerVbOfBtcPerKvb(info.incrementalrelayfee),
    fullRbf: info.fullrbf,
  };
}

type WalletCoin = { txid: string; vout: number; amount: number; spendable: boolean; safe: boolean };

/** The confirmed coins of the funding wallet of at least `minSats`, which no unconfirmed transaction spends yet. */
async function confirmedCoins(minSats: number): Promise<WalletCoin[]> {
  const coins = await bitcoinRpc<WalletCoin[]>(
    'listunspent',
    [1, 9_999_999, [], false, { minimumAmount: Number(btcOfSats(minSats)) }],
    FUNDING_WALLET,
  );
  return coins.filter((coin) => coin.spendable && coin.safe);
}

/**
 * Makes sure the funding wallet holds at least `count` confirmed coins of `sats` or more, for {@link payAtRate} and
 * {@link buildUnconfirmedChain}, which spend only confirmed coins. When it lacks some, it splits a coin into new ones
 * and mines one block, which also confirms whatever else waits in the mempool: call it at the start of a case,
 * before the case leaves anything unconfirmed.
 */
export async function ensureConfirmedCoins(count: number, sats: number): Promise<void> {
  await loadWallet(FUNDING_WALLET);
  const missing = count - (await confirmedCoins(sats)).length;
  if (missing <= 0) return;
  const outputs: Record<string, string> = {};
  for (let index = 0; index < missing; index += 1) {
    outputs[await bitcoinRpc<string>('getnewaddress', ['', 'bech32'], FUNDING_WALLET)] = btcOfSats(sats);
  }
  // sendmany: dummy, amounts, minconf, comment, subtractfeefrom, replaceable, conf_target, estimate_mode, fee_rate
  // (sat/vB).
  await bitcoinRpc<string>('sendmany', ['', outputs, 1, '', [], true, null, 'unset', 2], FUNDING_WALLET);
  const address = await bitcoinRpc<string>('getnewaddress', ['', 'bech32'], FUNDING_WALLET);
  await bitcoinRpc<string[]>('generatetoaddress', [1, address]);
}

/**
 * Pays `sats` from the funding wallet to `address` at `feeRate` sat/vB and returns the txid; the payment stays in the
 * mempool. It spends only confirmed coins of the funding wallet (see {@link ensureConfirmedCoins}), so the payment has
 * no unconfirmed parent of its own and its package with a child is exactly the two. With `replaceable` false it does not signal BIP-125 (nSequence
 * 0xfffffffe); the node replaces it anyway (full RBF), so the signal only matters to a wallet that reads it.
 */
export async function payAtRate(
  address: string,
  sats: number,
  options: { feeRate: number; replaceable?: boolean },
): Promise<string> {
  await loadWallet(FUNDING_WALLET);
  let sent: { txid: string; complete: boolean };
  try {
    // send: outputs, conf_target, estimate_mode, fee_rate (sat/vB), options.
    sent = await bitcoinRpc<{ txid: string; complete: boolean }>(
      'send',
      [
        { [address]: btcOfSats(sats) },
        null,
        'unset',
        options.feeRate,
        { replaceable: options.replaceable ?? true, minconf: 1 },
      ],
      FUNDING_WALLET,
    );
  } catch (error) {
    // -4 / -6: no confirmed coin left for it; the case did not make enough of them at its start.
    if (error instanceof BitcoinRpcError && (error.code === -4 || error.code === -6)) {
      throw new Error(
        `payAtRate: the funding wallet lacks a confirmed coin (ensureConfirmedCoins first): ${error.message}`,
      );
    }
    throw error;
  }
  const { txid, complete } = sent;
  if (!complete) throw new Error('send did not sign the payment');
  return txid;
}

export type MempoolEntry = {
  txid: string;
  vsize: number;
  weight: number;
  /** Its own fee in sats. */
  fee: number;
  /** Its fee with a `prioritisetransaction` delta, in sats. */
  modifiedFee: number;
  ancestorCount: number;
  ancestorVsize: number;
  /** The fee of it and its unconfirmed ancestors, in sats (modified fees). */
  ancestorFee: number;
  descendantCount: number;
  /** The fee and weight of its chunk: what a miner takes together with it (cluster mempool). */
  chunkFee: number;
  chunkWeight: number;
  /** The unconfirmed parents it spends. */
  depends: string[];
  /** The unconfirmed children that spend it. */
  spentBy: string[];
  /** Signals BIP-125 (or inherits it from an unconfirmed parent). */
  signalsReplaceable: boolean;
};

/** The node's mempool entry of `txid`, in sats; throws `BitcoinRpcError` -5 when it is not in the mempool. */
export async function mempoolEntry(txid: string): Promise<MempoolEntry> {
  const raw = await bitcoinRpc<{
    vsize: number;
    weight: number;
    ancestorcount: number;
    ancestorsize: number;
    descendantcount: number;
    chunkweight: number;
    fees: { base: number; modified: number; ancestor: number; chunk: number };
    depends: string[];
    spentby: string[];
    'bip125-replaceable': boolean;
  }>('getmempoolentry', [txid]);
  return {
    txid,
    vsize: raw.vsize,
    weight: raw.weight,
    fee: satsOfBtc(raw.fees.base),
    modifiedFee: satsOfBtc(raw.fees.modified),
    ancestorCount: raw.ancestorcount,
    ancestorVsize: raw.ancestorsize,
    ancestorFee: satsOfBtc(raw.fees.ancestor),
    descendantCount: raw.descendantcount,
    chunkFee: satsOfBtc(raw.fees.chunk),
    chunkWeight: raw.chunkweight,
    depends: raw.depends,
    spentBy: raw.spentby,
    signalsReplaceable: raw['bip125-replaceable'],
  };
}

/** Whether `txid` is in the mempool now. */
export async function inMempool(txid: string): Promise<boolean> {
  try {
    await mempoolEntry(txid);
    return true;
  } catch (error) {
    if (error instanceof BitcoinRpcError && error.code === -5) return false;
    throw error;
  }
}

/** The rate of `txid` alone, its own fee over its vsize, in sat/vB. */
export async function ownRate(txid: string): Promise<number> {
  const entry = await mempoolEntry(txid);
  return entry.fee / entry.vsize;
}

/** The rate of a set of mempool transactions together: their fees over their vsizes, in sat/vB. */
export async function packageRate(txids: readonly string[]): Promise<number> {
  const entries = await Promise.all(txids.map((txid) => mempoolEntry(txid)));
  const fee = entries.reduce((sum, entry) => sum + entry.fee, 0);
  const vsize = entries.reduce((sum, entry) => sum + entry.vsize, 0);
  return fee / vsize;
}

/** The rate of the chunk of `txid`: what a miner earns per vB when it takes it with its unconfirmed parents. */
export async function chunkRate(txid: string): Promise<number> {
  const entry = await mempoolEntry(txid);
  return entry.chunkFee / (entry.chunkWeight / 4);
}

/**
 * The outpoints `txid` spends. The node answers `getrawtransaction` only for a transaction in its mempool: the call
 * names no wallet and the harness starts the node without `-txindex`, so a transaction that was replaced (evicted) or
 * mined is answered with -5. Read the outpoints of a transaction before it is replaced or mined.
 */
export async function spentOutpoints(txid: string): Promise<{ txid: string; vout: number }[]> {
  const raw = await bitcoinRpc<{ vin: { txid?: string; vout?: number }[] }>('getrawtransaction', [txid, true]);
  return raw.vin.filter((input) => input.txid !== undefined).map((input) => ({ txid: input.txid!, vout: input.vout! }));
}

/**
 * The child pays for its parent as the node sees it: both are in the mempool, the child spends an output of the
 * parent, and the node counts the parent among the child's unconfirmed parents. Returns the rate of the two together
 * and the rate of the child's chunk, for the case to compare with the rate it chose; throws with what is missing.
 */
export async function childOfUnconfirmedParent(
  childTxid: string,
  parentTxid: string,
): Promise<{ packageRate: number; chunkRate: number; parent: MempoolEntry; child: MempoolEntry }> {
  const [parent, child] = await Promise.all([mempoolEntry(parentTxid), mempoolEntry(childTxid)]);
  const spends = await spentOutpoints(childTxid);
  if (!spends.some((outpoint) => outpoint.txid === parentTxid)) {
    throw new Error(`${childTxid} spends no output of ${parentTxid}`);
  }
  if (!child.depends.includes(parentTxid)) throw new Error(`the node does not count ${parentTxid} as a parent`);
  return {
    packageRate: (parent.fee + child.fee) / (parent.vsize + child.vsize),
    chunkRate: child.chunkFee / (child.chunkWeight / 4),
    parent,
    child,
  };
}

/**
 * Makes the node refuse every replacement of `txid` that pays less than `deltaSats` more than it: the node counts the
 * transaction's fee as raised by that much (`prioritisetransaction`), a setting of this node alone. Works also before
 * the transaction reaches the mempool. Returns a function that takes the delta back; call it in a `finally`, because
 * the delta outlives the case on the node all cases share.
 */
export async function refuseReplacementsOf(txid: string, deltaSats = 1_000_000): Promise<() => Promise<void>> {
  await bitcoinRpc<boolean>('prioritisetransaction', [txid, 0, deltaSats]);
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await bitcoinRpc<boolean>('prioritisetransaction', [txid, 0, -deltaSats]);
  };
}

/**
 * Keeps `txid` out of the blocks this node mines while it stays in the mempool: the node counts its fee as lowered by
 * `deltaSats` (`prioritisetransaction` with a negative delta), so its chunk pays less than the block minimum and the
 * block template leaves it out. A case uses it to confirm another coin of the wallet (a block) while a payment of the
 * wallet still waits. It also makes a replacement of `txid` easier, never harder. Returns a function that takes the
 * delta back; call it in a `finally`, because the delta outlives the case on the node all cases share.
 */
export async function keepOutOfBlocks(txid: string, deltaSats = 100_000_000): Promise<() => Promise<void>> {
  await bitcoinRpc<boolean>('prioritisetransaction', [txid, 0, -deltaSats]);
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await bitcoinRpc<boolean>('prioritisetransaction', [txid, 0, deltaSats]);
  };
}

/** The txids of the transactions of the newest block. */
export async function newestBlockTxids(): Promise<string[]> {
  const hash = await bitcoinRpc<string>('getbestblockhash');
  const block = await bitcoinRpc<{ tx: string[] }>('getblock', [hash, 1]);
  return block.tx;
}

/**
 * The sender replaces its payment `txid` of the funding wallet with one at `feeRate` sat/vB (`bumpfee`): the same
 * recipient and amount, a higher fee from the sender's change. The node takes it whether the payment signalled BIP-125
 * or not (full RBF), and evicts the payment and every unconfirmed child of it, a child of the receiving wallet as well.
 * Returns the replacement's txid and both fees in sats; throws when the replacement is not in the mempool afterwards.
 * The node's wallet then counts the payment as bumped already, so a second call for the same payment fails.
 */
export async function replaceFundingPayment(
  txid: string,
  feeRate: number,
): Promise<{ txid: string; originalFee: number; fee: number }> {
  await loadWallet(FUNDING_WALLET);
  const bumped = await bitcoinRpc<{ txid: string; origfee: number; fee: number; errors: string[] }>(
    'bumpfee',
    [txid, { fee_rate: feeRate }],
    FUNDING_WALLET,
  );
  if (bumped.errors.length > 0) throw new Error(`bumpfee: ${bumped.errors.join('; ')}`);
  // bumpfee answers with the replacement also when the mempool refused it (for example while refuseReplacementsOf
  // holds the payment): the node's wallet keeps it and the payment stays. Only a replacement in the mempool counts.
  if (!(await inMempool(bumped.txid))) throw new Error(`the node refused the replacement ${bumped.txid} of ${txid}`);
  return { txid: bumped.txid, originalFee: satsOfBtc(bumped.origfee), fee: satsOfBtc(bumped.fee) };
}

/** A P2WPKH transaction with one input and one output: 110 vB with a 72-byte signature (the largest). */
const VSIZE_1IN_1OUT = 110;
/** A P2WPKH transaction with one input and two outputs: 141 vB with a 72-byte signature. */
const VSIZE_1IN_2OUT = 141;

async function signAndSend(hex: string): Promise<string> {
  const signed = await bitcoinRpc<{ hex: string; complete: boolean }>(
    'signrawtransactionwithwallet',
    [hex],
    FUNDING_WALLET,
  );
  if (!signed.complete) throw new Error('signrawtransactionwithwallet did not sign the transaction');
  // maxfeerate 0: no cap of the node on the fee these cases choose.
  return bitcoinRpc<string>('sendrawtransaction', [signed.hex, 0]);
}

export type UnconfirmedChain = {
  /** The transactions of the chain in the order they spend each other; none is confirmed. */
  txids: string[];
  /** The output of the last transaction that pays `to`, when given. */
  paid?: { txid: string; vout: number };
};

/** A refusal of the node while {@link buildUnconfirmedChain} ran, with the transactions it had sent until then. */
export class ChainRefusedError extends Error {
  constructor(
    readonly refusal: BitcoinRpcError,
    readonly chain: string[],
  ) {
    super(`${refusal.message} after ${chain.length} transactions of the chain`);
  }
}

/**
 * Builds a chain of `length` unconfirmed transactions of the funding wallet, each spending the change output (0) of the
 * one before it (the first spends a confirmed coin), each signalling BIP-125 and paying `feeRate` sat/vB on its largest
 * vsize. With `to` the last one also pays `to.sats` to `to.address`, so that output has `length - 1` unconfirmed
 * ancestors besides its own transaction: a wallet that receives it holds an output deep in an unconfirmed chain. With
 * `each` every link but the last pays `each.sats` to `each.address` as well (output 1): a wallet that watches that address
 * stores every link (wallet-api's chain sync stores only transactions of watched addresses), so it knows the whole
 * chain; without it, the links before the last are foreign to the wallet. The
 * node refuses a transaction beyond its cluster limits (`too-large-cluster`, see the header); the builder then throws
 * a {@link ChainRefusedError} with the transactions sent so far. It signs raw transactions, because the node's own
 * wallet stops at its deprecated limit of 25 in its coin selection.
 */
export async function buildUnconfirmedChain(options: {
  length: number;
  feeRate: number;
  to?: { address: string; sats: number };
  each?: { address: string; sats: number };
}): Promise<UnconfirmedChain> {
  const { length, feeRate, to, each } = options;
  if (!Number.isInteger(length) || length < 1) throw new Error(`length must be a whole number from 1: ${length}`);
  await loadWallet(FUNDING_WALLET);
  const stepFee = Math.ceil(feeRate * (each ? VSIZE_1IN_2OUT : VSIZE_1IN_1OUT));
  const lastFee = Math.ceil(feeRate * (to ? VSIZE_1IN_2OUT : VSIZE_1IN_1OUT));
  // What the chain spends, and room for the last change output above the dust limit.
  const needed = (length - 1) * (stepFee + (each?.sats ?? 0)) + lastFee + (to?.sats ?? 0) + 10_000;
  const [coin] = await confirmedCoins(needed);
  if (!coin) {
    throw new Error(`the funding wallet has no confirmed coin of ${needed} sats or more (ensureConfirmedCoins first)`);
  }

  const txids: string[] = [];
  let previous = { txid: coin.txid, vout: coin.vout, sats: satsOfBtc(coin.amount) };
  let paid: UnconfirmedChain['paid'];
  for (let index = 0; index < length; index += 1) {
    const last = index === length - 1;
    const change = await bitcoinRpc<string>('getnewaddress', ['', 'bech32'], FUNDING_WALLET);
    const paysEach = !last && each !== undefined;
    const changeSats =
      previous.sats - (last ? lastFee : stepFee) - (last && to ? to.sats : 0) - (paysEach ? each.sats : 0);
    // Output 0 is the change the next link spends; output 1 pays `to` (the last link) or `each` (every link before it).
    const outputs: Record<string, string>[] = [{ [change]: btcOfSats(changeSats) }];
    if (last && to) outputs.push({ [to.address]: btcOfSats(to.sats) });
    if (paysEach) outputs.push({ [each.address]: btcOfSats(each.sats) });
    // createrawtransaction: inputs, outputs, locktime, replaceable.
    const hex = await bitcoinRpc<string>('createrawtransaction', [
      [{ txid: previous.txid, vout: previous.vout }],
      outputs,
      0,
      true,
    ]);
    let txid: string;
    try {
      txid = await signAndSend(hex);
    } catch (error) {
      if (error instanceof BitcoinRpcError) throw new ChainRefusedError(error, [...txids]);
      throw error;
    }
    txids.push(txid);
    previous = { txid, vout: 0, sats: changeSats };
    if (last && to) paid = { txid, vout: 1 };
  }
  return { txids, paid };
}
