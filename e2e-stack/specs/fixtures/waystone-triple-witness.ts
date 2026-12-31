import { createHash } from 'node:crypto';

/**
 * The check of the opt-in Waystone acceptance on DEV (waystone-dev.acceptance.ts) that a payment of the wallet is a
 * spend of its triple key, read from the public explorer's own answer (the esplora API of waystone.info,
 * `GET /api/tx/<txid>`), not from the app. waystone.info alone defines the rules (https://waystone.info/standard/); they
 * are drafts, not active on any Bitcoin network. What is checked is its wallet profile: one leaf, and a witness of
 * exactly signature, leaf script and control block, without an annex or another path.
 *
 * The node checks the three signatures; this check proves what the chain carries: the type, its sizes and that the
 * script is the one the address commits to. It runs no cryptography of the wallet and holds no key.
 */

// Copies of values of harness/sources.json of waystoneinfo/waystone.info: `walletProfile` (key type, control block, script
// prefix and size, hash type, witness elements), `leafVersion`, `merkle.leafTag`, `output.scriptPubKeyPrefix`, and the
// sizes in `components`, `shrincs` and `keyTypes`. The unit test (waystone-triple-witness.unit.spec.ts) holds them to the
// pinned copy in src/__fixtures__/waystone-standard.
export const P2MR_SCRIPT_PUBKEY_PREFIX = '5220';
export const TRIPLE_LEAF_TAG = 'TapLeaf';
/** The whole witness of an input, in its order: no annex and no other element. */
export const TRIPLE_WITNESS = ['signature', 'script', 'controlBlock'];
export const TRIPLE_KEY_TYPE = 0x43;
export const TRIPLE_LEAF_VERSION = 0xc2;
export const TRIPLE_CONTROL_BLOCK = 'c2';
export const TRIPLE_SIGNATURE_BYTES = 64 + 131 + 5777 + 1;
export const TRIPLE_PUBLIC_KEY_BYTES = 1 + 32 + 66 + 48;
export const TRIPLE_SCRIPT_BYTES = 2 + TRIPLE_PUBLIC_KEY_BYTES + 1;
export const TRIPLE_SCRIPT_PREFIX = '4c9343';

/** Where the secp521r1 parts start: in the script after `4c 93`, the key type and the secp256k1 key; in the signature. */
const SCRIPT_SECP521R1_OFFSET = 2 + 1 + 32;
const SIGNATURE_SECP521R1_OFFSET = 64;

// The header bytes of secp521r1: 0x08 to 0x0b for a public key, 0x18 to 0x1f for a signature. sources.json does not name
// them, so no test compares them. Their source is the draft it pins as `drafts.secp521r1_schnorr`: the table of the
// encodings in bip-schnorr-secp521r1.md of BitcoinWaystone/bips at 32ad551193791e36c4aad572d3f42951129798d9.
const SECP521R1_KEY_HEADER = 0x08;
const SECP521R1_SIGNATURE_HEADER = 0x18;

const P2MR_SCRIPT_PUBKEY = new RegExp(`^${P2MR_SCRIPT_PUBKEY_PREFIX}[0-9a-f]{64}$`);

/** The parts of an esplora transaction the check reads. */
export interface ExplorerTx {
  txid: string;
  vin: {
    txid: string;
    vout: number;
    witness?: string[];
    prevout: { scriptpubkey: string; scriptpubkey_address?: string; value: number } | null;
  }[];
  vout: { scriptpubkey: string; scriptpubkey_address?: string; value: number }[];
  status?: { confirmed: boolean; block_height?: number };
}

const HEX = /^(?:[0-9a-f]{2})*$/;

function taggedHash(tag: string, message: Buffer): Buffer {
  const tagHash = createHash('sha256').update(tag, 'utf8').digest();
  return createHash('sha256').update(tagHash).update(tagHash).update(message).digest();
}

/** The byte of `hex` at `offset`; NaN past its end. */
function byteAt(hex: string, offset: number): number {
  return Number.parseInt(hex.slice(offset * 2, offset * 2 + 2), 16);
}

/** The P2MR program a single leaf of version 0xc2 with this script commits to. */
export function tripleProgram(scriptHex: string): string {
  const script = Buffer.from(scriptHex, 'hex');
  // compact_size of 150 is one byte; the contract has no longer script.
  const leaf = Buffer.concat([Buffer.from([TRIPLE_LEAF_VERSION, script.length]), script]);
  return taggedHash(TRIPLE_LEAF_TAG, leaf).toString('hex');
}

/**
 * The reasons why one input is no spend of the triple key at `address`, or none. `address` is the wallet's own
 * Waystone address, as its Receive sheet shows it.
 */
