import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Page, Route } from '@playwright/test';
import { fulfillJson } from './passkey-wallet';

// A stand-in of wallet-api's Waystone routes (DFXswiss/wallet-api#210 and #211) for the visual spec of /wallet/waystone
// (passkey-waystone.spec.ts). It plays the server, so it computes what wallet-api computes, with the published
// Waystone library the pinned @dfx.swiss/wallet 1.2.0-beta.1 itself uses (@dfx.swiss/waystone 0.2.0-beta.0, loaded as
// that package's own dependency; the app lists it nowhere and src/ never loads it, CONTRIBUTING.md, "Wallet client
// rule"):
//
// - the experiment: `prepare` answers the P2MR output, leaves and synthetic spend of the device's key
//   (waystoneRegtestSpend, as wallet-api's WaystoneRegtestService), `verify` checks a witness with checkP2mrInput;
// - the live path: `address` recomputes the P2MR address of the device's public key and refuses another one with
//   WaystoneAddressMismatch, as wallet-api's registerAddress; the coins of that address are funding transactions the
//   stand-in builds (real bytes and txids); `prepare` builds the unsigned transaction as wallet-api's prepare does
//   (version 2, sequence 0xfffffffd, the payment, the change back, a fee of 1000 sats); `submit` takes only the prepared
//   transaction with [signature, leaf, control block] witnesses, as wallet-api does, and checks every signature with
//   checkWaystoneDemoInput on top (wallet-api leaves that to its node). Its txid is the one the page then lists.
//
// Every refusal of a byte check is recorded in `mismatches`; the spec expects none where the device behaves. Only the
// blocks are not modelled: a block hash is the SHA-256 of its height, a fixture.

interface RawTxInput {
  txid: Uint8Array;
  vout: number;
  scriptSig: Uint8Array;
  sequence: number;
  witness: Uint8Array[];
}

interface RawTx {
  version: number;
  inputs: RawTxInput[];
  outputs: { amount: bigint; script: Uint8Array }[];
  lockTime: number;
}

interface P2mrLeaf {
  leafVersion: number;
  script: Uint8Array;
  leafHash: Uint8Array;
  controlBlock: Uint8Array;
}

interface P2mrTree {
  merkleRoot: Uint8Array;
  leaves: P2mrLeaf[];
}

interface Prevout {
  amount: bigint;
  script: Uint8Array;
}

interface SpendCheck {
  valid: boolean;
  error?: string;
}

/** The part of @dfx.swiss/waystone 0.2.0-beta.0 the stand-in uses (its own type names). */
interface WaystoneLibrary {
  bytesToHex(bytes: Uint8Array): string;
  hexToBytes(hex: string): Uint8Array;
  p2mrTree(leaves: unknown): P2mrTree;
  p2mrScriptPubKey(merkleRoot: Uint8Array): Uint8Array;
  p2mrAddress(merkleRoot: Uint8Array, network: 'regtest'): string;
  decodeP2mrAddress(address: string): { network: string; merkleRoot: Uint8Array };
  waystoneDemoLeaves(keyType: string, publicKey: Uint8Array): unknown;
  WAYSTONE_DEMO_KEY_TYPES: Record<string, { keyType: string; flag: number; publicKeyBytes: number }>;
  p521DemoPublicKey(secretKey: Uint8Array): Uint8Array;
  parseRawTx(bytes: Uint8Array): RawTx;
  serializeRawTx(tx: RawTx, withWitness?: boolean): Uint8Array;
  checkWaystoneDemoInput(tx: RawTx, inputIndex: number, prevouts: Prevout[]): SpendCheck;
  checkP2mrInput(tx: RawTx, inputIndex: number, prevouts: Prevout[]): SpendCheck;
  waystoneRegtestSpend(publicKey: Uint8Array): {
    tree: P2mrTree;
    scriptPubKey: Uint8Array;
    address: string;
    tx: RawTx;
    prevouts: Prevout[];
    sigHash: Uint8Array;
  };
  P2MR_SPEC: { version: string; commit: string };
  WAYSTONE_UNSUPPORTED: unknown;
}

