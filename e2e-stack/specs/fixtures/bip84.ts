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
  return [...prefix]
    .map((c) => c.charCodeAt(0) >>> 5)
    .concat(
      [0],
      [...prefix].map((c) => c.charCodeAt(0) & 31),
    );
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
  return `${prefix}1${data
    .concat(checksum)
    .map((value) => CHARSET[value])
    .join('')}`;
}

/**
 * The regtest P2WPKH receive address at `index` of the BIP-84 account 0 of `mnemonic`, with the optional BIP-39
 * passphrase (the "25th word"; empty or absent: none).
 */
export function regtestReceiveAddress(mnemonic: string, index: number, passphrase?: string): string {
  const node = ethers.utils.HDNode.fromMnemonic(mnemonic, passphrase || undefined).derivePath(`m/84'/1'/0'/0/${index}`);
  const hash160 = ethers.utils.arrayify(ethers.utils.ripemd160(ethers.utils.sha256(node.publicKey)));
  return segwitV0Address('bcrt', hash160);
}

/** New random BIP-39 recovery words (English list, 12 words), made in the test for one imported wallet. */
export function randomMnemonic(): string {
  return ethers.utils.entropyToMnemonic(ethers.utils.randomBytes(16));
}
