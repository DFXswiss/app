import { ethers } from 'ethers';

/**
 * BIP-84 receive addresses (P2WPKH, `bcrt1q…`) of a BIP-39 mnemonic on Bitcoin regtest, computed in the test
 * independently of the app and of `@dfx.swiss/wallet`: BIP-32 derivation along m/84'/1'/0'/0/<index> (coin type 1
 * on every test network), HASH160 of the compressed public key, and bech32 (BIP-173) with the regtest prefix.
 * A test compares them with what the wallet shows, so recovery words that do not open the shown wallet fail.
 */

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let bit = 0; bit < 5; bit += 1) {
      if ((top >>> bit) & 1) checksum ^= GENERATOR[bit];
    }
  }
  return checksum;
}

function expandPrefix(prefix: string): number[] {
  return [...prefix].map((c) => c.charCodeAt(0) >>> 5).concat([0], [...prefix].map((c) => c.charCodeAt(0) & 31));
}

function toFiveBit(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let accumulator = 0;
  let bits = 0;
  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((accumulator >>> bits) & 31);
    }
  }
  if (bits > 0) out.push((accumulator << (5 - bits)) & 31);
  return out;
}

/** bech32 (witness version 0) of a 20-byte program under `prefix`. */
export function segwitV0Address(prefix: string, program: Uint8Array): string {
  const data = [0, ...toFiveBit(program)];
  const checksumInput = expandPrefix(prefix).concat(data, [0, 0, 0, 0, 0, 0]);
  const mod = polymod(checksumInput) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, index) => (mod >>> (5 * (5 - index))) & 31);
  return `${prefix}1${data.concat(checksum).map((value) => CHARSET[value]).join('')}`;
}

/**
 * The 74 key bytes of a serialized BIP-32 extended public key (depth, parent fingerprint, child number, chain code,
 * public key), without its 4 version bytes and its Base58Check checksum. Two encodings of the same account key, for
 * example a tpub and its SLIP-132 vpub, give the same bytes; a checksum that does not match throws.
 */
export function extendedKeyBody(key: string): string {
  const raw = ethers.utils.base58.decode(key);
  if (raw.length !== 82) throw new Error(`${key} is not a serialized extended key`);
  const payload = raw.slice(0, 78);
  const checksum = ethers.utils.arrayify(ethers.utils.sha256(ethers.utils.sha256(payload))).slice(0, 4);
  if (ethers.utils.hexlify(checksum) !== ethers.utils.hexlify(raw.slice(78))) {
    throw new Error(`${key} has a bad checksum`);
  }
  return ethers.utils.hexlify(payload.slice(4));
}

/** The regtest P2WPKH receive address at `index` of the BIP-84 account 0 of `mnemonic`. */
export function regtestReceiveAddress(mnemonic: string, index: number): string {
  const node = ethers.utils.HDNode.fromMnemonic(mnemonic).derivePath(`m/84'/1'/0'/0/${index}`);
  const hash160 = ethers.utils.arrayify(ethers.utils.ripemd160(ethers.utils.sha256(node.publicKey)));
  return segwitV0Address('bcrt', hash160);
}