export const waystone = createRequire(require.resolve('@dfx.swiss/wallet/package.json'))(
  '@dfx.swiss/waystone',
) as WaystoneLibrary;

const { bytesToHex: hex, hexToBytes: bytes } = waystone;

/** wallet-api's live constants (src/waystone/live/live.service.ts of DFXswiss/wallet-api#211). */
export const LIVE_FEE_SATS = 1000;
const LIVE_MIN_AMOUNT_SATS = 1000;
const LIVE_MAX_AMOUNT_SATS = 2_100_000_000_000_000;
const LIVE_SEQUENCE = 0xfffffffd;
/** The tip of the regtest node the stand-in reports. */
export const NODE_HEIGHT = 112;

function sha256(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(data).digest());
}

/** The txid of a transaction: the double SHA-256 of its serialization without witnesses, in display byte order. */
export function txidOf(tx: RawTx): string {
  const withoutWitness = { ...tx, inputs: tx.inputs.map((input) => ({ ...input, witness: [] })) };
  return hex(sha256(sha256(waystone.serializeRawTx(withoutWitness, false))).reverse());
}

/** The fixture hash of the block at a height (blocks are not modelled). */
export function blockHashAt(height: number): string {
  return hex(sha256(new TextEncoder().encode(`waystone-visual-block-${height}`)));
}

/** The P2MR output of a key type and public key, as wallet-api's liveOutput computes it. */
export function liveOutput(keyType: string, publicKey: Uint8Array) {
  const tree = waystone.p2mrTree(waystone.waystoneDemoLeaves(keyType, publicKey));
  return {
    address: waystone.p2mrAddress(tree.merkleRoot, 'regtest'),
    scriptPubKey: waystone.p2mrScriptPubKey(tree.merkleRoot),
    leafScript: tree.leaves[0].script,
    controlBlock: tree.leaves[0].controlBlock,
    flag: waystone.WAYSTONE_DEMO_KEY_TYPES[keyType].flag,
  };
}

/** A regtest P2MR destination of another key (a fixed secp521r1 secret), as a second test wallet would show it. */
export function destinationAddress(): string {
  const secret = new Uint8Array(66);
  secret[65] = 7;
  return liveOutput('secp521r1', waystone.p521DemoPublicKey(secret)).address;
}

/**
 * Makes crypto.getRandomValues of the page deterministic once the spec calls `window.__seedWaystoneRandom(seed)` (or
 * from the start with `seed`): the package then makes the same disposable keys in every run, so its real addresses,
 * scripts and signatures are the same bytes on every runner. Before that, the browser's own CSPRNG answers.
 */
export async function installSeededRandom(page: Page, seed?: number): Promise<void> {
  await page.addInitScript((initial: number | null) => {
    const original = crypto.getRandomValues.bind(crypto);
    let state = initial ?? 0;
    let seeded = initial !== null;
    // xorshift32: no cryptographic quality, only the same bytes in every run.
    const next = (): number => {
      state ^= state << 13;
      state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
      return state & 0xff;
    };
    Object.defineProperty(window, '__seedWaystoneRandom', {
      value: (value: number) => {
        state = value >>> 0 || 1;
        seeded = true;
      },
    });
    Object.defineProperty(crypto, 'getRandomValues', {
      configurable: true,
      value: <T extends ArrayBufferView | null>(array: T): T => {
        if (!seeded || !array) return original(array);
        const target = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let index = 0; index < target.length; index += 1) target[index] = next();
        return array;
      },
    });
  }, seed ?? null);
}

/** Starts the seeded randomness of an open page (see installSeededRandom). */
export async function seedRandom(page: Page, seed = 0x5eed): Promise<void> {
  await page.evaluate(
    (value) => (window as unknown as { __seedWaystoneRandom(seed: number): void }).__seedWaystoneRandom(value),
    seed,
  );
}