export function tripleInputProblems(input: ExplorerTx['vin'][number], address: string): string[] {
  const problems: string[] = [];
  const prevout = input.prevout;
  if (!prevout) return ['the spent output is unknown'];
  if (prevout.scriptpubkey_address !== address) problems.push('the spent output is not the wallet address');
  const spk = prevout.scriptpubkey;
  if (!P2MR_SCRIPT_PUBKEY.test(spk)) problems.push('the spent output is no P2MR output');
  const witness = input.witness ?? [];
  if (witness.length !== TRIPLE_WITNESS.length) {
    return [...problems, `the witness has ${witness.length} elements, not ${TRIPLE_WITNESS.length}`];
  }
  const [signature, script, control] = witness;
  if (!witness.every((item) => HEX.test(item))) return [...problems, 'the witness is no lower-case hex'];
  if (signature.length / 2 !== TRIPLE_SIGNATURE_BYTES) {
    problems.push(`the signature has ${signature.length / 2} bytes, not ${TRIPLE_SIGNATURE_BYTES}`);
  }
  if (byteAt(signature, SIGNATURE_SECP521R1_OFFSET) >> 3 !== SECP521R1_SIGNATURE_HEADER >> 3) {
    problems.push('the secp521r1 signature has no header byte of the draft');
  }
  if (!signature.endsWith('01')) problems.push('the signature is not SIGHASH_ALL');
  if (script.length / 2 !== TRIPLE_SCRIPT_BYTES) {
    problems.push(`the script has ${script.length / 2} bytes, not ${TRIPLE_SCRIPT_BYTES}`);
  }
  if (!script.startsWith(TRIPLE_SCRIPT_PREFIX)) problems.push('the script does not push a key of the key type 0x43');
  if (byteAt(script, SCRIPT_SECP521R1_OFFSET) >> 2 !== SECP521R1_KEY_HEADER >> 2) {
    problems.push('the secp521r1 key has no header byte of the draft');
  }
  if (!script.endsWith('ac')) problems.push('the script does not end in OP_CHECKSIG');
  if (control !== TRIPLE_CONTROL_BLOCK) problems.push(`the control block is ${control}, not ${TRIPLE_CONTROL_BLOCK}`);
  if (P2MR_SCRIPT_PUBKEY.test(spk) && tripleProgram(script) !== spk.slice(P2MR_SCRIPT_PUBKEY_PREFIX.length)) {
    problems.push('the address does not commit to the script');
  }
  return problems;
}

/**
 * The reasons why `tx` is no payment of the wallet at `from` to `to` of `amountSats` with a fee of `feeSats`, its
 * change back to `from`; every input a triple spend of `from`. Empty when it is one.
 */
export function triplePaymentProblems(
  tx: ExplorerTx,
  payment: { from: string; to: string; amountSats: number; feeSats: number; inputs?: number },
): string[] {
  const problems: string[] = [];
  if (tx.vin.length === 0) problems.push('the transaction has no input');
  if (payment.inputs !== undefined && tx.vin.length !== payment.inputs) {
    problems.push(`the transaction has ${tx.vin.length} inputs, not ${payment.inputs}`);
  }
  tx.vin.forEach((input, index) => {
    for (const problem of tripleInputProblems(input, payment.from)) problems.push(`input ${index}: ${problem}`);
  });
  const inSats = tx.vin.reduce((sum, input) => sum + (input.prevout?.value ?? 0), 0);
  const outSats = tx.vout.reduce((sum, output) => sum + output.value, 0);
  if (inSats - outSats !== payment.feeSats)
    problems.push(`the fee is ${inSats - outSats} sats, not ${payment.feeSats}`);
  const toDestination = tx.vout.filter((output) => output.scriptpubkey_address === payment.to);
  if (toDestination.length !== 1 || toDestination[0].value !== payment.amountSats) {
    problems.push(`the destination does not receive exactly ${payment.amountSats} sats in one output`);
  }
  const other = tx.vout.filter(
    (output) => output.scriptpubkey_address !== payment.to && output.scriptpubkey_address !== payment.from,
  );
  if (other.length > 0) problems.push('an output pays neither the destination nor the change');
  return problems;
}

/**
 * The reasons why `tx` is no welcome grant of `amountSats` to `address`: exactly one output to it, of that amount, from
 * inputs that are not the address itself. Empty when it is one.
 */
export function grantProblems(tx: ExplorerTx, address: string, amountSats: number): string[] {
  const problems: string[] = [];
  const toAddress = tx.vout.filter((output) => output.scriptpubkey_address === address);
  if (toAddress.length !== 1 || toAddress[0].value !== amountSats) {
    problems.push(`the address does not receive exactly ${amountSats} sats in one output`);
  }
  if (tx.vin.some((input) => input.prevout?.scriptpubkey_address === address)) {
    problems.push('the grant spends coins of the address itself');
  }
  return problems;
}
