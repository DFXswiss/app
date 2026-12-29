/**
 * The 2-of-3 account of docs/own-key-wallets.md (KEY-4) and the signed message of its proof (POP-3), written in the test
 * independently of the app and of `@dfx.swiss/wallet`.
 */
import { ethers } from 'ethers';
import { withDescriptorChecksum } from './bip84';

export type Coin = 'btc' | 'rbtc';

const COIN_TYPE: Record<Coin, number> = { btc: 0, rbtc: 1 };

/** The path of a BitBox02 key of the account (KEY-1). */
export const multisigPath = (coin: Coin): string => `m/48'/${COIN_TYPE[coin]}'/0'/2'`;

/** One key of the account: the master fingerprint of its device and its account key as xpub or tpub. */
export interface AccountKey {
  fingerprint: string;
  xpub: string;
}

/** The keys in the order the descriptor writes them: ascending by the text of the account key. */
export const inOrder = (keys: AccountKey[]): AccountKey[] =>
  [...keys].sort((a, b) => (a.xpub < b.xpub ? -1 : a.xpub > b.xpub ? 1 : 0));

/** The descriptor of the account with its checksum; `chain` names one of its two chains instead of both. */
export function multisigDescriptor(coin: Coin, keys: AccountKey[], chain: '<0;1>' | '0' | '1' = '<0;1>'): string {
  const origin = `48h/${COIN_TYPE[coin]}h/0h/2h`;
  const written = inOrder(keys).map(({ fingerprint, xpub }) => `[${fingerprint}/${origin}]${xpub}/${chain}/*`);
  return withDescriptorChecksum(`wsh(sortedmulti(2,${written.join(',')}))`);
}

/** The account as the maker's library takes it, with the keys in the given order, for the device that holds `own`. */
export function multisigScriptConfig(keys: AccountKey[], own: AccountKey) {
  const ourXpubIndex = keys.findIndex(({ xpub }) => xpub === own.xpub);
  if (ourXpubIndex < 0) throw new Error('the device holds no key of the account');
  return { multisig: { threshold: 2, xpubs: keys.map(({ xpub }) => xpub), ourXpubIndex, scriptType: 'p2wsh' } };
}

/** A cosigner no device of the stack holds: a new random key. */
export function strangerKey(coin: Coin, encode: (xpub: string) => string): AccountKey {
  const master = ethers.utils.HDNode.fromSeed(ethers.utils.randomBytes(32));
  return {
    fingerprint: master.fingerprint.slice(2),
    xpub: encode(master.derivePath(multisigPath(coin)).neuter().extendedKey),
  };
}

/**
 * The compressed public key that signed `message` as a Bitcoin signed message, recovered from the 64-byte signature and
 * its recovery id. It equals the key of the signer, and only that one.
 */
export function messageSigner(message: string, signature: { sig: number[]; recid: number }): string {
  const text = Buffer.from(message, 'utf8');
  if (text.length > 252) throw new Error('a longer message has another length prefix');
  const preimage = ethers.utils.concat([[0x18], Buffer.from('Bitcoin Signed Message:\n', 'utf8'), [text.length], text]);
  const digest = ethers.utils.sha256(ethers.utils.sha256(preimage));
  const publicKey = ethers.utils.recoverPublicKey(digest, {
    r: ethers.utils.hexlify(signature.sig.slice(0, 32)),
    s: ethers.utils.hexlify(signature.sig.slice(32, 64)),
    recoveryParam: signature.recid,
  });
  return ethers.utils.computePublicKey(publicKey, true);
}

/** The compressed public key at `path` below an account key. */
export const publicKeyBelow = (accountKey: string, path: string): string =>
  ethers.utils.HDNode.fromExtendedKey(accountKey).derivePath(path).publicKey;