/** wallet-api's refusal, as its walletError answers it. */
export interface Refusal {
  status: number;
  code: string;
  retryAfter?: number;
}

type LiveRoute = 'address' | 'account' | 'faucet' | 'prepare' | 'submit';
type ExperimentRoute = 'prepare' | 'verify';

export interface StandInOptions {
  /** The mode of the live path; null leaves the field out of the account answer. Default `isolated`. */
  mode?: 'isolated' | 'shared' | null;
  /** `faucet.available` of the account answer; default: true in the isolated mode, else false. */
  faucetAvailable?: boolean;
  /** The explorer of the account answer; default http://127.0.0.1:3002/ isolated, https://waystone.info/ shared. */
  explorerUrl?: string | null;
  /** The coins the address holds once registered, each a funding transaction of the stand-in. */
  coins?: number[];
  faucetRemaining?: number;
  faucetNextAt?: string | null;
  node?: 'ok' | 'unavailable';
  /** Routes that never answer. */
  hold?: { live?: LiveRoute[]; experiment?: ExperimentRoute[] };
  /** Routes that answer a refusal of wallet-api; `once` refuses only the first call. */
  refuse?: {
    live?: Partial<Record<LiveRoute, Refusal & { once?: boolean }>>;
    experiment?: Partial<Record<ExperimentRoute, Refusal>>;
  };
  /** A prepare that pays the destination one sat more than asked (the device must refuse it), first call only. */
  tamperPrepareOnce?: boolean;
  /** The experiment's prepare answers another merkle root than the device's key gives (the device must refuse it). */
  tamperExperiment?: boolean;
  /** A faulty wallet-api whose verify accepts every witness, also a tampered one. */
  verifyAcceptsAll?: boolean;
}

interface Utxo {
  txid: string;
  vout: number;
  amountSats: number;
  height: number;
  locked: boolean;
}

interface Payment {
  id: string;
  txid: string;
  status: 'queued' | 'confirmed' | 'rejected';
  blockHash: string | null;
  height: number | null;
  reason: string | null;
  createdAt: string;
}

interface FaucetEntry {
  id: string;
  status: 'queued' | 'paid' | 'failed';
  txid: string | null;
  blockHash: string | null;
  height: number | null;
  reason: string | null;
  createdAt: string;
}

interface Prepared {
  unsignedTx: string;
  prevouts: Prevout[];
  utxos: Utxo[];
  used: boolean;
}

const uuid = (kind: number, index: number) =>
  `00000000-0000-4000-8000-${kind.toString(16).padStart(4, '0')}${index.toString(16).padStart(8, '0')}`;

export class WaystoneStandIn {
  /** Every byte check the stand-in refused; empty while the device computes what wallet-api computes. */
  readonly mismatches: string[] = [];
  /** The live address the device registered, as the stand-in recomputed it. */
  registered?: ReturnType<typeof liveOutput> & { keyType: string; publicKey: string };
  /** The experiment's expected answer for the device's key. */
  experimentAddress?: string;
  /** Inputs whose witness signature checkWaystoneDemoInput accepted on submit. */
  verifiedInputs = 0;
  readonly payments: Payment[] = [];
  private readonly faucetRequests: FaucetEntry[] = [];
  private utxos: Utxo[] = [];
  private readonly prepares = new Map<string, Prepared>();
  private readonly refusedOnce = new Set<string>();
  private faucetRemaining: number;
  private tamperedOnce = false;

  constructor(private readonly options: StandInOptions = {}) {
    this.faucetRemaining = options.faucetRemaining ?? 3;
  }

  private get mode(): 'isolated' | 'shared' | null {
    return this.options.mode === undefined ? 'isolated' : this.options.mode;
  }

