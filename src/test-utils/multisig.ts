import type { WalletUltraAccount } from '@dfx.swiss/core';
import { KeyRing, MultisigWallet } from '@dfx.swiss/wallet';
import { jest } from '@jest/globals';
import type { KeySet } from '../components/home/wallet/passkey-hardware-multisig-api';
import type { MultisigDeviceSigner } from '../hardware/multisig-transport';

// The 2-of-3 wallets of own keys in the unit tests: real keys, descriptors and addresses of @dfx.swiss/wallet, made from
// the published test vectors of BIP-39 (no funds). Only the devices are replaced, at the signer the package answers.

const ring = (mnemonic: string) => KeyRing.fromMnemonic(mnemonic, { bitcoinNetwork: 'mainnet' });

/** A new key ring of the open wallet: a lock wipes it. */
export const walletRing = (): KeyRing => ring(`${'abandon '.repeat(11)}about`);

const DEVICE_RINGS = [
  ring('legal winner thank year wave sausage worth useful legal winner thank yellow'),
  ring('letter advice cage absurd amount doctor acoustic avoid letter advice cage above'),
  ring(`${'zoo '.repeat(11)}wrong`),
  ring('jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge'),
];

/** The keys of four BitBox02; the last one is part of no wallet here. */
export const DEVICE_KEYS = DEVICE_RINGS.map((each) => each.bitcoinMultisigAccount());
export const WALLET_KEY = walletRing().bitcoinMultisigAccount();

/** Configuration C: three BitBox02; configuration B: two of them and the open wallet. */
export const THREE_DEVICES = MultisigWallet.create(DEVICE_KEYS.slice(0, 3), 'mainnet');
export const WITH_WALLET = MultisigWallet.create([WALLET_KEY, DEVICE_KEYS[0], DEVICE_KEYS[1]], 'mainnet');

export const coded = (code: string, extra: object = {}): Error => Object.assign(new Error(code), { code, ...extra });

/** A connected BitBox02 with the key at `position` of DEVICE_KEYS. */
export function bitbox(position: number) {
  const key = DEVICE_KEYS[position];
  const signer = {
    connect: jest.fn(async () => key),
    key: jest.fn((): unknown => key),
    multisigKey: jest.fn(async (wallet: MultisigWallet) => wallet.keys[wallet.position(key)]),
    register: jest.fn(async () => undefined),
    showAddress: jest.fn(async (wallet: MultisigWallet, chain: 0 | 1, index: number) => {
      return wallet.address(chain, index).address;
    }),
    signPsbt: jest.fn(async (psbt: string) => psbt),
    signKeyProof: jest.fn(async () => ({ fingerprint: key.fingerprint, signature: `proof-${position}` })),
    disconnect: jest.fn(async () => undefined),
  };
  return signer as typeof signer & MultisigDeviceSigner;
}

/** A key set as wallet-api's Ultra account view lists it: bound, scanned, with coins that can be sent. */
export function listed(wallet: MultisigWallet, patch: Partial<KeySet> = {}): KeySet {
  const { address } = wallet.address(0, 0);
  return {
    id: 'set-1',
    descriptor: wallet.descriptor,
    scannedAt: '2026-12-30T10:00:00.000Z',
    blockchain: 'Bitcoin',
    tipHeight: 900000,
    balance: { confirmed: 100000, unconfirmed: 0, total: 100000 },
    addresses: [{ address, chain: 0, index: 0, used: false } as KeySet['addresses'][number]],
    utxos: [],
    history: [],
    historyLimit: 50,
    historyComplete: true,
    syncedAt: '2026-12-30T10:00:00.000Z',
    complete: true,
    outgoing: [],
    receive: { address, index: 0 },
    receiveMissing: null,
    spendable: 100000,
    bound: true,
    prepared: [],
    ...patch,
  };
}

export function accountView(wallets: KeySet[], patch: Partial<WalletUltraAccount> = {}): WalletUltraAccount {
  return { wallets, unresolvedPayment: null, ownKeys: true, ...patch };
}
