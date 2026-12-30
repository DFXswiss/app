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

/** The regtest P2WPKH address of a compressed public key (hex or bytes). */
export function regtestP2wpkhAddress(publicKey: ethers.utils.BytesLike): string {
  const hash160 = ethers.utils.arrayify(ethers.utils.ripemd160(ethers.utils.sha256(publicKey)));
  return segwitV0Address('bcrt', hash160);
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

/**
 * The regtest P2WPKH receive address at `index` of the BIP-84 account 0 of `mnemonic`, with the optional BIP-39
 * passphrase (the "25th word"; empty or absent: none).
 */
export function regtestReceiveAddress(mnemonic: string, index: number, passphrase?: string): string {
  const node = ethers.utils.HDNode.fromMnemonic(mnemonic, passphrase || undefined).derivePath(`m/84'/1'/0'/0/${index}`);
  return regtestP2wpkhAddress(node.publicKey);
}

/** New random BIP-39 recovery words (English list, 12 words), made in the test for one imported wallet. */
export function randomMnemonic(): string {
  return ethers.utils.entropyToMnemonic(ethers.utils.randomBytes(16));
}

function base58Check(payload: Uint8Array): string {
  const checksum = ethers.utils.arrayify(ethers.utils.sha256(ethers.utils.sha256(payload))).slice(0, 4);
  return ethers.utils.base58.encode(ethers.utils.concat([payload, checksum]));
}

// SLIP-132 version bytes of a test-network extended key: `vpub` (BIP-84, P2WPKH) and `vprv`.
const VPUB = [0x04, 0x5f, 0x1c, 0xf6];
const VPRV = [0x04, 0x5f, 0x18, 0xbc];

/** An extended key of `node` under other version bytes (ethers writes the mainnet `xpub`/`xprv`). */
function withVersion(extendedKey: string, version: number[]): string {
  const raw = ethers.utils.arrayify(ethers.utils.base58.decode(extendedKey)).slice(0, 78);
  return base58Check(ethers.utils.concat([version, raw.slice(4)]));
}

/** The account key m/84'/1'/0' of `mnemonic` as a test-network `vpub`, the form a wallet app exports for BIP-84. */
export function regtestAccountVpub(mnemonic: string): string {
  const account = ethers.utils.HDNode.fromMnemonic(mnemonic).derivePath(`m/84'/1'/0'`);
  return withVersion(account.neuter().extendedKey, VPUB);
}

/** The private account key m/84'/1'/0' of `mnemonic` as a `vprv`: a secret that must never be sent. */
export function regtestAccountVprv(mnemonic: string): string {
  const account = ethers.utils.HDNode.fromMnemonic(mnemonic).derivePath(`m/84'/1'/0'`);
  return withVersion(account.extendedKey, VPRV);
}

// BIP-32 version bytes of a test-network public extended key (`tpub`), the form a Trezor answers for the coin `regtest`.
const TPUB = [0x04, 0x35, 0x87, 0xcf];

/** A mainnet `xpub` (as ethers writes it) under the test-network version bytes, as a `tpub`. */
export function testnetPublicKey(xpub: string): string {
  return withVersion(xpub, TPUB);
}

/** The account key m/84'/1'/0' of `mnemonic` as a test-network `tpub`. */
export function regtestAccountTpub(mnemonic: string): string {
  return testnetPublicKey(ethers.utils.HDNode.fromMnemonic(mnemonic).derivePath(`m/84'/1'/0'`).neuter().extendedKey);
}

/** The master fingerprint of `mnemonic`, 8 lower-case hexadecimal characters, as a key origin writes it. */
export function mnemonicFingerprint(mnemonic: string): string {
  return ethers.utils.HDNode.fromMnemonic(mnemonic).fingerprint.slice(2);
}

// BIP-32 version bytes of a test-network private extended key (`tprv`), the only form Bitcoin Core's descriptors read.
const TPRV = [0x04, 0x35, 0x83, 0x94];

/** The private account key m/84'/1'/0' of `mnemonic` as a `tprv`, for a descriptor of the regtest node: a secret. */
export function regtestAccountTprv(mnemonic: string): string {
  const account = ethers.utils.HDNode.fromMnemonic(mnemonic).derivePath(`m/84'/1'/0'`);
  return withVersion(account.extendedKey, TPRV);
}

/** A new random private key as a test-network WIF (version 0xef, compressed), with its regtest P2WPKH address. */
export function randomRegtestWif(): { wif: string; privateKeyHex: string; address: string } {
  const privateKeyHex = ethers.Wallet.createRandom().privateKey;
  const wif = base58Check(ethers.utils.concat([[0xef], privateKeyHex, [0x01]]));
  const address = regtestP2wpkhAddress(ethers.utils.computePublicKey(privateKeyHex, true));
  return { wif, privateKeyHex: privateKeyHex.slice(2), address };
}

// The checksum of an output descriptor (BIP-380), computed here independently of the app and of `@dfx.swiss/wallet`.
const DESCRIPTOR_INPUT =
  '0123456789()[],\'/*abcdefgh@:$%{}IJKLMNOPQRSTUVWXYZ&+-.;<=>?!^_|~ijklmnopqrstuvwxyzABCDEFGH`#"\\ ';
const DESCRIPTOR_GENERATOR = [0xf5dee51989n, 0xa9fdca3312n, 0x1bab10e32dn, 0x3706b1677an, 0x644d626ffdn];

function descriptorPolymod(symbols: number[]): bigint {
  let checksum = 1n;
  for (const value of symbols) {
    const top = checksum >> 35n;
    checksum = ((checksum & 0x7ffffffffn) << 5n) ^ BigInt(value);
    for (let bit = 0; bit < 5; bit += 1) {
      if ((top >> BigInt(bit)) & 1n) checksum ^= DESCRIPTOR_GENERATOR[bit];
    }
  }
  return checksum;
}

/** `descriptor#checksum`: the descriptor with its BIP-380 checksum. */
export function withDescriptorChecksum(descriptor: string): string {
  const symbols: number[] = [];
  let groups: number[] = [];
  for (const character of descriptor) {
    const position = DESCRIPTOR_INPUT.indexOf(character);
    if (position < 0) throw new Error(`${character} cannot be in a descriptor`);
    symbols.push(position & 31);
    groups.push(position >> 5);
    if (groups.length === 3) {
      symbols.push(groups[0] * 9 + groups[1] * 3 + groups[2]);
      groups = [];
    }
  }
  if (groups.length === 1) symbols.push(groups[0]);
  if (groups.length === 2) symbols.push(groups[0] * 3 + groups[1]);
  const checksum = descriptorPolymod([...symbols, 0, 0, 0, 0, 0, 0, 0, 0]) ^ 1n;
  const text = Array.from({ length: 8 }, (_, index) => CHARSET[Number((checksum >> (5n * BigInt(7 - index))) & 31n)]);
  return `${descriptor}#${text.join('')}`;
}