  /** Answers the Waystone routes of wallet-api; install it after the desk routes, so it takes precedence. */
  async install(page: Page): Promise<void> {
    await page.route('**/v1/wallet/waystone/regtest/**', (route) => this.answer(route));
  }

  /** Marks a submitted payment as mined in the next block. */
  confirm(txid: string): void {
    const payment = this.payments.find((entry) => entry.txid === txid);
    if (!payment) throw new Error(`no payment ${txid}`);
    Object.assign(payment, { status: 'confirmed', height: NODE_HEIGHT + 1, blockHash: blockHashAt(NODE_HEIGHT + 1) });
  }

  /** Marks a submitted payment as refused by the node, with the node's text. */
  reject(txid: string, reason: string): void {
    const payment = this.payments.find((entry) => entry.txid === txid);
    if (!payment) throw new Error(`no payment ${txid}`);
    Object.assign(payment, { status: 'rejected', reason });
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const live = /\/waystone\/regtest\/live\/(address|account|faucet|prepare|submit)$/.exec(path)?.[1] as
      LiveRoute | undefined;
    const experiment = /\/waystone\/regtest\/(prepare|verify)$/.exec(path)?.[1] as ExperimentRoute | undefined;
    const body = request.postDataJSON() as Record<string, unknown> | null;
    if (live) {
      if (this.options.hold?.live?.includes(live)) return;
      const refusal = this.options.refuse?.live?.[live];
      if (refusal && !(refusal.once && this.refusedOnce.has(live))) {
        this.refusedOnce.add(live);
        return this.refuse(route, refusal);
      }
      return this.answerLive(route, live, body ?? {});
    }
    if (experiment) {
      if (this.options.hold?.experiment?.includes(experiment)) return;
      const refusal = this.options.refuse?.experiment?.[experiment];
      if (refusal) return this.refuse(route, refusal);
      return experiment === 'prepare'
        ? this.experimentPrepare(route, String(body?.publicKey))
        : this.experimentVerify(route, body ?? {});
    }
    return this.refuse(route, { status: 404, code: 'NotFound' });
  }

  private refuse(route: Route, refusal: Refusal): Promise<void> {
    const { status, code, retryAfter } = refusal;
    return fulfillJson(
      route,
      { statusCode: status, code, message: code, ...(retryAfter ? { retryAfter } : {}) },
      status,
    );
  }

  private answerLive(route: Route, name: LiveRoute, body: Record<string, unknown>): Promise<void> {
    switch (name) {
      case 'address':
        return this.registerAddress(route, body);
      case 'account':
        return fulfillJson(route, this.account());
      case 'faucet':
        return this.faucet(route);
      case 'prepare':
        return this.prepare(route, String(body.destination), Number(body.amountSats));
      case 'submit':
        return this.submit(route, String(body.prepareId), String(body.signedTx));
    }
  }

  private registerAddress(route: Route, body: Record<string, unknown>): Promise<void> {
    const keyType = String(body.keyType);
    const publicKey = String(body.publicKey);
    const info = waystone.WAYSTONE_DEMO_KEY_TYPES[keyType];
    if (!info || !/^(?:[0-9a-f]{2})+$/.test(publicKey) || publicKey.length !== info.publicKeyBytes * 2) {
      this.mismatches.push(`address: public key ${publicKey} of ${keyType}`);
      return this.refuse(route, { status: 400, code: 'WaystonePublicKeyInvalid' });
    }
    const output = liveOutput(keyType, bytes(publicKey));
    if (String(body.address).toLowerCase() !== output.address) {
      this.mismatches.push(`address: the device sent ${String(body.address)}, its key gives ${output.address}`);
      return this.refuse(route, { status: 400, code: 'WaystoneAddressMismatch' });
    }
    this.registered = { ...output, keyType, publicKey };
    this.fund(output.scriptPubKey);
    return fulfillJson(route, { address: output.address, scriptPubKey: hex(output.scriptPubKey), keyType });
  }

