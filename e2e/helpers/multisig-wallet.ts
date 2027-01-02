// No import of @dfx.swiss/wallet here: Playwright loads this helper in Node, which cannot resolve the extensionless
// relative imports of the package's ESM build (helpers/passkey-wallet.ts).
import { HDKey } from '@scure/bip32';
import * as bitcoin from 'bitcoinjs-lib';
import { DESK_RECEIVED, SEND_AMOUNT, SEND_DESTINATION } from './passkey-wallet';

// The 2-of-3 wallets of own keys of the /wallet/ultra shots (passkey-own-keys.spec.ts), as wallet-api answers them on
// regtest. The keys come from published test vectors of BIP-39 and from the fixed passkey of the desk; no device and no
// wallet-api made them. @dfx.swiss/wallet derives the addresses again in the page and refuses one that is not of the wallet.

const REGTEST = bitcoin.networks.regtest;

/** The key of the desk's wallet, which is one of the three of `WITH_WALLET`. */
const DESK_KEY =
  '[6eb72923/48h/1h/0h/2h]tpubDE8aDG4gksgCi9EsEE2gErL7C1keKoM1bBQ2AkYUB4ZA4EUW9G1hXxpngKMuFYT18rKRkojFrnE4Fm8djL9AygF1pqvo1j5EwyHVU5cvjCd';
/** The keys of three BitBox02. */
const DEVICE_KEYS = [
  '[b8688df1/48h/1h/0h/2h]tpubDEfobrrtptRTbKf4gysDhoabneABDTAcdj3Vbn4XwPsLE2pmqpizSPRG6zHsbAMuiSgWmWPsYCLHTKTPpyrGJ5rAoTpKoQNZcxodiPf2tSJ',
  '[28645006/48h/1h/0h/2h]tpubDEwqCvJxKwKWX9xvRe48uofWJn1Y89Jn8UeH1Efrjb1UEVjUDy3URYTiqWaVCW7WdvHrL8XrSihHEhTwv5H3VDJoakjuCHiAnr6xcF2Xm4s',
  '[3f635a63/48h/1h/0h/2h]tpubDFPtPArj4GzBEFHohegg1Xatrc1Fi9oSox5LzuSRX91miwQxuUrEpBxpvDRsmZYJKYFhgdK3UStsjC8JKXfUbMinjFqiEM4uNwzVaCaHpys',
];

const descriptor = (keys: string[], checksum: string): string =>
  `wsh(sortedmulti(2,${keys.map((key) => `${key}/<0;1>/*`).join(',')}))#${checksum}`;

/** Configuration B: two BitBox02 and the wallet of the desk. */
export const WITH_WALLET = descriptor([DESK_KEY, DEVICE_KEYS[0], DEVICE_KEYS[1]], 'lhrq4c9s');
/** Configuration C: three BitBox02. */
export const THREE_DEVICES = descriptor(DEVICE_KEYS, 'vc2yau8x');

interface MultisigAddress {
  address: string;
  script: Uint8Array;
  witnessScript: Uint8Array;
  derivation: { masterFingerprint: Uint8Array; path: string; pubkey: Uint8Array }[];
}

/** The address of a wallet at `chain`/`index`, with what a PSBT names of its keys. */
function addressOf(wallet: string, chain: 0 | 1, index: number): MultisigAddress {
  const derivation = [...wallet.matchAll(/\[([0-9a-f]{8})\/([0-9h/]+)\](tpub\w+)/g)].map(
    ([, fingerprint, path, key]) => ({
      masterFingerprint: Buffer.from(fingerprint, 'hex'),
      path: `m/${path.replaceAll('h', "'")}/${chain}/${index}`,
      pubkey: HDKey.fromExtendedKey(key, REGTEST.bip32).deriveChild(chain).deriveChild(index).publicKey as Uint8Array,
    }),
  );
  const pubkeys = derivation.map(({ pubkey }) => pubkey).sort((a, b) => Buffer.compare(a, b));
  const redeem = bitcoin.payments.p2ms({ m: 2, pubkeys, network: REGTEST });
  const { address, output } = bitcoin.payments.p2wsh({ redeem, network: REGTEST });
  if (!address || !output || !redeem.output) throw new Error('the wallet has no such address');
  return { address, script: output, witnessScript: redeem.output, derivation };
}

const BALANCE_SATS = 150000;
const RECEIVED_AT = '2026-12-01T10:00:00.000Z';