  // The coins of the address: one funding transaction per coin (a coinbase-like input, the payment to the address),
  // paid by the faucet in a block each.
  private fund(script: Uint8Array): void {
    const coins = this.options.coins ?? [150_000];
    this.utxos = coins.map((amountSats, index) => {
      const tx: RawTx = {
        version: 2,
        inputs: [
          {
            txid: new Uint8Array(32),
            vout: 0xffffffff,
            scriptSig: new Uint8Array([0x01, index + 1]),
            sequence: 0xffffffff,
            witness: [],
          },
        ],
        outputs: [{ amount: BigInt(amountSats), script }],
        lockTime: 0,
      };
      return { txid: txidOf(tx), vout: 0, amountSats, height: 101 + index, locked: false };
    });
    this.faucetRequests.splice(
      0,
      this.faucetRequests.length,
      ...this.utxos.map((utxo, index) => ({
        id: uuid(1, index + 1),
        status: 'paid' as const,
        txid: utxo.txid,
        blockHash: blockHashAt(utxo.height),
        height: utxo.height,
        reason: null,
        createdAt: `2026-12-18T10:0${index}:00.000Z`,
      })),
    );
  }

  private account(): Record<string, unknown> {
    const mode = this.mode;
    const available = this.options.faucetAvailable ?? mode === 'isolated';
    const explorerUrl =
      this.options.explorerUrl !== undefined
        ? this.options.explorerUrl
        : mode === 'shared'
          ? 'https://waystone.info/'
          : 'http://127.0.0.1:3002/';
    const unspent = this.registered ? this.utxos : [];
    const answer: Record<string, unknown> = {
      address: this.registered?.address ?? null,
      keyType: this.registered?.keyType ?? null,
      balanceSats: unspent.reduce((sum, utxo) => sum + utxo.amountSats, 0),
      utxos: unspent.map(({ txid, vout, amountSats, height }) => ({
        txid,
        vout,
        amountSats,
        height,
        confirmations: NODE_HEIGHT - height + 1,
      })),
      // The shared network has no faucet: nothing remains and nothing frees (wallet-api's account()).
      faucet: {
        available,
        remaining: mode === 'shared' ? 0 : this.faucetRemaining,
        nextAt: mode === 'shared' ? null : (this.options.faucetNextAt ?? null),
        requests: [...this.faucetRequests].reverse(),
      },
      payments: [...this.payments],
      node: { status: this.options.node ?? 'ok', height: NODE_HEIGHT },
      explorerUrl,
    };
    if (mode !== null) answer.mode = mode;
    return answer;
  }

  private faucet(route: Route): Promise<void> {
    if (!this.registered) return this.refuse(route, { status: 409, code: 'WaystoneAddressMissing' });
    if (this.mode === 'shared') return this.refuse(route, { status: 403, code: 'WaystoneFaucetUnavailable' });
    if (this.faucetRemaining === 0) return this.refuse(route, { status: 429, code: 'WaystoneFaucetLimited' });
    this.faucetRemaining -= 1;
    const requestId = uuid(2, this.faucetRequests.length + 1);
    this.faucetRequests.push({
      id: requestId,
      status: 'queued',
      txid: null,
      blockHash: null,
      height: null,
      reason: null,
      createdAt: '2026-12-18T11:00:00.000Z',
    });
    return fulfillJson(route, { requestId, status: 'queued' });
  }

  // wallet-api's prepare: the destination's script, the amount's bounds, unlocked coins until amount and fee are
  // covered, the change back to the address.
  private prepare(route: Route, destination: string, amount: number): Promise<void> {
    let destinationScript: Uint8Array;
    try {
      const decoded = waystone.decodeP2mrAddress(destination);
      if (decoded.network !== 'regtest') throw new Error(decoded.network);
      destinationScript = waystone.p2mrScriptPubKey(decoded.merkleRoot);
    } catch {
      return this.refuse(route, { status: 400, code: 'WaystoneDestinationInvalid' });
    }
    if (!Number.isSafeInteger(amount) || amount < LIVE_MIN_AMOUNT_SATS || amount > LIVE_MAX_AMOUNT_SATS) {
      return this.refuse(route, { status: 400, code: 'WaystoneAmountInvalid' });
    }
    const registered = this.registered;
    if (!registered) return this.refuse(route, { status: 409, code: 'WaystoneAddressMissing' });
    const need = amount + LIVE_FEE_SATS;
    const chosen: Utxo[] = [];
    let total = 0;
    for (const utxo of this.utxos.filter((entry) => !entry.locked)) {
      if (total >= need) break;
      chosen.push(utxo);
      total += utxo.amountSats;
    }
    if (total < need) {
      const all = this.utxos.reduce((sum, utxo) => sum + utxo.amountSats, 0);
      return all >= need && this.utxos.some((utxo) => utxo.locked)
        ? this.refuse(route, { status: 409, code: 'WaystoneUtxoLocked' })
        : this.refuse(route, { status: 422, code: 'WaystoneInsufficientFunds' });
    }
    const changeSats = total - need;
    const tamper = this.options.tamperPrepareOnce && !this.tamperedOnce;
    this.tamperedOnce ||= Boolean(tamper);
    const tx: RawTx = {
      version: 2,
      inputs: chosen.map((utxo) => ({
        txid: bytes(utxo.txid).reverse(),
        vout: utxo.vout,
        scriptSig: new Uint8Array(0),
        sequence: LIVE_SEQUENCE,
        witness: [],
      })),
      outputs: [
        { amount: BigInt(amount + (tamper ? 1 : 0)), script: destinationScript },
        ...(changeSats > 0 ? [{ amount: BigInt(changeSats - (tamper ? 1 : 0)), script: registered.scriptPubKey }] : []),
      ],
      lockTime: 0,
    };
    chosen.forEach((utxo) => (utxo.locked = true));
    const prepareId = uuid(3, this.prepares.size + 1);
    const unsignedTx = hex(waystone.serializeRawTx(tx));
    const prevouts = chosen.map((utxo) => ({ amount: BigInt(utxo.amountSats), script: registered.scriptPubKey }));
    this.prepares.set(prepareId, { unsignedTx, prevouts, utxos: chosen, used: false });
    return fulfillJson(route, {
      prepareId,
      unsignedTx,
      prevouts: chosen.map((utxo) => ({ amountSats: utxo.amountSats, scriptPubKey: hex(registered.scriptPubKey) })),
      inputs: chosen.map((_, index) => ({
        index,
        leafScript: hex(registered.leafScript),
        controlBlock: hex(registered.controlBlock),
      })),
      hashType: 1,
      keyVersion: registered.flag,
      feeSats: LIVE_FEE_SATS,
      changeSats,
      expiresAt: '2026-12-18T11:10:00.000Z',
    });
  }