/** A key set of wallet-api's Ultra account view; what a case changes of it. */
export type KeySetFixture = ReturnType<typeof keySet>;

/** A bound key set that holds one confirmed coin on its first address; the next receive address is its second. */
export function keySet(id: string, wallet: string) {
  const listed = ([chain, index]: readonly [0 | 1, number]) => ({
    blockchain: 'BitcoinRegtest',
    address: addressOf(wallet, chain, index).address,
    scriptType: 'wsh',
    chain,
    index,
    used: chain === 0 && index === 0,
  });
  const next = addressOf(wallet, 0, 1).address;
  return {
    id,
    descriptor: wallet,
    scannedAt: RECEIVED_AT as string | null,
    blockchain: 'BitcoinRegtest',
    tipHeight: 210,
    balance: { confirmed: BALANCE_SATS, unconfirmed: 0, total: BALANCE_SATS },
    addresses: (
      [
        [0, 0],
        [0, 1],
        [1, 0],
        [1, 1],
      ] as const
    ).map(listed),
    utxos: [] as unknown[],
    history: [DESK_RECEIVED] as unknown[],
    historyLimit: 50,
    historyComplete: true,
    syncedAt: RECEIVED_AT,
    complete: true,
    outgoing: [] as unknown[],
    receive: { address: next, index: 1 } as { address: string; index: number } | null,
    receiveMissing: null as string | null,
    spendable: BALANCE_SATS,
    bound: true,
    prepared: [] as unknown[],
  };
}

export const PREPARED_ID = '33333333-3333-4333-8333-333333333333';
const FEE_RATE = 2;
// One input of the wallet, an output to a P2WPKH address and one to a P2WSH address, signed with two 72-byte signatures.
const VSIZE = 189;

/** wallet-api's prepare of SEND_AMOUNT to SEND_DESTINATION, which @dfx.swiss/wallet checks in the page before any key signs. */
export function preparedKeySetPayment(wallet: string): Record<string, unknown> {
  const from = addressOf(wallet, 0, 0);
  const change = addressOf(wallet, 1, 0);
  const fee = FEE_RATE * VSIZE;
  const changeSats = BALANCE_SATS - SEND_AMOUNT - fee;
  // The transaction that paid the wallet; its own input is a fixed outpoint, so every txid stays the same.
  const funding = new bitcoin.Transaction();
  funding.version = 2;
  funding.addInput(new Uint8Array(32).fill(0xd0), 0);
  funding.addOutput(from.script, BigInt(BALANCE_SATS));

  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: funding.getId(),
    index: 0,
    sequence: 0xfffffffd,
    witnessUtxo: { script: from.script, value: BigInt(BALANCE_SATS) },
    nonWitnessUtxo: funding.toBuffer(),
    witnessScript: from.witnessScript,
    bip32Derivation: from.derivation,
  });
  psbt.addOutput({ address: SEND_DESTINATION, value: BigInt(SEND_AMOUNT) });
  psbt.addOutput({
    address: change.address,
    value: BigInt(changeSats),
    witnessScript: change.witnessScript,
    bip32Derivation: change.derivation,
  });
  return {
    preparedId: PREPARED_ID,
    psbt: psbt.toBase64(),
    txid: bitcoin.Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer()).getId(),
    expiresAt: '2099-01-01T00:00:00.000Z',
    destination: SEND_DESTINATION,
    amount: SEND_AMOUNT,
    fee,
    feeRate: FEE_RATE,
    change: changeSats,
    changeAddress: change.address,
    vsize: VSIZE,
    inputs: [{ txid: funding.getId(), vout: 0, value: BALANCE_SATS, address: from.address }],
    outputs: [
      { address: SEND_DESTINATION, value: SEND_AMOUNT, kind: 'destination' },
      { address: change.address, value: changeSats, kind: 'change' },
    ],
  };
}

/** wallet-api's combine of one signed PSBT: the same one, with the signatures counted that it carries. */
export function combinedKeySetPayment(raw: string | null): Record<string, unknown> {
  const { psbts } = JSON.parse(raw ?? '{}') as { psbts: string[] };
  const signed = bitcoin.Psbt.fromBase64(psbts[0], { network: REGTEST });
  const signatures = signed.data.inputs.map(({ partialSig }) => partialSig?.length ?? 0);
  return { psbt: psbts[0], signatures, complete: signatures.every((count) => count >= 2) };
}