  // wallet-api's submit, and the signature check of every witness on top.
  private submit(route: Route, prepareId: string, signedTx: string): Promise<void> {
    const prepared = this.prepares.get(prepareId);
    const registered = this.registered;
    if (!prepared || !registered) return this.refuse(route, { status: 404, code: 'WaystonePrepareNotFound' });
    if (prepared.used) return this.refuse(route, { status: 409, code: 'WaystonePrepareUsed' });
    let signed: RawTx;
    try {
      signed = waystone.parseRawTx(bytes(signedTx));
    } catch {
      this.mismatches.push(`submit: ${signedTx} is no transaction`);
      return this.refuse(route, { status: 400, code: 'WaystoneRequestInvalid' });
    }
    const unsigned = { ...signed, inputs: signed.inputs.map((input) => ({ ...input, witness: [] })) };
    if (hex(waystone.serializeRawTx(unsigned, false)) !== prepared.unsignedTx) {
      this.mismatches.push('submit: the signed transaction is not the prepared one');
      return this.refuse(route, { status: 400, code: 'WaystoneTransactionMismatch' });
    }
    const leaf = hex(registered.leafScript);
    const control = hex(registered.controlBlock);
    const shaped = signed.inputs.every(
      ({ witness }) =>
        witness.length === 3 && witness[0].length > 0 && hex(witness[1]) === leaf && hex(witness[2]) === control,
    );
    const checks = signed.inputs.map((_, index) => waystone.checkWaystoneDemoInput(signed, index, prepared.prevouts));
    if (!shaped || checks.some((check) => !check.valid)) {
      this.mismatches.push(`submit: witness refused (${checks.map((check) => check.error ?? 'ok').join(', ')})`);
      return this.refuse(route, { status: 400, code: 'WaystoneWitnessInvalid' });
    }
    this.verifiedInputs += checks.length;
    prepared.used = true;
    this.utxos = this.utxos.filter((utxo) => !prepared.utxos.includes(utxo));
    const txid = txidOf(signed);
    const paymentId = uuid(4, this.payments.length + 1);
    this.payments.unshift({
      id: paymentId,
      txid,
      status: 'queued',
      blockHash: null,
      height: null,
      reason: null,
      createdAt: '2026-12-18T11:05:00.000Z',
    });
    return fulfillJson(route, { paymentId, txid, status: 'queued' });
  }

  // wallet-api's experiment prepare: the output, leaves and synthetic spend of the device's x-only key.
  private experimentPrepare(route: Route, publicKey: string): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(publicKey)) {
      this.mismatches.push(`experiment: public key ${publicKey}`);
      return this.refuse(route, { status: 400, code: 'WaystonePublicKeyInvalid' });
    }
    const spend = waystone.waystoneRegtestSpend(bytes(publicKey));
    this.experimentAddress = spend.address;
    const merkleRoot = this.options.tamperExperiment ? hex(sha256(spend.tree.merkleRoot)) : hex(spend.tree.merkleRoot);
    return fulfillJson(route, {
      network: 'regtest',
      blockchain: 'BitcoinRegtest',
      broadcast: false,
      sources: { bip360: { version: waystone.P2MR_SPEC.version, commit: waystone.P2MR_SPEC.commit } },
      output: { merkleRoot, scriptPubKey: hex(spend.scriptPubKey), address: spend.address },
      leaves: spend.tree.leaves.map((leaf) => ({
        leafVersion: leaf.leafVersion,
        script: hex(leaf.script),
        leafHash: hex(leaf.leafHash),
        controlBlock: hex(leaf.controlBlock),
      })),
      spend: {
        unsignedTx: hex(waystone.serializeRawTx(spend.tx)),
        inputIndex: 0,
        prevouts: spend.prevouts.map((prevout) => ({
          amountSats: Number(prevout.amount),
          scriptPubKey: hex(prevout.script),
        })),
        leafIndex: 0,
        hashType: 0,
        sigHash: hex(spend.sigHash),
      },
      unsupported: waystone.WAYSTONE_UNSUPPORTED,
    });
  }

  // wallet-api's experiment verify: its own check of the witness of one input.
  private experimentVerify(route: Route, body: Record<string, unknown>): Promise<void> {
    const tx = waystone.parseRawTx(bytes(String(body.unsignedTx)));
    const prevouts = (body.prevouts as { amountSats: number; scriptPubKey: string }[]).map((prevout) => ({
      amount: BigInt(prevout.amountSats),
      script: bytes(prevout.scriptPubKey),
    }));
    const inputIndex = Number(body.inputIndex);
    tx.inputs[inputIndex].witness = (body.witness as string[]).map((element) => bytes(element));
    const check = this.options.verifyAcceptsAll ? { valid: true } : waystone.checkP2mrInput(tx, inputIndex, prevouts);
    return fulfillJson(route, check.valid ? { valid: true } : { valid: false, error: check.error });
  }
}
